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

  await evaluate(`api('/wecom-archive/local/import',{method:'POST',body:JSON.stringify({format:'json',content:{messages:[{msgid:'group-a-1',from:'客服甲',tolist:['wm-a'],customerId:'wm-a',conversationId:'customer-a',sentAt:'2026-12-10T01:00:00Z',content:'订单退款进度已更新'},{msgid:'group-a-2',from:'wm-a',tolist:['客服甲'],customerId:'wm-a',conversationId:'customer-a',sentAt:'2026-12-10T02:00:00Z',content:'明天安排回访'},{msgid:'group-b',from:'客服乙',tolist:['wm-b'],customerId:'wm-b',conversationId:'customer-b',sentAt:'2026-12-10T00:00:00Z',content:'普通咨询'},{msgid:'group-internal',from:'客服甲',tolist:['客服乙'],conversationId:'internal',kind:'internal',sentAt:'2026-12-10T00:00:00Z',content:'内部讨论'}],contacts:[{id:'wm-a',name:'王女士'},{id:'wm-b',name:'李先生'}]}})});setNav('archive-customers')`);
  await until(()=>evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length===2'));
  assert.equal(await evaluate('document.querySelector("#archive-query").closest("[role=search]")!==null'),true,'customer/body search is visible outside employee filters');
  await evaluate('[...document.querySelectorAll(".archive-thread-list [data-conversation]")].find(button=>button.textContent.includes("王女士")).click()');await until(()=>evaluate('document.querySelectorAll(".archive-bubble").length===2'));
  await evaluate('document.querySelector("[data-annotation=favorite]").click()');await until(()=>evaluate('document.querySelector("[data-annotation-feedback]").textContent.includes("已保存到「已收藏」")'));
  assert.equal(await evaluate('document.querySelector("[data-conversation-bucket=favorite]").textContent.includes("1")'),true);
  await evaluate('document.querySelector("[data-annotation=flag]").click()');await until(()=>evaluate('document.querySelector("[data-annotation-feedback]").textContent.includes("售后跟进")'));
  await evaluate('document.querySelector("[data-conversation-bucket=favorite]").click()');assert.equal(await evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length'),1);
  await evaluate('document.querySelector("[data-manage-conversation-groups]").click()');await until(()=>evaluate('!!document.querySelector(".archive-group-dialog[open]")'));
  await evaluate('document.querySelector("[data-new-group] input").value="重点客户";document.querySelector("[data-new-group]").requestSubmit()');await until(()=>evaluate('document.querySelectorAll("[data-rename]").length===1'));
  await evaluate('document.querySelector(".archive-group-dialog [data-close]").click();const select=document.querySelector("[data-conversation-group]");select.value=[...select.options].find(option=>option.textContent==="重点客户").value;select.dispatchEvent(new Event("change",{bubbles:true}))');await until(()=>evaluate('document.querySelector("[data-annotation-feedback]").textContent.includes("已移入「重点客户」")'));
  assert.equal(await evaluate('document.querySelector(".archive-thread-list .archive-conversation-badges").textContent.includes("重点客户")'),true);
  await capture('conversation-groups-desktop','.archive-keyword-search');
  await evaluate('document.querySelector("[data-conversation-group-filter]").value=document.querySelector("[data-conversation-group]").value;document.querySelector("[data-conversation-group-filter]").dispatchEvent(new Event("change",{bubbles:true}))');assert.equal(await evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length'),1);
  await evaluate('document.querySelector("[data-annotation=favorite]").click()');await until(()=>evaluate('document.querySelector("[data-annotation-feedback]").textContent.includes("已取消收藏")'));
  assert.equal(await evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length'),0);assert.equal(await evaluate('document.querySelectorAll(".archive-bubble").length'),2,'removing from a group preserves the open messages');
  await evaluate("setNav('archive-followup')");await until(()=>evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length===1'));
  assert.equal(await evaluate('document.querySelector(".archive-thread-list [data-conversation]").textContent.includes("售后跟进")'),true);
  await send('Page.navigate',{url:base+'#archive-followup'});await until(()=>evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length===1'));await evaluate('document.querySelector(".archive-thread-list [data-conversation]").click()');await until(()=>evaluate('document.querySelector("[data-conversation-group]")?.selectedOptions[0].textContent==="重点客户"'));
  assert.equal(await evaluate('document.querySelector("[data-annotation=favorite]").getAttribute("aria-pressed")'),'false');assert.equal(await evaluate('document.querySelector("[data-annotation=flag]").getAttribute("aria-pressed")'),'true');
  await evaluate("setNav('archive-customers')");await until(()=>evaluate('!!document.querySelector("#archive-search-in")'));
  await evaluate('document.querySelector("#archive-query").value="王女士";document.querySelector("#archive-search-in").value="customers";document.querySelector(".archive-keyword-search").requestSubmit()');await until(()=>evaluate('document.querySelector("[data-keyword-status]").textContent.includes("找到 2 条")'));
  assert.equal(await evaluate('document.querySelectorAll(".archive-thread-list [data-message]").length'),2);assert.equal(await evaluate('document.querySelector(".archive-thread-list mark").textContent'),'王女士');
  await capture('conversation-keyword-search','.archive-keyword-search');
  await evaluate('document.querySelector("#archive-query").value="退款进度";document.querySelector("#archive-search-in").value="messages";document.querySelector(".archive-keyword-search").requestSubmit()');await until(()=>evaluate('document.querySelector("[data-keyword-status]").textContent.includes("找到 1 条")'));
  assert.equal(await evaluate('document.querySelector(".archive-thread-list mark").textContent'),'退款进度');await evaluate('document.querySelector(".archive-thread-list [data-message]").click()');await until(()=>evaluate('!!document.querySelector(".archive-match")'));assert.equal(await evaluate('document.querySelectorAll(".archive-bubble").length'),2);
  await evaluate('document.querySelector("[data-clear-keyword]").click()');assert.equal(await evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length'),2);
  await evaluate('document.querySelector("[data-manage-conversation-groups]").click();document.querySelector("[data-group-name]").value="已回访";document.querySelector("[data-rename]").click()');await until(()=>evaluate('document.querySelector(".archive-group-dialog [role=status]").textContent.includes("名称已保存")'));
  await evaluate('window.confirm=()=>true;document.querySelector("[data-delete-group]").click()');await until(()=>evaluate('document.querySelector(".archive-group-dialog [role=status]").textContent.includes("分组已删除")'));await evaluate('document.querySelector(".archive-group-dialog [data-close]").click()');
  const state=await evaluate("api('/wecom-archive/conversations').then(rows=>rows.find(c=>c.customerId==='wm-a')).then(c=>({favorite:c.favorite,flag:c.flag,groupId:c.groupId,messageCount:c.messageCount}))");assert.deepEqual(state,{favorite:false,flag:true,groupId:null,messageCount:2});
  await send('Emulation.setDeviceMetricsOverride',{width:800,height:1050,deviceScaleFactor:1,mobile:false});assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth+2'),true);await capture('conversation-groups-narrow','.archive-keyword-search');
  assert.deepEqual(browserErrors,[]);console.log('PASS: actual UI favorite/after-sales counters, overlap and removal, custom group creation/assignment/filter/rename/delete, consolidated page and reload persistence, visible nickname/body search with highlights and context, preserved messages and narrow layout');
 }finally{ws?.close();backend.kill();chrome.kill();await wait(800);if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe browser test cleanup path');try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:20,retryDelay:200});}catch(error){console.warn('Browser test temporary directory still held by Windows; retained for inspection: '+error.code);}}
})().catch(error=>{console.error(error);process.exitCode=1;});
