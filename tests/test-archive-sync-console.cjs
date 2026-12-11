// Official response fixtures in an isolated directory; never reads real WeCom credentials.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {create}=require('../backend/wecom-archive'),{defaults}=require('../backend/storage');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'archive-sync-console-')),original=global.fetch;
 const seal=x=>Buffer.from(x).toString('base64'),open=x=>Buffer.from(x,'base64').toString();
 const db={...defaults(),details:{wecomArchive:{corpId:'fixture-corp',secretEncrypted:seal('archive'),appSecretEncrypted:seal('directory'),customerSecretEncrypted:seal('customer')}}};
 const endpoints=[];
 let deny=false,missing=false,releaseRequest,pause=false;
 global.fetch=async(input,options={})=>{const url=new URL(input),endpoint=url.pathname;endpoints.push(endpoint);let data={errcode:0};
  if(endpoint.endsWith('gettoken'))data.access_token='fixture-token';
  else if(endpoint.endsWith('get_permit_user_list')){assert.equal(options.method,'POST');assert.equal(options.body,'{}');data.ids=['alice'];}
  else if(endpoint.endsWith('department/list')){if(pause)await new Promise(resolve=>releaseRequest=resolve);data.department=[{id:2,name:'客服部'}];}
  else if(endpoint.endsWith('user/list'))data.userlist=[];
  else if(endpoint.endsWith('user/get')){const id=url.searchParams.get('userid');data=deny?{errcode:48002,errmsg:'permission denied'}:missing?{errcode:0,userid:id,department:[2]}:{errcode:0,userid:id,name:id==='alice'?'张员工':'李员工',department:[2]};}
  else if(endpoint.endsWith('get_follow_user_list'))data.follow_user=[];
  else if(endpoint.endsWith('externalcontact/list'))data.external_userid=[];
  else if(endpoint.endsWith('groupchat/list'))data.group_chat_list=[];
  else throw Error('unexpected endpoint '+endpoint);
  return {json:async()=>data};
 };
 const svc=create({db,save:async()=>{},encrypt:seal,decrypt:open,dataDir:root,context:{getStore:()=> 'default'}}),admin={id:'admin',role:'superadmin'},viewer={id:'viewer',role:'admin'};
 async function call(part,method='GET',payload={},account=admin){let result,status;await svc.route({method,headers:{host:'localhost'}},{},new URL('http://localhost/api/wecom-archive/'+part),account,async()=>payload,(_res,code,data)=>{status=code;result=data;});return {status,data:result};}
 async function finish(jobId){for(let i=0;i<300;i++){const {data}=await call('identity-sync-status?job='+jobId);if(data.status!=='running')return data;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('job timeout');}
 try{
  for(const id of ['alice','bob','opaque-hash'])db.wecomArchiveMembers.push({id,userId:id,corpId:'fixture-corp',enabled:false});
  const initial=(await call('members')).data;assert(initial.every(x=>x.authorizationStatus==='unknown'));assert(initial.every(x=>x.identityStatus==='unresolved'));assert(initial.every(x=>x.authorizationLabel.includes('尚未核实')));
  assert.equal((await call('capabilities')).data.protocol,5);assert.equal((await call('capabilities')).data.revision,'20261211-archive-sidebar-v12.1');
  pause=true;const started=await call('identity-sync','POST',{operation:'directory'});assert.equal(started.status,202);assert(started.data.jobId);
  for(let i=0;!releaseRequest&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,10));assert(releaseRequest);
  assert.equal((await call('identity-sync-status?job='+started.data.jobId)).data.status,'running','request completes while official response is blocked');
  const duplicate=await call('identity-sync','POST',{operation:'directory'});assert.equal(duplicate.data.jobId,started.data.jobId);await assert.rejects(()=>call('identity-sync','POST',{operation:'customers'}),{statusCode:409});
  const control=action=>call('identity-sync-control','POST',{jobId:started.data.jobId,action});
  await assert.rejects(()=>call('identity-sync-control','POST',{jobId:'different-job',action:'pause'}),{statusCode:409});
  await assert.rejects(()=>call('identity-sync-control','POST',{jobId:started.data.jobId,action:'pause'},viewer),{statusCode:403});
  assert.equal((await control('pause')).data.status,'pausing');
  pause=false;releaseRequest();
  for(let i=0;i<100&&(await call('identity-sync-status?job='+started.data.jobId)).data.status!=='paused';i++)await new Promise(r=>setTimeout(r,10));
  assert.equal((await call('identity-status')).data.activeJob.status,'paused');
  const count=endpoints.length;
  assert.equal((await call('identity-daily','PUT',{enabled:true,sections:['members']})).data.enabled,true);
  assert.deepEqual((await call('identity-daily')).data.sections,['members']);
  await assert.rejects(()=>call('identity-daily','PUT',{enabled:true,sections:[]}),{statusCode:400});
  await assert.rejects(()=>call('identity-daily','PUT',{enabled:true,sections:['unknown']}),{statusCode:400});
  await assert.rejects(()=>call('identity-daily','PUT',{enabled:true,sections:['groups']},viewer),{statusCode:403});
  await new Promise(r=>setTimeout(r,150));assert.equal(endpoints.length,count,'paused job issues no further API calls');
  await control('resume');assert.equal((await finish(started.data.jobId)).status,'success');
  assert.equal(endpoints.filter(p=>p.endsWith('/department/list')).length,1,'resume continues the same job');
  let members=(await call('members')).data;assert.equal(members.find(x=>x.id==='alice').identityLabel,'官方姓名已识别');assert.equal(members.find(x=>x.id==='alice').authorizationStatus,'unknown','name success does not imply archive rights');
  const permit=await call('identity-sync','POST',{operation:'members'});assert.equal((await finish(permit.data.jobId)).status,'success');members=(await call('members')).data;
  assert.equal(members.find(x=>x.id==='alice').authorizationStatus,'authorized');assert.equal(members.find(x=>x.id==='bob').authorizationStatus,'not_authorized');assert(members.find(x=>x.id==='bob').authorizationReason.includes('历史'));
  deny=true;const failed=await call('identity-sync','POST',{operation:'directory'});assert.equal((await finish(failed.data.jobId)).status,'partial');members=(await call('members')).data;
  const retained=members.find(x=>x.id==='alice');assert.equal(retained.name,'张员工');assert.equal(retained.identityError.code,48002);assert(retained.identityReason.includes('保留'));assert(retained.identityError.endpoint.includes('user/get'));assert(retained.identityError.location.includes('自建应用'));
  db.wecomArchiveMembers.push({id:'new-id',userId:'new-id',corpId:'fixture-corp'});deny=false;missing=true;
  const omitted=await call('identity-sync','POST',{operation:'directory'});const outcome=await finish(omitted.data.jobId);assert.equal(outcome.status,'partial');assert(outcome.results.directory.missingName>0);
  const unknown=(await call('members')).data.find(x=>x.id==='new-id');assert.equal(unknown.identityStatus,'missing_name');assert.equal(unknown.identityLabel,'接口未返回姓名');assert(!unknown.syncedAt);assert.match(unknown.identityReason,/未返回|没有返回/);
  await call('identity-mapping','PATCH',{kind:'employee',id:'new-id',name:'人工核实姓名'});const manual=(await call('members')).data.find(x=>x.id==='new-id');assert.equal(manual.identityStatus,'manual');assert.equal(manual.authorizationStatus,'not_authorized');
  missing=false;for(const operation of ['customers','groups','repair','all']){const task=await call('identity-sync','POST',{operation});assert.notEqual((await finish(task.data.jobId)).status,'running');}
  const preview=await call('index-preview','POST');await call('index-rebuild','POST',{fingerprint:preview.data.fingerprint,confirm:'REBUILD'});
  assert.equal((await call('identity/status')).status,200);assert.equal((await call('identity-status')).status,200);assert.equal((await call('index/preview/','POST')).status,200);
  await assert.rejects(()=>call('identity-sync'),{statusCode:405});await assert.rejects(()=>call('identity-sync','POST',{operation:'invalid'}),{statusCode:400});await assert.rejects(()=>call('identity-sync-status?job=absent'),{statusCode:404});
  db.wecomArchivePermissions.push({id:'viewer',userId:'viewer',view:true,memberIds:['alice']});await assert.rejects(()=>call('identity-sync','POST',{operation:'all'},viewer),{statusCode:403});await assert.rejects(()=>call('identity-sync-status?job='+permit.data.jobId,'GET',{},viewer),{statusCode:403});
  const restarted={id:'interrupted',operation:'directory',status:'running',corpId:'fixture-corp',at:new Date().toISOString()};db.wecomArchiveSyncLogs.push(restarted);assert.equal((await call('identity-sync-status?job=interrupted')).data.status,'interrupted');
  assert(!JSON.stringify((await call('identity-status')).data).includes('fixture-token'));
  // A daily permit-only task must not cascade into directory, customer, or repair.
  db.details.wecomArchive.storageMode='wecom';
  db.details.wecomArchiveState.identityCredentialRepair={revision:9,status:'success'};
  db.details.wecomArchiveState.lastIdentityAttemptAt='2000-01-01';
  endpoints.length=0;await svc.tick();
  for(let i=0;i<200&&!db.wecomArchiveSyncLogs.some(x=>x.operation==='daily'&&x.status==='success');i++)await new Promise(r=>setTimeout(r,10));
  const daily=db.wecomArchiveSyncLogs.find(x=>x.operation==='daily');
  assert.equal(daily.status,'success');assert.deepEqual(Object.keys(daily.results),['members']);
  assert.deepEqual(endpoints.filter(p=>!p.endsWith('/gettoken')),['/cgi-bin/msgaudit/get_permit_user_list']);
  console.log('PASS: all six real sync routes, background 202/progress/dedup, completed/partial/interrupted outcomes; protocol revision; explicit authorized/not-authorized/unverified identities; missing-name is failure; cached names and detailed permission errors retained; manual mapping never grants rights; aliases/index routes/access guards');
 }finally{global.fetch=original;svc.close();fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
