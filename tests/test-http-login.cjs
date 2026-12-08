const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),{spawn}=require('node:child_process');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-http-'));let app;
async function boot(optIn){
 const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));
 const base='http://127.0.0.1:'+port;
 app=spawn(process.execPath,['backend/server.js'],{cwd:path.resolve(__dirname,'..'),stdio:'ignore',windowsHide:true,env:{...process.env,DB_DRIVER:'json',DATA_DIR:directory,PORT:String(port),HOST:'127.0.0.1',NODE_ENV:'production',OFFICEHUB_ALLOWED_ORIGINS:'http://110.42.231.120:8082,https://office.test',OFFICEHUB_ALLOW_HTTP_LOGIN:String(optIn)}});
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)return base;}catch{}await new Promise(r=>setTimeout(r,80));}throw Error('Startup failed');
}
async function stop(){if(!app)return;const p=app;app=null;const done=new Promise(r=>p.once('exit',r));p.kill();await done;}
async function post(base,url,origin,cookie){return fetch(base+url,{method:'POST',headers:{'content-type':'application/json',...(origin?{origin}:{}),...(cookie?{cookie}:{})},body:JSON.stringify(url.endsWith('logout')?{}:{email:'http@test.invalid',password:'123456'})});}
(async()=>{
 let base=await boot(false);assert((await post(base,'/api/auth/register')).ok);
 let login=await post(base,'/api/auth/login','http://110.42.231.120:8082');assert(login.ok);assert.match(login.headers.get('set-cookie'),/; Secure/);await stop();
 base=await boot(true);
 assert.equal((await post(base,'/api/auth/login','http://untrusted.test')).status,403);
 assert.equal((await post(base,'/api/auth/login','http://110.42.231.120:8083')).status,403);
 login=await post(base,'/api/auth/login','http://110.42.231.120:8082');assert(login.ok);
 const header=login.headers.get('set-cookie');assert(!header.includes('; Secure'));assert(header.includes('HttpOnly'));assert(header.includes('Max-Age=2592000'));
 const cookie=header.split(';')[0];assert((await (await fetch(base+'/api/auth/me',{headers:{cookie}})).json()).user);
 const https=await post(base,'/api/auth/login','https://office.test');assert.match(https.headers.get('set-cookie'),/; Secure/);
 const noOrigin=await post(base,'/api/auth/login');assert.match(noOrigin.headers.get('set-cookie'),/; Secure/);
 const logout=await post(base,'/api/auth/logout','http://110.42.231.120:8082',cookie);assert(logout.ok);assert(logout.headers.get('set-cookie').includes('Max-Age=0'));assert(!logout.headers.get('set-cookie').includes('; Secure'));
 assert.equal((await fetch(base+'/api/state',{headers:{cookie}})).status,401);
 console.log('PASS: production secure default, exact HTTP origin/port opt-in, HTTPS remains secure, 30-day session and logout. No messages sent.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(stop);
