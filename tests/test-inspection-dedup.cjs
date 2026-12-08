const assert=require('node:assert/strict');
const inspections=require('../backend/inspections');
const journal=require('../backend/inspection-delivery');
const {rowSets,defaults}=require('../backend/storage');
const cryptoApi={decrypt:value=>value};
const save=async()=>{};
function fixture(){
 const rule={id:'r',name:'检查',tableId:'t',enabled:true,channelId:'a',channelIds:['a','b'],conditionType:'status_not_completed',condition:{field:'状态'},uniqueField:'编号',completedValues:['完成'],messageMode:'summary',summaryTemplate:'{{明细}}',detailTemplate:'{{编号}} {{任务}}',cooldownMinutes:1440,maxRows:20};
 const db={inspections:[rule],inspectionRuns:[],reminderDeliveries:[],channels:[{id:'a',name:'群A',secret:'a'},{id:'b',name:'群B',secret:'b'}],tables:[{id:'t',provider:'csv',name:'任务',rows:[['编号','任务','状态'],['1','合同','未完成']]}]};
 return {db,rule};
}
const execute=(f,send,options={},persist=save)=>inspections.runInspection(f.rule,f.db,persist,cryptoApi,{send},options);
async function main(){
 // One shared lock covers previews, button runs, scheduled runs and Webhooks.
 let f=fixture(),release,entered;const held=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);let sends=0;
 const first=execute(f,async()=>{sends++;entered();await held;});await started;
 await assert.rejects(execute(f,async()=>sends++),/正在执行/);await assert.rejects(execute(f,async()=>sends++,{dryRun:true}),/正在执行/);release();await first;assert.equal(sends,2);
 // An explicit failure for B must never cause A's successful message to be resent.
 f=fixture();let calls=[];let failB=true;
 const partial=await execute(f,async channel=>{calls.push(channel);if(channel==='b'&&failB)throw Error('official rejected');});assert.equal(partial.status,'partial');assert.equal(f.db.reminderDeliveries.filter(item=>item.status==='sent').length,1);
 failB=false;assert.equal((await execute(f,async channel=>calls.push(channel))).success,true);assert.deepEqual(calls,['a','b','b']);
 assert.equal((await execute(f,async()=>assert.fail('duplicate'))).skipped,1);
 const restarted=JSON.parse(JSON.stringify(f.db));inspections.recover(restarted);await inspections.runInspection(restarted.inspections[0],restarted,save,cryptoApi,{send:async()=>assert.fail('duplicate after restart')});
 assert.ok([...rowSets({...defaults(),...restarted}).get('officehub_entities').rows.values()].some(row=>row[0]==='reminderDeliveries'&&JSON.parse(row[2]).version===2));
 // Unknown network results block all further sends until an administrator decides.
 f=fixture();calls=[];
 const unknown=await execute(f,async channel=>{calls.push(channel);throw Object.assign(Error('network timeout'),{deliveryUnknown:true});});assert.equal(unknown.status,'unknown');assert.deepEqual(calls,['a']);
 await assert.rejects(execute(f,async()=>assert.fail('blind resend')),/待确认/);
 const preview=await execute(f,async()=>assert.fail('preview sent'),{dryRun:true});assert.equal(preview.pendingConfirmations,1);
 const pending=journal.pending(f.db,'r')[0];await journal.resolve(f.db,save,pending,'sent','admin');assert.equal(calls.length,1);
 await execute(f,async channel=>calls.push(channel));assert.deepEqual(calls,['a','b']);
 await assert.rejects(journal.resolve(f.db,save,pending,'not_sent','admin'),/已处理/);
 // Confirming not sent permits a later retry, without itself sending anything.
 f=fixture();f.rule.channelIds=['a'];f.db.channels=f.db.channels.slice(0,1);
 await execute(f,async()=>{throw Object.assign(Error('timeout'),{deliveryUnknown:true});});const notSent=journal.pending(f.db,'r')[0];await journal.resolve(f.db,save,notSent,'not_sent','admin');sends=0;await execute(f,async()=>sends++);assert.equal(sends,1);
 // Crash or disk failure after acceptance: the durable sending intent stays ambiguous.
 f=fixture();let durable,sent=0,failPersist=true;
 const persist=async()=>{if(failPersist&&sent>0)throw Error('disk failure');durable=JSON.parse(JSON.stringify(f.db));};
 await assert.rejects(execute(f,async()=>sent++,{},persist),/disk failure/);assert.equal(sent,1);assert.equal(durable.reminderDeliveries[0].status,'sending');
 inspections.recover(durable);assert.equal(journal.pending(durable,'r').length,1);await assert.rejects(inspections.runInspection(durable.inspections[0],durable,save,cryptoApi,{send:async()=>assert.fail('crash resend')}),/待确认/);
 // Persistence must succeed before transport is allowed.
 f=fixture();sends=0;await assert.rejects(execute(f,async()=>sends++,{},async()=>{throw Error('cannot save');}),/cannot save/);assert.equal(sends,0);assert.equal(inspections.isBusy(f.db),false);
 // Stable record identity survives row reordering. Own write-back timestamps are excluded.
 f=fixture();f.db.tables[0].rows.push(['2','发票','未完成']);await execute(f,async()=>{});f.db.tables[0].rows=[f.db.tables[0].rows[0],...f.db.tables[0].rows.slice(1).reverse()];await execute(f,async()=>assert.fail('reorder duplicate'));
 const rule={conditionType:'field_empty',writeBack:{field:'提醒时间'}};const row={recordId:'rec1',rowNumber:1,fields:{任务:'合同',提醒时间:'before'}};
 const identity=journal.identity(rule,row);row.fields.提醒时间='after';row.rowNumber=2;assert.equal(journal.identity(rule,row).key,identity.key);assert.equal(journal.identity(rule,row).fingerprint,identity.fingerprint);
 f=fixture();f.db.tables[0].rows.push(['1','另一任务','未完成']);const duplicate=await execute(f,async()=>assert.fail('ambiguous identity sent'));assert.equal(duplicate.status,'failed');assert.match(duplicate.error,/唯一标识重复/);
 // Repeated connection entries for the same Webhook must not duplicate a send.
 f=fixture();f.db.channels[1].secret='a';sends=0;await execute(f,async()=>sends++);assert.equal(sends,1);
 // The actual Webhook destination changes independently of the connection ID.
 f.db.channels[0].secret='new-webhook';sends=0;await execute(f,async channel=>{assert.equal(channel,'new-webhook');sends++;});assert.equal(sends,1);
 // An explicit pause while sending stops subsequent destinations.
 f=fixture();calls=[];const paused=await execute(f,async channel=>{calls.push(channel);f.rule.enabled=false;});assert.equal(paused.status,'failed');assert.deepEqual(calls,['a']);
 // Previews do not consume cooldown or leave pending send intents.
 f=fixture();await execute(f,async()=>assert.fail('dry run sent'),{dryRun:true});assert.equal(f.db.reminderDeliveries.length,0);
 // Legacy in-flight runs are held for confirmation; unresolved records never expire silently.
 f=fixture();f.db.inspectionRuns.push({id:'old',ruleId:'r',status:'running'});inspections.recover(f.db);const legacy=journal.pending(f.db,'r')[0];assert.ok(legacy.wildcard);legacy.createdAt='2000-01-01T00:00:00Z';journal.prune(f.db);assert.equal(journal.pending(f.db,'r').length,1);await journal.resolve(f.db,save,legacy,'sent','admin');await execute(f,async()=>assert.fail('legacy confirmed duplicate'));
 // Confirmation waits for a fresh schedule interval, rather than immediately firing an overdue job.
 f=fixture();f.rule.trigger='schedule';f.rule.intervalMinutes=5;f.rule.nextRunAt=new Date(0).toISOString();await execute(f,async()=>{throw Object.assign(Error('timeout'),{deliveryUnknown:true});});await journal.resolve(f.db,save,journal.pending(f.db,'r')[0],'not_sent','admin');assert.ok(Date.parse(f.rule.nextRunAt)>Date.now()+4*60000);
 // Resolving is administrator-only through the public API.
 f=fixture();const res={};await inspections.route({method:'POST',headers:{}},res,new URL('http://localhost/api/inspection-deliveries/job/resolve'),f.db,save,async()=>({outcome:'sent'}),(r,status,data)=>Object.assign(r,{status,data}),cryptoApi,{send:async()=>assert.fail('resolve sent')},{id:'editor',role:'editor'});assert.equal(res.status,403);
 console.log('PASS: 巡检并发锁、逐群去重、部分成功补发、超时待确认、重启恢复、发送前落盘、稳定记录标识、回写排除、旧数据兼容和管理员确认权限。');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
