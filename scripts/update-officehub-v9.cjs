// Run from the extracted release, outside the live installation.
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {apply}=require('./apply-baota-archive.cjs');
const {main:updateStopped}=require('./update-baota-stopped.cjs');
const {verify}=require('./verify-officehub-build.cjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function main(){
  if(process.platform!=='linux')throw Error('请在宝塔 Linux 服务器上运行');
  const target=fs.realpathSync(process.argv[2]||'/www/wwwroot/office-hub');
  const stage=path.resolve(__dirname,'..'),origin=new URL(process.env.OFFICEHUB_SITE||'https://suochuangxing.cn');
  const backupRoot=path.resolve(process.env.OFFICEHUB_BACKUP_ROOT||'/www/backup/office-hub');
  if(!fs.existsSync(path.join(target,'backend/wecom-archive.js'))||origin.protocol!=='https:')throw Error('请确认原 OfficeHub 项目目录和站点 HTTPS 地址');
  apply(['--source',stage,'--target',target]);
  const staticSource=path.join(stage,'frontend/dist');
  let webroot=process.env.OFFICEHUB_WEBROOT;
  const vhost=path.join('/www/server/panel/vhost/nginx',origin.hostname+'.conf');
  if(!webroot&&fs.existsSync(vhost)){
    const conf=fs.readFileSync(vhost,'utf8');
    const roots=[...new Set([...conf.matchAll(/^\\s*root\\s+([^;\\s]+)\\s*;/gm)].map(match=>match[1]))];
    if(roots.length===1&&path.isAbsolute(roots[0])&&fs.existsSync(path.join(roots[0],'archive-ui.js')))webroot=roots[0];
  }
  const customRoot=webroot&&fs.realpathSync(webroot);
  const separate=customRoot&&![path.join(target,'frontend/dist'),path.join(target,'frontend/public')].includes(customRoot);
  let staticBackup;
  if(separate){
    const html=fs.readFileSync(path.join(customRoot,'index.html'),'utf8');
    if(!html.includes('archive-ui.js')||!html.includes('OfficeHub')||!fs.existsSync(path.join(customRoot,'archive-ui.js')))throw Error('指定静态目录缺少现有 OfficeHub 首页和脚本');
    for(const file of fs.readdirSync(staticSource)){
      const dest=path.join(customRoot,file);
      if(fs.existsSync(dest)&&!fs.lstatSync(dest).isFile())throw Error('静态目录包含非普通文件 '+file);
    }
    fs.mkdirSync(backupRoot,{recursive:true,mode:0o700});
    staticBackup=fs.mkdtempSync(path.join(backupRoot,'webroot-v9-'));
    for(const file of fs.readdirSync(staticSource))if(fs.existsSync(path.join(customRoot,file)))fs.copyFileSync(path.join(customRoot,file),path.join(staticBackup,file));
    console.log('原静态资源备份 '+staticBackup);
  }

  const stopped=process.argv.includes('--stopped');
  let app,port=process.env.OFFICEHUB_PORT,driver=process.env.OFFICEHUB_STORAGE;
  if(!stopped){
    let apps;
    try{apps=JSON.parse(execFileSync('pm2',['jlist'],{encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:16*1024*1024}));}catch{throw Error('无法读取当前用户的 PM2。宝塔面板管理的项目请使用交付说明中的 --stopped 方式');}
    const entries=['backend/server.js','backend/baota-start.cjs','server.js'].map(f=>path.join(target,f));
    const matches=apps.filter(a=>entries.includes(a.pm2_env?.pm_exec_path));
    if(matches.length!==1||matches[0].pm2_env.status!=='online')throw Error('无法唯一确认运行中的原项目，请核对目录或使用宝塔停服更新方式');
    app=matches[0];const env={...app.pm2_env,...app.pm2_env.env};
    const cwd=fs.realpathSync('/proc/'+app.pid+'/cwd');
    for(const key of Object.keys(env))if(/^(MYSQL_[A-Z_]+|DATA_DIR)$/.test(key)&&typeof env[key]==='string')process.env[key]=env[key];
    if(env.DATA_DIR)process.env.DATA_DIR=path.resolve(cwd,env.DATA_DIR);
    if(app.pm2_env.pm_exec_path.endsWith('/baota-start.cjs')){
      const runtime=JSON.parse(fs.readFileSync(path.join(target,'deploy/baota-runtime.json')));
      port=port||runtime.port;process.env.DATA_DIR=path.join(target,'data');
    }else port=port||env.PORT||8787;
    const check=await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(5000)});
    const health=await check.json();
    if(!check.ok||!health.ready||!health.archiveBuild||!['mysql','json'].includes(health.storage))throw Error('原端口未返回就绪的 OfficeHub');
    driver=health.storage;
  }
  if(!['mysql','json'].includes(driver)||!Number.isInteger(Number(port))||port<1||port>65535)throw Error('停服模式须按原配置设置 OFFICEHUB_PORT 和 OFFICEHUB_STORAGE');
  if(app)execFileSync('pm2',['stop',String(app.pm_id)],{stdio:'inherit'});
  await updateStopped(['--source',stage,'--target',target,'--backup-root',backupRoot,'--storage',driver,'--port',String(port)]);
  fs.copyFileSync(path.join(stage,'deploy/ARCHIVE-IDENTITY-V9.md'),path.join(target,'deploy/ARCHIVE-IDENTITY-V9.md'));
  if(separate){
    for(const file of fs.readdirSync(staticSource).sort((a,b)=>Number(a==='index.html')-Number(b==='index.html'))){
      const dest=path.join(customRoot,file),tmp=dest+'.officehub-v9-'+process.pid;
      fs.copyFileSync(path.join(staticSource,file),tmp,fs.constants.COPYFILE_EXCL);
      fs.chmodSync(tmp,0o644);fs.renameSync(tmp,dest);
    }
  }
  if(stopped){console.log('代码已更新。请在宝塔启动原项目，再运行 verify-officehub-build.cjs。');return;}
  execFileSync('pm2',['restart',String(app.pm_id)],{stdio:'inherit'});
  for(let i=0;i<30;i++){
    try{await verify(origin.origin);return;}catch(e){if(i===29)throw e;}
    await sleep(1000);
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
