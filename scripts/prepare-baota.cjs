// Build a consistent deployment snapshot without starting a scheduler or sending messages.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
function prepare(){
 const sourceDir=process.env.DATA_DIR || path.join(root,'data');
 if(process.env.DB_DRIVER==='mysql'||process.env.MYSQL_HOST)throw Error('此打包器用于当前本地 JSON 模式；MySQL 模式请先导出数据库。');
 const raw=fs.readFileSync(path.join(sourceDir,'officehub.json'));
 const state=JSON.parse(raw.toString('utf8'));
 for(const name of ['channels','flows','runs','jobs'])if(!Array.isArray(state[name]))throw Error('数据结构无效：'+name);
 if(!state.accounts?.some(a=>a.role==='superadmin'))throw Error('请先创建超级管理员，再打包。');
 if(state.runs.some(r=>['preparing','running'].includes(r.status))||(state.customerRuns||[]).some(r=>['preparing','creating'].includes(r.status))||(state.inspectionRuns||[]).some(r=>r.status==='running')||(state.tableChatJobs||[]).some(r=>['preparing','sending','checking','writing'].includes(r.status)))throw Error('有正在执行的任务，请等待结束后重新打包。');
 const secret=fs.readFileSync(path.join(sourceDir,'.encryption-key'));
 const key=crypto.createHash('sha256').update(secret).digest();
 for(const record of [...state.channels,...(state.customerConnections||[]),...(state.tableBots||[])]){
  const b=Buffer.from(record.secret,'base64'),d=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
  d.setAuthTag(b.subarray(12,28));d.update(b.subarray(28));d.final();
 }
 execFileSync(process.execPath,[path.join(root,'scripts/build-frontend.js')],{stdio:'ignore'});
 const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
 const out=path.join(root,'releases','OfficeHub-baota-'+stamp);
 fs.mkdirSync(out,{recursive:true});
 for(const folder of ['backend','shared','scripts','deploy'])fs.cpSync(path.join(root,folder),path.join(out,folder),{recursive:true});
 fs.cpSync(path.join(root,'frontend'),path.join(out,'frontend'),{recursive:true});
 for(const file of ['package.json','package-lock.json','BAOTA.md','DEPLOY-BAOTA.md','CUSTOMER-GROUPS.md'])fs.copyFileSync(path.join(root,file),path.join(out,file));
 fs.copyFileSync(path.join(root,'deploy','baota.env.example'),path.join(out,'.env'));
 // A deployment starts with a fresh login; passwords and roles are retained.
 state.sessions=[];
 fs.mkdirSync(path.join(out,'data'),{mode:0o700});
 fs.writeFileSync(path.join(out,'data','officehub.json'),JSON.stringify(state,null,2),{mode:0o600});
 fs.writeFileSync(path.join(out,'data','.encryption-key'),secret,{mode:0o600});
 const counts={};
 for(const name of ['accounts','channels','channelGroups','flows','runs','jobs','customerConnections','customerPlans','customerRuns','meetings','docs','tables','inspections','inspectionRuns','reminderDeliveries','tableBots','tableChatRules','tableChatJobs','wpsAuthorizations','wpsOAuthStates','flowGroups','alerts','audit'])counts[name]=(state[name]||[]).length;
 const hashes={};
 for(const file of ['data/officehub.json','data/.encryption-key'])hashes[file]=crypto.createHash('sha256').update(fs.readFileSync(path.join(out,file))).digest('hex');
 fs.writeFileSync(path.join(out,'migration-manifest.json'),JSON.stringify({createdAt:new Date().toISOString(),storage:'json',counts,hashes,sessionsCleared:true,notice:'This package contains private account data and encryption keys. Keep it private. Local changes after this snapshot are not included.'},null,2),{mode:0o600});
 return {directory:out,counts};
}
if(require.main===module){try{console.log(JSON.stringify(prepare()));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={prepare};
