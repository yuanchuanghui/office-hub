// Isolated data and official response shapes only. Never imports production identities.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {defaults}=require('../backend/storage');
const {create}=require('../backend/wecom-archive');
const {create:identityCreate}=require('../backend/archive-identity');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-recovery-')),db={...defaults(),details:{wecomArchive:{corpId:'corp'}}};
 const encrypt=x=>Buffer.from(x).toString('base64'),decrypt=x=>Buffer.from(x,'base64').toString();
 const admin={id:'admin',role:'superadmin'},limited={id:'limited',role:'admin'};let disk,saveFailure=false,holdSave=null;
 const save=async()=>{if(saveFailure)throw Error('transaction rejected');if(holdSave)await holdSave;disk=JSON.stringify(db);};
 const service=create({db,save,encrypt,decrypt,dataDir:dir,context:{getStore:()=> 'default'}});
 async function call(part,method='GET',payload={},account=admin){let result;await service.route({method,headers:{host:'localhost'}},{},new URL('http://localhost/api/wecom-archive/'+part),account,async()=>payload,(_r,_s,data)=>result=data);return result;}
 function message(id,from,to,time){return {id,msgId:id,seq:String(db.wecomArchiveMessages.length+1),corpId:'corp',from,to,sentAt:time,conversationId:'legacy',type:'text',status:'ready',summaryEncrypted:encrypt('isolated '+id),rawEncrypted:encrypt(JSON.stringify({msgid:id,from,tolist:to,msgtime:Date.parse(time),msgtype:'text',text:{content:'isolated '+id}}))};}
 try{
  db.wecomArchiveMessages.push(message('1','alice',['wm-x'],'2026-12-01T00:00:00Z'),message('2','wm-x',['alice'],'2026-12-02T00:00:00Z'),message('3','bob',['wm-x'],'2026-12-09T00:00:00Z'));
  db.wecomArchiveConversations.push({id:'legacy',corpId:'corp',noteEncrypted:encrypt('legacy annotation')});
  const rawBefore=JSON.stringify(db.wecomArchiveMessages),first=await call('index-preview','POST');
  db.wecomArchiveConversations[0].noteEncrypted=encrypt('new annotation');await assert.rejects(()=>call('index-rebuild','POST',{fingerprint:first.fingerprint,confirm:'REBUILD'}),{statusCode:409});
  const plan=await call('index-preview','POST'),rebuilt=await call('index-rebuild','POST',{fingerprint:plan.fingerprint,confirm:'REBUILD'});
  assert.equal(db.wecomArchiveConversations.length,2);assert.equal(JSON.stringify(db.wecomArchiveMessages),rawBefore);
  assert((await call('index/backups')).some(x=>x.backup===rebuilt.backup));
  await assert.rejects(()=>call('index/backups','GET',{},limited),{statusCode:403});
  await assert.rejects(()=>call('index/restore-preview','POST',{backup:'../private.enc'}),{statusCode:400});
  const pre=await call('index/restore-preview','POST',{backup:rebuilt.backup});
  const beforeFailed=JSON.stringify(db.wecomArchiveConversations),diskBefore=disk;saveFailure=true;
  await assert.rejects(()=>call('index/restore','POST',{...pre,confirm:'RESTORE'}),/transaction rejected/);saveFailure=false;
  assert.equal(JSON.stringify(db.wecomArchiveConversations),beforeFailed);assert.equal(disk,diskBefore);
  const restored=await call('index/restore','POST',{...pre,confirm:'RESTORE'});assert(restored.undoBackup);
  assert.equal(db.wecomArchiveConversations.length,1);assert.equal(decrypt(db.wecomArchiveConversations[0].noteEncrypted),'new annotation');
  assert.equal(JSON.stringify(db.wecomArchiveMessages),rawBefore);assert(db.wecomArchiveAuditLogs.some(x=>x.action==='index.restore'));
  const reverse=await call('index/restore-preview','POST',{backup:restored.undoBackup});await call('index/restore','POST',{...reverse,confirm:'RESTORE'});assert.equal(db.wecomArchiveConversations.length,2);
  // No legacy identity endpoint or annotation can change a pending index transaction.
  const locked=await call('index/restore-preview','POST',{backup:rebuilt.backup});let release;holdSave=new Promise(resolve=>release=resolve);
  const pendingRestore=call('index/restore','POST',{...locked,confirm:'RESTORE'});await new Promise(resolve=>setImmediate(resolve));
  for(const endpoint of ['members/sync','contacts/sync','retry','identity-sync'])await assert.rejects(()=>call(endpoint,'POST',{operation:'all'}),{statusCode:409});
  await assert.rejects(()=>call('conversations/legacy','PATCH',{note:'racing annotation'}),{statusCode:409});
  release();holdSave=null;await pendingRestore;
  // Identity synchronization after rebuild must survive an index restore.
  service.identities.upsert('wecomArchiveMembers','alice',{nameEncrypted:encrypt('最新官方员工姓名'),enabled:true});
  const repeat=await call('index/restore-preview','POST',{backup:rebuilt.backup});await call('index/restore','POST',{...repeat,confirm:'RESTORE'});assert.equal(service.identities.identity('alice').name,'最新官方员工姓名');
  const again=await call('index-preview','POST');await call('index-rebuild','POST',{fingerprint:again.fingerprint,confirm:'REBUILD'});
  db.wecomArchivePermissions.push({userId:'limited',view:true,memberIds:['alice']});
  service.identities.upsert('wecomArchiveContacts','wm-x',{externalId:'wm-x',memberIds:['alice','bob'],lastSeenAt:'2026-12-09T00:00:00Z'});
  const detail=await call('contacts/wm-x?member=alice','GET',{},limited);assert.equal(detail.lastSeenAt,'2026-12-02T00:00:00.000Z');assert.equal(detail.conversations.length,1);
  db.wecomArchivePermissions[0].config=true;await assert.rejects(()=>call('identity/mapping','PATCH',{kind:'employee',id:'bob',name:'unauthorized mapping'},limited),{statusCode:403});
  db.wecomArchiveMessages.push(message('4','alice',['wm-y'],'2026-12-10T00:00:00Z'));await assert.rejects(()=>call('index/restore-preview','POST',{backup:rebuilt.backup}),{statusCode:409});db.wecomArchiveMessages.pop();
  // A real customer profile with no name is an unresolved task, never a successful repair.
  let profileName='',listDenied=true,detailDenied=false;
  const identity=identityCreate({db,config:()=>db.details.wecomArchive,save,encrypt,decrypt,dataDir:dir,workspace:()=> 'identity-fixture',memberAllowed:()=>true,request:async(endpoint)=>{
   if(endpoint==='externalcontact/get') {if(detailDenied)throw Object.assign(Error('detail permission denied'),{errcode:48002});return {external_contact:{external_userid:'wm-x',name:profileName},follow_user:[]};}
   if(endpoint==='externalcontact/get_follow_user_list')return {follow_user:['alice']};
   if(endpoint==='externalcontact/list'){if(listDenied)throw Error('list permission denied');return {external_userid:['wm-x']};}
   if(endpoint==='externalcontact/batch/get_by_user')return {external_contact_list:[{external_contact:{external_userid:'wm-x',name:'批量官方昵称'},follow_info:{userid:'alice',remark:'当前客服备注'}}]};
   if(endpoint==='externalcontact/groupchat/list')return {group_chat_list:[{chat_id:'group'}]};
   if(endpoint==='externalcontact/groupchat/get')return {group_chat:{name:'官方群名',member_list:[{userid:'opaque-external',type:2,name:'官方群成员名'}]}};
   throw Error('unexpected '+endpoint);
  }});
  identity.queue('customer','wm-x',true);await identity.processQueue();const task=db.wecomArchiveIdentityTasks.find(x=>x.targetId==='wm-x');assert.equal(task.status,'retry');assert.match(task.error,/昵称/);
  profileName='正式昵称';task.nextAt='2000-01-01';await identity.processQueue();assert.equal(task.status,'done');
  db.details.wecomArchive.customerSecretEncrypted='configured';detailDenied=true;const partial=await identity.customers();assert(partial.failed);assert.equal(identity.identity('wm-x','alice').name,'当前客服备注');assert.equal(identity.identity('wm-x').nickname,'批量官方昵称');assert(partial.errors.some(x=>x.includes('list permission')));
  await identity.groups();assert.equal(identity.identity('opaque-external',null,'group').kind,'customer');assert.equal(identity.identity('opaque-external',null,'group').name,'官方群成员名');assert(db.wecomArchiveIdentityTasks.some(x=>x.kind==='customer'&&x.targetId==='opaque-external'));
  const config=await call('config');for(const key of ['corp','archive-credential-config','app-credential-config','directory','customer','permit-sync','employee-names','customer-names','group-names','sdk','chat','decrypt','automatic-sync'])assert(config.checks.some(x=>x.key===key));
  console.log('PASS: fingerprint detects annotation races; encrypted index backup/list/preview/restore/undo; failed save rolls back; message changes refuse restore; identity cache preserved; authorization-scoped last communication; blank customer names retry; independent batch fallback; group sender identity; persistent configuration check coverage');
 }finally{service.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
