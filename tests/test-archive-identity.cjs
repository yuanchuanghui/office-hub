// Isolated official API fixtures. Never reads production credentials or messages.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {defaults,rowSets,SCHEMA,mysqlSave}=require('../backend/storage');
const {create}=require('../backend/wecom-archive');
const {create:identityCreate}=require('../backend/archive-identity');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-identity-')),originalFetch=global.fetch;
 const db={...defaults(),details:{wecomArchive:{corpId:'test-corp',secretEncrypted:'archive',appSecretEncrypted:'directory',customerSecretEncrypted:'customer'}}};
 const enc=x=>Buffer.from(x).toString('base64'),dec=x=>Buffer.from(x,'base64').toString();
 // Tests use encrypted fields like production, but token fields are decoded by the injected decryptor.
 const decrypt=x=>['archive','directory','customer'].includes(x)?x:dec(x);
 const calls=[];let denied=false,customerName='客户昵称',pages=0;
 global.fetch=async(input,options={})=>{
  const url=new URL(input),endpoint=url.pathname.replace('/cgi-bin/','');calls.push({endpoint,token:url.searchParams.get('access_token'),method:options.method,body:options.body});
  let data={errcode:0};
  if(endpoint==='gettoken')data.access_token=url.searchParams.get('corpsecret');
  else if(endpoint==='msgaudit/get_permit_user_list'){assert.equal(options.body,'{}');data.ids=['alice','bob','carol','dave'];}
  else if(endpoint==='department/list'){assert.equal(url.searchParams.get('access_token'),'directory');data.department=[{id:2,name:'客服部'}];}
  else if(endpoint==='user/get'){assert.equal(url.searchParams.get('access_token'),'directory');const who=url.searchParams.get('userid');data=denied?{errcode:48002,errmsg:'permission denied'}:{errcode:0,userid:who,name:{alice:'张员工',bob:'李员工'}[who]||'员工',alias:'别名-'+who,department:[2],status:1,avatar:'https://example.test/avatar.png'};}
  else if(endpoint==='externalcontact/get_follow_user_list'){assert.equal(url.searchParams.get('access_token'),'customer');data.follow_user=['alice','bob'];}
  else if(endpoint==='externalcontact/list')data.external_userid=['wm-customer'];
  else if(endpoint==='externalcontact/batch/get_by_user'){assert.equal(options.method,'POST');const body=JSON.parse(options.body);pages++;data.external_contact_list=[];data.next_cursor=body.cursor?'':'second';}
  else if(endpoint==='externalcontact/get'){assert.equal(url.searchParams.get('access_token'),'customer');data.external_contact={external_userid:url.searchParams.get('external_userid'),name:customerName,type:1,avatar:'https://example.test/customer.png'};data.follow_user=[{userid:'alice',remark:'张客服的备注',createtime:1700000000,tags:[{tag_name:'客户标签A'}]},{userid:'bob',remark:'李客服的备注',createtime:1700000010,tags:[{tag_name:'客户标签B'}]}];}
  else if(endpoint==='externalcontact/groupchat/list')data.group_chat_list=[{chat_id:'room-1'}];
  else if(endpoint==='externalcontact/groupchat/get')data.group_chat={name:'真实接口字段测试群',owner:'alice',member_list:[{userid:'alice'},{userid:'bob'}]};
  else throw Error('unexpected endpoint '+endpoint);
  return {json:async()=>data};
 };
 const service=create({db,save:async()=>{},encrypt:enc,decrypt,dataDir:dir,context:{getStore:()=> 'default'}}),admin={id:'owner',role:'superadmin'},limited={id:'limited',role:'admin'};
 async function call(part,method='GET',payload={},who=admin){let value;await service.route({method,headers:{host:'localhost'}},{},new URL('http://localhost/api/wecom-archive/'+part),who,async()=>payload,(_r,_s,d)=>value=d);return value;}
 function message(id,from,to,roomId='') {return {id,seq:String(db.wecomArchiveMessages.length+1),msgId:id,from,to,roomId,conversationId:'old-incorrect-merged',status:'ready',type:'text',sentAt:new Date(1730000000000+db.wecomArchiveMessages.length*1000).toISOString(),rawEncrypted:enc(JSON.stringify({msgid:id,from,tolist:to,roomid:roomId,msgtype:'text',action:'send',text:{content:'验收消息 '+id}})),summaryEncrypted:enc('验收消息 '+id)};}
 try {
  const permitted=await call('members/sync','POST');assert.equal(permitted.count,4);assert.equal(permitted.enriched,4);const members=await call('members');assert.equal(members.find(x=>x.id==='alice').name,'张员工');assert.deepEqual(members.find(x=>x.id==='alice').departmentNames,['客服部']);assert.equal(members.find(x=>x.id==='alice').alias,'别名-alice');
  let sync=await call('identity/sync/customers','POST');assert.equal(sync.status,'success');assert.equal(pages,4);assert.equal(db.wecomArchiveRelations.length,2);
  assert.equal(service.identities.identity('wm-customer','alice').name,'张客服的备注');assert.equal(service.identities.identity('wm-customer','bob').name,'李客服的备注');
  const inputs=[['a1','alice',['wm-customer']],['a2','wm-customer',['alice']],['b1','bob',['wm-customer']],['b2','wm-customer',['bob']],['i1','alice',['bob']],['i2','bob',['alice']],['g1','alice',['bob'],'room-1'],['g2','bob',['alice'],'room-1'],['unknown','unknown-employee',[]]];
  for(const args of inputs)db.wecomArchiveMessages.push(message(...args));
  db.wecomArchiveMessages[0].from='legacy-wrong-sender';db.wecomArchiveMessages[0].to=['legacy-wrong-recipient'];
  const before=JSON.stringify(db.wecomArchiveMessages),plan=await call('index/preview','POST');assert.equal(plan.conversations,5);assert.equal(plan.unresolved,1);
  await assert.rejects(()=>call('index/rebuild','POST',{fingerprint:'stale',confirm:'REBUILD'}),{statusCode:409});
  const rebuilt=await call('index/rebuild','POST',{fingerprint:plan.fingerprint,confirm:'REBUILD'});assert(rebuilt.backup.endsWith('.enc'));assert.equal(JSON.stringify(db.wecomArchiveMessages),before);
  let conv=await call('conversations');const a=conv.find(c=>c.kind==='customer'&&c.memberId==='alice'),b=conv.find(c=>c.kind==='customer'&&c.memberId==='bob');assert(a&&b);assert.notEqual(a.id,b.id);assert.equal(a.messageCount,2);assert.equal(b.messageCount,2);assert.equal(a.name,'张客服的备注');assert.equal(b.name,'李客服的备注');
  const direct=(await call('messages?conversation='+a.id)).items;assert.deepEqual(direct.map(m=>m.from),['alice','wm-customer']);assert.equal(direct[0].sender.name,'张员工');assert.equal(direct[1].sender.name,'张客服的备注');assert.equal(direct[0].action,'send');assert.equal(conv.find(c=>c.kind==='internal').messageCount,2);
  await call('identity/sync/groups','POST');const group=conv.find(c=>c.kind==='group');const groupMessages=(await call('messages?conversation='+group.id)).items;assert.equal(groupMessages[0].sender.name,'张员工');assert.equal(groupMessages[1].sender.name,'李员工');assert.equal((await call('conversations')).find(c=>c.kind==='group').name,'真实接口字段测试群');
  await call('permissions','PUT',{userId:'limited',view:true,export:true,download:true,memberIds:['alice']}).catch(()=>{});
  // Permission endpoint validates existing accounts.
  db.accounts=[admin,limited];await call('permissions','PUT',{userId:'limited',view:true,export:true,download:true,memberIds:['alice']});
  const restricted=await call('conversations','GET',{},limited);assert(!restricted.some(c=>c.id===b.id));assert.equal((await call('messages?conversation='+b.id,'GET',{},limited)).total,0);
  const detail=await call('contacts/wm-customer?member=alice','GET',{},limited);assert.equal(detail.relations.length,1);assert.equal(detail.relations[0].remark,'张客服的备注');assert(!JSON.stringify(detail).includes('李客服的备注'));assert.equal(detail.conversations.length,1);
  await assert.rejects(()=>call('contacts/wm-customer?member=bob','GET',{},limited),{statusCode:404});await assert.rejects(()=>call('identity/mapping','PATCH',{kind:'employee',id:'alice',name:'任意'},limited),{statusCode:403});
  assert.equal((await call('messages?q='+encodeURIComponent('李客服的备注'),'GET',{},limited)).total,0);assert.equal((await call('messages?tag='+encodeURIComponent('客户标签B'),'GET',{},limited)).total,0);
  assert.equal((await call('messages?q='+encodeURIComponent('张客服的备注')+'&department=2&type=text')).total,2);
  denied=true;await call('identity/sync/directory','POST');assert.equal((await call('members')).find(x=>x.id==='alice').name,'张员工');denied=false;
  // Old aggregated tags must not disclose another employee's tag through search.
  db.wecomArchiveContacts[0].tagsEncrypted=enc(JSON.stringify(['其他员工历史标签']));assert.equal((await call('messages?q='+encodeURIComponent('其他员工历史标签'),'GET',{},limited)).total,0);assert.equal((await call('messages?tag='+encodeURIComponent('其他员工历史标签'),'GET',{},limited)).total,0);
  customerName='更新的微信昵称';await call('identity/sync/customers','POST');assert(db.wecomArchiveNameHistory.some(x=>decrypt(x.valueEncrypted)==='客户昵称'));assert.equal(service.identities.identity('wm-customer','alice').name,'张客服的备注');
  await call('identity/mapping','PATCH',{kind:'employee',id:'unknown-employee',name:'人工核实姓名'});assert.equal(service.identities.identity('unknown-employee').name,'人工核实姓名');
  const scoped=service.identities.describe({from:'alice',to:['wm-customer'],corpId:'another-corp'});assert.notEqual(scoped.id,a.id);assert.equal(JSON.stringify(db.wecomArchiveMessages),before);
  await call('conversations/'+a.id,'PATCH',{note:'只属于张员工',favorite:true});const repeat=await call('index/preview','POST');await call('index/rebuild','POST',{fingerprint:repeat.fingerprint,confirm:'REBUILD'});const again=await call('conversations');assert.equal(again.find(c=>c.id===a.id).note,'只属于张员工');assert.equal(again.find(c=>c.id===b.id).note,'');
  const payloads=rowSets(db);for(const table of ['wecom_archive_relations','wecom_archive_message_index','wecom_archive_name_history','wecom_archive_groups','wecom_archive_identity_tasks'])assert(payloads.has(table));assert(SCHEMA.includes('CREATE TABLE IF NOT EXISTS wecom_archive_relations'));
  const rollbackDb=structuredClone(db),originalIndex=JSON.stringify(rollbackDb.wecomArchiveMessageIndex);const isolated=identityCreate({db:rollbackDb,config:()=>rollbackDb.details.wecomArchive,save:async()=>{throw Error('injected transaction failure');},encrypt:enc,decrypt,request:async()=>{},dataDir:dir,workspace:()=> 'rollback',memberAllowed:()=>true});await assert.rejects(()=>isolated.rebuild(isolated.preview().fingerprint),/transaction failure/);assert.equal(JSON.stringify(rollbackDb.wecomArchiveMessageIndex),originalIndex);assert.equal(JSON.stringify(rollbackDb.wecomArchiveMessages),before);
  // Existing MySQL writer must wrap new index/relations in the same transaction.
  let rolledBack=false;const conn={beginTransaction:async()=>{},query:async()=>{throw Error('SQL failure');},rollback:async()=>{rolledBack=true;},commit:async()=>{},release(){}};await assert.rejects(()=>mysqlSave({getConnection:async()=>conn},db,rowSets(defaults())),/SQL failure/);assert(rolledBack);
  console.log('PASS: official API payloads/token isolation; four permits; departments/aliases; paginated customers; owner-specific remarks; bidirectional/internal/group ownership; unchanged historical messages; encrypted backup; stale preview; failed transaction rollback; scoped search/customer details; history/manual identity; additive persistence');
 } finally {global.fetch=originalFetch;service.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
