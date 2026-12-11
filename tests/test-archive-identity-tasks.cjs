const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{Readable}=require('node:stream'),{AsyncLocalStorage}=require('node:async_hooks');
const {create}=require('../backend/archive-identity'),{create:createArchive}=require('../backend/wecom-archive'),{defaults}=require('../backend/storage');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-identity-tasks-')),originalFetch=global.fetch;
 const db={...defaults(),details:{wecomArchive:{corpId:'corp',appSecretEncrypted:'directory'}}},config=()=>db.details.wecomArchive;
 let requests=0,denied=true;
 const identity=create({db,config,save:async()=>{},encrypt:x=>x,decrypt:x=>x,request:async()=>{requests++;if(denied)throw Error('48002 /cgi-bin/user/get permission denied');return {userid:'alice',name:'官方测试字段姓名',department:[]};},dataDir:dir,workspace:()=> 'default',memberAllowed:()=>true});
 let service;
 try{
  identity.queue('employee','alice');identity.queue('employee','alice');assert.equal(db.wecomArchiveIdentityTasks.length,1);
  for(let attempt=0;attempt<5;attempt++){db.wecomArchiveIdentityTasks[0].nextAt='2000-01-01';await identity.processQueue();}
  assert.equal(requests,5);assert.equal(db.wecomArchiveIdentityTasks[0].status,'exhausted');assert.match(db.wecomArchiveIdentityTasks[0].error,/48002/);
  denied=false;identity.queue('employee','alice',true);await identity.processQueue();assert.equal(identity.identity('alice').name,'官方测试字段姓名');assert.equal(db.wecomArchiveIdentityTasks[0].status,'done');
  const count=requests;identity.queue('employee','alice');await identity.processQueue();assert.equal(requests,count,'fresh cache avoids another request');
  identity.queue('employee','alice',true);await identity.processQueue();assert.equal(requests,count+1,'verified events bypass stale cache');
  // Simulate an indefinitely slow directory response. Message pulls and scheduler tick still finish.
  const root={...defaults(),details:{wecomArchive:{corpId:'corp',secretEncrypted:'archive',appSecretEncrypted:'directory',storageMode:'wecom',autoSync:true,intervalSeconds:30}}};
  let release,entered=false,pulls=0;const context=new AsyncLocalStorage();
  global.fetch=async input=>{const url=new URL(input);let data={errcode:0};if(url.pathname.endsWith('gettoken'))data.access_token='test-token';else if(url.pathname.endsWith('get_permit_user_list'))data.ids=['alice'];else if(url.pathname.endsWith('department/list')){entered=true;await new Promise(resolve=>release=resolve);data.department=[];}else if(url.pathname.endsWith('user/get'))Object.assign(data,{userid:url.searchParams.get('userid'),name:'官方姓名'});else if(url.pathname.endsWith('user/list'))data.userlist=[];else if(url.pathname.endsWith('get_follow_user_list'))data.follow_user=[];else if(url.pathname.endsWith('groupchat/list'))data.group_chat_list=[];else throw Error('unexpected');return {json:async()=>data};};
  service=createArchive({db:root,save:async()=>{},encrypt:x=>x,decrypt:x=>x,dataDir:path.join(dir,'background'),context,sdkCall:async op=>{if(op==='chat'){pulls++;return {errcode:0,chatdata:[]};}return {};}});
  await context.run('default',()=>Promise.race([service.tick(),new Promise((_,reject)=>setTimeout(()=>reject(Error('scheduler stalled on identity request')),1000).unref())]));assert.equal(pulls,1);assert(root.details.wecomArchiveState.lastSyncAt);
  for(let attempt=0;!entered&&attempt<100;attempt++)await new Promise(resolve=>setTimeout(resolve,10));assert(entered);assert(!root.details.wecomArchiveState.lastIdentitySyncAt);release();
  for(let attempt=0;!root.details.wecomArchiveState.lastIdentitySyncAt&&attempt<100;attempt++)await new Promise(resolve=>setTimeout(resolve,10));assert(root.details.wecomArchiveState.lastIdentitySyncAt);
  // Official encrypted callback updates only the matching owner's relation, retaining history.
  const key=crypto.randomBytes(32),token='callback-fixture';Object.assign(root.details.wecomArchive,{autoSync:false,tokenEncrypted:token,aesKeyEncrypted:key.toString('base64').replace(/=$/,'')});
  service.identities.upsert('wecomArchiveContacts','wm-client',{externalId:'wm-client',syncedAt:new Date().toISOString(),nameEncrypted:'保留的历史昵称'});
  service.identities.upsert('wecomArchiveRelations','rel-a',{externalId:'wm-client',userId:'alice',status:'active',remarkEncrypted:'保留的备注'});
  async function callback(event){const body=Buffer.from(event),length=Buffer.alloc(4);length.writeUInt32BE(body.length);let padded=Buffer.concat([crypto.randomBytes(16),length,body,Buffer.from('corp')]);const padding=32-padded.length%32;padded=Buffer.concat([padded,Buffer.alloc(padding,padding)]);const cipher=crypto.createCipheriv('aes-256-cbc',key,key.subarray(0,16));cipher.setAutoPadding(false);const encrypted=Buffer.concat([cipher.update(padded),cipher.final()]).toString('base64'),timestamp=String(Math.floor(Date.now()/1000)),nonce='fixture',signature=crypto.createHash('sha1').update([token,timestamp,nonce,encrypted].sort().join('')).digest('hex');const req=Readable.from(['<xml><Encrypt><![CDATA['+encrypted+']]></Encrypt></xml>']);req.method='POST';let response;await context.run('default',()=>service.callback(req,{writeHead(){},end(x){response=x;}},new URL('http://localhost/api/wecom-archive/callback/default?timestamp='+timestamp+'&nonce='+nonce+'&msg_signature='+signature)));assert.equal(response,'success');}
  await callback('<xml><Event><![CDATA[change_external_contact]]></Event><ChangeType>del_follow_user</ChangeType><ExternalUserID>wm-client</ExternalUserID><UserID>alice</UserID></xml>');
  assert.equal(root.wecomArchiveRelations[0].status,'deleted');assert.equal(root.wecomArchiveRelations[0].remarkEncrypted,'保留的备注');assert(root.wecomArchiveIdentityTasks.some(t=>t.targetId==='wm-client'&&t.status==='pending'));
  await callback('<xml><Event>change_external_chat</Event><ChatId>room-event</ChatId></xml>');assert(root.wecomArchiveIdentityTasks.some(t=>t.kind==='group'&&t.targetId==='room-event'));
  console.log('PASS: queue dedup/cache/retries/exhaustion; verified callback invalidation and deletion history; background daily identity sync never blocks message archive or scheduler');
 }finally{global.fetch=originalFetch;service?.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
