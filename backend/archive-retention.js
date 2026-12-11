const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const DAY=86400000,stamp=()=>new Date().toISOString();
const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function create({db,dataDir,config,putConfig,state,putState,save,encrypt,decrypt,workspace,messages,media,local,mediaRoot,invalidate}){
 const running=new Set(),rows=key=>db[key]||[],days=()=>Number(config().retentionDays||365);
 function validate(value){const n=Number(value);if(!Number.isInteger(n)||n<1||n>3650)throw fail('保留期限须为1至3650天');return n;}
 function plan(value=days(),at=stamp()){
  value=validate(value);const cutoff=new Date(Date.parse(at)-value*DAY).toISOString(),items=messages().filter(m=>m.status==='ready'&&m.sentAt&&m.sentAt<cutoff),ids=new Set(items.map(m=>m.id)),files=media().filter(m=>ids.has(m.messageId));
  const fingerprint=digest([workspace(),config().corpId||'',value,at,items.map(m=>[m.id,m.sentAt,m.source||'wecom']).sort(),files.map(m=>[m.id,m.messageId]).sort()]);
  return {days:value,at,cutoff,items,files,fingerprint};
 }
 const policyKey=()=>digest([config().retentionDays??365,config().retentionEnabled!==false]);
 function preview(value){const p=plan(value);return {days:p.days,at:p.at,cutoff:p.cutoff,messageCount:p.items.length,attachmentCount:p.files.length,confirmToken:encrypt(JSON.stringify({workspace:workspace(),corpId:config().corpId||'',policy:policyKey(),days:p.days,at:p.at,fingerprint:p.fingerprint}))};}
 function verify(token,value){
  let signed;try{signed=JSON.parse(decrypt(token));}catch{throw fail('请先预览保留策略');}
  if(signed.workspace!==workspace()||signed.corpId!==(config().corpId||'')||signed.days!==validate(value)||signed.policy!==policyKey())throw fail('保留策略或工作空间已变化，请重新预览',409);
  if(!Number.isFinite(Date.parse(signed.at))||Date.now()-Date.parse(signed.at)>15*60000||Date.parse(signed.at)>Date.now()+1000)throw fail('预览已过期，请重新预览',409);
  const p=plan(value,signed.at);if(p.fingerprint!==signed.fingerprint)throw fail('待清理数据已变化，请重新预览',409);return p;
 }
 const recoveryFile=()=>path.join(dataDir,'archive-retention-recovery',digest([workspace(),config().corpId||''])+'.enc');
 function writeRecovery(snapshot,runId){const file=recoveryFile();fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,encrypt(JSON.stringify({runId,workspace:workspace(),corpId:config().corpId||'',snapshot})));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}return file;}
 async function recover(){
  if(running.has(workspace()))return;const file=recoveryFile();if(!fs.existsSync(file))return;const data=JSON.parse(decrypt(fs.readFileSync(file,'utf8')));if(data.workspace!==workspace()||data.corpId!==(config().corpId||''))throw fail('过期清理恢复文件不属于当前企业，已停止自动清理',503);
  if(state().lastRetentionRunId!==data.runId){local.restoreMessages(data.snapshot);invalidate();}
  fs.rmSync(file);await finishFiles();
 }
 async function initialize(){await recover();const s=state();if(s.retentionInitializedAt)return;const at=stamp();s.retentionInitializedAt=at;s.nextRetentionAt=s.lastPrunedAt?new Date(Date.parse(s.lastPrunedAt)+DAY).toISOString():new Date(Date.now()+DAY).toISOString();putState(s);await save();}
 function status(){const s=state(),p=plan();return {days:days(),enabled:config().retentionEnabled!==false,defaultApplied:config().retentionDays===undefined,initializedAt:s.retentionInitializedAt||null,nextRunAt:config().retentionEnabled===false?null:s.nextRetentionAt||null,lastRunAt:s.lastPrunedAt||null,lastResult:s.lastRetentionResult||null,lastError:s.lastRetentionError||null,cutoff:p.cutoff,expiredMessages:p.items.length,expiredAttachments:p.files.length,pendingFiles:s.retentionPendingFiles?.length||0,running:running.has(workspace()),notice:'默认保留365天。首次启用或调整策略后留出24小时预览期；可先预览再手动执行。清理只影响本空间聊天及关联附件，不删除员工姓名和客户身份历史。'};}
 async function update(input,actor){
  const p=verify(input.confirmToken,input.days);if(typeof input.enabled!=='boolean')throw fail('请明确选择是否自动清理');
  const c={...config(),retentionDays:p.days,retentionEnabled:input.enabled},s={...state(),retentionInitializedAt:state().retentionInitializedAt||stamp(),nextRetentionAt:new Date(Date.now()+DAY).toISOString(),lastRetentionError:null};
  const previousConfig=config(),previousState=state(),previousAudit=rows('wecomArchiveAuditLogs').slice();
  putConfig(c);putState(s);db.wecomArchiveAuditLogs=[{id:crypto.randomUUID(),userId:actor.id,action:'retention.policy',target:String(p.days),details:{enabled:input.enabled,previewMessages:p.items.length,cutoff:p.cutoff},at:stamp()},...previousAudit];
  try{await save();return status();}catch(error){putConfig(previousConfig);putState(previousState);db.wecomArchiveAuditLogs=previousAudit;throw error;}
 }
 function filePath(item){const root=item.source==='local'?local.storageInfo().mediaDirectory:mediaRoot(),file=path.resolve(root,item.id+'.enc');if(!file.startsWith(path.resolve(root)+path.sep))throw fail('附件路径无效',409);return file;}
 async function finishFiles(){
  const s=state(),pending=s.retentionPendingFiles||[];if(!pending.length)return;const remaining=[];
  for(const item of pending)try{fs.rmSync(filePath(item),{force:true});}catch{remaining.push(item);}
  s.retentionPendingFiles=remaining;putState(s);await save();
 }
 async function execute(p,actor){
  if(running.has(workspace()))throw fail('保留清理正在运行',409);running.add(workspace());
  const keys=['wecomArchiveMessages','wecomArchiveMedia','wecomArchiveMessageIndex','wecomArchiveConversations','wecomArchiveAuditLogs'],before=Object.fromEntries(keys.map(key=>[key,rows(key)])),beforeState=structuredClone(state());
  const ids=new Set(p.items.filter(m=>m.source!=='local').map(m=>m.id)),localIds=p.items.filter(m=>m.source==='local').map(m=>m.id),snapshot=local.snapshotMessages(localIds),runId=crypto.randomUUID();let committed=false,recovery;
  try{
   recovery=writeRecovery(snapshot,runId);
   local.removeMessages(localIds,{removeFiles:false});
   db.wecomArchiveMessages=rows('wecomArchiveMessages').filter(m=>!ids.has(m.id));db.wecomArchiveMedia=rows('wecomArchiveMedia').filter(m=>!ids.has(m.messageId));db.wecomArchiveMessageIndex=rows('wecomArchiveMessageIndex').filter(m=>!ids.has(m.messageId));
   const projected=new Map(rows('wecomArchiveMessageIndex').map(m=>[m.messageId,m.conversationId])),remainingConversations=new Set(rows('wecomArchiveMessages').map(m=>projected.get(m.id)||m.conversationId));
   db.wecomArchiveConversations=rows('wecomArchiveConversations').filter(c=>c.corpId&&c.corpId!==config().corpId||remainingConversations.has(c.id));
   const s=state(),sourceById=new Map(p.items.map(m=>[m.id,m.source||'wecom']));s.retentionPendingFiles=[...(s.retentionPendingFiles||[]),...p.files.map(m=>({id:m.id,source:sourceById.get(m.messageId)}))];s.lastRetentionRunId=runId;s.lastPrunedAt=stamp();s.nextRetentionAt=new Date(Date.now()+DAY).toISOString();s.lastRetentionResult={at:s.lastPrunedAt,messageCount:p.items.length,attachmentCount:p.files.length,cutoff:p.cutoff,days:p.days};s.lastRetentionError=null;putState(s);
   db.wecomArchiveAuditLogs=[{id:crypto.randomUUID(),userId:actor?.id||'system',action:'retention.cleanup',target:workspace(),details:s.lastRetentionResult,at:stamp()},...rows('wecomArchiveAuditLogs')];invalidate();await save();committed=true;fs.rmSync(recovery,{force:true});await finishFiles();return s.lastRetentionResult;
  }catch(error){
   if(!committed){for(const key of keys)db[key]=before[key];putState(beforeState);local.restoreMessages(snapshot);invalidate();if(recovery)fs.rmSync(recovery,{force:true});}
   state().lastRetentionError=String(error.message).slice(0,500);throw error;
  }finally{running.delete(workspace());}
 }
 async function run(input,actor){if(input.confirm!=='CLEAN_EXPIRED')throw fail('请先预览并确认清理过期数据');if(validate(input.days)!==days())throw fail('请先保存保留期限，再按当前策略预览清理');return execute(verify(input.confirmToken,input.days),actor);}
 async function tick(){await initialize();if(running.has(workspace()))return;await finishFiles();const s=state();if(config().retentionEnabled!==false&&Date.parse(s.nextRetentionAt||0)<=Date.now())await execute(plan(),{id:'system'});}
 return {recover,initialize,days,preview,status,update,run,tick,isRunning:()=>running.has(workspace())};
}
module.exports={create};
