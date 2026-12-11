// Run on the Baota host only. Matches one existing PM2 app; never starts a second scheduler.
const fs=require('node:fs'),path=require('node:path'),{execFileSync,spawnSync}=require('node:child_process');
const {apply}=require('./apply-baota-archive.cjs');
const codeEntries=['backend','shared','scripts','frontend/dist','frontend/public','frontend/dev-server.js','deploy/migrations','tests','package.json','package-lock.json','README.md'];
const copy=(source,target)=>{if(fs.existsSync(source)){fs.mkdirSync(path.dirname(target),{recursive:true});fs.cpSync(source,target,{recursive:true,force:true});}};
function appFor(target){
 const apps=JSON.parse(execFileSync('pm2',['jlist'],{encoding:'utf8'}));
 const allowed=['backend/server.js','backend/baota-start.cjs','server.js'].map(x=>path.join(target,x));
 const matching=apps.filter(x=>allowed.includes(path.resolve(x.pm2_env?.pm_exec_path||'')));
 if(matching.length!==1)throw Error('无法唯一识别目标目录的现有 PM2 项目；请先核对宝塔项目路径。');return matching[0];
}
function runtime(target,app){
 const env={...process.env,...app.pm2_env,...app.pm2_env?.env};
 const file=path.join(target,'deploy/baota-runtime.json');
 if(app.pm2_env.pm_exec_path.endsWith('baota-start.cjs')&&fs.existsSync(file)){const c=JSON.parse(fs.readFileSync(file));env.PORT=String(c.port);env.DATA_DIR=path.join(target,'data');env.DB_DRIVER=c.storage;}
 return env;
}
function mysql(env,file,restore=false){
 const db=env.MYSQL_DATABASE;if(!db||!env.MYSQL_USER)throw Error('MySQL 备份缺少 MYSQL_DATABASE / MYSQL_USER，已停止更新。');
 const args=['--host='+String(env.MYSQL_HOST||'127.0.0.1'),'--port='+String(env.MYSQL_PORT||3306),'--user='+env.MYSQL_USER];
 const input=restore?fs.openSync(file,'r'):null;
 if(!restore)args.push('--single-transaction','--routines','--triggers','--events','--hex-blob','--result-file='+file);
 args.push(db);
 try{const result=spawnSync(restore?'mysql':'mysqldump',args,{env:{...process.env,MYSQL_PWD:env.MYSQL_PASSWORD||''},stdio:[restore?input:'ignore','ignore','pipe']});if(result.error||result.status!==0)throw Error((restore?'MySQL恢复':'MySQL备份')+'失败；请核对客户端工具与数据库权限。');}finally{if(input!==null)fs.closeSync(input);}
 if(!restore)fs.chmodSync(file,0o600);
}
function backupState(target,env,directory){
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 const dataDir=path.resolve(env.DATA_DIR||path.join(target,'data'));copy(dataDir,path.join(directory,'data'));
 copy(path.join(target,'.env'),path.join(directory,'.env'));copy(path.join(target,'deploy/baota-runtime.json'),path.join(directory,'baota-runtime.json'));
 if(String(env.DB_DRIVER||'json')==='mysql')mysql(env,path.join(directory,'database.sql'));
 return dataDir;
}
async function healthy(env){
 const port=Number(env.PORT||8787);if(!Number.isInteger(port)||port<1||port>65535)throw Error('运行端口无效');
 for(let attempt=0;attempt<30;attempt++){try{const r=await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(2000)});if(r.ok)return;}catch{}await new Promise(resolve=>setTimeout(resolve,1000));}throw Error('更新后本机健康检查失败，项目已停止；请使用备份回滚。');
}
async function main(args=process.argv.slice(2)){
 if(process.platform!=='linux')throw Error('此部署工具仅在宝塔 Linux 服务器运行。');
 const [operation,sourceArg,targetArg]=args,target=path.resolve(targetArg||'/www/wwwroot/office-hub');
 if(!['update','rollback'].includes(operation)||!sourceArg)throw Error('用法: node scripts/baota-archive-identity.cjs update <更新包目录> <项目目录> | rollback <备份目录> <项目目录>');
 const app=appFor(target),env=runtime(target,app),backupRoot=process.env.OFFICEHUB_BACKUP_ROOT||'/www/backup/office-hub';
 if(operation==='update'){
  const source=path.resolve(sourceArg);apply(['--source',source,'--target',target]); // Manifest verification before stopping anything.
  const backup=path.join(backupRoot,'identity-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(backup,{recursive:true,mode:0o700});
  execFileSync('pm2',['stop',String(app.pm_id)],{stdio:'inherit'});
  let copied=false;
  try{
   const dataDir=backupState(target,env,backup);for(const entry of codeEntries)copy(path.join(target,entry),path.join(backup,'code',entry));
   fs.writeFileSync(path.join(backup,'backup.json'),JSON.stringify({format:1,target,dataDir,driver:env.DB_DRIVER||'json',createdAt:new Date().toISOString(),entries:codeEntries}),{mode:0o600});
   console.log('完整备份目录：'+backup);copied=true;
   apply(['--source',source,'--target',target,'--apply']);
   execFileSync('npm',['ci','--omit=dev'],{cwd:target,stdio:'inherit'});
   execFileSync('pm2',['restart',String(app.pm_id)],{stdio:'inherit'});await healthy(env);console.log('更新及本机健康检查通过。原运行配置、数据库和密钥已保留。');
  }catch(error){execFileSync('pm2',['stop',String(app.pm_id)],{stdio:'ignore'});console.error(copied?'备份已完成，可执行 rollback '+backup+' '+target:'代码尚未替换，修复备份问题后可重启原 PM2 项目。');throw error;}
 }else{
  const backup=path.resolve(sourceArg),meta=JSON.parse(fs.readFileSync(path.join(backup,'backup.json'),'utf8'));
  if(meta.format!==1||path.resolve(meta.target)!==target)throw Error('备份目标与项目目录不匹配');
  execFileSync('pm2',['stop',String(app.pm_id)],{stdio:'inherit'});
  // Preserve all post-update messages before restoring the previous consistent state.
  const rescue=path.join(backupRoot,'before-rollback-'+new Date().toISOString().replace(/[:.]/g,'-'));backupState(target,env,rescue);for(const entry of codeEntries)copy(path.join(target,entry),path.join(rescue,'code',entry));
  for(const entry of codeEntries){const current=path.resolve(target,entry);if(!current.startsWith(target+path.sep))throw Error('回滚路径无效');fs.rmSync(current,{recursive:true,force:true});copy(path.join(backup,'code',entry),current);}
  const dataDir=path.resolve(meta.dataDir);if(dataDir===path.parse(dataDir).root||dataDir===target||target.startsWith(dataDir+path.sep))throw Error('数据目录回滚路径无效');
  fs.rmSync(dataDir,{recursive:true,force:true});copy(path.join(backup,'data'),dataDir);copy(path.join(backup,'.env'),path.join(target,'.env'));copy(path.join(backup,'baota-runtime.json'),path.join(target,'deploy/baota-runtime.json'));
  if(meta.driver==='mysql')mysql(env,path.join(backup,'database.sql'),true);
  execFileSync('npm',['ci','--omit=dev'],{cwd:target,stdio:'inherit'});execFileSync('pm2',['restart',String(app.pm_id)],{stdio:'inherit'});await healthy(runtime(target,app));
  console.log('已恢复升级前的一致状态。升级后的数据另存于：'+rescue);
 }
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={main,codeEntries};
