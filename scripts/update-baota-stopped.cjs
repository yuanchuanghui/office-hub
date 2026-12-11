// For Baota-managed apps: stop/start the existing project in the panel, never invoke PM2 discovery.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),{parseEnv}=require('node:util'),{spawnSync,execFileSync}=require('node:child_process');
const {apply}=require('./apply-baota-archive.cjs');
const {codeEntries}=require('./baota-archive-identity.cjs');
const value=(args,key,fallback)=>args.includes(key)?args[args.indexOf(key)+1]:fallback;
const copy=(source,target)=>{if(fs.existsSync(source)){fs.mkdirSync(path.dirname(target),{recursive:true});fs.cpSync(source,target,{recursive:true,force:true});}};
function configFor(target,storage,port){
 const file=path.join(target,'.env'),env={...(fs.existsSync(file)?parseEnv(fs.readFileSync(file,'utf8')):{}),...process.env};
 const driver=storage||env.DB_DRIVER||(env.MYSQL_HOST?'mysql':'json');if(!['mysql','json'].includes(driver))throw Error('必须明确指定 --storage mysql 或 json');
 const root=path.resolve(target),dataDir=path.resolve(root,env.DATA_DIR||'data');
 return {...env,DB_DRIVER:driver,DATA_DIR:dataDir,PORT:String(port||env.PORT||8788)};
}
async function requireStopped(target,env){
 const port=Number(env.PORT);if(!Number.isInteger(port)||port<1||port>65535)throw Error('端口无效');
 for(const file of [path.join(env.DATA_DIR,'.officehub.lock'),path.join(target,'data/.officehub.lock')])if(fs.existsSync(file)){
  const pid=Number(fs.readFileSync(file,'utf8'));if(Number.isInteger(pid)&&pid>0)try{process.kill(pid,0);throw Error('数据目录仍由运行进程使用，请在宝塔停止原 OfficeHub 项目');}catch(error){if(error.code!=='ESRCH')throw error;}
 }
 await new Promise((resolve,reject)=>{const socket=net.connect({host:'127.0.0.1',port});socket.setTimeout(2000);socket.on('connect',()=>{socket.destroy();reject(Error('端口 '+port+' 仍在监听，请先停止原项目'));});socket.on('timeout',()=>{socket.destroy();reject(Error('无法确认端口是否已停止，未更新代码'));});socket.on('error',error=>error.code==='ECONNREFUSED'?resolve():reject(Error('无法确认服务已停止，未更新代码')));});
}
function dumpDatabase(env,directory){
 if(env.DB_DRIVER!=='mysql')return;
 if(!env.MYSQL_DATABASE||!env.MYSQL_USER)throw Error('MySQL备份缺少配置；请检查原 .env 中的 MYSQL_DATABASE / MYSQL_USER。代码未替换。');
 const binary=env.OFFICEHUB_MYSQLDUMP||['/www/server/mysql/bin/mysqldump','/usr/bin/mysqldump'].find(fs.existsSync)||'mysqldump';
 const output=path.join(directory,'database.sql'),fd=fs.openSync(output,'wx',0o600);
 try{const result=spawnSync(binary,['--single-transaction','--quick','--routines','--triggers','--events','--hex-blob','--no-tablespaces','--host='+String(env.MYSQL_HOST||'127.0.0.1'),'--port='+String(env.MYSQL_PORT||3306),'--user='+String(env.MYSQL_USER),String(env.MYSQL_DATABASE)],{env:{...process.env,MYSQL_PWD:env.MYSQL_PASSWORD||''},stdio:['ignore',fd,'pipe']});if(result.error||result.status!==0)throw Error('MySQL备份失败；请核对mysqldump工具及原 .env 数据库账号的备份权限。代码未替换，可启动原项目继续使用。');}finally{fs.closeSync(fd);}
 if(!fs.statSync(output).size)throw Error('MySQL备份为空，未替换代码');
}
async function main(args=process.argv.slice(2)){
 if(process.platform!=='linux')throw Error('此工具仅用于宝塔Linux服务器');
 const target=path.resolve(value(args,'--target','/www/wwwroot/office-hub')),source=path.resolve(value(args,'--source',path.resolve(__dirname,'..'))),env=configFor(target,value(args,'--storage'),value(args,'--port'));
 if(target===path.parse(target).root||!fs.existsSync(path.join(target,'package.json')))throw Error('目标不是现有OfficeHub项目');
 // Integrity check and process checks happen before any code replacement.
 apply(['--source',source,'--target',target]);await requireStopped(target,env);
 const directory=path.join(value(args,'--backup-root','/www/backup/office-hub'),'before-sync-v8-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(directory,{recursive:true,mode:0o700});
 console.log('备份目录：'+directory);dumpDatabase(env,directory);
 copy(env.DATA_DIR,path.join(directory,'data'));copy(path.join(target,'.env'),path.join(directory,'.env'));copy(path.join(target,'deploy/baota-runtime.json'),path.join(directory,'baota-runtime.json'));
 for(const entry of codeEntries)copy(path.join(target,entry),path.join(directory,'code',entry));
 fs.writeFileSync(path.join(directory,'backup.json'),JSON.stringify({format:1,target,dataDir:env.DATA_DIR,driver:env.DB_DRIVER,createdAt:new Date().toISOString(),entries:codeEntries}),{mode:0o600});
 const result=apply(['--source',source,'--target',target,'--backup-root',value(args,'--backup-root','/www/backup/office-hub'),'--apply']);
 try{execFileSync('npm',['ci','--omit=dev'],{cwd:target,stdio:'inherit'});}catch{throw Error('依赖安装未完成；备份已保存在 '+directory+'。请修复安装错误后再启动原项目。');}
 console.log(JSON.stringify({ok:true,codeUpdated:true,storage:env.DB_DRIVER,backup:directory,codeBackup:result.backup,expectedBuild:require('../backend/archive-release')}));
 console.log('请在宝塔启动原 office-hub 项目，保留原启动文件和运行配置；随后检查 /api/health 的 archiveBuild.revision。');
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={configFor,requireStopped,dumpDatabase,main};
