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




  const instrumentation=`window.navigationObservation={documentId:Date.now()+Math.random(),firstFrame:null,missingBeforeAccess:false};
   const originalFetch=window.fetch;window.fetch=async function(input,options){const url=String(input.url||input);const delay=url.includes('/wecom-archive/access')?2200:url.includes('/auth/me')?1400:/\\/api\\/state(?:\\?|$)/.test(url)?1600:0;if(delay)await new Promise(resolve=>setTimeout(resolve,delay));return originalFetch.call(this,input,options);};
   const observe=()=>{const office=document.querySelector('[data-workspace-group=office]'),archive=document.querySelector('[data-workspace-group=archive]');if(office){if(!navigationObservation.firstFrame)navigationObservation.firstFrame={office:!!office,archive:!!archive};if(!archive&&typeof archiveAccessResolved!=='undefined'&&!archiveAccessResolved)navigationObservation.missingBeforeAccess=true;}requestAnimationFrame(observe);};requestAnimationFrame(observe);`;
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument',{source:instrumentation});
  const reload=async url=>{const previous=await evaluate('window.navigationObservation?.documentId'),destination=new URL(url);destination.searchParams.set('navtest',String(Date.now()+Math.random()));await send('Page.navigate',{url:destination.href});await until(()=>evaluate(`!!window.navigationObservation&&navigationObservation.documentId!==${JSON.stringify(previous)||'undefined'}&&typeof archiveAccessResolved!=='undefined'`));};
  await reload(base+'#settings');
  await until(()=>evaluate(`!!document.querySelector('[data-workspace-group=archive]')&&typeof archiveAccessResolved!=='undefined'`));
  assert.equal(await evaluate(`archiveAccessResolved`),false,'archive shell is visible before permissions');
  await evaluate(`window.firstArchiveNode=document.querySelector('[data-workspace-group=archive]')`);
  await until(()=>evaluate(`!!currentUser&&archiveAccessResolved`));
  assert.deepEqual(await evaluate('navigationObservation.firstFrame'),{office:true,archive:true});
  assert.equal(await evaluate('navigationObservation.missingBeforeAccess'),false);
  assert.equal(await evaluate(`document.querySelector('[data-workspace-group=archive]')===firstArchiveNode`),true,'permission arrival preserves sidebar node');
  const workspaceId=await evaluate('state.workspaceId');
  const viewers=[];
  for(const name of ['allowed','denied']){const response=await fetch(base+'api/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'nav-'+name+'@example.test',password:'123456',name:'导航'+name})});const registered=await response.json();assert(registered.user);viewers.push(registered.user);await evaluate(`api('/workspaces/${workspaceId}/members',{method:'PUT',body:JSON.stringify({email:${JSON.stringify(registered.user.email)},role:'viewer'})})`);}
  await evaluate(`(async()=>{const grant={userId:${JSON.stringify(viewers[0].id)},view:true,accessMode:'all',confirmAll:true},preview=await api('/wecom-archive/permissions/preview',{method:'POST',body:JSON.stringify(grant)});await api('/wecom-archive/permissions',{method:'PUT',body:JSON.stringify({...grant,previewFingerprint:preview.fingerprint})});})()`);
  await evaluate(`api('/auth/login',{method:'POST',body:JSON.stringify({email:${JSON.stringify(viewers[0].email)},password:'123456'})})`);
  await reload(base);
  await until(()=>evaluate(`typeof archiveAccessResolved!=='undefined'&&!archiveAccessResolved&&typeof setNav==='function'&&!!document.querySelector('[data-workspace-group=archive]')`));
  await evaluate(`document.querySelector('[data-workspace-group=archive]').click();setNav('meetings')`);
  await until(()=>evaluate(`!!currentUser&&archiveAccessResolved`));assert.equal(await evaluate('currentPage'),'meetings','late permission result cannot navigate away from user-selected page');
  await reload(base);
  await until(()=>evaluate(`typeof archiveAccessResolved!=='undefined'&&!archiveAccessResolved&&!!document.querySelector('[data-workspace-group=archive]')`));
  await evaluate(`window.firstArchiveNode=document.querySelector('[data-workspace-group=archive]');firstArchiveNode.click()`);
  await until(()=>evaluate(`currentPage==='archive-customers'&&!!document.querySelector('#archive-body')`));
  assert.equal(await evaluate(`document.querySelector('[data-workspace-group=archive]')===firstArchiveNode`),true);
  assert.equal(await evaluate(`document.querySelectorAll('[data-module-page=archive-config]').length`),0,'ungranted configuration remains hidden');
  await capture('sidebar-synchronous','.sidebar');
  await evaluate(`api('/auth/login',{method:'POST',body:JSON.stringify({email:${JSON.stringify(viewers[1].email)},password:'123456'})})`);
  await reload(base);
  await until(()=>evaluate(`typeof archiveAccessResolved!=='undefined'&&!archiveAccessResolved&&!!document.querySelector('[data-workspace-group=archive]')`));
  await until(()=>evaluate(`!!currentUser&&archiveAccessResolved`));assert.equal(await evaluate(`!!document.querySelector('[data-workspace-group=archive]')`),false,'confirmed denial hides entry');
  assert.equal(await evaluate(`fetch('/api/wecom-archive/conversations').then(r=>r.status)`),403,'initial menu shell never authorizes data access');
  assert.deepEqual(await evaluate('navigationObservation.firstFrame'),{office:true,archive:true});assert.equal(await evaluate('navigationObservation.missingBeforeAccess'),false);
  assert.deepEqual(browserErrors,[]);console.log('PASS: sidebar appears in same first frame under delayed auth/state/permission requests; stable node after permission arrival; allowed viewer early click; cancelled navigation cannot return later; confirmed denial hides entry and API still returns 403');
 }finally{ws?.close();backend.kill();chrome.kill();await wait(800);if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe browser test cleanup path');try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:20,retryDelay:200});}catch(error){console.warn('Browser test temporary directory still held by Windows; retained for inspection: '+error.code);}}
})().catch(error=>{console.error(error);process.exitCode=1;});
