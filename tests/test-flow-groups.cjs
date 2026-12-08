const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-flow-groups-'));
const port=18803;
const entry=`global.fetch=async()=>new Response(JSON.stringify({errcode:0,errmsg:'ok'}),{status:200,headers:{'content-type':'application/json'}});require(${JSON.stringify(path.join(__dirname,'..','backend','server.js'))});`;
const child=spawn(process.execPath,['-e',entry],{cwd:__dirname,env:{...process.env,DATA_DIR:dir,DB_DRIVER:'json',PORT:String(port),NODE_ENV:'test'},stdio:'ignore'});
const base=`http://127.0.0.1:${port}`;
async function ready(){for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)return;}catch{}await new Promise(resolve=>setTimeout(resolve,50));}throw Error('startup failed');}
async function call(url,method='GET',body,cookie){const r=await fetch(base+url,{method,headers:{...(cookie?{cookie}:{}),'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
(async()=>{
  await ready();
  const owner=await call('/api/auth/register','POST',{email:'flow-owner@example.test',password:'123456'});
  const cookie=owner.cookie;
  const group=await call('/api/flow-groups','POST',{name:'日报任务',color:'#123456'},cookie);
  assert.equal(group.status,201);
  const test=await call('/api/channels/test','POST',{webhook:'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=local-test'},cookie);
  assert.equal(test.status,200);
  const channel=await call('/api/channels','POST',{name:'本地测试机器人',webhook:'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=local-test',ticket:test.data.ticket},cookie);
  assert.equal(channel.status,201);
  const flowBody={trigger:'manual',format:'text',message:'测试消息',channelId:channel.data.id,groupId:group.data.id};
  const first=await call('/api/flows','POST',{...flowBody,name:'第一条'},cookie);
  const second=await call('/api/flows','POST',{...flowBody,name:'第二条'},cookie);
  assert.equal(first.data.sortOrder,0);assert.equal(second.data.sortOrder,1);
  const moved=await call('/api/flows/'+second.data.id+'/order','POST',{direction:'up'},cookie);
  assert.equal(moved.status,200);assert.equal(moved.data.sortOrder,0);
  const state=await call('/api/state','GET',undefined,cookie);
  const ordered=state.data.flows.filter(flow=>flow.groupId===group.data.id).sort((a,b)=>a.sortOrder-b.sortOrder);
  assert.deepEqual(ordered.map(flow=>flow.name),['第二条','第一条']);
  const ungrouped=await call('/api/flows/'+first.data.id,'PUT',{...first.data,name:'第一条',groupId:null},cookie);
  assert.equal(ungrouped.status,200);assert.equal(ungrouped.data.groupId,null);
  const dragged=await call('/api/flows/'+first.data.id+'/order','POST',{groupId:group.data.id,beforeId:second.data.id},cookie);
  assert.equal(dragged.status,200);assert.equal(dragged.data.groupId,group.data.id);assert.equal(dragged.data.sortOrder,0);
  console.log('PASS: 自动化分组创建、已有任务归组、组内排序、跨分组拖放和移动到未分组。');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>child.kill());
