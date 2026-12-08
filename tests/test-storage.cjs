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
 await storage.save(data);
 second=new Storage();await assert.rejects(second.init(),/已有 OfficeHub/);await second.close();second=null;
 let changed=[];const original=storage.pool.getConnection.bind(storage.pool);
 storage.pool.getConnection=async()=>{const conn=await original(),query=conn.query.bind(conn);conn.query=(sql,args)=>{changed.push(sql);return query(sql,args);};const release=conn.release.bind(conn);conn.release=()=>{conn.query=query;conn.release=release;release();};return conn;};
 data.docs[0].title='updated';await storage.save(data);assert.equal(changed.filter(s=>/^INSERT|^DELETE/.test(s)).length,1);assert(!changed.some(s=>/^DELETE FROM \w+$/.test(s)));
 await storage.close();storage=new Storage();const loaded=await storage.init();
 assert.equal(loaded.runs.length,610);assert.equal(loaded.jobs.length,1010);assert.equal(loaded.docs[0].title,'updated');assert.equal(loaded.sessions[0].tokenHash,'hashed-only');assert.equal(loaded.jobs.find(j=>j.id==='job-1009').payloadHash,'hash-1009');
 assert.equal(loaded.flows[0].counter.current,12);assert.equal(loaded.runs.find(r=>r.id==='run-0').counterAfter.current,14);assert.equal(loaded.runs.find(r=>r.id==='run-0').resolvedBy,'owner');
 assert.equal(loaded.customerConnections[0].secret,'encrypted-only');assert.equal(loaded.customerPlans[0].sender,'employee');assert.equal(loaded.customerRuns[0].msgid,'mock-msgid');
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
