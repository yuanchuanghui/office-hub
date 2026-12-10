// Isolated storage integration test. Never connects to the configured production MySQL.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process'),net=require('node:net');
const mysql=require('mysql2/promise'),{Storage,defaults,rowSets,mysqlSave}=require('../backend/storage');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-mysql-'));
let child,root,storage,second,app;
async function freePort(){const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));return port;}
async function command(exe,args){await new Promise((resolve,reject)=>{const p=spawn(exe,args,{windowsHide:true,stdio:'pipe'});let text='';p.stderr.on('data',b=>text+=b);p.on('error',reject);p.on('exit',code=>code===0?resolve():reject(Error(text.slice(-2000))));});}
(async()=>{
 const base=defaults();base.docs=[{id:'doc',title:'first',type:'模板',updatedAt:'2026-11-17T00:00:00.000Z'}];
 let queries=[],rollback=false,commit=false;
 const connection={beginTransaction:async()=>{},query:async(sql,args)=>{queries.push({sql,args});},commit:async()=>{commit=true;},rollback:async()=>{rollback=true;},release(){}};
 const pool={getConnection:async()=>connection};
 const before=rowSets(base);await mysqlSave(pool,base,before);assert.equal(queries.length,0);assert(commit);
 base.docs[0].title='changed';const after=await mysqlSave(pool,base,before);assert.equal(queries.length,1);assert(queries[0].sql.startsWith('INSERT INTO officehub_docs'));assert(queries[0].sql.includes('ON DUPLICATE KEY UPDATE'));
 queries=[];base.docs=[];await mysqlSave(pool,base,after);assert.equal(queries.length,1);assert.match(queries[0].sql,/DELETE FROM officehub_docs WHERE id=\?/);
 connection.query=async()=>{throw Error('injected transaction failure');};
 base.docs=[{id:'another',title:'test',type:'模板',updatedAt:'2026-11-17T00:00:00.000Z'}];
 await assert.rejects(mysqlSave(pool,base,after));assert(rollback);assert.equal(after.get('officehub_docs').rows.size,1);
 console.log('PASS: delta upsert, no-op save, scoped deletion, transaction rollback.');
 if(process.platform==='win32'){
  const jsonDir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-json-rename-')),previousDriver=process.env.DB_DRIVER,previousDir=process.env.DATA_DIR,rename=fs.renameSync;let jsonStore;
  try{
   process.env.DB_DRIVER='json';process.env.DATA_DIR=jsonDir;jsonStore=new Storage();const json=await jsonStore.init();await jsonStore.save(json);let attempts=0,permanent=false;
   fs.renameSync=(from,to)=>{if(from===path.join(jsonDir,'officehub.json.tmp')){attempts++;if(permanent||attempts<3)throw Object.assign(Error('Windows destination temporarily held'),{code:'EPERM'});}return rename(from,to);};
   json.details||={};json.details.wecomArchiveStorageMeasurements=[{version:2,measuredAt:'2026-12-10T00:00:00Z',messageCount:1,logicalBytes:123,attachmentDiskBytes:456,physicalFilesBytes:8192}];await jsonStore.save(json);assert.equal(attempts,3);assert.equal(jsonStore.lastError,null);
   const recorded=JSON.parse(fs.readFileSync(path.join(jsonDir,'officehub.json'),'utf8'));assert.equal(recorded.details.wecomArchiveStorageMeasurements[0].physicalFilesBytes,8192);
   permanent=true;const beforeFailure=fs.readFileSync(path.join(jsonDir,'officehub.json'),'utf8');json.details.failedSnapshot=true;await assert.rejects(()=>jsonStore.save(json),/temporarily held/);assert.equal(fs.readFileSync(path.join(jsonDir,'officehub.json'),'utf8'),beforeFailure);assert(jsonStore.lastError);assert(fs.existsSync(path.join(jsonDir,'officehub.json.tmp')));
   console.log('PASS: Windows transient rename retries retain atomic save; measurement bytes persist; permanent lock keeps original database and pauses writes.');
  }finally{fs.renameSync=rename;await jsonStore?.close();if(previousDriver===undefined)delete process.env.DB_DRIVER;else process.env.DB_DRIVER=previousDriver;if(previousDir===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previousDir;fs.rmSync(jsonDir,{recursive:true,force:true,maxRetries:10,retryDelay:50});}
 }
 const binary=process.argv[2];if(!binary){console.log('SKIP real MySQL: supply a mysqld executable path');return;}
 const port=await freePort();
 await command(binary,['--no-defaults','--initialize-insecure','--datadir='+directory]);
 child=spawn(binary,['--no-defaults','--datadir='+directory,'--port='+port,'--bind-address=127.0.0.1','--mysqlx=OFF','--skip-log-bin','--innodb-buffer-pool-size=64M','--console'],{windowsHide:true,stdio:'ignore'});
 for(let i=0;i<150;i++){try{root=await mysql.createConnection({host:'127.0.0.1',port,user:'root',connectTimeout:500});break;}catch{await sleep(200);}}
 assert(root,'isolated mysql startup');
 await root.query('CREATE DATABASE officehub_isolated CHARACTER SET utf8mb4');
 await root.query("CREATE USER 'officehub_test'@'127.0.0.1' IDENTIFIED BY 'isolated-test-only'");
 await root.query("GRANT ALL ON officehub_isolated.* TO 'officehub_test'@'127.0.0.1'");
 Object.assign(process.env,{DB_DRIVER:'mysql',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:String(port),MYSQL_USER:'officehub_test',MYSQL_PASSWORD:'isolated-test-only',MYSQL_DATABASE:'officehub_isolated',DATA_DIR:directory});
 storage=new Storage();const state=await storage.init();
 // Seed the old blob to verify backward-compatible migration of counters/accounts.
 await storage.pool.query('INSERT INTO officehub_workspace_data (id,payload) VALUES (1,?)',[JSON.stringify({accounts:[{id:'owner',email:'a@test.invalid',role:'superadmin',status:'active',passwordHash:'test-hash'}],flowCounters:{}})]);
 await storage.close();storage=new Storage();const data=await storage.init();assert.equal(data.accounts[0].id,'owner');
 data.sessions=[{id:'session',userId:'owner',tokenHash:'hashed-only',until:Date.now()+60000}];
 data.audit=[{id:'audit',at:'2026-11-17T00:00:00.000Z',action:'test'}];
 data.runs=Array.from({length:610},(_,i)=>({id:'run-'+i,name:'run',trigger:'manual',startedAt:'2026-11-17T00:00:00.000Z',status:'success',success:true}));
 data.jobs=Array.from({length:1010},(_,i)=>({id:'job-'+i,flowId:'flow',idempotencyKey:'key-'+i,scheduledAt:'2026-11-17T00:00:00.000Z',createdAt:'2026-11-17T00:00:00.000Z',updatedAt:'2026-11-17T00:00:00.000Z',status:'success',payloadHash:'hash-'+i}));
 data.docs=[{id:'persist',title:'first',type:'模板',updatedAt:'2026-11-17T00:00:00.000Z'}];
 data.customerConnections=[{id:'customer-conn',name:'mock',secret:'encrypted-only',groups:[]}];data.customerPlans=[{id:'customer-plan',sender:'employee',trigger:'manual'}];data.customerRuns=[{id:'customer-run',status:'waiting',msgid:'mock-msgid'}];
 data.flows=[{id:'flow',name:'counter flow',trigger:'manual',channelId:'channel',format:'text',message:'test',enabled:true,createdAt:'2026-11-17T00:00:00.000Z',counter:{enabled:true,current:12}}];
 data.runs[0].counterAfter={enabled:true,current:14};data.runs[0].resolution='sent';data.runs[0].resolvedBy='owner';
 data.wecomArchiveRelations=[{id:'relation-test',corpId:'corp-test',userId:'alice',externalId:'wm-test',remarkEncrypted:'encrypted-test'}];data.wecomArchiveMessageIndex=[{id:'index-test',corpId:'corp-test',messageId:'msg-test',conversationId:'conv-test'}];data.wecomArchiveGroupMembers=[{id:'membership-test',corpId:'corp-test',roomId:'room-test',userId:'alice'}];data.wecomArchiveGroups=[{id:'group-test',corpId:'corp-test',roomId:'room-test'}];data.wecomArchiveNameHistory=[{id:'history-test',corpId:'corp-test',identityId:'alice',valueEncrypted:'encrypted-old'}];data.wecomArchiveIdentityTasks=[{id:'task-test',corpId:'corp-test',kind:'employee',targetId:'alice',status:'retry'}];
 data.details||={};data.details.wecomArchiveStorageMeasurements=[{version:2,measuredAt:'2026-12-09T10:00:00Z',messageCount:1,physicalFilesBytes:7890,logicalBytes:123,attachmentDiskBytes:456,byEmployee:[{id:'alice',name:'张三'}]}];
 data.details.wecomArchive={corpId:'isolated-corp',appSecretEncrypted:'encrypted-app-fixture',memberSecretEncrypted:'preserved-legacy-field',customerCredentialSource:'app'};data.details.wecomArchiveDepartments={corpId:'isolated-corp',items:[{id:'13',name:'测试部门'}]};data.details.wecomArchiveState={cursor:'999',identityCredentialRepair:{revision:6,status:'success'}};
 const accounting=await storage.archiveStorageInfo({includeDatabase:true});assert.equal(accounting.driver,'mysql');assert(accounting.tables.length>=6);assert(accounting.tables.every(x=>Number.isFinite(x.dataBytes)&&Number.isFinite(x.indexBytes)));assert(!JSON.stringify(accounting).includes('isolated-test-only'));
 await storage.save(data);
 second=new Storage();await assert.rejects(second.init(),/已有 OfficeHub/);await second.close();second=null;
 let changed=[];const original=storage.pool.getConnection.bind(storage.pool);
 storage.pool.getConnection=async()=>{const conn=await original(),query=conn.query.bind(conn);conn.query=(sql,args)=>{changed.push(sql);return query(sql,args);};const release=conn.release.bind(conn);conn.release=()=>{conn.query=query;conn.release=release;release();};return conn;};
 data.docs[0].title='updated';await storage.save(data);assert.equal(changed.filter(s=>/^INSERT|^DELETE/.test(s)).length,1);assert(!changed.some(s=>/^DELETE FROM \w+$/.test(s)));
 await storage.close();storage=new Storage();const loaded=await storage.init();
 assert.equal((await storage.readArchiveConfig('default')).appSecretEncrypted,'encrypted-app-fixture');assert.deepEqual(await storage.readArchiveConfig('missing-workspace'),{});assert.equal(loaded.details.wecomArchive.appSecretEncrypted,'encrypted-app-fixture');assert.equal(loaded.details.wecomArchive.memberSecretEncrypted,'preserved-legacy-field');assert.equal(loaded.details.wecomArchive.customerCredentialSource,'app');assert.equal(loaded.details.wecomArchiveDepartments.items[0].name,'测试部门');assert.equal(loaded.details.wecomArchiveState.cursor,'999');
 assert.equal(loaded.details.wecomArchiveStorageMeasurements[0].byEmployee[0].name,'张三');assert.equal(loaded.details.wecomArchiveStorageMeasurements[0].attachmentDiskBytes,456);assert.equal(loaded.details.wecomArchiveStorageMeasurements[0].physicalFilesBytes,7890);assert.equal(loaded.details.wecomArchiveStorageMeasurements[0].messageCount,1);
 assert.equal(loaded.runs.length,610);assert.equal(loaded.jobs.length,1010);assert.equal(loaded.docs[0].title,'updated');assert.equal(loaded.sessions[0].tokenHash,'hashed-only');assert.equal(loaded.jobs.find(j=>j.id==='job-1009').payloadHash,'hash-1009');
 assert.equal(loaded.flows[0].counter.current,12);assert.equal(loaded.runs.find(r=>r.id==='run-0').counterAfter.current,14);assert.equal(loaded.runs.find(r=>r.id==='run-0').resolvedBy,'owner');
 assert.equal(loaded.wecomArchiveRelations[0].remarkEncrypted,'encrypted-test');assert.equal(loaded.wecomArchiveMessageIndex[0].conversationId,'conv-test');assert.equal(loaded.wecomArchiveGroupMembers[0].userId,'alice');assert.equal(loaded.wecomArchiveGroups[0].corpId,'corp-test');assert.equal(loaded.wecomArchiveNameHistory[0].valueEncrypted,'encrypted-old');assert.equal(loaded.wecomArchiveIdentityTasks[0].status,'retry');console.log('PASS: real MySQL archive relation/index/group/history/task tables persist across restart.');
 assert.equal(loaded.customerConnections[0].secret,'encrypted-only');assert.equal(loaded.customerPlans[0].sender,'employee');assert.equal(loaded.customerRuns[0].msgid,'mock-msgid');
 // V7 additive SQL is repeatable, and restore uses the real transaction writer.
 const migration=['2026-12-10-archive-v7.sql','2026-12-10-archive-ops-v8.sql'].map(name=>fs.readFileSync(path.join(__dirname,'../deploy/migrations',name),'utf8')).join('\n');
 for(let run=0;run<2;run++)for(const statement of migration.split(/;\s*(?:\r?\n|$)/).filter(x=>x.replace(/--[^\n]*/g,'').trim()))await storage.pool.query(statement);
 const enc=value=>Buffer.from(value).toString('base64'),dec=value=>Buffer.from(value,'base64').toString();
 loaded.wecomArchiveMessages=[{id:'restore-msg',msgId:'restore-msg',seq:'1000',corpId:'isolated-corp',from:'alice',to:['wm-isolated'],sentAt:'2026-12-10T00:00:00.000Z',status:'ready',type:'text',conversationId:'legacy-restore',rawEncrypted:enc(JSON.stringify({from:'alice',tolist:['wm-isolated'],msgtype:'text',text:{content:'isolated restore'}}))}];
 loaded.wecomArchiveConversations=[{id:'legacy-restore',corpId:'isolated-corp',noteEncrypted:enc('original note')}];await storage.save(loaded);
 const identity=require('../backend/archive-identity').create({db:loaded,config:()=>loaded.details.wecomArchive,save:()=>storage.save(loaded),encrypt:enc,decrypt:dec,request:async()=>{},dataDir:directory,workspace:()=> 'default',memberAllowed:()=>true});
 const originalMessages=JSON.stringify(loaded.wecomArchiveMessages),built=await identity.rebuild(identity.preview().fingerprint,'owner');
 const recovery=identity.restorePreview(built.backup);await identity.restore(built.backup,recovery.fingerprint,'owner');
 const [restoredRows]=await storage.pool.query('SELECT payload FROM wecom_archive_conversations WHERE id=?',['legacy-restore']);assert.equal(restoredRows.length,1);assert.equal(dec((typeof restoredRows[0].payload==='string'?JSON.parse(restoredRows[0].payload):restoredRows[0].payload).noteEncrypted),'original note');
 const builtAgain=await identity.rebuild(identity.preview().fingerprint,'owner'),restoreAgain=identity.restorePreview(builtAgain.backup),memoryBefore=JSON.stringify(loaded.wecomArchiveConversations);
 const [sqlBefore]=await storage.pool.query('SELECT id,payload FROM wecom_archive_conversations ORDER BY id');
 await storage.pool.query("CREATE TRIGGER isolated_restore_fail BEFORE INSERT ON wecom_archive_audit_logs FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='isolated restore failure'");
 await assert.rejects(()=>identity.restore(builtAgain.backup,restoreAgain.fingerprint,'owner'),/isolated restore failure/);
 await storage.pool.query('DROP TRIGGER isolated_restore_fail');const [sqlAfter]=await storage.pool.query('SELECT id,payload FROM wecom_archive_conversations ORDER BY id');assert.deepEqual(sqlAfter,sqlBefore);assert.equal(JSON.stringify(loaded.wecomArchiveConversations),memoryBefore);assert.equal(JSON.stringify(loaded.wecomArchiveMessages),originalMessages);
 await storage.close();storage=new Storage();const recoveredState=await storage.init();assert.equal(recoveredState.wecomArchiveMessages.length,1);assert.equal(recoveredState.details.wecomArchiveState.cursor,'999');
 console.log('PASS: V7 SQL migration twice; actual MySQL index rebuild/restore; forced SQL trigger failure rolls back database and memory; original messages/cursor survive restart.');
 // V8 policies, daily capacity and explicit permissions use the original MySQL tables.
 const opsDb=recoveredState;opsDb.accounts.push({id:'ops-viewer',email:'ops-viewer@test.invalid',role:'viewer',status:'active'});
 opsDb.wecomArchiveMembers.push({id:'mysql-employee',corpId:'isolated-corp',nameEncrypted:enc('隔离MySQL员工'),departmentIds:['2']});
 const opsConfig=opsDb.details.wecomArchive;opsConfig.storageMode='local';opsConfig.identityAutoSync=false;
 let ops=require('../backend/wecom-archive').create({db:opsDb,save:()=>storage.save(opsDb),encrypt:enc,decrypt:dec,dataDir:directory,context:{getStore:()=> 'default'},storageInfo:options=>storage.archiveStorageInfo(options)});
 const opsCall=async(part,method='GET',payload={})=>{let result;await ops.route({method,headers:{host:'localhost'}},{},new URL('http://localhost/api/wecom-archive/'+part),opsDb.accounts.find(x=>x.id==='owner'),async()=>payload,(_r,_s,value)=>result=value);return result;};
 await ops.initialize();const grant={userId:'ops-viewer',view:true,stats:true,accessMode:'members',memberIds:['mysql-employee']},grantPlan=await opsCall('permissions/preview','POST',grant);await opsCall('permissions','PUT',{...grant,previewFingerprint:grantPlan.fingerprint});
 const retentionPlan=await opsCall('retention/preview','POST',{days:180});await opsCall('retention','PUT',{days:180,enabled:false,confirmToken:retentionPlan.confirmToken});await opsCall('storage-usage','POST');
 const oldAt=new Date(Date.now()-400*86400000).toISOString();opsDb.wecomArchiveMessages.push({id:'mysql-expired',msgId:'mysql-expired',seq:'1001',corpId:'isolated-corp',from:'mysql-employee',to:['wm-isolated'],sentAt:oldAt,conversationId:'mysql-old-conversation',status:'ready',type:'text',rawEncrypted:enc(JSON.stringify({from:'mysql-employee',tolist:['wm-isolated'],msgtime:Date.parse(oldAt),msgtype:'text',text:{content:'isolated expired'}}))});await storage.save(opsDb);
 const cleanupPlan=await opsCall('retention/preview','POST',{days:180});await opsCall('retention/run','POST',{...cleanupPlan,confirm:'CLEAN_EXPIRED'});assert(!opsDb.wecomArchiveMessages.some(x=>x.id==='mysql-expired'));ops.close();await storage.close();storage=new Storage();const opsRestart=await storage.init();
 assert.equal(opsRestart.details.wecomArchive.retentionDays,180);assert.equal(opsRestart.details.wecomArchive.retentionEnabled,false);assert.equal(opsRestart.wecomArchivePermissions.find(x=>x.userId==='ops-viewer').accessMode,'members');assert(opsRestart.details.wecomArchiveStorageDaily.length>0);assert.equal(opsRestart.details.wecomArchiveState.cursor,'999');assert(!opsRestart.wecomArchiveMessages.some(x=>x.id==='mysql-expired'));Object.assign(loaded,opsRestart);
 console.log('PASS: V8 real MySQL explicit grant preview/save, retention policy and actual expired deletion, daily capacity histories and cursor persist across restart.');
 loaded.accounts=[];loaded.sessions=[];await storage.save(loaded);await storage.close();storage=new Storage();const emptyAccounts=await storage.init();assert.equal(emptyAccounts.accounts.length,0,'legacy blob must not resurrect deleted accounts');
 console.log('PASS: real MySQL migration, 610 runs/1010 jobs retained, one-row writes, entity persistence, restart, exclusive instance lock, no legacy resurrection.');
 await storage.close();storage=null;
 // First deployment JSON import: real transaction, key check, restart, and non-empty protection.
 const savedEnv={...process.env};
 const autoDir=path.join(directory,'auto-source');fs.mkdirSync(autoDir);
 const crypto=require('node:crypto'),rawKey=crypto.randomBytes(48),key=crypto.createHash('sha256').update(rawKey).digest();
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const ciphertext=Buffer.concat([cipher.update('mock-webhook-no-network'),cipher.final()]);
 const fixture=defaults();fixture.channels=[{id:'auto-bot',name:'mock',secret:Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString('base64')}];
 fixture.accounts=[{id:'auto-owner',email:'auto@test.invalid',role:'superadmin',status:'active',passwordHash:'fixture-only'}];
 fixture.flows=[{id:'auto-flow',name:'auto',trigger:'manual',channelId:'auto-bot',message:'{{数字}}',enabled:true,counter:{enabled:true,current:19}}];
 fs.writeFileSync(path.join(autoDir,'officehub.json'),JSON.stringify(fixture));
 fs.writeFileSync(path.join(autoDir,'.encryption-key'),crypto.randomBytes(48));
 await root.query('CREATE DATABASE officehub_auto CHARACTER SET utf8mb4');
 await root.query("GRANT ALL ON officehub_auto.* TO 'officehub_test'@'127.0.0.1'");
 Object.assign(process.env,{MYSQL_DATABASE:'officehub_auto',DATA_DIR:autoDir,OFFICEHUB_AUTO_MIGRATE_JSON:'true'});
 storage=new Storage();await assert.rejects(storage.init(),/encryption-key/);await storage.close();
 fs.writeFileSync(path.join(autoDir,'.encryption-key'),rawKey);
 storage=new Storage();const imported=await storage.init();assert.equal(imported.accounts.length,1);assert.equal(imported.channels[0].secret,fixture.channels[0].secret);assert.equal(imported.flows[0].counter.current,19);
 await storage.save(imported);await storage.close();
 fs.writeFileSync(path.join(autoDir,'officehub.json'),'{broken-json-after-success');
 storage=new Storage();const again=await storage.init();assert.equal(again.flows.length,1);await storage.close();
 fs.writeFileSync(path.join(autoDir,'officehub.json'),JSON.stringify(fixture));
 process.env.MYSQL_DATABASE='officehub_isolated';storage=new Storage();await assert.rejects(storage.init(),/已有业务数据/);await storage.close();storage=null;
 for(const k of Object.keys(process.env))if(!(k in savedEnv))delete process.env[k];Object.assign(process.env,savedEnv);
 console.log('PASS: automatic JSON import, wrong-key rejection before commit, preserved credentials/counter/accounts, one-time marker and non-empty protection.');
 if(process.argv[3]){
  const release=path.resolve(process.argv[3]);
  await root.query('CREATE DATABASE officehub_release CHARACTER SET utf8mb4');
  await root.query("GRANT ALL ON officehub_release.* TO 'officehub_test'@'127.0.0.1'");
  Object.assign(process.env,{MYSQL_DATABASE:'officehub_release',DATA_DIR:path.join(release,'data')});
  await command(process.execPath,[path.join(release,'scripts','migrate-check.cjs')]);
  await command(process.execPath,[path.join(release,'scripts','migrate-check.cjs')]);
  Object.assign(process.env,savedEnv);
  console.log('PASS: actual release snapshot imported and manifest verified twice in isolated MySQL, without scheduler or external sends.');
 }
 const appPort=await freePort(),appBase='http://127.0.0.1:'+appPort;
 app=spawn(process.execPath,['../backend/server.js'],{cwd:__dirname,env:{...process.env,PORT:String(appPort),HOST:'127.0.0.1',NODE_ENV:'test'},windowsHide:true,stdio:'ignore'});
 async function healthy(){try{return (await fetch(appBase+'/api/health',{signal:AbortSignal.timeout(1000)})).ok;}catch{return false;}}
 for(let i=0;i<100&&!await healthy();i++)await sleep(100);assert(await healthy());
 const registered=await fetch(appBase+'/api/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'recover@test.invalid',password:'123456'})});assert(registered.ok);const cookie=registered.headers.get('set-cookie').split(';')[0];
 const [connections]=await root.query('SHOW PROCESSLIST');
 for(const c of connections.filter(c=>c.User==='officehub_test'))await root.query('KILL CONNECTION '+Number(c.Id));
 await root.query("UPDATE officehub_isolated.officehub_docs SET title='reloaded-from-database' WHERE id='persist'");
 await sleep(200);assert(!await healthy(),'disconnect must pause readiness');
 for(let i=0;i<200&&!await healthy();i++)await sleep(100);assert(await healthy(),'automatic recovery');
 const recovered=await (await fetch(appBase+'/api/state',{headers:{cookie}})).json();assert.equal(recovered.docs[0].title,'reloaded-from-database');assert.equal(app.exitCode,null);
 console.log('PASS: real MySQL connection loss, automatic lock reacquisition, persisted state reload, session retention without restarting app.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(app){const done=new Promise(r=>app.once('exit',r));app.kill();await done;}if(second)await second.close();if(storage)await storage.close();if(root)await root.end();if(child){const done=new Promise(r=>child.once('exit',r));child.kill();await done;}});
// OfficeHub tests.
