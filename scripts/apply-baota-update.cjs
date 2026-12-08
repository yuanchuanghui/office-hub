// Offline Baota update. Dry-run by default; --apply backs up and merges configs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const configKeys=['channels','channelGroups','flowGroups','flows','tables','inspections','tableBots','tableChatRules','wpsAuthorizations','customerConnections','customerPlans'];
const groups={automation:['channels','channelGroups','flowGroups','flows'],inspections:['channels','channelGroups','tables','wpsAuthorizations','inspections'],chat:['tables','wpsAuthorizations','tableBots','tableChatRules'],customers:['customerConnections','customerPlans']};
function selectedKinds(value){if(!value)return configKeys;const names=value.split(',').map(s=>s.trim()).filter(Boolean);if(!names.length||names.some(name=>!groups[name]))throw Error('可选择的功能：automation,inspections,chat,customers；多个用逗号分隔');return [...new Set(names.flatMap(name=>groups[name]))];}
const secretFields={channels:['secret'],tableBots:['secret'],customerConnections:['secret'],tables:['credentials'],wpsAuthorizations:['encryptedAppKey','encryptedAccessToken','encryptedRefreshToken']};
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const clone=v=>JSON.parse(JSON.stringify(v));
function codec(secret){const key=crypto.createHash('sha256').update(secret).digest();return {
 decrypt(value){const b=Buffer.from(value,'base64');if(b.length<29)throw Error('加密配置格式不正确');const d=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));d.setAuthTag(b.subarray(12,28));return Buffer.concat([d.update(b.subarray(28)),d.final()]).toString('utf8');},
 encrypt(value){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv),body=Buffer.concat([c.update(value,'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),body]).toString('base64');}
};}
function merge(remote,local,localKey,remoteKey,kinds=configKeys,{preserveDependencies=false,preserveExistingKinds=[]}={}){
 const source=codec(localKey),target=codec(remoteKey),next=clone(remote),report={imported:{},reused:{},skipped:[]};
 const email=s=>String(s||'').trim().toLowerCase(),accountMap=new Map(),botIdMap=new Map();
 for(const a of local.accounts||[]){const found=(remote.accounts||[]).find(b=>b.id===a.id&&email(b.email)===email(a.email))||(remote.accounts||[]).find(b=>email(b.email)===email(a.email));if(found)accountMap.set(a.id,found.id);}
 for(const kind of kinds){const byId=new Map((next[kind]||[]).map(item=>[item.id,item]));let count=0,reused=0;
  for(const original of local[kind]||[]){if(!original?.id)throw Error('配置缺少 ID：'+kind);const item=clone(original),previous=byId.get(item.id);
   if(((preserveDependencies&&kind!=='inspections')||preserveExistingKinds.includes(kind))&&previous){reused++;continue;}
   if(kind==='wpsAuthorizations'){const mapped=accountMap.get(item.accountId);if(!mapped){report.skipped.push('WPS授权账号未匹配服务器账号');continue;}item.accountId=mapped;const same=(next.wpsAuthorizations||[]).find(a=>a.accountId===mapped);if(same)item.id=same.id;}
   if(kind==='tableBots'){const same=(next.tableBots||[]).find(b=>b.botId===item.botId);if(same)item.id=same.id;botIdMap.set(original.id,item.id);}
   if(kind==='tableChatRules'){item.botId=botIdMap.get(item.botId)||item.botId;const same=(next.tableChatRules||[]).find(r=>r.botId===item.botId&&r.prefix===item.prefix);if(same)item.id=same.id;}
   if(kind==='tables'&&item.oauthAccountId){const mapped=accountMap.get(item.oauthAccountId);if(!mapped){report.skipped.push('表格授权账号未匹配，保留服务器同 ID 表格');continue;}item.oauthAccountId=mapped;}
   let skip=false;
   for(const field of secretFields[kind]||[])if(item[field]){let plain=source.decrypt(item[field]);if(kind==='tables'){const credentials=JSON.parse(plain);if(credentials.oauthAccountId){const mapped=accountMap.get(credentials.oauthAccountId);if(!mapped){report.skipped.push('表格凭据账号未匹配，保留服务器同 ID 表格');skip=true;break;}credentials.oauthAccountId=mapped;plain=JSON.stringify(credentials);}}item[field]=target.encrypt(plain);}
   if(skip)continue;
   // Keep the server's later execution progress when the same rule exists on both sides.
   if(previous&&['flows','inspections'].includes(kind)&&Date.parse(previous.lastRunAt||0)>Date.parse(item.lastRunAt||0)){
    item.lastRunAt=previous.lastRunAt;item.nextRunAt=previous.nextRunAt;
    if(kind==='flows'&&previous.counter)item.counter=previous.counter;
   }
   byId.set(item.id,item);count++;
  }
  next[kind]=[...byId.values()];report.imported[kind]=count;report.reused[kind]=reused;
 }
 if(kinds===configKeys)next.settings={...next.settings,...local.settings};
 return {state:next,report};
}
function stopped(dataDir){const lock=path.join(dataDir,'.officehub.lock');if(!fs.existsSync(lock))return true;const pid=Number(fs.readFileSync(lock,'utf8'));if(!Number.isInteger(pid)||pid<1)throw Error('服务锁无效，请先检查服务器进程');try{process.kill(pid,0);return false;}catch(e){if(e.code==='ESRCH')return true;throw e;}}
function main(args=process.argv.slice(2)){
 const value=flag=>{const i=args.indexOf(flag);return i<0?null:args[i+1];};
 const sourceDir=path.resolve(value('--source')||path.resolve(__dirname,'..')),targetDir=path.resolve(value('--target')||'/www/wwwroot/office-hub');
 if(args.includes('--only')&&!value('--only'))throw Error('--only 后请填写 automation、inspections、chat 或 customers');
 const apply=args.includes('--apply');if(apply&&args.includes('--dry-run'))throw Error('不能同时指定 --apply 与 --dry-run');
 if(sourceDir===targetDir||targetDir.startsWith(sourceDir+path.sep))throw Error('更新包与网站目录不能重叠');
 const manifest=JSON.parse(fs.readFileSync(path.join(sourceDir,'migration-manifest.json'),'utf8'));
 if(manifest.format!==1||manifest.storage!=='json')throw Error('更新包格式不匹配');
 if(manifest.scopeKinds&&args.includes('--only'))throw Error('此专用包已固定同步范围，无需添加 --only');
 const kinds=manifest.scopeKinds||selectedKinds(value('--only'));
 for(const [name,expected] of Object.entries(manifest.hashes||{}))if(hash(path.join(sourceDir,name))!==expected)throw Error('更新包校验失败：'+name);
 const runtime=JSON.parse(fs.readFileSync(path.join(targetDir,'deploy','baota-runtime.json'),'utf8'));
 if(runtime.storage!=='json')throw Error('服务器当前非 JSON 模式；停止导入，以免覆盖 MySQL 配置');
 const dataDir=path.join(targetDir,'data'),dataFile=path.join(dataDir,'officehub.json'),keyFile=path.join(dataDir,'.encryption-key');
 const local=JSON.parse(fs.readFileSync(path.join(sourceDir,'migration','local-config.json'),'utf8'));
 const remote=JSON.parse(fs.readFileSync(dataFile,'utf8'));
 const result=merge(remote,local,fs.readFileSync(path.join(sourceDir,'migration','local.key')),fs.readFileSync(keyFile),kinds,{preserveDependencies:manifest.preserveDependencies===true,preserveExistingKinds:manifest.preserveExistingKinds||[]});
 if(!apply)return {ok:true,dryRun:true,report:result.report,message:'未修改服务器。请先在宝塔停止 OfficeHub，再使用 --apply。'};
 if(!stopped(dataDir))throw Error('OfficeHub 仍在运行。请先在宝塔停止 Node 项目，再执行导入');
 const backup=path.join('/www/backup/office-hub','before-update-'+new Date().toISOString().replace(/[:.]/g,'-'));
 fs.mkdirSync(backup,{recursive:true,mode:0o700});fs.chmodSync(backup,0o700);
 fs.copyFileSync(dataFile,path.join(backup,'officehub.json'));fs.copyFileSync(keyFile,path.join(backup,'.encryption-key'));
 if(!manifest.configOnly){for(const entry of ['backend','shared','scripts','frontend/dist','package.json','package-lock.json']){const dest=path.join(targetDir,entry);if(fs.existsSync(dest))fs.cpSync(dest,path.join(backup,entry),{recursive:true});}for(const entry of ['backend','shared','scripts','frontend/dist','package.json','package-lock.json'])fs.cpSync(path.join(sourceDir,entry),path.join(targetDir,entry),{recursive:true,force:true});}
 const info=fs.statSync(dataFile),tmp=dataFile+'.migration-tmp',fd=fs.openSync(tmp,'wx',0o600);
 try{fs.writeFileSync(fd,JSON.stringify(result.state,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.chownSync(tmp,info.uid,info.gid);fs.chmodSync(tmp,info.mode&0o777);fs.renameSync(tmp,dataFile);
 return {ok:true,applied:true,backup,report:result.report,message:manifest.configOnly?'只更新选定配置；服务器代码、账号、历史记录及原密钥保留。请用宝塔启动项目并检查健康状态。':'代码和配置已更新；服务器账号、历史记录及原密钥保留。请用宝塔启动项目并检查健康状态。'};
}
if(require.main===module){try{console.log(JSON.stringify(main()));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={merge,main,selectedKinds};
