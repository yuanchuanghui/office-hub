const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-operations-')),sleep=ms=>new Promise(r=>setTimeout(r,ms));
let child,port,base,ownerCookie,logs='';
async function freePort(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function boot(){
 child=spawn(process.execPath,['--require','./test-operations-transport.cjs','../backend/server.js'],{cwd:__dirname,env:{...process.env,DATA_DIR:dir,DB_DRIVER:'json',HOST:'127.0.0.1',PORT:String(port),NODE_ENV:'test',OFFICEHUB_RATE_LIMIT:'1000'},windowsHide:true,stdio:'pipe'});
 child.stdout.on('data',b=>logs+=b);child.stderr.on('data',b=>logs+=b);
 for(let i=0;i<100;i++){try{const r=await fetch(base+'/health',{signal:AbortSignal.timeout(700)});if(r.ok)return;}catch{}if(child.exitCode!==null)throw Error('startup '+logs.slice(-1000));await sleep(80);}throw Error('startup timeout');
}
async function stop(){if(!child||child.exitCode!==null)return;const done=new Promise(r=>child.once('exit',r));child.kill('SIGKILL');await done;}
async function call(url,method='GET',body,cookie=ownerCookie,headers={}){
 const r=await fetch(base+url,{method,headers:{...(cookie?{cookie}:{}),'content-type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],setCookie:r.headers.get('set-cookie')};
}
async function ok(url,method='GET',body,cookie=ownerCookie,headers={}){const r=await call(url,method,body,cookie,headers);assert(r.status>=200&&r.status<300,JSON.stringify(r));return r.data;}
function outgoing(){try{return fs.readFileSync(path.join(dir,'outgoing-test-only.log'),'utf8').trim().split('\n');}catch{return [];}}
async function waitFor(test){for(let i=0;i<150;i++){if(await test())return;await sleep(100);}throw Error('condition timeout');}
(async()=>{
 port=await freePort();base='http://127.0.0.1:'+port+'/api';await boot();
 const owner=await call('/auth/register','POST',{email:'owner@test.invalid',password:'123456'},null);assert.equal(owner.status,200);ownerCookie=owner.cookie;
 const persisted=JSON.parse(fs.readFileSync(path.join(dir,'officehub.json')));
 assert.match(owner.setCookie,/Max-Age=2592000(?:;|$)/);
 assert.match(owner.setCookie,/HttpOnly/);assert.match(owner.setCookie,/SameSite=Strict/);
 assert.equal(persisted.sessions[0].until-Date.parse(persisted.sessions[0].createdAt),30*24*60*60*1000);
 assert(persisted.sessions[0].tokenHash);assert(!JSON.stringify(persisted).includes(ownerCookie.split('=')[1]));
 await stop();await boot();assert.equal((await ok('/auth/me')).user.id,owner.data.user.id,'session survives restart');
 const other=await call('/auth/login','POST',{email:'owner@test.invalid',password:'123456'},null);
 const sessions=await ok('/auth/sessions');assert.equal(sessions.length,2);assert(!sessions.some(s=>s.tokenHash));
 await ok('/auth/sessions/'+sessions.find(s=>!s.current).id,'DELETE');
 assert.equal((await call('/state','GET',undefined,other.cookie)).status,401);
 await ok('/auth/register','POST',{email:'member@test.invalid',password:'123456'},null);
 let member=(await ok('/users')).find(u=>u.email==='member@test.invalid');
 await ok('/users/'+member.id,'PUT',{role:'editor',status:'active'});
 const login=await call('/auth/login','POST',{email:member.email,password:'123456'},null);
 await ok('/users/'+member.id,'PUT',{role:'viewer',status:'active'});
 assert.equal((await call('/state','GET',undefined,login.cookie)).status,401);
 assert.equal((await call('/users/'+owner.data.user.id+'/reset-password','POST',{adminPassword:'123456',password:'654321'})).status,403);
 await ok('/users/'+member.id+'/reset-password','POST',{adminPassword:'123456',password:'654321'});
 const temporary=await call('/auth/login','POST',{email:member.email,password:'654321'},null);
 assert(temporary.data.user.mustChangePassword);assert.equal((await call('/state','GET',undefined,temporary.cookie)).status,403);
 await ok('/auth/password','POST',{oldPassword:'654321',password:'newpass6'},temporary.cookie);
 assert.equal((await call('/state','GET',undefined,temporary.cookie)).status,401);
 const updated=await call('/auth/login','POST',{email:member.email,password:'newpass6'},null);
 assert(!updated.data.user.mustChangePassword);assert.equal((await call('/recovery','GET',undefined,updated.cookie)).status,200);
 assert.equal((await call('/recovery','GET',undefined,updated.cookie,{'x-officehub-workspace':'default'})).status,403);
 const audit=await ok('/audit');assert(audit.items.some(a=>a.action==='password.reset'));assert(!JSON.stringify(audit).includes('654321'));
 console.log('PASS: hashed persistent sessions, device revoke, permission revoke, reset and forced password change, role isolation and audit.');
 const webhook='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=isolated-test';
 const ticket=await ok('/channels/test','POST',{webhook});const channel=await ok('/channels','POST',{webhook,name:'mock',ticket:ticket.ticket});
 let flow=await ok('/flows','POST',{name:'recovery',trigger:'schedule',times:['23:59'],frequency:'daily',channelId:channel.id,message:'TIMEOUT {{数字}}',format:'text',counter:{enabled:true,start:10,step:2,direction:'up'}});
 let run=await ok('/flows/'+flow.id+'/run','POST',{});
 assert.equal(run.status,'unknown');assert.equal((await ok('/state')).flows[0].counter.current,10);
 assert.equal((await call('/flows/'+flow.id+'/run','POST',{})).status,409);
 assert.equal((await call('/flows/'+flow.id,'PUT',{...flow,message:'changed'})).status,409);
 await ok('/recovery/'+run.id+'/resolve','POST',{outcome:'sent'});
 assert.equal((await ok('/state')).flows[0].counter.current,12);
 assert.equal((await call('/recovery/'+run.id+'/resolve','POST',{outcome:'sent'})).status,409);
 flow=(await ok('/state')).flows[0];flow=await ok('/flows/'+flow.id,'PUT',{...flow,message:'HANG {{数字}}'});
 const hanging=call('/flows/'+flow.id+'/run','POST',{}).catch(()=>null);
 await waitFor(()=>outgoing().some(s=>s.includes('HANG')));
 await stop();await hanging;await boot();
 const recovery=await ok('/recovery');run=recovery.unknown.find(r=>r.flowId===flow.id);assert(run,'fresh running record recovered immediately');
 await ok('/recovery/'+run.id+'/resolve','POST',{outcome:'not-sent'});assert.equal((await ok('/state')).flows[0].counter.current,12);
 flow=(await ok('/state')).flows[0];flow=await ok('/flows/'+flow.id,'PUT',{...flow,message:'SAVEFAIL {{数字}}'});
 const failedWrite=await call('/flows/'+flow.id+'/run','POST',{});assert.equal(failedWrite.status,503);
 assert.equal((await call('/health','GET',undefined,null)).status,503);
 const before=outgoing().length;assert.equal((await call('/flows/'+flow.id+'/run','POST',{})).status,503);assert.equal(outgoing().length,before);
 await stop();fs.unlinkSync(path.join(dir,'inject-write-failure'));await boot();
 run=(await ok('/recovery')).unknown.find(r=>r.flowId===flow.id);assert(run);
 await ok('/recovery/'+run.id+'/resolve','POST',{outcome:'sent'});assert.equal((await ok('/state')).flows[0].counter.current,14);
 console.log('PASS: timeout ambiguity, no blind resend, fresh crash recovery, counter exactly once, post-send persistence fault pauses service.');
 flow=(await ok('/state')).flows[0];await ok('/flows/'+flow.id,'PUT',{...flow,message:'SCHEDULE {{数字}}'});
 await stop();
 const file=path.join(dir,'officehub.json'),data=JSON.parse(fs.readFileSync(file));data.flows.find(f=>f.id===flow.id).nextRunAt=new Date(Date.now()-2*86400000).toISOString();fs.writeFileSync(file,JSON.stringify(data));
 await boot();await waitFor(()=>outgoing().some(s=>s.includes('SCHEDULE')));
 await waitFor(async()=>{const state=await ok('/state');return state.flows[0].counter.current===16;});
 assert.equal(outgoing().filter(s=>s.includes('SCHEDULE')).length,1);
 await stop();await boot();await sleep(5500);assert.equal(outgoing().filter(s=>s.includes('SCHEDULE')).length,1);
 await stop();
 const interrupted=JSON.parse(fs.readFileSync(file)),stamp=new Date().toISOString();
 interrupted.runs.unshift({id:'preparing-run',flowId:flow.id,name:'before-send interruption',trigger:'schedule',startedAt:stamp,status:'preparing',success:false});
 interrupted.jobs.unshift({id:'preparing-job',flowId:flow.id,runId:'preparing-run',idempotencyKey:flow.id+':test-prepare',scheduledAt:stamp,createdAt:stamp,updatedAt:stamp,status:'running',attempts:1});
 interrupted.flows.find(f=>f.id===flow.id).message='RETRY {{数字}}';fs.writeFileSync(file,JSON.stringify(interrupted));await boot();
 assert((await ok('/recovery')).failed.some(j=>j.id==='preparing-job'));
 const retried=await ok('/recovery/preparing-job/retry','POST',{});assert.equal(retried.status,'success');assert.equal((await ok('/state')).flows[0].counter.current,18);
 assert.equal((await call('/recovery/preparing-job/retry','POST',{})).status,409);assert.equal(outgoing().filter(s=>s.includes('RETRY')).length,1);
 const event=await ok('/flows','POST',{name:'event',trigger:'event',channelId:channel.id,message:'EVENT {{内容}}',format:'text'});
 const token=(await ok('/flows/'+event.id+'/event-token')).token,hook='/hooks/'+event.id+'/'+token,headers={'idempotency-key':'event-001'};
 const one=await ok(hook,'POST',{'内容':'one'},null,headers),duplicate=await ok(hook,'POST',{'内容':'one'},null,headers);assert(one.success);assert(duplicate.duplicate);
 assert.equal((await call(hook,'POST',{'内容':'different'},null,headers)).status,409);
 await stop();await boot();assert((await ok(hook,'POST',{'内容':'one'},null,headers)).duplicate);
 assert.equal(outgoing().filter(s=>s.includes('EVENT')).length,1);
 const history=await ok('/runs?offset=0&status=success');assert(history.items.every(r=>r.status==='success'));
 assert(!logs.includes('/'+token),'event token must be redacted from logs');
 // Fail before durable intent: not even the mocked sender may be called.
 fs.writeFileSync(path.join(dir,'inject-write-failure'),'test');
 const count=outgoing().length;assert.equal((await call('/flows/'+event.id+'/run','POST',{'内容':'no-send'})).status,503);assert.equal(outgoing().length,count);
 console.log('PASS: overdue schedule catches up once, restart does not duplicate, event idempotency persists, paged history, redacted hook logs, pre-send fault blocks delivery.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await stop();});
// OfficeHub tests.
