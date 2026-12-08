const crypto=require('node:crypto');
const {redact}=require('./wps-errors');
const active=new WeakMap();
const now=()=>new Date().toISOString();
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function locks(db){if(!active.has(db))active.set(db,new Set());return active.get(db);}
function busy(db,ruleId){return ruleId?locks(db).has(ruleId):locks(db).size>0;}
function pending(db,ruleId){return (db.reminderDeliveries||[]).filter(item=>item.ruleId===ruleId&&item.status==='unknown');}
function begin(db,ruleId){if(busy(db,ruleId))throw Object.assign(Error('此巡检正在执行，请等待完成，勿重复运行'),{statusCode:409});locks(db).add(ruleId);}
function end(db,ruleId){locks(db).delete(ruleId);}
function identity(rule,row){
 const identityFields=row.identityFields||row.fields,excluded=row.identityHeaderNames?.[rule.writeBack?.field]||rule.writeBack?.field;
 const fields=Object.fromEntries(Object.keys(identityFields).filter(key=>key!==excluded).sort().map(key=>[key,identityFields[key]]));
 let key;
 if(row.empty&&rule.skipEmptyRows===false)key='blank-row:'+row.rowNumber;
 else if(rule.uniqueField){const value=String(row.fields[rule.uniqueField]??'').trim();if(!value)throw Error(`第 ${row.rowNumber} 行的唯一标识「${rule.uniqueField}」为空，请补齐后再运行`);key='key:'+hash(value);}
 else key=row.recordId?'record:'+row.recordId:'content:'+hash(fields);
 return {key,fingerprint:hash({type:rule.conditionType,fields}),legacyKey:String(rule.uniqueField?row.fields[rule.uniqueField]:row.rowNumber).trim().slice(0,120)||String(row.rowNumber)};
}
function eligible(db,rule,row,channelId,at=new Date(),destinationKey=null){
 const cooldown=Math.max(1,Number(rule.cooldownMinutes)||1440)*60000;
 return !(db.reminderDeliveries||[]).some(item=>{
  if(item.ruleId!==rule.id||item.status!=='sent'||!item.sentAt||Date.parse(item.sentAt)+cooldown<=at.getTime())return false;
  if(!item.version)return item.rowKey===row.legacyKey; // Old receipts applied to every configured destination.
  if(item.destinationKey&&destinationKey){if(item.destinationKey!==destinationKey)return false;}else if(item.channelId&&item.channelId!==channelId)return false;
  return item.wildcard||item.rows?.some(receipt=>receipt.key===row.key&&receipt.fingerprint===row.fingerprint);
 });
}
async function deliver(db,save,{rule,run,channel,rows,message},send){
 const job={id:crypto.randomUUID(),version:2,ruleId:rule.id,runId:run.id,channelId:channel.id,destinationKey:channel.destinationKey||null,channelName:channel.name,message:message.text,rows:rows.map(row=>({key:row.key,fingerprint:row.fingerprint})),status:'prepared',createdAt:now(),updatedAt:now(),sentAt:null,error:null};
 db.reminderDeliveries.unshift(job);
 // A prepared intent is known not to have reached the transport. A sending intent is ambiguous after a crash.
 await save();job.status='sending';job.updatedAt=now();await save();
 try{await send(message.body);}catch(error){job.status=error.deliveryUnknown?'unknown':'failed';job.error=redact(error.message);job.updatedAt=now();await save();return job;}
 job.status='sent';job.sentAt=now();job.updatedAt=job.sentAt;
 try{await save();}catch(error){job.status='unknown';job.error='官方接口已接受，但发送结果保存失败，请核对群聊';throw Object.assign(Error(job.error),{deliveryUnknown:true});}
 return job;
}
function recover(db){
 db.reminderDeliveries||=[];db.inspectionRuns||=[];
 for(const item of db.reminderDeliveries){if(item.status==='sending'){item.status='unknown';item.error='服务在发送过程中中断，请核对目标群';item.updatedAt=now();}else if(item.status==='prepared'){item.status='failed';item.error='服务在发送前中断，尚未调用机器人接口';item.updatedAt=now();}}
 for(const run of db.inspectionRuns){
  if(run.status!=='running')continue;
  const jobs=db.reminderDeliveries.filter(item=>item.runId===run.id&&item.version===2);
  if(!run.deliveryVersion&&!run.dryRun&&!jobs.length){db.reminderDeliveries.unshift({id:crypto.randomUUID(),version:2,ruleId:run.ruleId,runId:run.id,channelId:null,channelName:'旧版巡检目标群',rows:[],wildcard:true,status:'unknown',createdAt:now(),error:'旧版巡检中断，无法确定发送范围，请核对所有目标群'});}
  run.status=pending(db,run.ruleId).length?'unknown':'failed';run.success=false;run.finishedAt=now();run.error=run.status==='unknown'?'服务中断，存在待确认消息；核对后再继续':'服务中断；已确认发送的群会在冷却期内跳过';
 }
}
async function resolve(db,save,job,outcome,actorId){
 if(busy(db,job.ruleId))throw Object.assign(Error('巡检执行中，请结束后再确认'),{statusCode:409});
 begin(db,job.ruleId);
 try{
  if(job.status!=='unknown')throw Object.assign(Error('该消息已处理，请刷新'),{statusCode:409});
  if(!['sent','not_sent'].includes(outcome))throw Error('请选择已收到或确认未收到');
  job.previousError=job.error;job.error=null;job.status=outcome==='sent'?'sent':'failed';job.resolution=outcome;job.resolvedBy=actorId;job.resolvedAt=now();job.updatedAt=job.resolvedAt;if(outcome==='sent')job.sentAt=job.resolvedAt;
  const run=db.inspectionRuns.find(item=>item.id===job.runId);if(run&&!pending(db,job.ruleId).length){run.status='resolved';run.success=false;run.result='待确认消息已人工处理，后续运行将按各群发送记录去重';}
  if(!pending(db,job.ruleId).length){const rule=db.inspections.find(item=>item.id===job.ruleId);if(rule){rule.lastError=null;if(rule.enabled&&!rule.deletedAt&&rule.trigger==='schedule')rule.nextRunAt=new Date(Date.now()+Math.max(1,Number(rule.intervalMinutes)||15)*60000).toISOString();}}
  await save();
 }finally{end(db,job.ruleId);}
}
function prune(db){const cutoff=Date.now()-90*86400000;db.reminderDeliveries=(db.reminderDeliveries||[]).filter(item=>['unknown','prepared','sending'].includes(item.status)||Date.parse(item.sentAt||item.createdAt||0)>cutoff);}
module.exports={begin,end,busy,pending,identity,eligible,deliver,recover,resolve,prune};
