// Explicit offline migration and verification; never starts the scheduler.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Storage}=require('../backend/storage');
async function main(){
 const root=path.resolve(__dirname,'..');
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'migration-manifest.json'),'utf8'));
 const dataDir=process.env.DATA_DIR||path.join(root,'data');
 for(const name of ['officehub.json','.encryption-key']){
  const actual=crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir,name))).digest('hex');
  if(actual!==manifest.hashes['data/'+name])throw Error('文件校验失败：'+name+'。请重新完整上传原部署包。');
 }
 if(process.env.DB_DRIVER!=='mysql')throw Error('请在 .env 设置 DB_DRIVER=mysql');
 process.env.OFFICEHUB_AUTO_MIGRATE_JSON='true';
 const store=new Storage();
 try{
  const db=await store.init();
  for(const [name,count] of Object.entries(manifest.counts))if((db[name]||[]).length!==count)throw Error('迁移数量不匹配：'+name+'。请核对迁移标记和数据库，不要启动调度器。');
  console.log(JSON.stringify({ok:true,storage:'mysql',counts:manifest.counts,message:'迁移核验通过。尚未启动定时任务。'}));
 }finally{await store.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
