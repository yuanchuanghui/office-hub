const assert=require('node:assert/strict'),{defaults,rowSets}=require('../backend/storage');
let db=defaults(),writes=0,sends=0,mode='success',delivered=false;
const account={id:'owner',role:'superadmin',status:'active'},crypto=require('node:crypto'),raw='a'.repeat(64);db.accounts=[account];db.sessions=[{id:'s',userId:'owner',tokenHash:crypto.createHash('sha256').update(raw).digest('hex'),until:Date.now()+60000}];
global.fetch=async(url,opts)=>{const u=new URL(url),p=u.pathname.split('/').pop(),body=opts.body?JSON.parse(opts.body):{};let data={errcode:0};
 if(p==='gettoken')data=mode==='blocked-ip'?{errcode:60020,errmsg:'not allow to access from your ip, from ip: 203.0.113.7, secret=sensitive-test-value'}:{errcode:0,access_token:'mock-token',expires_in:7200};
 if(p==='list')data.group_chat_list=[{chat_id:'group1'},{chat_id:'group2'}];
 if(p==='get')data.group_chat={chat_id:body.chat_id,name:'Mock '+body.chat_id,owner:body.chat_id==='group1'?'employee1':'employee2'};
 if(p==='add_msg_template'){sends++;assert.equal(body.chat_type,'group');if(mode==='timeout')throw Error('timeout');if(mode==='reject')data={errcode:45047};else data.msgid='msg-'+sends;}
 if(p==='get_groupmsg_send_result')data.send_list=delivered?[{chat_id:'group1',status:1,send_time:123}]:[];
 return {ok:true,json:async()=>data};};
const moduleFactory=require('../backend/customer-groups');let groups=moduleFactory({db:()=>db,save:async()=>{writes++;},encrypt:v=>'encrypted:'+v,decrypt:v=>v.slice(10),broken:()=>false});
async function api(path,method='GET',data={},role='superadmin'){account.role=role;let result;await groups.route({method,headers:{cookie:'officehub_session='+raw},socket:{remoteAddress:'127.0.0.1'}},{},new URL('http://local/api/customer-groups'+path),async()=>data,(_res,status,body)=>{result={status,body};});return result.body;}
(async()=>{
 await assert.rejects(api('','GET',{},'viewer'),/管理员/);account.role='superadmin';
 mode='blocked-ip';await assert.rejects(api('/connections','POST',{name:'受限IP',corpId:'wwtest',secret:'test'}),e=>e.message.includes('203.0.113.7')&&e.message.includes('企业可信IP')&&!e.message.includes('sensitive-test-value'));mode='success';
 const c=await api('/connections','POST',{name:'客户联系',corpId:'wwtest',secret:'mock-secret'});assert.equal(c.groups.length,2);assert(!JSON.stringify(c).includes('mock-secret'));assert.equal(sends,0);
 const data={name:'客户通知',connectionId:c.id,sender:'employee1',groups:['group1'],content:'{{问候语}} {{当前时间}}',trigger:'manual'};
 await assert.rejects(api('/plans','POST',{...data,groups:['group2']}),/同一群主/);
 const plan=await api('/plans','POST',data);assert.equal(sends,0);
 let run=await api('/plans/'+plan.id+'/run','POST');assert.equal(run.status,'waiting');assert(run.msgid);assert(!run.content.includes('{{'));
 await api('/runs/'+run.id+'/refresh','POST');assert.equal(run.status,'waiting');delivered=true;await api('/runs/'+run.id+'/refresh','POST');assert.equal(run.status,'sent');
 mode='timeout';run=await api('/plans/'+plan.id+'/run','POST');assert.equal(run.status,'unknown');await assert.rejects(api('/plans/'+plan.id+'/run','POST'),/待核对/);
 await api('/runs/'+run.id+'/resolve','POST',{notCreated:true});assert.equal(run.status,'failed');
 mode='reject';assert.equal((await api('/plans/'+plan.id+'/run','POST')).status,'failed');
 mode='success';const timed=await api('/plans','POST',{...data,trigger:'schedule',times:['23:59'],frequency:'daily'});db.customerPlans.find(p=>p.id===timed.id).nextRunAt=new Date(Date.now()-86400000).toISOString();const before=sends;await groups.tick();await groups.tick();assert.equal(sends,before+1);
 const snapshot=JSON.parse(JSON.stringify(db));snapshot.customerRuns.push({id:'interrupted',planId:plan.id,status:'creating'});db=snapshot;groups.recover();assert.equal(db.customerRuns.find(r=>r.id==='interrupted').status,'unknown');
 const entity=rowSets(db).get('officehub_entities');for(const k of ['customerConnections','customerPlans','customerRuns'])assert([...entity.rows.values()].some(r=>r[0]===k));
 assert(writes>10);console.log('PASS: encrypted credential boundary, read-only connection test, owner validation, manual/due triggers, awaiting confirmation vs delivered, timeout blocking, official rejection, restart recovery and MySQL entity mapping. No real sends.');
})().catch(e=>{console.error(e);process.exitCode=1;});
// OfficeHub tests.
