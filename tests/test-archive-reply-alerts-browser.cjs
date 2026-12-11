// Optional local browser regression check. Run directly when Chrome/Edge is installed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {spawn}=require('node:child_process');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const freePort=()=>new Promise(resolve=>{const server=net.createServer();server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));});});
const browser=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if(!browser)throw Error('Chrome/Edge not found');
(async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-config-browser-'));
 const apiPort=await freePort(),debugPort=await freePort();
 const backend=spawn(process.execPath,['backend/server.js'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,DATA_DIR:path.join(temp,'data'),DB_DRIVER:'json',PORT:String(apiPort),HOST:'127.0.0.1',NODE_ENV:'test',OFFICEHUB_SERVE_FRONTEND:'true'},stdio:'ignore'});
 const chrome=spawn(browser,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND,MAP fonts.gstatic.com ~NOTFOUND','--user-data-dir='+path.join(temp,'profile'),'--remote-debugging-port='+debugPort,'about:blank'],{stdio:'ignore'});
 let ws,sequence=0;const pending=new Map();
 try{
  let target;
  for(let i=0;i<100;i++){try{const list=await (await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json();target=list.find(x=>x.type==='page');if(target)break;}catch{}await wait(100);}
  assert(target,'browser did not start');
  ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  ws.addEventListener('message',event=>{const data=JSON.parse(event.data);if(!data.id)return;const job=pending.get(data.id);if(job){pending.delete(data.id);data.error?job.reject(Error(data.error.message)):job.resolve(data.result);}});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
  const capture=async(name,selector)=>{if(!process.env.OFFICEHUB_TEST_SCREENSHOT_DIR)return;const folder=path.resolve(process.env.OFFICEHUB_TEST_SCREENSHOT_DIR);fs.mkdirSync(folder,{recursive:true});await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start'})`);const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(folder,name+'.png'),Buffer.from(shot.data,'base64'));};
  const until=async(fn)=>{let last;for(let i=0;i<120;i++){try{const value=await fn();if(value)return value;last=value;}catch(error){last=error.message;}await wait(100);}throw Error('browser state timed out: '+last+'; DOM '+await evaluate('document.body.innerText.slice(0,2000)'));};
  await send('Emulation.setDeviceMetricsOverride',{width:1680,height:1100,deviceScaleFactor:1,mobile:false});await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*fonts.googleapis.com*','*fonts.gstatic.com*']});
  await until(async()=>{try{return (await fetch('http://127.0.0.1:'+apiPort+'/api/health')).ok;}catch{return false;}});
  const base='http://127.0.0.1:'+apiPort+'/';
  await send('Page.navigate',{url:base});
  await until(()=>evaluate('!!document.querySelector(".page-wrap")'));
  await until(()=>evaluate('!!document.querySelector("#officehub-auth-form")'));
  await evaluate(`(()=>{document.querySelector('.auth-cover [data-mode=register]').click();const form=document.querySelector('#officehub-auth-form');form.elements.email.value='config-browser@example.test';form.elements.password.value='123456';form.elements.confirmPassword.value='123456';form.elements.name.value='隔离浏览器管理员';form.querySelector('[type=submit]').click();})()`);
  await until(()=>evaluate('!!currentUser&&!document.querySelector(".auth-cover")'));

  const browserErrors=[];ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.method==='Runtime.exceptionThrown')browserErrors.push(message.params.exceptionDetails.text);});await send('Runtime.enable');



  const ago=m=>new Date(Date.now()-m*60000).toISOString();
  const messages=[...Array.from({length:25},(_,i)=>({msgid:'reply-'+i,from:'wm-c-'+i,tolist:[i<20?'客服甲':'客服乙'],customerId:'wm-c-'+i,conversationId:'reply-'+i,sentAt:ago(40+i),content:'请查看订单 '+i})),...Array.from({length:225},(_,i)=>({msgid:'history-'+i,from:'wm-history',tolist:['客服甲'],customerId:'wm-history',conversationId:'reply-history',sentAt:ago(80-i/10),content:'历史未回复 '+i})),{msgid:'answered-in',from:'wm-answered',tolist:['客服乙'],customerId:'wm-answered',conversationId:'answered',sentAt:ago(90),content:'已经处理'}, {msgid:'answered-out',from:'客服乙',tolist:['wm-answered'],customerId:'wm-answered',conversationId:'answered',sentAt:ago(1),content:'处理完成'}];
  const contacts=[...Array.from({length:25},(_,i)=>({id:'wm-c-'+i,name:'测试顾客'+String(i).padStart(2,'0')})),{id:'wm-history',name:'历史定位客户'},{id:'wm-answered',name:'已回复客户'}];
  await evaluate(`api('/wecom-archive/local/import',{method:'POST',body:JSON.stringify({format:'json',content:{messages:${JSON.stringify(messages)},contacts:${JSON.stringify(contacts)}}})})`);
  await evaluate(`setNav('archive-alerts')`);
  await until(()=>evaluate(`!!document.querySelector('.archive-reply-settings form')&&document.querySelector('[data-reply-sync]').textContent.includes('未开启')`));
  assert.equal(await evaluate(`document.querySelector('.archive-reply-settings [name=enabled]').checked`),false);
  await evaluate(`(()=>{const section=document.querySelector('.archive-reply-settings');section.open=true;const form=section.querySelector('form');form.elements.enabled.checked=true;form.elements.clock.value='all';form.elements.clock.dispatchEvent(new Event('change'));form.elements.startMode.value='existing';form.requestSubmit();})()`);
  await until(()=>evaluate(`document.querySelector('.archive-reply-settings form [role=status]').textContent.includes('已保存')`));
  await until(()=>evaluate(`document.querySelector('[data-reply-card=severe] strong').textContent==='26'`));
  assert.equal(await evaluate(`document.querySelectorAll('[data-reply-open]').length`),20);
  assert.equal(await evaluate(`document.querySelector('[data-module-page=archive-alerts] .archive-reply-nav-count').textContent`),'26');
  assert.equal(await evaluate(`document.querySelector('.archive-reply-results').clientHeight<=560&&getComputedStyle(document.querySelector('.archive-reply-results')).overflowY==='auto'`),true);
  await evaluate(`document.querySelector('[data-reply-next]').click()`);assert.equal(await evaluate(`document.querySelectorAll('[data-reply-open]').length`),6);
  await evaluate(`(()=>{const f=document.querySelector('.archive-reply-toolbar');f.elements.member.value='客服乙';f.dispatchEvent(new Event('input'));})()`);assert.equal(await evaluate(`document.querySelectorAll('[data-reply-open]').length`),5);
  await evaluate(`(()=>{const f=document.querySelector('.archive-reply-toolbar');f.elements.member.value='';f.elements.q.value='测试顾客00';f.dispatchEvent(new Event('input'));})()`);assert.equal(await evaluate(`document.querySelectorAll('[data-reply-open]').length`),1);
  await capture('reply-alert-center','.archive-reply-intro');
  await evaluate(`document.querySelector('[data-reply-open]').click()`);
  await until(()=>evaluate(`!!document.querySelector('.archive-reply-thread')&&!!document.querySelector('.archive-match')`));
  assert.equal(await evaluate(`document.querySelector('.archive-reply-thread').textContent.includes('严重超时')`),true);
  await capture('reply-alert-conversation','.archive-thread-head');
  await evaluate(`window.prompt=()=> '30';document.querySelector('[data-reply-action=snooze]').click()`);
  await until(()=>evaluate(`document.querySelector('.archive-reply-thread .archive-reply-badge')?.textContent.includes('稍后提醒')`));
  await evaluate(`document.querySelector('[data-reply-action=restore]').click()`);
  await until(()=>evaluate(`!!document.querySelector('[data-reply-action=dismiss]')`));
  await evaluate(`window.prompt=()=> '顾客致谢';document.querySelector('[data-reply-action=dismiss]').click()`);
  await until(()=>evaluate(`!document.querySelector('.archive-reply-thread')`));
  await evaluate(`setNav('archive-alerts')`);await until(()=>evaluate(`document.querySelector('[data-reply-card=severe] strong')?.textContent==='25'`));
  await evaluate(`(()=>{const f=document.querySelector('.archive-reply-toolbar');f.elements.q.value='历史定位客户';f.dispatchEvent(new Event('input'));document.querySelector('[data-reply-open]').click();})()`);
  await until(()=>evaluate(`document.querySelector('.archive-match')?.textContent.includes('历史未回复 0')`));
  assert.equal(await evaluate(`document.querySelector('[data-loaded-count]').textContent.includes('/ 225 条')`),true,'locates first unanswered message outside latest batch');
  await evaluate(`window.confirm=()=>true;document.querySelector('[data-reply-action=exclude]').click()`);
  await until(()=>evaluate(`!!document.querySelector('[data-reply-action=restore]')`));
  await evaluate(`setNav('archive-alerts')`);await until(()=>evaluate(`!!document.querySelector('.archive-reply-toolbar')&&!!document.querySelector('[data-reply-card=pending]')`));
  await evaluate(`(()=>{const f=document.querySelector('.archive-reply-toolbar');f.elements.status.value='excluded';f.dispatchEvent(new Event('input'));})()`);assert.equal(await evaluate(`document.querySelectorAll('[data-reply-restore]').length`),1);
  await evaluate(`document.querySelector('[data-reply-restore]').click()`);await until(()=>evaluate(`document.querySelectorAll('[data-reply-restore]').length===0`));
  await send('Emulation.setDeviceMetricsOverride',{width:800,height:1050,deviceScaleFactor:1,mobile:false});assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth+2'),true);await capture('reply-alert-narrow','.archive-reply-intro');
  assert.deepEqual(browserErrors,[]);console.log('PASS: settings enable/save, 26 live red-count conversations, customer/employee filters, 20-row pagination and bounded layout, navigate and locate beyond latest 200 messages, snooze/restore/dismiss/exclude and mobile layout without runtime exceptions');
 }finally{ws?.close();backend.kill();chrome.kill();await wait(800);if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe browser test cleanup path');try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:20,retryDelay:200});}catch(error){console.warn('Browser test temporary directory still held by Windows; retained for inspection: '+error.code);}}
})().catch(error=>{console.error(error);process.exitCode=1;});
