// HTTP + JSON restart test; every outbound request is mocked before server import.
const {spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-inspection-recovery-'));
let child,base;
async function start(port){
 const script=`global.fetch=async(_url,options)=>{const text=JSON.parse(options.body).text.content;if(text.startsWith('【OfficeHub 连接'))return new Response(JSON.stringify({errcode:0}));throw Error('simulated timeout');};require(${JSON.stringify(path.join(root,'backend/server.js'))});`;
 child=spawn(process.execPath,['-e',script],{cwd:root,env:{...process.env,NODE_ENV:'test',DB_DRIVER:'json',DATA_DIR:dir,PORT:String(port),HOST:'127.0.0.1'},windowsHide:true,stdio:'ignore'});base='http://127.0.0.1:'+port;
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)return;}catch{}await new Promise(resolve=>setTimeout(resolve,50));}throw Error('Server did not start');
}
async function stop(){if(!child||child.exitCode!==null)return;await new Promise(resolve=>{child.once('exit',resolve);child.kill();});}
async function call(url,method='GET',data,cookie){const response=await fetch(base+url,{method,headers:{'content-type':'application/json',...(cookie?{cookie}:{})},body:data===undefined?undefined:JSON.stringify(data)});return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};}
async function main(){
 const probe=net.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));await start(port);
 const owner=await call('/api/auth/register','POST',{email:'inspection-recovery@example.test',password:'test123'});const cookie=owner.cookie;
 const webhook='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=mock-inspection';
 const test=await call('/api/channels/test','POST',{webhook},cookie);
 const channel=await call('/api/channels','POST',{name:'模拟群',webhook,ticket:test.data.ticket},cookie);
 const table=await call('/api/tables','POST',{name:'模拟任务',provider:'csv',rows:[['编号','状态'],['1','待处理']]},cookie);
 const rule=await call('/api/inspections','POST',{name:'重启巡检',trigger:'manual',tableId:table.data.id,channelId:channel.data.id,field:'状态',uniqueField:'编号',messageTemplate:'任务{{编号}}未完成'},cookie);
 assert.equal(rule.status,201);
 let result=await call('/api/inspections/'+rule.data.id+'/run','POST',{},cookie);assert.equal(result.status,502);assert.equal(result.data.status,'unknown');
 result=await call('/api/inspections/'+rule.data.id+'/run','POST',{},cookie);assert.equal(result.status,409);
 await stop();await start(port);
 result=await call('/api/inspection-deliveries');assert.equal(result.status,401);
 result=await call('/api/inspection-deliveries','GET',undefined,cookie);assert.equal(result.data.items.length,1);const receipt=result.data.items[0];assert.equal(receipt.channelName,'模拟群');assert.ok(receipt.message);assert.equal(JSON.stringify(result.data).includes('mock-inspection'),false);
 result=await call('/api/inspections/'+rule.data.id+'/run','POST',{},cookie);assert.equal(result.status,409);
 result=await call('/api/inspection-deliveries/'+receipt.id+'/resolve','POST',{outcome:'sent'},cookie);assert.equal(result.status,200);
 result=await call('/api/inspection-deliveries/'+receipt.id+'/resolve','POST',{outcome:'not_sent'},cookie);assert.equal(result.status,409);
 result=await call('/api/inspections/'+rule.data.id+'/run','POST',{},cookie);assert.equal(result.status,200);assert.equal(result.data.skipped,1);assert.equal(result.data.reminded,0);
 const stored=JSON.parse(fs.readFileSync(path.join(dir,'officehub.json'),'utf8'));assert.equal(stored.audit.filter(item=>item.action==='inspection.delivery.resolve').length,1);assert.equal(stored.reminderDeliveries[0].resolvedBy,stored.accounts[0].id);
 console.log('PASS: 巡检超时通过真实 HTTP 阻止重发、JSON 重启保留待确认、登录保护、管理员确认审计、重复确认拒绝及确认后冷却跳过。无真实消息。');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(stop);
