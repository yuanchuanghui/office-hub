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


  const messages=[...Array.from({length:40},(_,i)=>({msgid:'fast-text-'+i,from:'客服甲',tolist:['wm-main-a'],customerId:'wm-main-a',conversationId:'fast-a',sentAt:new Date(Date.parse('2026-12-10T10:00:00Z')+i*1000).toISOString(),content:'正文验证 '+i})),...Array.from({length:45},(_,i)=>({msgid:'fast-file-'+i,type:'file',from:'客服甲',tolist:['wm-main-a'],customerId:'wm-main-a',conversationId:'fast-a',sentAt:new Date(Date.parse('2026-12-10T11:00:00Z')+i*1000).toISOString(),content:'附件 '+i,attachments:[{filename:'资料-'+i+'.txt',mime:'text/plain',data:'dGVzdA=='}]})),...Array.from({length:35},(_,i)=>({msgid:'fast-other-'+i,from:'员工'+i,tolist:['wm-customer-'+i],customerId:'wm-customer-'+i,conversationId:'other-'+i,sentAt:'2026-12-10T01:00:00Z',content:'其他会话 '+i})),{msgid:'fast-internal',from:'客服甲',tolist:['客服乙'],conversationId:'fast-internal',kind:'internal',sentAt:'2026-12-10T00:00:00Z',content:'内部消息'},{msgid:'fast-group',from:'客服甲',tolist:['客服乙'],conversationId:'fast-group',kind:'group',sentAt:'2026-12-10T00:00:00Z',content:'群消息'}];
  await evaluate(`api('/wecom-archive/local/import',{method:'POST',body:JSON.stringify({format:'json',content:{messages:${JSON.stringify(messages)},contacts:[{id:'wm-main-a',name:'客户一'}]}})})`);
  await evaluate(`window.fastRealApi=api;window.fastWrites=[];window.failFastWrite=false;window.fastStarted=performance.now();archiveInvalidateReads();archiveClearPageViews();api=async function(url,options={}){
   const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
   if(url.startsWith('/wecom-archive/conversations/')&&options.method==='PATCH'){fastWrites.push(JSON.parse(options.body));await pause(800);if(failFastWrite){failFastWrite=false;throw Object.assign(Error('模拟保存失败'),{statusCode:503});}}
   else if(url.startsWith('/wecom-archive/messages?conversation='))await pause(1200);
   else if(url.startsWith('/wecom-archive/stats'))await pause(2200);
   else if(url==='/wecom-archive/members')await pause(1400);
   else if(url==='/wecom-archive/conversation-groups')await pause(1300);
   else if(url==='/wecom-archive/sync-status')await pause(1500);
   return fastRealApi(url,options);
  };setNav('archive-customers');`);
  assert.equal(await evaluate('!!document.querySelector(".archive-head")&&!!document.querySelector("[data-header-new-group]")'),true,'navigation paints controls before metadata');
  const cold=Date.now();await until(()=>evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length>0'));assert(Date.now()-cold<1200,'conversation list is not gated by 1.4-second member response');
  await evaluate('[...document.querySelectorAll(".archive-thread-list [data-conversation]")].find(button=>button.textContent.includes("客户一")).click()');
  assert.equal(await evaluate('!!document.querySelector(".archive-message-preview")&&!!document.querySelector("[data-annotation=favorite]")&&!document.querySelector("#archive-thread-content").inert'),true,'real last-message preview and usable controls paint before 1.2-second body fetch');
  assert.equal(await evaluate('document.querySelectorAll(".archive-bubble").length'),0);
  const reaction=Date.now();await evaluate('document.querySelector("[data-annotation=favorite]").click()');assert.equal(await evaluate('document.querySelector("[data-annotation=favorite]").getAttribute("aria-pressed")'),'true');assert(Date.now()-reaction<300,'optimistic favorite paints while the 800ms save is pending');
  await evaluate('document.querySelector("[data-annotation=favorite]").click();document.querySelector("[data-annotation=flag]").click()');
  assert.equal(await evaluate('document.querySelector("[data-annotation=favorite]").getAttribute("aria-pressed")'),'false');assert.equal(await evaluate('document.querySelector("[data-annotation=flag]").getAttribute("aria-pressed")'),'true');assert.equal(await evaluate('document.querySelector("[data-annotation=flag]").disabled'),false);
  await until(()=>evaluate('document.querySelectorAll(".archive-bubble").length===85'));
  await until(()=>evaluate('document.querySelector("[data-annotation-feedback]").textContent.includes("已保存到「售后跟进」")'));
  const actual=await evaluate("fetch('/api/wecom-archive/conversations').then(r=>r.json()).then(rows=>rows.find(c=>c.customerId==='wm-main-a')).then(c=>({favorite:c.favorite,flag:c.flag}))");assert.deepEqual(actual,{favorite:false,flag:true});assert((await evaluate('fastWrites.length'))<=3,'rapid toggles are serialized and coalesced');
  await evaluate('failFastWrite=true;document.querySelector("[data-annotation=favorite]").click()');assert.equal(await evaluate('document.querySelector("[data-annotation=favorite]").getAttribute("aria-pressed")'),'true');await until(()=>evaluate('document.querySelector("[data-annotation-feedback]").textContent.includes("保存失败")'));assert.equal(await evaluate('document.querySelector("[data-annotation=favorite]").getAttribute("aria-pressed")'),'false','failed save visibly rolls back');
  await evaluate('window.fastThreadNode=document.querySelector(".archive-thread-head");setNav("archive-internal")');await until(()=>evaluate('!!document.querySelector(".archive-chat")'));
  await evaluate("setNav('archive-customers')");assert.equal(await evaluate('document.querySelector(".archive-thread-head")===fastThreadNode'),true,'returning to a browse page restores its mounted view synchronously');
  await evaluate('document.querySelector("[data-header-new-group]").click()');assert.equal(await evaluate('!!document.querySelector(".archive-group-dialog[open] input")'),true);await evaluate('document.querySelector(".archive-group-dialog [data-close]").click()');
  await capture('fast-conversation','.archive-keyword-search');
  await evaluate("setNav('archive-overview')");const overviewAt=Date.now();await until(()=>evaluate('document.querySelectorAll("[data-overview-conversation]").length===20'));assert(Date.now()-overviewAt<1700,'detail rows do not wait for a 2.2-second statistics response');
  assert.equal(await evaluate('document.querySelector(".archive-detail-page-size select").value'),'20');assert.equal(await evaluate('document.querySelector("#archive-overview-pages").getBoundingClientRect().top<document.querySelector("#archive-overview-results").getBoundingClientRect().top'),true,'pagination is above the list');
  await evaluate('document.querySelector("#archive-overview-tabs [data-overview-view=files]").click()');await until(()=>evaluate('document.querySelectorAll("[data-file-select]").length===20'));assert.equal(await evaluate('document.querySelector("#archive-overview-tabs [data-overview-view=files]").getAttribute("aria-pressed")'),'true');
  assert.equal(await evaluate('document.querySelector("#archive-overview-results").clientHeight<=620&&getComputedStyle(document.querySelector("#archive-overview-results")).overflowY==="auto"'),true,'detail list scrolls within a bounded reading pane');
  await evaluate('[...document.querySelectorAll("#archive-overview-pages button")].find(button=>button.textContent==="下一页").click()');await until(()=>evaluate('document.querySelector(".archive-detail-page-info").textContent.includes("第 2 / 3 页")'));
  await capture('fast-overview-files','#archive-overview-tabs');
  await evaluate('document.querySelector("#archive-overview-tabs [data-overview-view=employees]").click()');await until(()=>evaluate('document.querySelectorAll("[data-overview-member]").length===20'));assert.equal(await evaluate('document.querySelector(".archive-detail-page-info").textContent.includes("第 1 / 2 页")'),true,'employee details are paginated too');
  for(const target of ['archive-stats','archive-logs','archive-members','archive-overview']){await evaluate(`setNav('${target}')`);assert.equal(await evaluate('document.querySelector("h1").textContent'),{'archive-stats':'数据统计','archive-logs':'同步日志','archive-members':'成员与客户同步','archive-overview':'会话总览'}[target]);}
  await send('Emulation.setDeviceMetricsOverride',{width:800,height:1050,deviceScaleFactor:1,mobile:false});assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth+2'),true);await capture('fast-overview-narrow','#archive-overview-tabs');
  assert.deepEqual(browserErrors,[]);console.log('PASS: delayed 1.2s bodies/1.4s metadata/2.2s statistics do not gate previews, controls or detail rows; instant optimistic toggles, serialized coalescing, save-error rollback, mounted navigation cache, clear group creation, top pagination and bounded lists including employee details');
 }finally{ws?.close();backend.kill();chrome.kill();await wait(800);if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe browser test cleanup path');try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:20,retryDelay:200});}catch(error){console.warn('Browser test temporary directory still held by Windows; retained for inspection: '+error.code);}}
})().catch(error=>{console.error(error);process.exitCode=1;});
