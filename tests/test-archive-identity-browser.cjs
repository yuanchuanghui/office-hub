// Optional local browser regression check. Run directly when Chrome/Edge is installed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {spawn}=require('node:child_process');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const freePort=()=>new Promise(resolve=>{const server=net.createServer();server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));});});
const browser=[process.env.OFFICEHUB_TEST_BROWSER,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean).find(fs.existsSync);
if(!browser)throw Error('Chrome/Edge not found');
(async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-config-browser-'));
 const apiPort=await freePort(),debugPort=await freePort();
 const backend=spawn(process.execPath,['backend/server.js'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,DATA_DIR:path.join(temp,'data'),DB_DRIVER:'json',PORT:String(apiPort),HOST:'127.0.0.1',NODE_ENV:'test',OFFICEHUB_SERVE_FRONTEND:'true'},stdio:'ignore'});
 const chrome=spawn(browser,['--headless=new','--no-sandbox','--disable-features=RendererCodeIntegrity','--disable-gpu','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND,MAP fonts.gstatic.com ~NOTFOUND','--user-data-dir='+path.join(temp,'profile'),'--remote-debugging-port='+debugPort,'about:blank'],{stdio:'ignore'});
 let ws,sequence=0;const pending=new Map();
 try{
  let target;
  for(let i=0;i<100;i++){try{const list=await (await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json();target=list.find(x=>x.type==='page');if(target)break;}catch{}await wait(100);}
  assert(target,'browser did not start');
  ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  ws.addEventListener('message',event=>{const data=JSON.parse(event.data);if(!data.id)return;const job=pending.get(data.id);if(job){pending.delete(data.id);data.error?job.reject(Error(data.error.message)):job.resolve(data.result);}});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},20000);pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});ws.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
  const until=async(fn)=>{let last;for(let i=0;i<120;i++){try{const value=await fn();if(value)return value;last=value;}catch(error){last=error.message;}await wait(100);}throw Error('browser state timed out: '+last);};
  await send('Emulation.setDeviceMetricsOverride',{width:1680,height:1100,deviceScaleFactor:1,mobile:false});console.log('browser connected');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*fonts.googleapis.com*','*fonts.gstatic.com*']});
  await until(async()=>{try{return (await fetch('http://127.0.0.1:'+apiPort+'/api/health')).ok;}catch{return false;}});
  console.log('backend ready');const base='http://127.0.0.1:'+apiPort+'/';
  await send('Page.navigate',{url:base});
  await until(()=>evaluate('!!document.querySelector(".page-wrap")'));
  await evaluate('fetch("/api/auth/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:"config-browser@example.test",password:"123456"})}).then(r=>r.ok)');
  await send('Page.navigate',{url:base+'?isolated-browser=1#archive-config'});
  await until(()=>evaluate('!!document.querySelector("#archive-config-form input[name=corpName]")'));

  assert.equal(await evaluate('!!currentUser&&!document.querySelector(".auth-cover")'),true);console.log('config page ready');
  // Fixture responses exist only inside this isolated browser; no production messages are seeded.
  await evaluate(`window.originalApi=api;api=async function(url,options){
    if(url==='/wecom-archive/conversations')return [
      {id:'ca',kind:'customer',memberId:'alice',customerId:'wm-c',participants:['alice','wm-c'],employee:{id:'alice',name:'张员工'},customer:{id:'wm-c',name:'张客服备注',nickname:'同一客户',remark:'张客服备注'},name:'张客服备注',messageCount:2,lastMessageAt:'2026-12-09T10:00:00Z',lastSummary:'张的消息 <svg viewBox=\"0 0 32 32\"><path/></svg>',tags:['标签A']},
      {id:'cb',kind:'customer',memberId:'bob',customerId:'wm-c',participants:['bob','wm-c'],employee:{id:'bob',name:'李员工'},customer:{id:'wm-c',name:'李客服备注',nickname:'同一客户',remark:'李客服备注'},name:'李客服备注',messageCount:2,lastMessageAt:'2026-12-09T11:00:00Z',lastSummary:'李的消息',tags:['标签B']}
    ];
    if(url==='/wecom-archive/members')return [{id:'alice',name:'张员工',alias:'张',departmentIds:['2'],departmentNames:['客服部'],enabled:true,customerCount:1},{id:'bob',name:'李员工',departmentIds:['3'],departmentNames:['销售部'],enabled:true,customerCount:1}];
    if(url==='/wecom-archive/contacts')return [{id:'wm-c',name:'同一客户',tags:['标签A','标签B']}];
    if(url.startsWith('/wecom-archive/messages')) {const u=new URL(url,location.origin),c=u.searchParams.get('conversation')||'ca';return {total:2,offset:0,items:[{id:'m1',conversationId:c,from:c==='ca'?'alice':'bob',type:'text',sentAt:'2026-12-09T10:00:00Z',summary:'员工消息',sender:{kind:'employee',name:c==='ca'?'张员工':'李员工'},employee:{id:c==='ca'?'alice':'bob'},payload:{text:{content:'员工消息'}}},{id:'m2',conversationId:c,from:'wm-c',type:'text',sentAt:'2026-12-09T10:01:00Z',sender:{kind:'customer',name:'同一客户'},summary:'客户回复',payload:{text:{content:'客户回复 &lt;svg&gt;&lt;path/&gt;&lt;/svg&gt;'}}}]};}
    if(url.startsWith('/wecom-archive/contacts/wm-c'))return {externalId:'wm-c',nickname:'同一客户',name:'张客服备注',remark:'张客服备注',status:'active',relations:[{userId:'alice',employee:'张员工',remark:'张客服备注',tags:['标签A'],createdAt:'2026-12-09T10:00:00Z'}],conversations:[{id:'ca',memberId:'alice',employee:'张员工',lastMessageAt:'2026-12-09T10:00:00Z'}]};
    return originalApi(url,options);
  };setNav('archive-customers');`);
  console.log('fixture installed');await until(()=>evaluate('!!document.querySelector("[data-employee=alice]")'));console.log('chat ready');
  assert.equal(await evaluate('document.querySelectorAll(".archive-chat > aside,.archive-chat > section").length'),3);
  assert.equal(await evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length'),1);
  assert.equal(await evaluate('document.querySelector(".archive-thread-list [data-conversation]").dataset.conversation'),'ca');
  await evaluate('document.querySelector("[data-conversation=ca]").click()');
  await until(()=>evaluate('document.querySelectorAll(".archive-bubble").length===2'));
  assert.equal(await evaluate('document.querySelector(".archive-thread-list").innerText.includes("张的消息 [SVG 图形]")'),true);
  assert.equal(await evaluate('document.querySelector(".archive-messages").innerText.includes("客户回复 [SVG 图形]")'),true);
  assert.equal(await evaluate('!!document.querySelector(".archive-chat svg")'),false);
  assert.equal(await evaluate('document.querySelectorAll(".archive-bubble-outgoing").length'),1);
  assert.equal(await evaluate('document.querySelectorAll(".archive-bubble-incoming").length'),1);
  assert.equal(await evaluate('document.querySelector(".archive-thread-head").textContent.includes("张员工")'),true);
  assert.equal(await evaluate(`document.querySelector("[data-conversation=ca]").getAttribute("aria-pressed")`),'true');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector("[data-conversation=ca]")).backgroundColor`),'rgb(226, 236, 255)');
  await evaluate('document.querySelector("#archive-customer-detail").click()');
  await until(()=>evaluate('!!document.querySelector("dialog[open]")'));
  assert.equal(await evaluate('document.querySelector("dialog").textContent.includes("张客服备注")'),true);
  await evaluate('document.querySelector("dialog [data-close]").click();document.querySelector("[data-employee=bob]").click()');
  assert.equal(await evaluate('document.querySelector(".archive-thread-list [data-conversation]").dataset.conversation'),'cb');
  assert.equal(await evaluate('document.querySelectorAll(".archive-bubble").length'),0);
  await evaluate('document.querySelector("[data-conversation=cb]").click()');
  await until(()=>evaluate('document.querySelector(".archive-thread-head")?.textContent.includes("李员工")'));
  await evaluate('document.querySelector("#archive-employee-query").value="张";document.querySelector("#archive-employee-query").dispatchEvent(new Event("input"))');
  assert.equal(await evaluate('document.querySelectorAll("[data-employee]").length'),1);
  assert.equal(await evaluate('document.querySelector("[data-employee]").dataset.employee'),'alice');
  const avatars=await evaluate(`(()=>{const target=document.createElement('div');target.innerHTML=archiveAvatar('<svg><path /></svg>','<svg>')+archiveAvatar('javascript:alert(1)','李老师')+archiveAvatar('https://example.invalid/test.jpg','张老师');document.body.append(target);const image=target.querySelector('img'),before=target.textContent;image.dispatchEvent(new Event('error'));const result={imagesBefore:!!image,imagesAfter:target.querySelectorAll('img').length,svg:!!target.querySelector('svg'),text:before};target.remove();return result;})()`);
  assert.equal(avatars.svg,false);assert.equal(avatars.imagesBefore,true);assert.equal(avatars.imagesAfter,0);assert(!avatars.text.includes('<svg>'));
  // A slow response for the previous employee must never replace the current thread.
  await evaluate(`archiveInvalidateReads();window.raceApi=api;window.delayed=null;api=async function(url,options){if(url.includes('conversation=ca'))return new Promise(resolve=>{window.delayed=async()=>resolve(await raceApi(url,options))});return raceApi(url,options)};document.querySelector('#archive-member').value='alice';document.querySelector('#archive-member').dispatchEvent(new Event('change'));document.querySelector('[data-conversation=ca]').click();`);
  await until(()=>evaluate('!!window.delayed'));
  await evaluate(`document.querySelector('#archive-member').value='bob';document.querySelector('#archive-member').dispatchEvent(new Event('change'));document.querySelector('[data-conversation=cb]').click();`);
  await until(()=>evaluate('document.querySelector(".archive-thread-head")?.textContent.includes("李员工")'));
  await evaluate('window.delayed()');await wait(100);
  assert.equal(await evaluate('document.querySelector(".archive-thread-head").textContent.includes("李员工")'),true);
  await evaluate(`api=raceApi;document.querySelector('#archive-member').value='';document.querySelector('#archive-member').dispatchEvent(new Event('change'));document.querySelector('#archive-query').value='消息';document.querySelector('#archive-search').click();`);
  await until(()=>evaluate('!!document.querySelector("[data-message=m1]")'));
  await evaluate('document.querySelector("[data-message=m1]").click()');
  await until(()=>evaluate('!!document.querySelector(".archive-match")'));
  assert.equal(await evaluate('document.querySelector("#archive-member").value'),'alice');
  assert.equal(await evaluate('document.querySelector(".archive-match").dataset.archiveMessage'),'m1');

  assert.equal(await evaluate('document.querySelectorAll(".archive-thread-list [aria-pressed=true]").length'),1);
  assert.equal(await evaluate('document.querySelector(".archive-thread-list [aria-pressed=true]").dataset.message'),'m1');
  // Exercise the real 15-second timer, including incremental updates and revocation.
  await evaluate(`window.pollApi=api;window.pollCount=0;window.extraArchiveMessage=false;api=async function(url,options){const result=await pollApi(url,options);if(url==='/wecom-archive/conversations'){pollCount++;if(extraArchiveMessage)return result.map(c=>c.id==='ca'?{...c,messageCount:3,lastSummary:'新消息',lastMessageAt:'2026-12-09T10:02:00Z'}:c);}if(extraArchiveMessage&&url.includes('/wecom-archive/messages?conversation=ca'))return {...result,total:3,items:[...result.items,{id:'m3',conversationId:'ca',from:'wm-c',type:'text',sentAt:'2026-12-09T10:02:00Z',sender:{kind:'customer',name:'同一客户'},summary:'新消息',payload:{text:{content:'新消息'}}}]};return result;};window.stableArchiveRoot=document.querySelector('#archive-body');window.stableArchiveThread=document.querySelector('#archive-thread-content');window.stableArchiveBubble=document.querySelector('[data-archive-message=m1]');window.stableArchiveNote=document.querySelector('#archive-note');stableArchiveNote.value='尚未保存的阅读备注';stableArchiveNote.blur();document.querySelector('.archive-messages').style.minHeight='1600px';document.querySelector('.archive-thread').scrollTop=180;window.archiveReadingScroll=document.querySelector('.archive-thread').scrollTop;window.mediaNode=document.createElement('video');stableArchiveBubble.append(mediaNode);`);
  await wait(16500);
  assert.equal(await evaluate('pollCount>0'),true,'real timer must poll archive data');
  assert.equal(await evaluate('document.querySelector("#archive-body")===stableArchiveRoot'),true);
  assert.equal(await evaluate('document.querySelector("#archive-thread-content")===stableArchiveThread'),true);
  assert.equal(await evaluate('document.querySelector("[data-archive-message=m1]")===stableArchiveBubble'),true);
  assert.equal(await evaluate('mediaNode.isConnected'),true);
  assert.equal(await evaluate('document.querySelector("#archive-note")===stableArchiveNote&&stableArchiveNote.value==="尚未保存的阅读备注"'),true);
  assert.equal(await evaluate('document.querySelector("#archive-member").value'),'alice');
  assert.equal(await evaluate('document.querySelector(".archive-thread").scrollTop===archiveReadingScroll'),true);
  await evaluate('extraArchiveMessage=true;refresh()');
  assert.equal(await evaluate('document.querySelectorAll("[data-archive-message=m3]").length'),1);
  await evaluate('refresh()');
  assert.equal(await evaluate('document.querySelectorAll("[data-archive-message=m3]").length'),1,'no duplicate messages');
  assert.equal(await evaluate('document.querySelector("[data-archive-message=m1]")===stableArchiveBubble&&mediaNode.isConnected'),true);
  assert.equal(await evaluate('stableArchiveNote.value'),'尚未保存的阅读备注');
  assert.equal(await evaluate('document.querySelector(".archive-thread").scrollTop===archiveReadingScroll'),true,'preserve reader position');
  assert.equal(await evaluate('document.querySelector(".archive-thread-head").textContent.includes("共 3 条")'),true);
  await evaluate(`window.goodPollApi=api;api=async function(url,options){if(url==='/wecom-archive/conversations')throw Error('temporary network');return goodPollApi(url,options)};refresh();`);
  assert.equal(await evaluate('document.querySelector("[data-archive-message=m1]")===stableArchiveBubble'),true);
  await evaluate(`api=async function(url,options){if(url==='/wecom-archive/access'){const result=await goodPollApi(url,options);return {...result,isSuperadmin:false,scopes:{...result.scopes,view:false}};}return goodPollApi(url,options)};refresh();`);
  await until(()=>evaluate('!document.querySelector(".archive-chat")'));
  assert.equal(await evaluate('document.querySelector("#archive-body").textContent.includes("没有此页面权限")'),true);
  await evaluate("api=goodPollApi;loadArchiveAccess().then(()=>setNav('archive-customers'))");
  await until(()=>evaluate('!!document.querySelector(".archive-chat")'));
  console.log('PASS: real 15-second silent refresh; stable DOM/media/selection/unsaved notes/scroll; incremental messages; errors retain chat; revoke clears data');
  const screenshot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  if(process.env.OFFICEHUB_TEST_SCREENSHOT)fs.writeFileSync(process.env.OFFICEHUB_TEST_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
  console.log('PASS: isolated browser three columns; employee selection; owner-specific conversations; sender names; bubble directions; customer details; name filtering; stale response isolation');
 }finally{ws?.close();backend.kill();chrome.kill();await wait(800);if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe browser test cleanup path');try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:20,retryDelay:200});}catch(error){console.warn('Browser test temporary directory still held by Windows; retained for inspection: '+error.code);}}
})().catch(error=>{console.error(error);process.exitCode=1;});
