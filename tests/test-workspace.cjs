const {spawn}=require('node:child_process');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-auth-'));let child;
function start(){child=spawn(process.execPath,['../backend/server.js'],{cwd:__dirname,env:{...process.env,DATA_DIR:dir,DB_DRIVER:'json',PORT:'18796',NODE_ENV:'test'},stdio:'pipe'});}
const base='http://127.0.0.1:18796';
async function ready(){for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,80));}throw Error('startup failed');}
async function call(url,method='GET',body,cookie){const r=await fetch(base+url,{method,headers:{...(cookie?{cookie}:{}),'content-type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
(async()=>{start();await ready();assert.equal((await call('/api/state')).status,401);
const admin=await call('/api/auth/register','POST',{email:'admin@example.test',password:'123456'});assert.equal(admin.data.user.role,'superadmin');const cookie=admin.cookie;assert(cookie);
const pending=await call('/api/auth/register','POST',{email:'member@example.test',password:'123456'});assert.equal(pending.data.pending,true);assert.equal((await call('/api/state')).status,401);
const users=await call('/api/users','GET',null,cookie);const member=users.data.find(x=>x.email==='member@example.test');assert(!users.data.some(x=>x.passwordHash));
const filtered=await call('/api/users?page=1&q=member&status=pending','GET',null,cookie);assert.equal(filtered.data.total,1);assert.equal(filtered.data.items[0].id,member.id);assert.equal(filtered.data.summary.total,2);assert(!filtered.data.items[0].passwordHash);
assert.equal((await call('/api/users/'+member.id,'PUT',{role:'viewer',status:'active',expected:{role:'admin',status:'pending'}},cookie)).status,409);
assert.equal((await call('/api/users/'+member.id,'PUT',{role:'viewer',status:'active'},cookie)).status,200);
assert.equal((await call('/api/auth/register','POST',{email:'short@example.test',password:'12345'})).status,400);
const another=await call('/api/auth/register','POST',{email:'manager@example.test',password:'123456'});
const management=(await call('/api/users','GET',null,cookie)).data.find(x=>x.email==='manager@example.test');
assert.equal((await call('/api/users/'+management.id,'PUT',{role:'admin',status:'active'},cookie)).status,200);
const manager=await call('/api/auth/login','POST',{email:'manager@example.test',password:'123456'});
assert.equal((await call('/api/users/'+member.id,'PUT',{role:'admin',status:'active'},manager.cookie)).status,403);
assert.equal((await call('/api/users/'+admin.data.user.id,'PUT',{role:'viewer',status:'disabled'},manager.cookie)).status,403);
assert.equal((await call('/api/users/'+admin.data.user.id,'PUT',{role:'admin',status:'active'},cookie)).status,403);
assert.equal((await call('/api/settings','POST',{company:'Test',timezone:'Asia/Shanghai'},cookie)).status,200);
const viewer=await call('/api/auth/login','POST',{email:member.email,password:'123456'});assert.equal((await call('/api/docs','POST',{title:'forbidden'},viewer.cookie)).status,403);
assert.equal((await call('/api/users','GET',null,viewer.cookie)).status,403);
const table=await call('/api/tables','POST',{name:'样例',provider:'WPS',url:'https://www.kdocs.cn/l/example',rows:[['姓名','状态'],['张三','已完成']]},cookie);assert.equal(table.status,200);
assert.equal((await call('/api/tables','POST',{name:'bad',url:'javascript:alert(1)'},cookie)).status,400);
const Excel=require('exceljs');const w=new Excel.Workbook();w.addWorksheet('测试').addRow(['标题','数据']);const buffer=await w.xlsx.writeBuffer();const imported=await call('/api/tables','POST',{name:'Excel导入',filename:'test.xlsx',file:buffer.toString('base64')},cookie);assert.equal(imported.data.rows[0][0],'标题');
const doc=await call('/api/docs','POST',{title:'资料'},cookie);assert.equal((await call('/api/docs/'+doc.data.id,'PUT',{title:'更新',content:'正文测试'},cookie)).status,200);
const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;start();await ready();const login=await call('/api/auth/login','POST',{email:'admin@example.test',password:'123456'});assert.equal(login.status,200);assert.equal((await call('/api/tables','GET',null,login.cookie)).data.length,2);assert.equal((await call('/api/docs/'+doc.data.id,'GET',null,login.cookie)).data.content,'正文测试');
await call('/api/auth/logout','POST',{},login.cookie);assert.equal((await call('/api/state','GET',null,login.cookie)).status,401);
const integration=require('../backend/integrations');let payload;global.fetch=async(url,opts)=>{payload=JSON.parse(opts.body);return {ok:true,json:async()=>({code:0})};};await integration.send('https://open.feishu.cn/open-apis/bot/v2/hook/test-id',{msgtype:'text',text:{content:'测试'}},'test-sign');assert.equal(payload.content.text,'测试');assert(payload.sign);
console.log('PASS: 注册登录、待审核、权限隔离、退出、表格导入和重启持久化、资料编辑、飞书签名模拟发送。');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>child?.kill());
// OfficeHub tests.
