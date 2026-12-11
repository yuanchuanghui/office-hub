const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {defaults}=require('../backend/storage'),{create}=require('../backend/wecom-archive');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'retention-crash-')),key=crypto.randomBytes(32);
 // Authenticated encryption reproduces the production backup/cursor boundary.
 const encrypt=text=>{const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv),body=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');};
 const decrypt=value=>{const bytes=Buffer.from(value,'base64'),cipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString();};
 const db={...defaults(),accounts:[{id:'owner',role:'superadmin'}],details:{wecomArchive:{corpId:'recovery-fixture'}}};let service;
 const construct=()=>create({db,save:async()=>{},encrypt,decrypt,dataDir:dir,context:{getStore:()=> 'default'}});
 const call=async(part,method='GET',payload={})=>{let result;await service.route({method,headers:{host:'localhost'}},{},new URL('http://localhost/api/wecom-archive/'+part),db.accounts[0],async()=>payload,(_r,_s,value)=>result=value);return result;};
 try{
  service=construct();await call('local/import','POST',{format:'json',content:[{msgid:'crash-message',from:'alice',to:['wm-fixture'],conversation:'crash-test',time:'2020-01-01T00:00:00Z',content:'isolated encrypted record',attachments:[{filename:'proof.txt',mime:'text/plain',data:Buffer.from('isolated attachment bytes').toString('base64')}]}]});
  const before=await call('messages'),attachment=(await call('files')).items[0],localPath=(await call('storage-summary')).locations.find(x=>x.id==='imported').location;
  service.close();const {DatabaseSync}=require('node:sqlite'),sqlite=new DatabaseSync(localPath),snapshot={messages:sqlite.prepare('SELECT * FROM messages').all(),media:sqlite.prepare('SELECT * FROM media').all()};sqlite.prepare('DELETE FROM messages').run();sqlite.prepare('DELETE FROM media').run();sqlite.close();
  const file=path.join(dir,'archive-retention-recovery',crypto.createHash('sha256').update(JSON.stringify(['default','recovery-fixture'])).digest('hex')+'.enc');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,encrypt(JSON.stringify({runId:'before-commit-crash',workspace:'default',corpId:'recovery-fixture',snapshot})));
  service=construct();await service.initialize();assert.equal((await call('messages')).total,before.total);assert(fs.existsSync(attachment.storage.path));assert(!fs.existsSync(file),'uncommitted cleanup restores SQLite before serving');
  service.close();const second=new DatabaseSync(localPath);second.prepare('DELETE FROM messages').run();second.prepare('DELETE FROM media').run();second.close();db.details.wecomArchiveState.lastRetentionRunId='committed-crash';db.details.wecomArchiveState.retentionPendingFiles=[{id:attachment.id,source:'local'}];fs.writeFileSync(file,encrypt(JSON.stringify({runId:'committed-crash',workspace:'default',corpId:'recovery-fixture',snapshot})));
  service=construct();await service.initialize();assert.equal((await call('messages')).total,0);assert(!fs.existsSync(attachment.storage.path),'committed cleanup completes pending file deletion');assert(!fs.existsSync(file));
  const audit=await call('audit');assert(audit.some(x=>x.action==='message.list'));const auditFile=path.join(dir,'archive-read-audit',fs.readdirSync(path.join(dir,'archive-read-audit'))[0]);assert(!fs.readFileSync(auditFile,'utf8').includes('message.list'),'read audit encrypted at rest');
  console.log('PASS: restart recovery restores uncommitted SQLite cleanup; committed cleanup resumes file deletion; encrypted recovery intent and read audit survive restart');
 }finally{service?.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
})().catch(error=>{console.error(error);process.exitCode=1;});
