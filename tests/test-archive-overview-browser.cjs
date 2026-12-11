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

  await evaluate(`api('/wecom-archive/local/import',{method:'POST',body:JSON.stringify({format:'json',content:{messages:[
    {msgid:'oa-early',from:'客服甲',tolist:['客户甲'],customerId:'客户甲',conversationId:'conv-a',sentAt:'2026-12-01T08:00:00+08:00',content:'较早消息'},
    {msgid:'oa-file',from:'客服甲',tolist:['客户甲'],customerId:'客户甲',conversationId:'conv-a',sentAt:'2026-12-02T10:00:00+08:00',content:'甲的附件',type:'file',attachments:[{filename:'甲的资料.txt',mime:'text/plain',data:'dGVzdA=='}]},
    {msgid:'oa-reply',from:'客户甲',tolist:['客服甲'],customerId:'客户甲',conversationId:'conv-a',sentAt:'2026-12-02T11:00:00+08:00',content:'客户回复'},
    {msgid:'ob-file',from:'客服乙',tolist:['客户甲'],customerId:'客户甲',conversationId:'conv-b',sentAt:'2026-12-02T12:00:00+08:00',content:'乙的附件',type:'file',attachments:[{filename:'乙的资料.txt',mime:'text/plain',data:'dGVzdA=='}]},
    {msgid:'oa-future',from:'客服甲',tolist:['客户甲'],customerId:'客户甲',conversationId:'conv-a',sentAt:'2026-12-03T00:00:00+08:00',content:'下一天附件',type:'file',attachments:[{filename:'次日资料.txt',mime:'text/plain',data:'dGVzdA=='}]}
  ],contacts:[{id:'客户甲',name:'客户甲昵称'}]}})});`);
  await evaluate("setNav('archive-members')");
  await until(()=>evaluate('document.querySelectorAll("[data-member-open]").length===2'));
  assert.equal(await evaluate('[...document.querySelectorAll("[data-member-open]")].some(x=>x.dataset.memberOpen==="客户甲")'),false);
  await evaluate('[...document.querySelectorAll("[data-member-open]")].find(x=>x.dataset.memberOpen==="客服乙").click()');
  await until(()=>evaluate('document.querySelector("#archive-member")?.value==="客服乙"'));
  assert.equal(await evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length'),1);
  await evaluate('document.querySelector(".archive-thread-list [data-conversation]").click()');
  await until(()=>evaluate('document.querySelector(".archive-thread-head")?.textContent.includes("客服乙")'));
  await until(()=>evaluate('document.querySelectorAll(".archive-bubble").length===1'));
  await evaluate('document.querySelector("#archive-member").value="客服甲";document.querySelector("#archive-member").dispatchEvent(new Event("change"))');assert.equal(await evaluate('document.querySelectorAll(".archive-thread-list [data-conversation]").length'),1);
  await evaluate('document.querySelector(".archive-thread-list [data-conversation]").click()');await until(()=>evaluate('document.querySelectorAll(".archive-bubble").length===4'));

  await evaluate("setNav('archive-overview')");
  await until(()=>evaluate('!!document.querySelector("#archive-overview-filter")&&document.querySelectorAll("#archive-overview-cards button").length>0'));
  const selectRange=()=>evaluate(`(()=>{const f=document.querySelector('#archive-overview-filter');f.elements.from.value='2026-12-02';f.elements.to.value='2026-12-02';f.elements.member.value='客服甲';f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));})()`);
  await selectRange();await until(()=>evaluate('document.querySelector("#archive-overview-status")?.textContent.includes("2 条消息")'));
  await evaluate('document.querySelector("#archive-overview-cards [data-overview-view=files]").click()');
  await until(()=>evaluate('document.querySelectorAll("[data-file-select]").length===1'));
  assert.equal(await evaluate('document.querySelector("#archive-overview-results").textContent.includes("甲的资料.txt")'),true);
  assert.equal(await evaluate('document.querySelector("#archive-overview-results").textContent.includes("乙的资料.txt")'),false);
  await evaluate('document.querySelector("[data-file-chat]").click()');
  await until(()=>evaluate('!!document.querySelector(".archive-match")'));
  assert.equal(await evaluate('document.querySelector("#archive-member").value'),'客服甲');assert.equal(await evaluate('document.querySelector("#archive-from").value'),'2026-12-02');assert.equal(await evaluate('document.querySelectorAll(".archive-bubble").length'),2);
  await evaluate("setNav('archive-overview')");await until(()=>evaluate('document.querySelectorAll("#archive-overview-cards button").length>0'));
  await selectRange();await until(()=>evaluate('document.querySelector("#archive-overview-status")?.textContent.includes("2 条消息")'));
  await evaluate('document.querySelector("#archive-overview-cards [data-overview-view=files]").click()');await until(()=>evaluate('!!document.querySelector("[data-file-delete]")'));
  await evaluate('document.querySelector("[data-file-delete]").click()');await until(()=>evaluate('document.querySelector("#archive-overview-delete-apply")?.disabled===false'));
  assert.equal(await evaluate('document.querySelector("#archive-overview-delete-status").textContent.includes("1 个附件")'),true);
  await evaluate('document.querySelector("#archive-overview-filter").elements.from.value="2026-12-01";document.querySelector("#archive-overview-filter").elements.from.dispatchEvent(new Event("input",{bubbles:true}))');assert.equal(await evaluate('document.querySelector("#archive-overview-delete-apply").disabled'),true,'changing filters invalidates preview');
  await selectRange();await until(()=>evaluate('document.querySelector("#archive-overview-status")?.textContent.includes("2 条消息")&&!document.querySelector("#archive-overview-results").hasAttribute("data-refreshing")'));await until(()=>evaluate('!!document.querySelector("[data-file-delete]")'));await evaluate('document.querySelector("[data-file-delete]").click()');await until(()=>evaluate('document.querySelector("#archive-overview-delete-apply")?.disabled===false'));
  await evaluate('window.confirm=()=>true;document.querySelector("#archive-overview-delete-apply").click()');await until(()=>evaluate('document.querySelector("#archive-overview-delete-status")?.textContent.includes("删除完成")'));
  assert.equal(await evaluate('document.querySelectorAll("[data-file-select]").length'),0);
  const counts=await evaluate(`Promise.all([api('/wecom-archive/messages?from=2026-12-02&to=2026-12-02&member='+encodeURIComponent('客服甲')),api('/wecom-archive/files'),api('/wecom-archive/files?from=2026-12-02&to=2026-12-02&member='+encodeURIComponent('客服乙'))]).then(([m,f,b])=>({messages:m.total,files:f.total,otherEmployeeFiles:b.total}))`);
  assert.deepEqual(counts,{messages:2,files:2,otherEmployeeFiles:1});
  await evaluate('document.querySelector("#archive-overview-tabs [data-overview-view=messages]").click()');await until(()=>evaluate('document.querySelectorAll("[data-overview-message]").length===2'));
  // Observe real timer: overview controls and list remain mounted when no data changed.
  await evaluate('window.overviewRoot=document.querySelector("#archive-overview-filter");window.overviewList=document.querySelector("#archive-overview-results");window.overviewRow=document.querySelector("[data-overview-message]")');
  await wait(16500);assert.equal(await evaluate('overviewRoot===document.querySelector("#archive-overview-filter")&&overviewList===document.querySelector("#archive-overview-results")&&overviewRow===document.querySelector("[data-overview-message]")'),true);
  // Query 60 videos across pages, then delete only customer videos in the full range.
  await evaluate(`api('/wecom-archive/local/import',{method:'POST',body:JSON.stringify({format:'json',content:{messages:[...Array.from({length:60},(_,i)=>({msgid:'perf-video-'+i,from:'客服甲',tolist:['客户甲'],customerId:'客户甲',conversationId:'perf-customer',sentAt:'2026-12-02T10:00:00+08:00',content:'video-'+i,type:'video',attachments:[{filename:'video-'+i+'.mp4',mime:'video/mp4',data:'dGVzdA=='}]})),...['voice','image'].map(type=>({msgid:'perf-'+type,from:'客服甲',tolist:['客户甲'],customerId:'客户甲',conversationId:'perf-customer',sentAt:'2026-12-02T10:01:00+08:00',content:type,type,attachments:[{filename:type+'.bin',mime:type==='voice'?'audio/mpeg':'image/png',data:'dGVzdA=='}]})),{msgid:'perf-internal',from:'客服甲',tolist:['客服乙'],conversationId:'perf-internal',kind:'internal',sentAt:'2026-12-02T10:00:00+08:00',content:'internal video',type:'video',attachments:[{filename:'internal.mp4',mime:'video/mp4',data:'dGVzdA=='}]}]}})});setNav('archive-overview');`);
  await until(()=>evaluate('!!document.querySelector("#archive-overview-filter")&&document.querySelectorAll("#archive-overview-cards button").length>0'));
  assert.deepEqual(await evaluate(`archiveRecentRange(1,new Date('2026-03-31T10:00:00Z'))`),{from:'2026-02-28',to:'2026-03-31'});
  for(const months of [1,3,6]){await evaluate(`document.querySelector('[data-recent-months="${months}"]').click()`);assert.equal(await evaluate('!!document.querySelector("#archive-overview-filter").elements.from.value'),true);await until(()=>evaluate('!document.querySelector("#archive-overview-results").hasAttribute("data-refreshing")'));}
  await evaluate(`(()=>{const form=document.querySelector('#archive-overview-filter');form.elements.from.value='2026-12-02';form.elements.to.value='2026-12-02';form.elements.kind.value='customer';form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));})()`);
  await until(()=>evaluate('!document.querySelector("#archive-overview-results").hasAttribute("data-refreshing")'));
  await evaluate(`const size=document.querySelector('.archive-detail-page-size select');size.value='50';size.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#archive-overview-tabs [data-overview-view=files]').click()`);await until(()=>evaluate('document.querySelectorAll("[data-file-select]").length===50'));
  await evaluate(`window.performanceApi=api;window.statsRequests=0;api=async function(url,options){if(url.startsWith('/wecom-archive/stats'))statsRequests++;return performanceApi(url,options);};window.firstPageRow=document.querySelector('[data-file-select]');[...document.querySelectorAll('#archive-overview-pages button')].find(x=>x.textContent==='下一页').click();`);
  assert.equal(await evaluate('firstPageRow.isConnected'),true,'keep current page mounted while loading');
  await until(()=>evaluate('!document.querySelector("#archive-overview-results").hasAttribute("data-refreshing")&&document.querySelectorAll("[data-file-select]").length<50'));
  assert.equal(await evaluate('statsRequests'),0,'paging reuses statistics instead of re-querying the whole range');
  assert.equal(await evaluate('document.querySelector(".archive-loading")===null'),true);
  await evaluate(`document.querySelector('[data-cleanup-kind=video]').click();document.querySelector('#archive-overview-delete-preview').click()`);
  await until(()=>evaluate('document.querySelector("#archive-overview-delete-apply").disabled===false'));
  assert.equal(await evaluate('document.querySelector("#archive-overview-delete-status").textContent.includes("60 个附件")'),true,'all pages are included');
  await evaluate(`window.confirm=()=>true;document.querySelector('#archive-overview-delete-apply').click()`);await until(()=>evaluate('document.querySelector("#archive-overview-delete-status").textContent.includes("删除完成")'));
  const remaining=await evaluate(`Promise.all([api('/wecom-archive/files?kind=customer&fileType=video'),api('/wecom-archive/files?kind=internal&fileType=video'),api('/wecom-archive/files?fileType=voice'),api('/wecom-archive/files?fileType=image')]).then(rows=>rows.map(x=>x.total))`);
  assert.deepEqual(remaining,[0,1,1,1]);
  for(const kind of ['voice','image','all']){await evaluate(`document.querySelector('[data-cleanup-kind=${kind}]').click()`);assert.deepEqual(await evaluate('[...document.querySelectorAll("#archive-overview-delete-types input:checked")].map(x=>x.value)'),kind==='all'?['image','voice','video','file']:[kind]);}
  console.log('PASS: 60-video pagination retains old rows and reuses statistics; full-range customer-only deletion spans all pages and preserves internal videos/audio/images; month/quarter/half-year and media shortcuts');
  const screenshot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});if(process.env.OFFICEHUB_TEST_SCREENSHOT)fs.writeFileSync(process.env.OFFICEHUB_TEST_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
  console.log('PASS: real HTTP browser imported employees selectable; receiver/customer distinction; per-employee conversations; overview date/member filters, clickable file/message details, scoped file deletion preview/confirmation, preview invalidation, preserved other files/text, stable 15-second overview');
 }finally{ws?.close();backend.kill();chrome.kill();await wait(800);if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe browser test cleanup path');try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:20,retryDelay:200});}catch(error){console.warn('Browser test temporary directory still held by Windows; retained for inspection: '+error.code);}}
})().catch(error=>{console.error(error);process.exitCode=1;});
