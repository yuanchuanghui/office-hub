// Package code and the current configuration separately from live Baota data.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const configKeys=['channels','channelGroups','flowGroups','flows','tables','inspections','tableBots','tableChatRules','wpsAuthorizations','customerConnections','customerPlans'];
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function prepare(){
 const inspectionsOnly=process.argv.includes('--inspections-only');
 const featuresOnly=process.argv.includes('--features-only');
 if(inspectionsOnly&&featuresOnly)throw Error('只能选择一种专用更新范围');
 if(process.env.DB_DRIVER==='mysql'||process.env.MYSQL_HOST)throw Error('此更新包只支持当前本地 JSON 数据源');
 const data=path.join(root,'data'),state=JSON.parse(fs.readFileSync(path.join(data,'officehub.json'),'utf8'));
 const key=fs.readFileSync(path.join(data,'.encryption-key'));
 if(!Array.isArray(state.accounts)||!state.accounts.length)throw Error('本地账号数据缺失，已停止打包');
 if((state.tableChatJobs||[]).some(j=>['preparing','sending','checking','writing'].includes(j.status))||(state.runs||[]).some(r=>['preparing','running'].includes(r.status)))throw Error('有正在执行的任务，请稍后打包');
 execFileSync(process.execPath,[path.join(root,'scripts/build-frontend.js')],{stdio:'ignore'});
 const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
 const out=path.join(root,'releases',(inspectionsOnly?'OfficeHub-inspections-':featuresOnly?'OfficeHub-features-':'OfficeHub-update-')+stamp);fs.mkdirSync(out,{recursive:true});
 if(inspectionsOnly){fs.mkdirSync(path.join(out,'scripts'));fs.copyFileSync(path.join(root,'scripts','apply-baota-update.cjs'),path.join(out,'scripts','apply-baota-update.cjs'));}
 else {for(const dir of ['backend','shared','scripts','deploy/migrations'])fs.cpSync(path.join(root,dir),path.join(out,dir),{recursive:true,filter:source=>path.basename(source)!=='__pycache__'&&!source.endsWith('.pyc')});fs.cpSync(path.join(root,'frontend','dist'),path.join(out,'frontend','dist'),{recursive:true});for(const file of ['package.json','package-lock.json'])fs.copyFileSync(path.join(root,file),path.join(out,file));}
 const guide=inspectionsOnly?'BAOTA-INSPECTIONS-README.md':featuresOnly?'BAOTA-FEATURES-README.md':'BAOTA-UPDATE-README.md';
 fs.copyFileSync(path.join(root,'deploy',guide),path.join(out,guide));
 if(!inspectionsOnly)fs.copyFileSync(path.join(root,'deploy','BAOTA-WECOM-ARCHIVE.md'),path.join(out,'BAOTA-WECOM-ARCHIVE.md'));
 const snapshot=Object.fromEntries(configKeys.map(k=>[k,state[k]||[]]));
 if(inspectionsOnly){const tableIds=new Set(snapshot.inspections.map(r=>r.tableId)),channelIds=new Set(snapshot.inspections.flatMap(r=>[r.channelId,...(r.channelIds||[])]));snapshot.tables=snapshot.tables.filter(t=>tableIds.has(t.id));snapshot.channels=snapshot.channels.filter(c=>channelIds.has(c.id));const groupIds=new Set(snapshot.channels.map(c=>c.groupId).filter(Boolean));snapshot.channelGroups=snapshot.channelGroups.filter(g=>groupIds.has(g.id));const authIds=new Set(snapshot.tables.map(t=>t.oauthAccountId).filter(Boolean));snapshot.wpsAuthorizations=snapshot.wpsAuthorizations.filter(a=>authIds.has(a.accountId));for(const key of ['flowGroups','flows','tableBots','tableChatRules','customerConnections','customerPlans'])snapshot[key]=[];}
 if(featuresOnly){
  const tableIds=new Set([...snapshot.inspections.map(r=>r.tableId),...snapshot.tableChatRules.map(r=>r.tableId)]);
  const channelIds=new Set(snapshot.inspections.flatMap(r=>[r.channelId,...(r.channelIds||[])]));
  snapshot.tables=snapshot.tables.filter(t=>tableIds.has(t.id));
  snapshot.channels=snapshot.channels.filter(c=>channelIds.has(c.id));
  const authIds=new Set(snapshot.tables.map(t=>t.oauthAccountId).filter(Boolean));
  snapshot.wpsAuthorizations=snapshot.wpsAuthorizations.filter(a=>authIds.has(a.accountId));
  for(const name of ['flows','customerConnections','customerPlans'])snapshot[name]=[];
 }
 snapshot.accounts=state.accounts.map(a=>({id:a.id,email:a.email}));snapshot.settings=state.settings||{};
 fs.mkdirSync(path.join(out,'migration'),{recursive:true,mode:0o700});
 fs.writeFileSync(path.join(out,'migration','local-config.json'),JSON.stringify(snapshot,null,2),{mode:0o600});
 fs.writeFileSync(path.join(out,'migration','local.key'),key,{mode:0o600});
 const hashes={'migration/local-config.json':sha(path.join(out,'migration','local-config.json')),'migration/local.key':sha(path.join(out,'migration','local.key'))};
 const counts=Object.fromEntries(configKeys.map(k=>[k,snapshot[k].length]));
 fs.writeFileSync(path.join(out,'migration-manifest.json'),JSON.stringify({createdAt:new Date().toISOString(),format:1,storage:'json',configOnly:inspectionsOnly,scopeKinds:inspectionsOnly?['channels','channelGroups','tables','wpsAuthorizations','inspections']:featuresOnly?['channels','channelGroups','flowGroups','tables','wpsAuthorizations','inspections','tableBots','tableChatRules']:null,preserveDependencies:inspectionsOnly,preserveExistingKinds:featuresOnly?['channels','tables','wpsAuthorizations']:[],counts,hashes,notice:'Private update package. Keep outside webroot. Does not replace server accounts, history or encryption key.'},null,2));
 return {directory:out,counts};
}
if(require.main===module){try{console.log(JSON.stringify(prepare()));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={prepare};
