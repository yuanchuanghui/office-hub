const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const m=require('../shared/message'),directory=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-counter-'));let child,cookie;
const base='http://127.0.0.1:18797';
async function boot(){child=spawn(process.execPath,['--require','./test-counter-transport.cjs','../backend/server.js'],{cwd:__dirname,env:{...process.env,DATA_DIR:directory,DB_DRIVER:'json',PORT:'18797',NODE_ENV:'test'},stdio:'ignore'});for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,80));}throw Error('startup');}
async function api(url,method='GET',body){const r=await fetch(base+'/api'+url,{method,headers:{'content-type':'application/json',...(cookie?{cookie}:{})},body:body?JSON.stringify(body):undefined});const value=await r.json();assert(r.ok,JSON.stringify(value));if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return value;}
async function stop(){const done=new Promise(r=>child.once('exit',r));child.kill();await done;}
(async()=>{let c=m.counter({enabled:true,start:0.1,step:0.1,direction:'up'});assert.equal(m.advanceCounter(c).current,0.2);assert.equal(m.advanceCounter(m.counter({enabled:true,start:0,step:1,direction:'down'})).current,0);assert.equal(m.advanceCounter(m.counter({enabled:true,start:0,step:1,direction:'down',floorZero:false})).current,-1);assert.throws(()=>m.counter({enabled:true,start:1,step:0,direction:'up'}));
await boot();await api('/auth/register','POST',{email:'test@example.test',password:'testpassword123'});
const webhook='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-only';const ticket=await api('/channels/test','POST',{webhook});const channel=await api('/channels','POST',{name:'测试',webhook,ticket:ticket.ticket});
let flow=await api('/flows','POST',{name:'计数任务',channelId:channel.id,trigger:'schedule',times:['23:59'],frequency:'daily',format:'text',message:'剩余 {{数字}} 天',counter:{enabled:true,start:30,step:2,direction:'down',resetRule:'daily',resetTime:'00:00'}});
assert.equal(flow.counter.current,30);await api('/flows/test','POST',flow);let saved=(await api('/state')).flows[0];assert.equal(saved.counter.current,30);
await api('/flows/'+flow.id+'/run','POST',{});saved=(await api('/state')).flows[0];assert.equal(saved.counter.current,28);assert.equal(saved.counter.resetRule,'daily');assert(saved.counter.periodKey);
saved=await api('/flows/'+flow.id,'PUT',{...saved,name:'改名',counter:{...saved.counter,current:999}});assert.equal(saved.counter.current,28);
saved=await api('/flows/'+flow.id,'PUT',{...saved,message:'FAIL {{数字}}'});const failure=await api('/flows/'+flow.id+'/run','POST',{});assert.equal(failure.success,false);assert.equal((await api('/state')).flows[0].counter.current,28);
await stop();cookie=null;await boot();await api('/auth/login','POST',{email:'test@example.test',password:'testpassword123'});saved=(await api('/state')).flows[0];assert.equal(saved.counter.current,28);
saved=await api('/flows/'+flow.id,'PUT',{...saved,counter:{...saved.counter,reset:true}});assert.equal(saved.counter.current,30);
saved=await api('/flows/'+flow.id,'PUT',{...saved,counter:{...saved.counter,start:5,direction:'up',step:3},message:'第{{数字}}次'});assert.equal(saved.counter.current,5);await api('/flows/'+flow.id+'/run','POST',{});assert.equal((await api('/state')).flows[0].counter.current,8);
console.log('PASS: 递增递减、小数、0边界、测试不消耗、成功推进、失败不跳号、普通编辑保留、重置、重启保存。无真实消息。');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>child?.kill());
// OfficeHub tests.
