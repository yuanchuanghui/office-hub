const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),children=[];
async function port(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function ready(base){for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Service did not start');}
(async()=>{
 const apiPort=await port(),frontPort=await port(),api='http://127.0.0.1:'+apiPort,front='http://127.0.0.1:'+frontPort;
 const env={...process.env,NODE_ENV:'test',DB_DRIVER:'json',DATA_DIR:fs.mkdtempSync(path.join(os.tmpdir(),'officehub-split-')),PORT:String(apiPort),FRONTEND_PORT:String(frontPort),OFFICEHUB_API_PROXY:api,HOST:'127.0.0.1',OFFICEHUB_SERVE_FRONTEND:'false'};
 for(const entry of ['backend/server.js','frontend/dev-server.js'])children.push(spawn(process.execPath,[entry],{cwd:root,env,stdio:'ignore',windowsHide:true}));
 await ready(api);await ready(front);
 assert.equal((await fetch(api+'/')).status,404);
 const html=await (await fetch(front+'/')).text();assert(html.includes('OfficeHub'));
 for(const [,asset] of html.matchAll(/(?:src|href)="([^"#]+\.(?:js|css)(?:\?[^" ]*)?)"/g)){
  if(asset.startsWith('http'))continue;
  assert.equal((await fetch(front+'/'+asset)).status,200,asset);
 }
 for(const privateFile of ['/backend/server.js','/data/officehub.json','/.env','/shared/message.js'])assert.equal((await fetch(front+privateFile)).status,404);
 const response=await fetch(front+'/api/auth/register',{method:'POST',headers:{'content-type':'application/json',origin:front},body:JSON.stringify({email:'split@test.invalid',password:'123456',name:'Split'})});
 assert.equal(response.status,200,await response.clone().text());
 const cookie=response.headers.get('set-cookie').split(';')[0];assert(cookie.includes('officehub_session='));
 const me=await fetch(front+'/api/auth/me',{headers:{cookie}});assert.equal(me.status,200);assert.equal((await me.json()).user.email,'split@test.invalid');
 console.log('PASS: separate frontend/API, all HTML assets, shared templates, proxied registration/session, private source isolation. No real sends.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{for(const child of children)child.kill();});
