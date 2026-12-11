const crypto=require('node:crypto');
const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const DAY=86400000,formatters=new Map();
function localParts(at,timeZone){let fmt=formatters.get(timeZone);if(!fmt){fmt=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});if(formatters.size>32)formatters.clear();formatters.set(timeZone,fmt);}return Object.fromEntries(fmt.formatToParts(new Date(at)).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]));}
function wallTime(day,minutes,timeZone){const d=new Date(day),desired=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate(),0,minutes);let at=desired;for(let i=0;i<5;i++){const p=localParts(at,timeZone),delta=desired-Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);if(!delta)break;at+=delta;}return at;}
function elapsed(start,end,policy,windows=new Map()){
 start=Date.parse(start);end=Number(end);if(!Number.isFinite(start)||start>=end)return 0;if(policy.clock==='all')return end-start;
 const a=localParts(start,policy.timeZone),b=localParts(end,policy.timeZone),first=Date.UTC(a.year,a.month-1,a.day),last=Date.UTC(b.year,b.month-1,b.day),minute=x=>Number(x.slice(0,2))*60+Number(x.slice(3));let total=0;
 for(let day=first;day<=last;day+=DAY){if(!policy.weekdays.includes(new Date(day).getUTCDay()))continue;if(!windows.has(day))windows.set(day,[wallTime(day,minute(policy.start),policy.timeZone),wallTime(day,minute(policy.end),policy.timeZone)]);const [from,to]=windows.get(day);total+=Math.max(0,Math.min(end,to)-Math.max(start,from));}return total;
}
const defaults=()=>({enabled:false,warnMinutes:10,severeMinutes:30,clock:'work',timeZone:'Asia/Shanghai',weekdays:[1,2,3,4,5,6],start:'09:00',end:'18:00',employeeIds:[],startMode:'new',enabledAt:null});
function validate(input,previous,at){
 const p={...previous};for(const key of Object.keys(defaults()))if(key!=='enabledAt'&&key in input)p[key]=input[key];
 if(typeof p.enabled!=='boolean')throw fail('请选择是否开启预警');
 for(const key of ['warnMinutes','severeMinutes'])if(!Number.isInteger(p[key])||p[key]<1||p[key]>10080)throw fail('提醒时间须为1至10080分钟');
 if(p.severeMinutes<p.warnMinutes)throw fail('严重超时不能小于提醒时间');
 if(!['all','work'].includes(p.clock)||!['new','existing'].includes(p.startMode))throw fail('计时方式或首次检查范围无效');
 try{localParts(at,p.timeZone);}catch{throw fail('公司时区无效');}
 if(typeof p.timeZone!=='string'||p.timeZone.length>80)throw fail('公司时区无效');
 if(!Array.isArray(p.weekdays)||!p.weekdays.length||p.weekdays.some(n=>!Number.isInteger(n)||n<0||n>6))throw fail('请至少选择一个工作日');p.weekdays=[...new Set(p.weekdays)].sort();
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.end)||p.start>=p.end)throw fail('工作时间须为同一天内有效的开始和结束时间');
 if(!Array.isArray(p.employeeIds)||p.employeeIds.length>500||p.employeeIds.some(id=>typeof id!=='string'||!id||id.length>200))throw fail('员工范围无效');p.employeeIds=[...new Set(p.employeeIds)];
 if(p.enabled&&(!previous.enabled||p.startMode!==previous.startMode))p.enabledAt=new Date(at).toISOString();return p;
}
function create({db,config,state,cycles,conversations,save,encrypt,decrypt,clock=Date.now}){
 let writes=Promise.resolve();const serialize=operation=>{const next=writes.then(operation,operation);writes=next.catch(()=>{});return next;};
 const key=()=>crypto.createHash('sha256').update(config().corpId||'').digest('hex'),store=()=>db.details?.wecomArchiveReplyAlerts?.[key()]||{},policy=()=>({...defaults(),...store().policy});
 function syncStatus(){const c=config(),s=state(),at=clock(),last=s.lastSyncAt||null,age=last?at-Date.parse(last):Infinity,local=c.storageMode==='local'||!c.storageMode&&!(c.autoSync&&c.corpId);const uncertain=!local&&(c.archiveEnabled===false||!c.autoSync||c.conversationSync?.customer===false||!!s.lastError||!!s.reconcilePending||age>Math.max(120000,(c.intervalSeconds||60)*3000));return {local,uncertain,lastSyncAt:last,note:local?'文件导入模式：根据已导入记录判断，无法核实后续实时回复。':uncertain?'同步暂停、延迟、异常或正在补查，回复状态待确认。':'根据最近已同步的消息判断。'};}
 function snapshot(filters={}){
  const p=policy(),sync=syncStatus(),counts={pending:0,overdue:0,severe:0,verification:0,snoozed:0,excluded:0},items=[];if(!p.enabled)return {enabled:false,counts,items,sync,generatedAt:new Date(clock()).toISOString()};
  const conv=new Map(conversations().map(c=>[c.id,c])),actions=store().actions||{},at=clock(),elapsedCache=new Map(),windows=new Map();
  for(const [id,cycle]of cycles(filters)){
   const c=conv.get(id);if(!c||p.employeeIds.length&&!p.employeeIds.includes(c.memberId))continue;
   const action=actions[id]||{};let waiting=cycle.filter(m=>p.startMode==='existing'||m.sentAt>=p.enabledAt);
   if(action.dismissedThrough)waiting=waiting.filter(m=>m.sentAt>action.dismissedThrough.sentAt||m.sentAt===action.dismissedThrough.sentAt&&!(action.dismissedThrough.ids||[action.dismissedThrough.id]).includes(m.id));
   if(!waiting.length)continue;const first=waiting[0],latest=waiting.at(-1),sameCycle=action.cycleId===first.id,snoozed=sameCycle&&Date.parse(action.snoozeUntil)>at;
   const uncertain=first.source!=='local'&&sync.uncertain;
   if(!elapsedCache.has(first.sentAt))elapsedCache.set(first.sentAt,elapsed(first.sentAt,at,p,windows));const waitMinutes=Math.floor(elapsedCache.get(first.sentAt)/60000),level=waitMinutes>=p.severeMinutes?'severe':waitMinutes>=p.warnMinutes?'overdue':'pending';
   const item={conversationId:id,memberId:c.memberId||null,firstMessageId:first.id,latestMessageId:latest.id,firstAt:first.sentAt,latestAt:latest.sentAt,waitMinutes,messageCount:waiting.length,level,uncertain,snoozed,snoozeUntil:snoozed?action.snoozeUntil:null,excluded:!!action.excluded,clock:p.clock};
   items.push(item);if(item.excluded){counts.excluded++;continue;}if(snoozed){counts.snoozed++;continue;}counts.pending++;if(uncertain){counts.verification++;continue;}if(level!=='pending')counts.overdue++;if(level==='severe')counts.severe++;
  }
  items.sort((a,b)=>b.waitMinutes-a.waitMinutes||a.firstAt.localeCompare(b.firstAt));return {enabled:true,counts,items,sync,generatedAt:new Date(at).toISOString()};
 }
 async function commit(next,actor,action,target){const details=db.details||(db.details={}),before=details.wecomArchiveReplyAlerts,audit=db.wecomArchiveAuditLogs;details.wecomArchiveReplyAlerts={...before,[key()]:next};db.wecomArchiveAuditLogs=[{id:crypto.randomUUID(),userId:actor.id,action,target,at:new Date(clock()).toISOString()},...(audit||[])];try{await save();}catch(error){if(before===undefined)delete details.wecomArchiveReplyAlerts;else details.wecomArchiveReplyAlerts=before;db.wecomArchiveAuditLogs=audit;throw error;}}
 function update(input,actor){return serialize(async()=>{const p=validate(input,policy(),clock());await commit({...store(),policy:p},actor,'reply-alert.policy','customer');return p;});}
 function act(id,input,actor,filters){return serialize(async()=>{
  if(!['dismiss','snooze','exclude','restore'].includes(input.action))throw fail('预警操作无效');const current=snapshot(filters).items.find(x=>x.conversationId===id),before=store().actions?.[id]||{};
  if(!current&&input.action!=='restore')throw fail('当前预警已变化，请刷新后重试',409);
  if(current&&input.latestMessageId!==current.latestMessageId)throw fail('出现新消息，预警已变化，请刷新后重试',409);
  const action={...before,by:actor.id,at:new Date(clock()).toISOString()};
  if(input.action==='dismiss'){const reason=String(input.reason||'').trim();if(!reason||reason.length>200)throw fail('请填写200字以内的无需回复原因');action.dismissedThrough={sentAt:current.latestAt,id:current.latestMessageId,ids:(cycles(filters).get(id)||[]).filter(m=>m.sentAt===current.latestAt).map(m=>m.id)};action.reasonEncrypted=encrypt(reason);delete action.snoozeUntil;}
  if(input.action==='snooze'){if(!Number.isInteger(input.minutes)||input.minutes<1||input.minutes>10080)throw fail('稍后提醒须为1至10080分钟');action.cycleId=current.firstMessageId;action.snoozeUntil=new Date(clock()+input.minutes*60000).toISOString();}
  if(input.action==='exclude')action.excluded=true;
  if(input.action==='restore'){action.excluded=false;delete action.snoozeUntil;delete action.dismissedThrough;delete action.reasonEncrypted;}
  await commit({...store(),actions:{...store().actions,[id]:action}},actor,'reply-alert.'+input.action,id);return {ok:true};
 });}
 return {policy,snapshot,update,act,isExcluded:id=>!!store().actions?.[id]?.excluded};
}
module.exports={create,elapsed,validate,defaults};
