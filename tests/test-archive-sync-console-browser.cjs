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
 const backend=spawn(process.execPath,['--require',path.join(__dirname,'fixtures/archive-sync-pause.cjs'),'backend/server.js'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,DATA_DIR:path.join(temp,'data'),DB_DRIVER:'json',PORT:String(apiPort),HOST:'127.0.0.1',NODE_ENV:'test',OFFICEHUB_SERVE_FRONTEND:'true'},stdio:'ignore'});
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

  await evaluate(`window.fixtureMembers=Array.from({length:57},(_,i)=>({id:'employee-'+String(i).padStart(3,'0'),userId:'employee-'+String(i).padStart(3,'0'),name:i<4?'官方员工'+i:'待识别员工',nameScript:i<4?'chinese':'none',identityStatus:i<4?'official':i===4?'failed':'unresolved',identityLabel:i<4?'官方姓名已识别':i===4?'姓名获取失败':'姓名尚未识别',identityReason:i<4?'官方通讯录已返回姓名':'/cgi-bin/user/get 权限不足，请检查自建应用可见范围',identityError:i===4?{code:48002,message:'/cgi-bin/user/get 返回 48002：permission denied',location:'企业微信管理后台 → 自建应用 → 可见范围'}:null,authorizationStatus:i<4?'authorized':i<8?'not_authorized':'unknown',authorizationLabel:i<4?'官方已确认存档授权':i<8?'未在最新完整授权名单中':'存档授权尚未核实',enabled:i<4,source:'wecom',departmentIds:['2'],departmentNames:i<4?['客服部']:[],messageCount:12,conversationCount:1}));window.consoleApi=api;window.requestedSync=[];api=async function(url,options){if(url==='/wecom-archive/members')return fixtureMembers;if(url==='/wecom-archive/conversations')return [{id:'fixture-conversation',memberId:'employee-008',customerId:'wm-fixture',kind:'customer',participants:['employee-008','wm-fixture'],name:'客户昵称',employee:{id:'employee-008',name:'待识别员工'},customer:{id:'wm-fixture',nickname:'客户昵称'},messageCount:1,lastMessageAt:'2026-12-09T10:00:00Z'}];if(url.startsWith('/wecom-archive/messages?'))return {items:[{id:'fixture-message',from:'employee-008',to:['wm-fixture'],conversationId:'fixture-conversation',type:'text',sentAt:'2026-12-09T10:00:00Z',sender:{id:'employee-008',name:'待识别员工',kind:'employee'},employee:{id:'employee-008'},summary:'仅在浏览器中使用的测试内容',payload:{text:{content:'仅在浏览器中使用的测试内容'}}}],total:1,offset:0};if(url==='/wecom-archive/identity-sync')requestedSync.push(JSON.parse(options.body).operation);return consoleApi(url,options);};setNav('archive-members');`);
  await until(()=>evaluate('document.querySelectorAll("[data-member-record]").length===4'));
  assert.equal(await evaluate('document.querySelector("#archive-member-state").value'),'authorized');
  assert.equal(await evaluate('document.querySelector("#archive-sync-scope").value'),'authorized');
  await evaluate('document.querySelector("#archive-member-state").value="all";document.querySelector("#archive-member-state").dispatchEvent(new Event("change"))');
  assert.equal(await evaluate('document.querySelector("#archive-sync-results pre")===null'),true,'raw JSON is not the primary UI');
  assert.equal(await evaluate('document.querySelector("#archive-member-page-label").textContent'),'1–25 / 57 条');
  const layout=await evaluate(`(()=>{const row=document.querySelector('[data-member-record]'),avatar=row.querySelector('.archive-avatar').getBoundingClientRect(),cells=[...row.children].map(c=>c.getBoundingClientRect());return {avatarWidth:avatar.width,avatarHeight:avatar.height,avatarOverflow:avatar.width>cells[0].width/2,columns:cells.length,bodyOverflow:document.documentElement.scrollWidth>innerWidth+2};})()`);
  assert.equal(layout.avatarWidth,38);assert.equal(layout.avatarHeight,38);assert.equal(layout.columns,5);assert.equal(layout.avatarOverflow,false);assert.equal(layout.bodyOverflow,false);
  assert.equal(await evaluate('document.querySelector("[data-member-record=employee-004]").textContent.includes("未在最新完整授权名单中")'),true);
  assert.equal(await evaluate('document.querySelector("[data-member-record=employee-008]").textContent.includes("存档授权尚未核实")'),true);
  await evaluate('document.querySelector("#archive-member-next").click()');assert.equal(await evaluate('document.querySelector("#archive-member-page-label").textContent'),'26–50 / 57 条');
  await evaluate('document.querySelector("#archive-member-next").click()');
  assert.equal(await evaluate('document.querySelector("#archive-member-page-label").textContent'),'51–57 / 57 条');
  assert.equal(await evaluate('document.querySelector("#archive-member-next").disabled'),true);
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#archive-member-next")).cursor'),'default');
  await evaluate('document.querySelector("#archive-member-next").click()');
  assert.equal(await evaluate('document.querySelector("#archive-member-page-label").textContent'),'51–57 / 57 条');
  await until(()=>evaluate('!document.querySelector(".archive-daily-settings fieldset").disabled'));
  await evaluate('document.querySelector(".archive-daily-settings").open=true;document.querySelector("[data-daily-section=groups]").click()');
  await until(()=>evaluate('api("/wecom-archive/identity-daily").then(x=>!x.sections.includes("groups"))'));
  await evaluate('document.querySelector("#archive-member-state").value="authorized";document.querySelector("#archive-member-state").dispatchEvent(new Event("change"))');assert.equal(await evaluate('document.querySelectorAll("[data-member-record]").length'),4);
  await evaluate('document.querySelector("#archive-member-state").value="all";document.querySelector("#archive-member-state").dispatchEvent(new Event("change"));document.querySelector("#archive-member-name-state").value="unidentified";document.querySelector("#archive-member-name-state").dispatchEvent(new Event("change"))');assert.equal(await evaluate('document.querySelector("#archive-member-page-label").textContent'),'1–25 / 53 条');
  // Execute every real button against an isolated HTTP backend. Missing secrets are clear partial results, never a route 404.
  for(const operation of ['members','directory','departments','history','customers','groups','repair','all']){
   await evaluate(`document.querySelector('[data-sync=${operation}]').click()`);
   await until(()=>evaluate(`requestedSync.includes('${operation}')&&document.querySelector('[data-sync=${operation}]').disabled===false`));
   assert.equal(await evaluate('document.querySelector("#archive-sync-feedback").textContent.includes("会话存档接口不存在")'),false,operation+' route');
  }
  assert.deepEqual(await evaluate('requestedSync'),['members','directory','departments','history','customers','groups','repair','all']);
  assert.equal(await evaluate('document.querySelector("#archive-sync-feedback").textContent.includes("Secret")'),true,'configuration reason is shown');
  await evaluate('window.confirm=()=>true;document.querySelector("#archive-rebuild").click()');await until(()=>evaluate('document.querySelector("#archive-sync-message").textContent.includes("索引重建完成")'));
  await until(()=>evaluate('document.querySelectorAll("#archive-index-backup option").length>1'));
  await evaluate('document.querySelector("#archive-index-restore").open=true;document.querySelector("#archive-index-backup").selectedIndex=1;document.querySelector("#archive-index-restore-preview").click()');
  await until(()=>evaluate('document.querySelector("#archive-index-restore [role=status]").textContent.includes("索引已恢复")'));
  assert.equal(await evaluate('document.querySelector("#archive-index-restore-preview").disabled'),false);
  // Static frontend paired with an old backend gets an explicit version warning before a write.
  await evaluate(`window.goodConsoleApi=api;api=async function(url,options){if(url==='/wecom-archive/capabilities')return {protocol:3,revision:'old-backend'};return goodConsoleApi(url,options);};document.querySelector('[data-sync=directory]').click();`);
  await until(()=>evaluate('document.querySelector("#archive-sync-message").textContent.includes("前后端版本不一致")'));
  assert.equal(await evaluate('requestedSync.length'),8,'no sync POST against incompatible backend');
  await evaluate(`api=goodConsoleApi;document.querySelector('#archive-member-name-state').value='all';document.querySelector('#archive-member-name-state').dispatchEvent(new Event('change'));document.querySelector('#archive-member-state').value='all';document.querySelector('#archive-member-state').dispatchEvent(new Event('change'));`);
  if(process.env.OFFICEHUB_TEST_SCREENSHOT){const capture=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(process.env.OFFICEHUB_TEST_SCREENSHOT,Buffer.from(capture.data,'base64'));await evaluate('document.querySelector(".archive-member-directory").scrollIntoView({block:"start"})');const tableCapture=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(process.env.OFFICEHUB_TEST_SCREENSHOT.replace('.png','-directory.png'),Buffer.from(tableCapture.data,'base64'));}
  await evaluate("setNav('archive-search')");await until(()=>evaluate('document.querySelectorAll("[data-employee]").length===4'));assert.equal(await evaluate('document.querySelector("#archive-chat-scope").value'),'authorized');await evaluate('document.querySelector("#archive-chat-scope").value="all";document.querySelector("#archive-chat-scope").dispatchEvent(new Event("change"))');
  const options=await evaluate('[...document.querySelector("#archive-member").options].filter(x=>x.value).map(x=>x.textContent)');assert.equal(new Set(options).size,57,'unidentified dropdown entries include distinct original IDs');
  await evaluate('document.querySelector("#archive-employee-query").value="employee-008";document.querySelector("#archive-employee-query").dispatchEvent(new Event("input"))');assert.equal(await evaluate('document.querySelectorAll("[data-employee]").length'),1);
  await evaluate('document.querySelector("[data-employee=employee-008]").click();document.querySelector("[data-conversation]").click()');await until(()=>evaluate('document.querySelector("#archive-thread-state")?.textContent.includes("存档授权尚未核实")'));
  assert.equal(await evaluate('document.querySelector("#archive-thread-state").textContent.includes("employee-008")'),true);assert.equal(await evaluate('document.querySelector(".archive-bubble small").textContent.includes("employee-008")'),true);
  assert.equal(await evaluate('document.querySelector(".archive-employee-list .archive-avatar").getBoundingClientRect().width'),34);
  await send('Emulation.setDeviceMetricsOverride',{width:800,height:1000,deviceScaleFactor:1,mobile:false});await evaluate("setNav('archive-members')");await until(()=>evaluate('!!document.querySelector(".archive-member-table")'));assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth+2'),true,'table uses local scroll without page overflow');
  await evaluate("setNav('archive-storage')");await until(()=>evaluate('!!document.querySelector(".archive-storage-table")'));assert.equal(await evaluate('document.querySelector("#archive-storage-report").textContent.includes("服务器")'),true);await evaluate('document.querySelector("#archive-storage-measure").click()');await until(()=>evaluate('document.querySelector("#archive-storage-measure").disabled===false'));assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth+2'),true,'storage tables scroll locally');
  await evaluate('api("/wecom-archive/config",{method:"PUT",body:JSON.stringify({corpId:"pause-test",secret:"fixture-only",appSecret:"fixture-directory"})})');
  await evaluate('setNav("archive-members")');
  await until(()=>evaluate('!!document.querySelector("#archive-mapping")?.onsubmit'));
  await evaluate('document.querySelector("[data-sync=members]").click()');
  await until(()=>evaluate('document.querySelector("#archive-sync-control")?.hidden===false'));
  await evaluate('document.querySelector("#archive-sync-control").click()');
  await until(()=>evaluate('document.querySelector("#archive-sync-feedback-title")?.textContent==="同步已暂停"'));
  await send('Page.navigate',{url:base+'?paused=1#archive-members'});
  await until(()=>evaluate('document.querySelector("#archive-sync-control")?.textContent==="继续同步"'));
  assert.equal(await evaluate('document.querySelector("[data-daily-section=groups]").checked'),false);
  await evaluate('document.querySelector("#archive-sync-control").click()');
  await until(()=>evaluate('document.querySelector("#archive-sync-feedback-title")?.textContent==="同步完成"'));
  console.log('PASS: real browser pause, refresh, resume and completion; daily selections persist; final page stays disabled');
  console.log('PASS: actual HTTP clicks for all eight sync buttons, index rebuild and backup restore; explicit incomplete credentials/version mismatch; aligned fixed avatars and five-column paginated directory; 57 distinct unresolved IDs; name/authorization filters and chat status; responsive layout');
 }finally{ws?.close();backend.kill();chrome.kill();await wait(800);if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe browser test cleanup path');try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:20,retryDelay:200});}catch(error){console.warn('Browser test temporary directory still held by Windows; retained for inspection: '+error.code);}}
})().catch(error=>{console.error(error);process.exitCode=1;});
