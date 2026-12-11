// Isolated archive fixtures; never connects to production WeCom or a business database.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {defaults}=require('../backend/storage'),{create}=require('../backend/wecom-archive');
(async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-overview-')),original=global.fetch;
 const seal=x=>Buffer.from(x).toString('base64'),open=x=>Buffer.from(x,'base64').toString();
 const db={...defaults(),accounts:[{id:'owner',role:'superadmin'},{id:'limited',role:'admin'}],details:{wecomArchive:{corpId:'corp',appSecretEncrypted:seal('directory'),secretEncrypted:seal('archive')}}};
 const fetched=[];global.fetch=async input=>{const url=new URL(input);let data={errcode:0};if(url.pathname.endsWith('gettoken'))data.access_token='token';else if(url.pathname.endsWith('department/list'))data.department=[{id:2,name:'客服部'}];else if(url.pathname.endsWith('user/get')){const id=url.searchParams.get('userid');fetched.push(id);data={errcode:0,userid:id,name:{alice:'张员工',bob:'李员工',carol:'王员工',dave:'接收员工'}[id],department:[2]};}else if(url.pathname.endsWith('get_permit_user_list'))data.ids=['alice'];else throw Error('Unexpected endpoint');return {json:async()=>data};};
 const archive=create({db,save:async()=>{},encrypt:seal,decrypt:open,dataDir:temp,context:{getStore:()=> 'default'}}),owner=db.accounts[0],limited=db.accounts[1];
 async function call(part,method='GET',input={},who=owner){let result;await archive.route({method,headers:{host:'localhost'}},{},new URL('http://localhost/api/wecom-archive/'+part),who,async()=>input,(_r,_c,value)=>result=value);return result;}
 function add(id,from,to,time,type='text',roomId=''){
  const sentAt=new Date(time).toISOString(),raw={msgid:id,from,tolist:to,msgtime:Date.parse(time),roomid:roomId,msgtype:type,action:'send',text:{content:'范围测试 '+id},...(type==='file'?{file:{filename:id+'.txt',sdkfileid:'not-for-frontend'}}:{})};
  const message={id,seq:String(db.wecomArchiveMessages.length+1),msgId:id,from,to,roomId,type,corpId:'corp',status:'ready',sentAt,rawEncrypted:seal(JSON.stringify(raw)),summaryEncrypted:seal(raw.text.content),mediaIds:[]};const descriptor=archive.identities.describe(message);message.conversationId=descriptor.id;db.wecomArchiveMessages.push(message);if(!db.wecomArchiveConversations.some(x=>x.id===descriptor.id))db.wecomArchiveConversations.push(descriptor);return message;
 }
 function attachment(id,message,filename=id+'.txt'){
  const directory=path.join(temp,'archive-media/default');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,id+'.enc'),seal('bytes'));
  message.mediaIds.push(id);db.wecomArchiveMedia.push({id,messageId:message.id,status:'ready',size:10,sha256:'fixture',sdkfileidEncrypted:seal('sensitive-file-id'),filename});
 }
 try{
  const day1=add('day1','alice',['wm-client'],'2026-12-01T00:00:00+08:00');attachment('f1',day1);
  const edge=add('edge','wm-client',['alice'],'2026-12-02T23:59:59.999+08:00','file');attachment('edge-a',edge);attachment('edge-b',edge);
  const other=add('other','bob',['wm-client'],'2026-12-02T12:00:00+08:00','file');attachment('other-file',other);
  const next=add('next','alice',['wm-client'],'2026-12-03T00:00:00+08:00','file');attachment('next-file',next);
  add('group-c','carol',['dave'],'2026-12-02T15:00:00+08:00','text','room');add('group-b','bob',['carol'],'2026-12-02T16:00:00+08:00','text','room');
  const originalMessages=JSON.stringify(db.wecomArchiveMessages);
  let employees=await call('members');assert.deepEqual(new Set(employees.map(x=>x.id)),new Set(['alice','bob','carol','dave']));assert(!employees.some(x=>x.id==='wm-client'));assert(employees.every(x=>!x.archiveAuthorized));assert(employees.find(x=>x.id==='dave').messageCount>0,'receiver-only employee is selectable before permit sync');
  const directory=await call('identity/sync/directory','POST');assert.equal(directory.status,'success');assert.deepEqual(new Set(fetched),new Set(['alice','bob','carol','dave']));employees=await call('members');assert.equal(employees.find(x=>x.id==='alice').name,'张员工');assert.deepEqual(employees.find(x=>x.id==='dave').departmentNames,['客服部']);
  const permits=await call('members/sync','POST');assert.equal(permits.count,1);assert.equal((await call('members')).filter(x=>x.enabled).length,1);assert((await call('members')).some(x=>x.id==='bob'&&x.name==='李员工'&&!x.enabled));
  assert.equal((await call('conversations?member=bob')).length,2,'customer and group conversations both selectable');const group=(await call('conversations')).find(x=>x.kind==='group');assert(group.participants.includes('bob')&&group.participants.includes('dave'),'all message participants appear in group selection');
  db.wecomArchivePermissions.push({id:'limited',userId:'limited',view:true,stats:true,memberIds:['alice']});assert.deepEqual((await call('members','GET',{},limited)).map(x=>x.id),['alice']);assert.equal((await call('files?member=bob','GET',{},limited)).total,0);
  const scoped='from=2026-12-02&to=2026-12-02&member=alice';const stats=await call('stats?'+scoped);assert.equal(stats.total,1);assert.equal(stats.mediaCount,2);assert.equal(stats.mediaBytes,20);assert.equal(stats.activeMembers,1);
  const files=await call('files?'+scoped);assert.deepEqual(files.items.map(x=>x.id).sort(),['edge-a','edge-b']);assert.equal(files.items[0].employee.name,'张员工');assert(!JSON.stringify(files).includes('sensitive-file-id'));assert(!JSON.stringify(files).includes('not-for-frontend'));
  assert.equal((await call('files?from=2026-12-01&to=2026-12-01')).total,1);assert.equal((await call('files?source=local')).total,0);assert.equal((await call('files?'+scoped+'&limit=1&offset=1')).items.length,1);
  for(const endpoint of ['stats?from=2026-02-30','files?from=2026-12-03&to=2026-12-01','messages?to=bad'])await assert.rejects(()=>call(endpoint),{statusCode:400});
  const selection={mode:'media',types:['file'],from:'2026-12-02',to:'2026-12-02',member:'alice',mediaIds:['edge-a']};const preview=await call('cleanup/preview','POST',selection);assert.equal(preview.media,1);assert.equal(preview.affectedMessages,1);assert(preview.fingerprint);
  await assert.rejects(()=>call('cleanup/preview','POST',selection,limited),{statusCode:403});
  await assert.rejects(()=>call('cleanup/apply','POST',{...selection,confirm:'DELETE',expectedMessages:0,expectedAffectedMessages:1,expectedMedia:1}),{statusCode:409});
  await assert.rejects(()=>call('cleanup/preview','POST',{...selection,mediaIds:['other-file']}),{statusCode:409});
  // Swapping files with the same count invalidates the preview; it cannot delete a different file.
  const apply={...selection,confirm:'DELETE',fingerprint:preview.fingerprint,expectedMessages:0,expectedAffectedMessages:1,expectedMedia:1};await assert.rejects(()=>call('cleanup/apply','POST',{...apply,mediaIds:['edge-b']}),{statusCode:409});
  await call('cleanup/apply','POST',apply);assert(!fs.existsSync(path.join(temp,'archive-media/default/edge-a.enc')));assert(fs.existsSync(path.join(temp,'archive-media/default/edge-b.enc')));assert(edge.mediaIds.includes('edge-b'));assert.equal(JSON.parse(open(edge.rawEncrypted)).file.sdkfileid,'not-for-frontend','other file payload is retained');assert.equal(db.wecomArchiveMessages.length,6);assert(db.wecomArchiveMedia.some(x=>x.id==='other-file'));assert(db.wecomArchiveMedia.some(x=>x.id==='next-file'));
  const audit=db.wecomArchiveAuditLogs.find(x=>x.action==='media.delete');assert.equal(audit.details.from,'2026-12-02');assert.equal(audit.details.member,'alice');assert.deepEqual(audit.details.selectedMedia,['edge-a']);
  const deleteMessages={mode:'messages',from:'2026-12-02',to:'2026-12-02',member:'alice'};const counts=await call('cleanup/preview','POST',deleteMessages);assert.equal(counts.messages,1);assert.equal(counts.media,1);await call('cleanup/apply','POST',{...deleteMessages,confirm:'DELETE',fingerprint:counts.fingerprint,expectedMessages:1,expectedAffectedMessages:0,expectedMedia:1});assert(!db.wecomArchiveMessages.some(x=>x.id==='edge'));assert(db.wecomArchiveMessages.some(x=>x.id==='next'));assert(db.wecomArchiveMessages.some(x=>x.id==='other'));assert(db.wecomArchiveMessages.some(x=>x.id==='day1'));
  // Local imports retain official tolist recipients and never list a known client as an employee.
  await call('local/import','POST',{format:'json',content:{messages:[{msgid:'local-a',from:'local-worker',tolist:['local-customer'],contactId:'local-customer',sentAt:'2026-12-02T11:00:00+08:00',text:{content:'本地记录'}},{msgid:'local-b',from:'local-customer',tolist:['local-worker'],contactId:'local-customer',sentAt:'2026-12-02T12:00:00+08:00',text:{content:'回复'}}],contacts:[{id:'local-customer',name:'导入客户'}]}});
  const localEmployees=(await call('members')).filter(x=>x.source==='local');assert.deepEqual(localEmployees.map(x=>x.id),['local-worker']);assert.equal(localEmployees[0].messageCount,2);assert.equal((await call('messages?member=local-worker&source=local')).total,2);
  assert.notEqual(originalMessages,JSON.stringify(db.wecomArchiveMessages),'only explicit accepted deletion changed original data');
  console.log('PASS: observed/receiver/group employee discovery and official names; permits separate from historical participation; local recipient preservation/customer exclusion; scoped stats/files; inclusive Shanghai dates; fingerprint-protected selected/range deletion; retained text/other files; grant enforcement and detailed audit');
 }finally{global.fetch=original;archive.close();fs.rmSync(temp,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
