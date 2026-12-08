const crypto = require('node:crypto');
const tables = require('./tables');
const query = require('./table-query');
const wecom = require('./wecom');
const delivery = require('./inspection-delivery');
const accounts = require('./accounts');

const CONDITION_TYPES = new Set(['custom','status_not_completed','field_empty','overdue','stale']);
const TRIGGERS = new Set(['schedule','manual','webhook']);
const MESSAGE_MODES = new Set(['summary','single']);
const id = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const clean = (value,max=160) => String(value ?? '').trim().slice(0,max);
const safe = (rule,db) => ({...rule,running:delivery.busy(db,rule.id),pendingConfirmations:delivery.pending(db,rule.id).length,channelNames:channelList(rule).map(id=>db.channels.find(channel=>channel.id===id)?.name||'已删除渠道'),tableName:db.tables.find(item=>item.id===rule.tableId)?.name||'已删除表格',channelName:db.channels.find(item=>item.id===rule.channelId)?.name||'已删除渠道',webhookToken:undefined,webhookPath:`/api/wps-hooks/${rule.id}/[受保护令牌]`});
const channelList = rule => [...new Set([...(rule.channelIds||[]),rule.channelId].filter(Boolean))];
function nextRun(rule,from=new Date()){if(rule.trigger!=='schedule'||!rule.enabled)return null;return new Date(from.getTime()+Math.max(1,Number(rule.intervalMinutes)||15)*60_000).toISOString();}
function parseDate(value){if(value instanceof Date)return value;if(typeof value==='number')return new Date(value>10_000_000_000?value:value*1000);let text=String(value??'').trim();if(!text)return null;text=text.replace(/[年/.]/g,'-').replace(/月/g,'-').replace(/日/g,'').replace(/\s+/g,' ');const date=new Date(/^\d{4}-\d{1,2}-\d{1,2}$/.test(text)?text+'T23:59:59+08:00':text);return Number.isNaN(date.getTime())?null:date;}
function textValue(value){if(value===null||value===undefined)return '';if(Array.isArray(value))return value.map(textValue).join(', ');if(typeof value==='object')return value.text||value.name||value.value||JSON.stringify(value);return String(value);}
function normalizeRows(rows,records,skipEmptyRows=true){
 const normalized=query.query(rows,{pageSize:100,skipEmptyRows}).all,parsed=query.schema(rows),original=(rows?.[0]||[]).map(textValue);
 // Existing receipts used untrimmed header names. Keep their fingerprint for unchanged business data.
 if(original.length===parsed.headers.length&&original.every(value=>query.cleanCell(value))&&new Set(original).size===original.length&&parsed.columns.every(c=>query.cleanCell(c.originalName)===c.name))for(const row of normalized){row.identityFields=Object.fromEntries(original.map((name,i)=>[name,textValue(row.values[i])]));row.identityHeaderNames=Object.fromEntries(parsed.columns.map(c=>[c.name,c.originalName]));}
 for(const row of normalized)row.empty=query.isEmptyRow(row.values);return normalized;
}
function completeValues(rule){const values=Array.isArray(rule.completedValues)&&rule.completedValues.length?rule.completedValues:['已完成','完成','done','closed'];return values.map(value=>String(value).trim().toLowerCase());}
function matches(rule,row,at=new Date()){
 if(rule.conditionType==='custom')return query.match(row.fields,query.normalizeFilter(rule.filters),at);
 const c=rule.condition||{},field=clean(c.field,100),value=textValue(row.fields[field]);
 if(rule.conditionType==='status_not_completed')return !completeValues(rule).includes(value.trim().toLowerCase());
 if(rule.conditionType==='field_empty')return !value.trim();
 if(rule.conditionType==='overdue'){const date=parseDate(row.fields[field||c.deadlineField]);const statusField=clean(c.statusField,100);return Boolean(date&&date.getTime()<at.getTime()&&(!statusField||!completeValues({...rule,completedValues:c.completedValues}).includes(textValue(row.fields[statusField]).trim().toLowerCase())));}
 if(rule.conditionType==='stale'){const date=parseDate(row.fields[field||c.updatedField]);return Boolean(date&&at.getTime()-date.getTime()>Math.max(1,Number(c.hours)||24)*3600_000);}
 return false;
}
function render(template,row,rule,tableName,at){if(rule.conditionType==='custom')return query.render(template,row.fields,{'行号':row.rowNumber,'表格':tableName,'当前时间':at.toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'})});let output=String(template||'');const values={...row.fields,'行号':row.rowNumber,'表格':tableName,'当前时间':at.toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'})};return output.replace(/\{\{\s*([^{}]+?)\s*\}\}/gu,(_,key)=>Object.hasOwn(values,key)?textValue(values[key]):'');}
function validateTemplates(rule,headers){if(rule.conditionType!=='custom')return;const fields=Object.fromEntries(headers.map(name=>[name,''])),extra={'表格':'表格','行号':1,'当前时间':'当前时间'};if(rule.messageMode==='single'){if(!rule.messageTemplate?.trim())throw Error('请填写逐条消息内容');query.render(rule.messageTemplate,fields,extra);}else{if(!rule.detailTemplate?.trim())throw Error('请至少选择一列消息内容');query.render(rule.summaryTemplate,fields,{...extra,'明细':''});query.render(rule.detailTemplate,fields,extra);}}
async function fetchRows(item,cryptoApi){if(['wps-sheet','wps-dbsheet','feishu-bitable'].includes(item.provider)){const credentials=await tables.resolveCredentials(item,cryptoApi);if(!credentials?.accessToken)throw Error('WPS 表格尚未配置访问令牌');const detailed=await tables.pullCloudDetailed(item,credentials.accessToken,credentials);return {rows:detailed.rows,records:detailed.records,range:detailed.range,token:credentials.accessToken,credentials};}return {rows:item.rows||[],records:null,range:null,token:null,credentials:null};}
async function writeBack(item,token,row,rule,cryptoApi,sourceRows,credentials){const field=clean(rule.writeBack?.field,100);if(!rule.writeBack?.enabled||!field||!token)return null;const value=rule.writeBack.value==='{{当前时间}}'||!rule.writeBack.value?new Date().toISOString():rule.writeBack.value;if(item.provider==='wps-sheet'){const cols=query.schema(sourceRows||item.rows||[]).columns,col=cols.findIndex(c=>c.name===field);if(col<0)throw Error(`回写字段不存在：${field}`);return tables.updateCloudCell(item,token,row.rowNumber,col,value,credentials);}if(item.provider==='wps-dbsheet'||item.provider==='feishu-bitable'){if(!row.recordId)throw Error('此记录缺少远端记录 ID，无法回写');const parsed=query.schema(sourceRows||item.rows||[]),column=parsed.columns.find(c=>c.name===field);if(!column||!query.cleanCell(column.originalName)||parsed.columns.filter(c=>c.originalName===column.originalName).length!==1)throw Error('此字段未命名或重名，无法按名称安全回写；读取和提醒仍可使用');return tables.updateCloudRecord(item,token,row.recordId,column.originalName,value,credentials);}throw Error('本地文件不支持云端回写');}
async function runInspection(original,db,save,cryptoApi,deps,{dryRun=false,payload={}}={}){
 delivery.begin(db,original.id);
 let run;
 try{
  if(!dryRun&&delivery.pending(db,original.id).length)throw Object.assign(Error('此巡检有发送结果待确认，请先核对群聊并处理，避免重复提醒'),{statusCode:409});
  const rule=structuredClone(original),at=new Date(),table=db.tables.find(item=>item.id===rule.tableId);
  if(!table)throw Error('巡检使用的表格不存在');if(!rule.enabled&&!dryRun)throw Error('巡检规则已暂停');
  run={id:id(),deliveryVersion:2,dryRun,ruleId:rule.id,name:rule.name,tableId:rule.tableId,startedAt:at.toISOString(),finishedAt:null,status:'running',success:false,checked:0,matched:0,reminded:0,remindedRows:0,skipped:0,error:null,preview:[]};db.inspectionRuns.unshift(run);if(!dryRun)original.lastRunAt=run.startedAt;await save();
  try{
   const loaded=await fetchRows(table,cryptoApi),rows=normalizeRows(loaded.rows,loaded.records,rule.skipEmptyRows!==false);run.checked=rows.length;run.skippedEmptyRows=Math.max(0,(loaded.rows?.length||0)-1-rows.length);run.notices=query.schema(loaded.rows).notices;
   const headers=query.schema(loaded.rows).headers,field=rule.condition?.field||rule.field;validateTemplates(rule,headers);
   if(rule.conditionType==='custom'){query.validateHeaders(headers);query.validateFields(headers,query.normalizeFilter(rule.filters).conditions.map(c=>c.field));}
   else if(!field||!headers.includes(field))throw Error('检查字段不存在，请重新选择实际表格字段：'+(field||'未设置'));
   const selectedChannels=channelList(rule);let channels=selectedChannels.map(channelId=>db.channels.find(item=>item.id===channelId));
   if(!channels.length||channels.some(channel=>!channel))throw Error('提醒机器人已删除或不存在，请重新选择全部目标群');
   const destinations=new Set();channels=channels.map(channel=>{const raw=cryptoApi.decrypt(channel.secret);let address=raw;try{address=JSON.parse(raw).url||raw;}catch{}return {...channel,destinationKey:crypto.createHash('sha256').update(address).digest('hex')};}).filter(channel=>{if(destinations.has(channel.destinationKey))return false;destinations.add(channel.destinationKey);return true;});
   const matches=rows.filter(row=>row.rowNumber>=(rule.startRow||1)&&row.rowNumber<=(rule.endRow||999999)&&matchesRule(rule,row,at));run.matched=matches.length;
   const keys=new Set();const identified=matches.map(row=>{const next={...row,...delivery.identity(rule,row)};if(keys.has(next.key))throw Error('匹配记录的唯一标识重复，请设置不为空且不重复的任务编号字段；完全相同的行也需要独立编号');keys.add(next.key);return next;});
   const eligible=identified.filter(row=>channels.some(channel=>delivery.eligible(db,rule,row,channel.id,at,channel.destinationKey)));run.skipped=matches.length-eligible.length;
   const limited=eligible.slice(0,Math.max(1,Math.min(100,Number(rule.maxRows)||20)));run.preview=limited.slice(0,20).map(row=>({rowNumber:row.rowNumber,fields:row.fields}));run.eligible=eligible.length;
   if(dryRun){run.messages=previewMessages(rule,limited,table.name,at);run.status='success';run.success=true;run.finishedAt=nowIso();run.pendingConfirmations=delivery.pending(db,rule.id).length;run.result=`预览：检查 ${run.checked} 行，匹配 ${run.matched} 条，冷却期跳过 ${run.skipped} 条，待提醒 ${eligible.length} 条`+(run.pendingConfirmations?'；存在待确认消息，实际发送已阻止':'');await save();return run;}
   const reminded=new Set();let failed=0,unknown=false;
   sending:for(const channel of channels){
    const needed=limited.filter(row=>delivery.eligible(db,rule,row,channel.id,at,channel.destinationKey));
    const batches=rule.messageMode==='single'?needed.map(row=>[row]):needed.length?[needed]:[];
    for(const batch of batches){
     if(!original.enabled||original.deletedAt)throw Error('巡检已暂停或删除，尚未发送的消息已停止');
     const message=rule.messageMode==='single'?render(rule.messageTemplate,batch[0],rule,table.name,at):render((rule.summaryTemplate||rule.messageTemplate||'').replace(/\{\{明细\}\}/g,'__OFFICEHUB_DETAILS__'),batch[0],rule,table.name,at).replace('__OFFICEHUB_DETAILS__','\n'+batch.map(row=>render(rule.detailTemplate||'{{行号}} · {{任务}}',row,rule,table.name,at)).join('\n'));
     const body=wecom.buildMessage('text',message);
     const receipt=await delivery.deliver(db,save,{rule,run,channel,rows:batch,message:{text:message,body}},body=>deps.send(cryptoApi.decrypt(channel.secret),body));
     if(receipt.status==='sent'){run.reminded++;batch.forEach(row=>reminded.add(row.key));run.remindedRows=reminded.size;}
     else if(receipt.status==='unknown'){unknown=true;run.error=receipt.error;break sending;}
     else{failed++;run.error=receipt.error;}
    }
   }
   for(const row of limited){if(channels.every(channel=>!delivery.eligible(db,rule,row,channel.id,new Date(),channel.destinationKey))){try{await writeBack(table,loaded.token,row,rule,cryptoApi,loaded.rows,loaded.credentials);}catch(error){run.writeBackError=clean(error.message,300);}}}
   run.status=unknown?'unknown':failed?(run.reminded?'partial':'failed'):'success';run.success=run.status==='success';run.finishedAt=nowIso();run.failedMessages=failed;
   run.result=`检查 ${run.checked} 行，匹配 ${run.matched} 条，跳过 ${run.skipped} 条；本次 ${run.reminded} 条消息获接口确认`+(unknown?'；有消息待确认，后续发送已阻止':failed?`；${failed} 条明确失败，下次只提醒尚未成功的群`:'');
   if(!run.success)original.lastError=run.error;else original.lastError=null;
  }catch(error){
   const incomplete=(db.reminderDeliveries||[]).filter(item=>item.runId===run.id&&item.status==='sending');for(const item of incomplete){item.status='unknown';item.error='执行中断，发送结果待确认';}
   run.status=delivery.pending(db,original.id).length||error.deliveryUnknown?'unknown':'failed';run.finishedAt=nowIso();run.error=clean(error.message,500);original.lastError=run.error;
  }
  delivery.prune(db);await save();return run;
 }finally{delivery.end(db,original.id);}
}
function previewMessages(rule,rows,tableName,at){if(!rows.length)return [];return rule.messageMode==='single'?rows.map(row=>render(rule.messageTemplate,row,rule,tableName,at)):[render((rule.summaryTemplate||rule.messageTemplate).replace(/\{\{明细\}\}/g,'__OFFICEHUB_DETAILS__'),rows[0],rule,tableName,at).replace('__OFFICEHUB_DETAILS__','\n'+rows.map(row=>render(rule.detailTemplate,row,rule,tableName,at)).join('\n'))];}
function matchesRule(rule,row,at){return matches(rule,row,at);}
function normalizeRule(input,existing,db){const trigger=TRIGGERS.has(input.trigger)?input.trigger:(existing?.trigger||'schedule'),conditionType=CONDITION_TYPES.has(input.conditionType)?input.conditionType:(existing?.conditionType||'status_not_completed');const channelId=String(input.channelId||existing?.channelId||'');if(!db.channels.some(channel=>channel.id===channelId))throw Error('请选择有效的企业微信群机器人');if(!db.tables.some(table=>table.id===String(input.tableId||existing?.tableId||'')))throw Error('请选择有效的 WPS 表格');const rule={id:existing?.id||id(),name:clean(input.name||existing?.name||'WPS 表格巡检',100),enabled:existing?existing.enabled!==false:true,tableId:String(input.tableId||existing.tableId),channelId,channelIds:Array.isArray(input.channelIds)?input.channelIds:(existing?(existing.channelIds||[]).filter(id=>id!==existing.channelId):[channelId]),trigger,intervalMinutes:Math.max(1,Math.min(10080,Number(input.intervalMinutes||existing?.intervalMinutes||15))),conditionType,condition:{...(existing?.condition||{}),...(input.condition||{}),statusField:clean(input.statusField||input.condition?.statusField||existing?.condition?.statusField,100),hours:Math.max(1,Math.min(8760,Number(input.hours||input.condition?.hours||existing?.condition?.hours||24)))},field:clean(input.field||existing?.field,100),completedValues:Array.isArray(input.completedValues)?input.completedValues.map(value=>clean(value,60)).filter(Boolean):(existing?.completedValues||['已完成','完成']),uniqueField:clean(input.uniqueField||existing?.uniqueField,100),messageMode:MESSAGE_MODES.has(input.messageMode)?input.messageMode:(existing?.messageMode||'summary'),messageTemplate:String(input.messageTemplate||existing?.messageTemplate||'【WPS表格提醒】\n{{表格}}发现 {{明细}}').slice(0,4000),summaryTemplate:String(input.summaryTemplate||existing?.summaryTemplate||'【WPS表格提醒】\n表格：{{表格}}\n{{明细}}').slice(0,4000),detailTemplate:String(input.detailTemplate||existing?.detailTemplate||'第{{行号}}行：{{任务}}｜{{状态}}｜负责人：{{负责人}}').slice(0,1000),cooldownMinutes:Math.max(1,Math.min(43200,Number(input.cooldownMinutes||existing?.cooldownMinutes||1440))),maxRows:Math.max(1,Math.min(100,Number(input.maxRows||existing?.maxRows||20))),writeBack:{...(existing?.writeBack||{}),...(input.writeBack||{})},webhookToken:existing?.webhookToken||crypto.randomBytes(24).toString('hex'),lastRunAt:existing?.lastRunAt||null,lastError:null,nextRunAt:null,createdAt:existing?.createdAt||nowIso(),updatedAt:nowIso()};rule.skipEmptyRows=input.skipEmptyRows===undefined?existing?.skipEmptyRows!==false:input.skipEmptyRows!==false;rule.filters=query.normalizeFilter(input.filters||existing?.filters);rule.startRow=Number(input.startRow||existing?.startRow||1);rule.endRow=Number(input.endRow||existing?.endRow||999999);if(!Number.isInteger(rule.startRow)||rule.startRow<1||!Number.isInteger(rule.endRow)||rule.endRow<rule.startRow)throw Error('数据行范围不正确');rule.channelIds=[...new Set([...rule.channelIds,channelId])];if(rule.channelIds.length>20||rule.channelIds.some(channelId=>!db.channels.some(channel=>channel.id===channelId)))throw Error('请选择有效机器人，最多20个目标群');if(rule.writeBack.enabled&&rule.uniqueField&&rule.uniqueField===rule.writeBack.field)throw Error('唯一标识字段不能同时用作回写时间字段');rule.condition.field=rule.field||rule.condition.field||'';rule.nextRunAt=trigger==='schedule'&&rule.enabled?nextRun(rule,new Date()):null;return rule;}
async function route(req,res,url,db,save,body,reply,cryptoApi,deps,actor){const sendReply=reply;reply=(...args)=>{sendReply(...args);return true;};db.inspections||=[];db.inspectionRuns||=[];db.reminderDeliveries||=[];const parts=url.pathname.split('/').filter(Boolean),idPart=parts[2],rule=db.inspections.find(item=>item.id===idPart&&!item.deletedAt);
 if(url.pathname==='/api/inspections/preview'&&req.method==='POST'){const d=await body(req),rule=normalizeRule(d,db.inspections.find(r=>r.id===d.id),db),table=db.tables.find(t=>t.id===rule.tableId),loaded=await fetchRows(table,cryptoApi);validateTemplates(rule,query.schema(loaded.rows).headers);const queried=query.query(loaded.rows,{filters:rule.conditionType==='custom'?rule.filters:{},startRow:rule.startRow,endRow:rule.endRow,skipEmptyRows:rule.skipEmptyRows!==false,pageSize:100},loaded.records);if(rule.conditionType!=='custom')query.validateFields(queried.headers,[rule.condition.field]);const rows=queried.all.filter(row=>matchesRule(rule,row,new Date())).slice(0,rule.maxRows);const messages=previewMessages(rule,rows,table.name,new Date());for(const message of messages)wecom.buildMessage('text',message);return reply(res,200,{checked:queried.total,skippedEmptyRows:queried.skippedEmptyRows,notices:queried.notices,matched:queried.all.filter(row=>matchesRule(rule,row,new Date())).length,rows,messages,note:'仅预览，不发送、不推进冷却计时；正式发送会按逐群冷却记录跳过已提醒行'});}
 if(parts[1]==='wps-hooks'&&idPart&&parts[3]&&req.method==='POST'){const target=db.inspections.find(item=>item.id===idPart&&item.webhookToken===parts[3]);if(!target)return reply(res,404,{error:'WPS 巡检 Webhook 不存在'});if(!target.enabled)return reply(res,409,{error:'巡检规则已暂停'});const payload=await body(req);const result=await runInspection(target,db,save,cryptoApi,deps,{payload});return reply(res,result.status==='success'?200:502,{accepted:true,run:result});}
 if(url.pathname==='/api/inspection-deliveries'&&req.method==='GET'){
  const ruleId=url.searchParams.get('ruleId'),status=url.searchParams.get('status')||'unknown';
  const items=db.reminderDeliveries.filter(item=>item.version===2&&(!ruleId||item.ruleId===ruleId)&&item.status===status);
  return reply(res,200,{items:items.slice(0,100).map(item=>({...item,ruleName:db.inspections.find(rule=>rule.id===item.ruleId)?.name||'历史巡检'})),total:items.length});
 }
 if(parts[1]==='inspection-deliveries'&&parts[2]&&parts[3]==='resolve'&&req.method==='POST'){
  if(!['admin','superadmin'].includes(actor?.role))return reply(res,403,{error:'仅管理员可以确认巡检发送结果'});
  const item=db.reminderDeliveries.find(item=>item.id===parts[2]&&item.version===2);if(!item)return reply(res,404,{error:'发送记录不存在'});
  const input=await body(req);await delivery.resolve(db,save,item,input.outcome,actor.id);accounts.audit(db,req,actor,'inspection.delivery.resolve',item.id,{outcome:input.outcome});await save();return reply(res,200,{ok:true});
 }
 if(url.pathname==='/api/inspections'&&req.method==='GET')return reply(res,200,db.inspections.filter(item=>!item.deletedAt).map(item=>safe(item,db)));
 if(url.pathname==='/api/inspection-runs'&&req.method==='GET')return reply(res,200,{items:db.inspectionRuns.slice(0,100)});
 if(parts[1]==='inspections'&&idPart&&parts[3]==='webhook'&&req.method==='GET'){if(actor?.role==='viewer')return reply(res,403,{error:'只读成员不能获取 Webhook 密钥'});if(!rule)return reply(res,404,{error:'巡检规则不存在'});return reply(res,200,{url:`${req.headers.origin||`http://${req.headers.host}`}/api/wps-hooks/${rule.id}/${rule.webhookToken}`});}
 if(parts[1]==='inspections'&&idPart&&parts[3]==='run'&&req.method==='POST'){if(!rule)return reply(res,404,{error:'巡检规则不存在'});const d=await body(req);const result=await runInspection(rule,db,save,cryptoApi,deps,{dryRun:Boolean(d.dryRun),payload:d.payload||{}});return reply(res,result.status==='success'?200:502,result);}
 if((url.pathname==='/api/inspections'&&req.method==='POST')||(parts[1]==='inspections'&&idPart&&req.method==='PUT')){const existing=req.method==='PUT'?rule:null;if(req.method==='PUT'&&!existing)return reply(res,404,{error:'巡检规则不存在'});if(existing&&(delivery.busy(db,existing.id)||delivery.pending(db,existing.id).length))throw Object.assign(Error('巡检执行中或有待确认消息，请完成处理后再修改'),{statusCode:409});const d=await body(req),next=normalizeRule(d,existing,db);if(existing)db.inspections[db.inspections.indexOf(existing)]=next;else db.inspections.unshift(next);await save();return reply(res,existing?200:201,safe(next,db));}
 if(parts[1]==='inspections'&&idPart&&req.method==='DELETE'){if(!rule)return reply(res,404,{error:'巡检规则不存在'});rule.deletedAt=nowIso();rule.enabled=false;rule.nextRunAt=null;await save();return reply(res,200,{ok:true});}
 if(parts[1]==='inspections'&&idPart&&parts[3]==='toggle'&&req.method==='POST'){if(!rule)return reply(res,404,{error:'巡检规则不存在'});rule.enabled=!rule.enabled;rule.nextRunAt=rule.enabled?nextRun(rule,new Date()):null;await save();return reply(res,200,safe(rule,db));}
 return false;}
async function tick(db,save,cryptoApi,deps){const now=Date.now();for(const rule of db.inspections||[]){if(delivery.busy(db,rule.id)||delivery.pending(db,rule.id).length||rule.deletedAt||!rule.enabled||rule.trigger!=='schedule'||!rule.nextRunAt||Date.parse(rule.nextRunAt)>now)continue;rule.nextRunAt=nextRun(rule,new Date(now));await save();runInspection(rule,db,save,cryptoApi,deps).catch(()=>{});}}
module.exports={route,tick,runInspection,safe,fetchRows,previewMessages,recover:delivery.recover,isBusy:delivery.busy};
