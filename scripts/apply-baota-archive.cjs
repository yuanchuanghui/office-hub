// Apply a code-only release. Preserve data, encryption key, runtime env and node_modules.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const entries=['backend','shared','scripts','frontend/dist','frontend/public','frontend/dev-server.js','deploy/migrations','tests','README.md','package.json','package-lock.json'];
function get(args,name,def){const at=args.indexOf(name);return at<0?def:args[at+1];}
function apply(args=process.argv.slice(2)){
 const source=path.resolve(get(args,'--source',process.cwd())),target=path.resolve(get(args,'--target','/www/wwwroot/office-hub'));
 if(source===target||source.startsWith(target+path.sep)||target.startsWith(source+path.sep))throw Error('更新包和目标目录不能重叠');
 const manifest=JSON.parse(fs.readFileSync(path.join(source,'archive-release-manifest.json'),'utf8'));
 if(manifest.format!==1||manifest.kind!=='officehub-code-only')throw Error('不是 OfficeHub 代码更新包');
 for(const [relative,expected] of Object.entries(manifest.hashes||{})){const resolved=path.resolve(source,relative);if(!resolved.startsWith(source+path.sep))throw Error('更新包包含不安全路径');if(crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex')!==expected)throw Error('文件校验失败：'+relative);}
 for(const entry of entries)if(!fs.existsSync(path.join(source,entry)))throw Error('缺少更新文件：'+entry);
 const lock=path.join(target,'data','.officehub.lock');if(args.includes('--apply')&&fs.existsSync(lock)){const pid=Number(fs.readFileSync(lock,'utf8'));if(Number.isInteger(pid)&&pid>0){try{process.kill(pid,0);throw Error('OfficeHub 仍在运行，请先停止原 Node 项目');}catch(e){if(e.code!=='ESRCH')throw e;}}}
 if(!args.includes('--apply'))return {ok:true,dryRun:true,files:Object.keys(manifest.hashes).length,message:'仅检查文件；未修改服务器。停止 OfficeHub 后使用 --apply。'};
 const backup=path.join(get(args,'--backup-root','/www/backup/office-hub'),'before-archive-code-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(backup,{recursive:true,mode:0o700});
 for(const entry of entries){const old=path.join(target,entry),destination=path.join(backup,entry);if(fs.existsSync(old)){fs.mkdirSync(path.dirname(destination),{recursive:true});fs.cpSync(old,destination,{recursive:true});}}
 for(const entry of entries){const destination=path.join(target,entry);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.cpSync(path.join(source,entry),destination,{recursive:true,force:true});}
 return {ok:true,applied:true,backup,message:'只更新代码。data、数据库、运行环境和 node_modules 保留；请 npm ci --omit=dev 后启动原宝塔项目。'};
}
if(require.main===module){try{console.log(JSON.stringify(apply()));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={apply};
