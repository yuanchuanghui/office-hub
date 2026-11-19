const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {spawn}=require('node:child_process'),{Storage}=require('../backend/storage'),{clientIp}=require('../backend/request-safety'),{resetSuperadmin}=require('../scripts/reset-superadmin.cjs');
const req=(peer,forwarded)=>({socket:{remoteAddress:peer},headers:{'x-forwarded-for':forwarded}});
let app;
(async()=>{
 assert.equal(clientIp(req('10.0.0.2','1.2.3.4')),'10.0.0.2');
 assert.equal(clientIp(req('::ffff:127.0.0.1','8.8.8.8, 10.0.0.2'),'127.0.0.1'),'10.0.0.2');
 assert.equal(clientIp(req('127.0.0.1','8.8.8.8, 10.0.0.2'),'127.0.0.1,10.0.0.2'),'8.8.8.8');
 assert.equal(clientIp(req('127.0.0.1','invalid'),'127.0.0.1'),'127.0.0.1');
 process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-safety-'));process.env.DB_DRIVER='json';
 let store=new Storage(),db=await store.init();db.accounts=[{id:'owner',email:'owner@test.invalid',role:'superadmin',status:'active',passwordHash:'old'}];db.sessions=[{id:'old',userId:'owner'}];await store.save(db);
 const contender=new Storage();await assert.rejects(resetSuperadmin(contender,'owner@test.invalid','123456'),/已有/);await contender.close();await store.close();
 store=new Storage();await resetSuperadmin(store,'owner@test.invalid','123456');await store.close();store=new Storage();db=await store.init();assert.equal(db.sessions.length,0);assert.equal(db.audit[0].action,'password.owner-recovery');assert.notEqual(db.accounts[0].passwordHash,'old');await store.close();
 const net=require('node:net'),listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
 app=spawn(process.execPath,['../backend/server.js'],{cwd:__dirname,env:{...process.env,PORT:String(port),HOST:'127.0.0.1',NODE_ENV:'test',OFFICEHUB_TRUSTED_PROXIES:'127.0.0.1'},stdio:'ignore'});
 const base='http://127.0.0.1:'+port;
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 const malformed=await new Promise((resolve,reject)=>{http.get({host:'127.0.0.1',port,path:'/%ZZ'},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);});assert.equal(malformed,400);assert((await fetch(base+'/api/health')).ok);
 const invalid=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:'{'});assert.equal(invalid.status,400);
 for(let i=0;i<20;i++)await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':'192.0.2.1'},body:JSON.stringify({email:'owner@test.invalid',password:'wrongpw'})});
 const limited=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':'192.0.2.1'},body:'{}'});assert.equal(limited.status,429);
 const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':'192.0.2.2'},body:JSON.stringify({email:'owner@test.invalid',password:'123456'})});assert.equal(login.status,200);
 console.log('PASS: trusted proxy chain and spoof rejection, per-client login limits, malformed URL/JSON containment, offline owner reset, exclusive lock and session revocation.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>app?.kill());
// OfficeHub tests.
