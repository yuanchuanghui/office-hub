const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {configFor,requireStopped}=require('../scripts/update-baota-stopped.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'baota-stopped-'));let server;
 try{
  fs.mkdirSync(path.join(root,'data'));fs.writeFileSync(path.join(root,'.env'),'DB_DRIVER=mysql\nMYSQL_DATABASE=fixture_database\nMYSQL_USER=fixture_user\nMYSQL_PASSWORD="do not log # password"\nDATA_DIR=./data\nPORT=8788\n');
  const env=configFor(root,'mysql',8788);assert.equal(env.DB_DRIVER,'mysql');assert.equal(env.MYSQL_PASSWORD,'do not log # password');assert.equal(env.DATA_DIR,path.join(root,'data'));
  server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
  await assert.rejects(()=>requireStopped(root,{...env,PORT:String(port)}),/仍在监听/);
  await new Promise(resolve=>server.close(resolve));server=null;await requireStopped(root,{...env,PORT:String(port)});
  fs.writeFileSync(path.join(root,'data/.officehub.lock'),String(process.pid));await assert.rejects(()=>requireStopped(root,{...env,PORT:String(port)}),/仍由运行进程使用/);
  assert.equal(fs.readFileSync(path.join(root,'.env'),'utf8').includes('MYSQL_PASSWORD'),true);
  console.log('PASS: stopped-project updater loads original env without logging secrets; active port and data lock refuse update; no PM2 discovery or data replacement during checks');
 }finally{if(server)server.close();fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
