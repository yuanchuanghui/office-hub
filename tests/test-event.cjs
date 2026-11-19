const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-event-'));const child=spawn(process.execPath,['--require','./test-counter-transport.cjs','../backend/server.js'],{cwd:__dirname,env:{...process.env,DATA_DIR:dir,DB_DRIVER:'json',PORT:'18798',NODE_ENV:'test'},stdio:'ignore'});let cookie;const base='http://127.0.0.1:18798/api';
async function call(url,method='GET',data,anonymous=false){const r=await fetch(base+url,{method,headers:{'content-type':'application/json',...(!anonymous&&cookie?{cookie}:{})},body:data===undefined?undefined:JSON.stringify(data)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return {status:r.status,data:await r.json()};}
(async()=>{for(let i=0;i<100;i++){try{if((await call('/health')).status===200)break;}catch{}await new Promise(r=>setTimeout(r,80));}
 await call('/auth/register','POST',{email:'test@example.test',password:'123456'});const webhook='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=mock';const ticket=(await call('/channels/test','POST',{webhook})).data.ticket;const channel=(await call('/channels','POST',{name:'模拟',webhook,ticket})).data;
 const f=(await call('/flows','POST',{name:'事件测试',channelId:channel.id,trigger:'event',format:'text',message:'{{姓名}} 已{{事项}}'})).data;assert.equal((await call('/state')).data.runs.length,0);const token=(await call('/flows/'+f.id+'/event-token')).data.token;
 assert.equal((await call('/state')).data.flows[0].eventToken,undefined);const endpoint='/hooks/'+f.id+'/'+token;
 assert.equal((await call(endpoint,'GET',undefined,true)).status,404);assert.equal((await call(endpoint,'POST',[],true)).status,400);assert.equal((await call('/hooks/'+f.id+'/wrong','POST',{},true)).status,404);
 const sent=await call(endpoint,'POST',{姓名:'张三',事项:'提交日报'},true);assert.equal(sent.data.success,true);assert.equal((await call('/state')).data.runs[0].trigger,'event');
 await call('/flows/'+f.id+'/toggle','POST',{});assert.equal((await call(endpoint,'POST',{姓名:'张三',事项:'提交日报'},true)).status,409);
 console.log('PASS: 事件创建不发送、密钥隔离、POST对象校验、匿名带密钥触发、运行记录、暂停拒绝。全程模拟发送。');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>child.kill());
// OfficeHub tests.
