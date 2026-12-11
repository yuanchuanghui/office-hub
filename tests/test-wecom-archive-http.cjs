const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {spawn}=require('node:child_process');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-archive-http-'));
const port=()=>new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const value=s.address().port;s.close(()=>resolve(value));});});
(async()=>{
 const number=await port(),base='http://127.0.0.1:'+number;
 const child=spawn(process.execPath,['backend/server.js'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,DATA_DIR:temp,DB_DRIVER:'json',PORT:String(number),HOST:'127.0.0.1',NODE_ENV:'test',OFFICEHUB_SERVE_FRONTEND:'true'},stdio:['ignore','pipe','pipe']});
 let logs='';child.stderr.on('data',x=>logs+=x.toString());child.stdout.on('data',x=>logs+=x.toString());
 async function request(url,method='GET',payload,cookie){const response=await fetch(base+url,{method,headers:{...(cookie?{cookie}:{}),...(payload?{'content-type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined});let data;try{data=await response.json();}catch{data=await response.text().catch(()=>'');}return {status:response.status,data,cookie:response.headers.get('set-cookie')?.split(';')[0]};}
 try{
  let ready=false;for(let i=0;i<150;i++){try{if((await fetch(base+'/api/health')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready,'server startup failed: '+logs);
  assert.equal((await request('/api/health')).data.archiveBuild.revision,'20261211-archive-reply-alerts-v12');
  assert.equal((await request('/api/wecom-archive/access')).status,401);
  const registered=await request('/api/auth/register','POST',{email:'archive-admin@example.test',password:'123456'});assert.equal(registered.status,200);const cookie=registered.cookie;
  assert.equal((await request('/api/wecom-archive/access','GET',null,cookie)).data.scopes.config,true);
  const config=await request('/api/wecom-archive/config','GET',null,cookie);assert.equal(config.status,200);assert.equal(config.data.status,'文件导入模式 · 保存到OfficeHub运行设备');assert.equal(config.data.storageMode,'local');
  const saved=await request('/api/wecom-archive/config','PUT',{corpId:'ww-test',secret:'private-secret',publicKeyVersion:'1'},cookie);assert.equal(saved.status,200);assert.equal(saved.data.secretConfigured,true);assert(!JSON.stringify(saved).includes('private-secret'));
  const autosaved=await request('/api/wecom-archive/config','PUT',{corpName:'自动保存测试'},cookie);assert.equal(autosaved.status,200);assert.equal(autosaved.data.secretConfigured,true);
  const reloaded=await request('/api/wecom-archive/config','GET',null,cookie);assert.equal(reloaded.data.corpName,'自动保存测试');assert.equal(reloaded.data.corpId,'ww-test');assert.equal(reloaded.data.secretConfigured,true);assert(!JSON.stringify(reloaded).includes('private-secret'));
  const storageChoice=await request('/api/wecom-archive/config','PUT',{archiveEnabled:false,mediaCache:{image:false,video:false,voice:false,file:false}},cookie);assert.equal(storageChoice.status,200);assert.equal(storageChoice.data.archiveEnabled,false);assert.equal(storageChoice.data.mediaCache.image,false);
  assert.equal((await request('/api/wecom-archive/sync','POST',{},cookie)).status,409);
  assert.equal((await request('/api/wecom-archive/messages','GET',null,cookie)).data.total,0);
  const asset=await fetch(base+'/archive-ui.js');assert.equal(asset.status,200);assert((await asset.text()).includes('renderArchivePage'));
  const html=await (await fetch(base+'/')).text();assert(html.includes('archive-ui.js?v=20261211-archive-reply-alerts-v12'));assert(html.includes('app.js?v=20261211-archive-reply-alerts-v12'));assert(html.includes('navigation.js?v=20261211-archive-reply-alerts-v12'));
  const forbidden=await request('/api/wecom-archive/media/not-found','GET',null,cookie);assert.equal(forbidden.status,404);
  const viewer=await request('/api/auth/register','POST',{email:'archive-viewer@example.test',password:'123456'});assert.equal(viewer.status,200);
  const access=await request('/api/wecom-archive/access','GET',null,viewer.cookie);assert.equal(access.data.scopes.view,true);
  assert.equal((await request('/api/wecom-archive/messages','GET',null,viewer.cookie)).data.total,0);
  const crossWorkspace=await fetch(base+'/api/wecom-archive/config?workspace=default',{headers:{cookie:viewer.cookie}});assert.equal(crossWorkspace.status,403);
  const imported=await request('/api/wecom-archive/local/import','POST',{format:'csv',content:'会话,发送人,发送时间,内容\n本地会话,员工甲,2026-12-08T10:00:00+08:00,本地测试消息'},cookie);assert.equal(imported.status,200);assert.equal(imported.data.imported,1);
  const search=await request('/api/wecom-archive/messages?source=local&q='+encodeURIComponent('本地测试消息'),'GET',null,cookie);assert.equal(search.data.total,1);assert.equal(search.data.items[0].source,'local');
  assert.equal((await request('/api/wecom-archive/local/status','GET',null,cookie)).data.messages,1);
  const upload=await fetch(base+'/api/wecom-archive/local/attachments?messageId='+search.data.items[0].id+'&filename=photo.png&mime=image%2Fpng',{method:'POST',headers:{cookie,'content-type':'application/octet-stream'},body:Buffer.from('picture')});assert.equal(upload.status,201);
  const mediaId=(await upload.json()).id;assert.equal((await fetch(base+'/api/wecom-archive/media/'+mediaId,{headers:{cookie}})).status,200);
  assert.equal((await request('/api/wecom-archive/local/import','POST',{format:'csv',content:'会话,发送人,发送时间,内容\n本地会话,员工甲,2026-12-08T10:00:00+08:00,本地测试消息'},cookie)).data.duplicates,1);
  console.log('PASS: 会话存档 HTTP 路由、登录权限、配置脱敏、页面静态资源与空数据状态');
 }finally{child.kill('SIGTERM');await new Promise(resolve=>child.once('exit',resolve));fs.rmSync(temp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
