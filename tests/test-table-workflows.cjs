const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const Excel=require('exceljs');
const query=require('../backend/table-query');
const tables=require('../backend/tables');
const inspections=require('../backend/inspections');
const chat=require('../backend/table-chat');
const {mergeDefaults,rowSets}=require('../backend/storage');
const raw=[['编号','任务','状态','数量','手机号'],['T001','合同','未完成','3','private1'],['T002','回访','已完成','10','private2'],['T003','排期','未完成','8','private3']];
const cryptoApi={encrypt:v=>'encrypted:'+v,decrypt:v=>v.replace(/^encrypted:/,'')};
(async()=>{
 const filters={mode:'and',conditions:[{field:'状态',operator:'ne',value:'已完成'},{field:'数量',operator:'gte',value:'5'}]};
 const result=query.query(raw,{filters,columns:['编号','任务'],pageSize:1});assert.equal(result.matched,1);assert.equal(result.rows[0].fields.编号,'T003');
 assert.equal(query.query(raw,{filters:{...filters,mode:'or'}}).matched,3);
 assert.equal(query.query(raw,{startRow:2,endRow:2,search:'回访'}).matched,1);
 assert.throws(()=>query.query(raw,{filters:{conditions:[{field:'数量',operator:'gt',value:'n/a'}]}}),/数字/);
 assert.throws(()=>query.query(raw,{columns:['不存在']}),/字段不存在/);
 assert.deepEqual(query.query([['重复','重复'],['a','b']]).headers,['重复','重复（2）']);
 assert.equal(query.query([['日期'],['2020-01-01'],['2099-01-01']],{filters:{conditions:[{field:'日期',operator:'before',value:'{{今天}}'}]}}).matched,1);
 const workbook=new Excel.Workbook();workbook.addWorksheet('封面').addRows([['说明'],['不要选我']]);const ws=workbook.addWorksheet('任务');ws.addRow(['本月任务']);ws.addRows(raw);
 const file=Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64');const imported=await tables.readImport({file,filename:'任务.xlsx',sheetName:'任务',headerRow:2});assert.equal(imported.rows.length,4);assert.equal(imported.rows[0][0],'编号');assert.equal(imported.sheets.length,2);
 const db=mergeDefaults({tables:[{id:'table',name:'任务台账',provider:'excel',rows:raw}],channels:[{id:'channel',name:'群',secret:'encrypted:https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test'}],inspections:[],inspectionRuns:[]});
 let sent=[];const rule={id:'rule',enabled:true,tableId:'table',name:'组合条件',channelId:'channel',conditionType:'custom',filters,trigger:'manual',messageMode:'summary',summaryTemplate:'{{表格}}\n{{明细}}',detailTemplate:'{{编号}}：{{任务}}｜{{数量}}',cooldownMinutes:60,maxRows:20,uniqueField:'编号'};
 let run=await inspections.runInspection(rule,db,async()=>{},cryptoApi,{send:async(_,message)=>{sent.push(message);return {errcode:0};}},{dryRun:true});assert.equal(run.matched,1);assert.match(run.messages[0],/T003：排期/);assert.equal(sent.length,0);
 run=await inspections.runInspection(rule,db,async()=>{},cryptoApi,{send:async(_,message)=>{sent.push(message);return {errcode:0};}});assert.equal(run.reminded,1);
 run=await inspections.runInspection(rule,db,async()=>{},cryptoApi,{send:async()=>assert.fail('冷却期不得重发')});assert.equal(run.skipped,1);
 db.tableBots=[{id:'bot',botId:'official-bot',name:'查询助手',enabled:true,access:'members',allowedUsers:['allowed'],allowedChats:[],secret:'encrypted:secret'}];
 const chatRule=chat.normalizeRule({botId:'bot',tableId:'table',prefix:'查任务',lookupField:'编号',columns:['任务','状态'],operator:'eq',template:'{{任务}} · {{状态}}'},null,db);db.tableChatRules=[chatRule];
 const answer=await chat.answer(chatRule,'查任务 T001',db,cryptoApi);assert.match(answer.text,/合同 · 未完成/);assert.doesNotMatch(answer.text,/private|手机号/);
 assert.match((await chat.answer(chatRule,'查任务',db,cryptoApi)).text,/请在指令/);
 assert.throws(()=>chat.normalizeRule({...chatRule,template:'{{手机号}}'},chatRule,db),/不存在的字段/);
 let replies=0;const client={replyStream:async(frame,stream,text,finish)=>{assert.equal(finish,true);assert.match(text,/合同/);replies++;}},rt={active:0};
 const frame={headers:{req_id:'request'},body:{aibotid:'official-bot',msgid:'message',msgtype:'text',from:{userid:'allowed'},chattype:'single',text:{content:'查任务 T001'}}};
 await Promise.all([chat.handleMessage(db.tableBots[0],frame,db,async()=>{},cryptoApi,client,rt),chat.handleMessage(db.tableBots[0],frame,db,async()=>{},cryptoApi,client,rt)]);assert.equal(replies,1);assert.equal(db.tableChatJobs[0].status,'sent');
 await chat.handleMessage(db.tableBots[0],{...frame,body:{...frame.body,msgid:'denied',from:{userid:'stranger'}}},db,async()=>{},cryptoApi,client,rt);assert.equal(replies,1);
 await chat.handleMessage(db.tableBots[0],{...frame,body:{...frame.body,msgid:'timeout'}},db,async()=>{},cryptoApi,{replyStream:async()=>{throw Error('timeout');}},rt);assert.equal(db.tableChatJobs[0].status,'unknown');
 await chat.handleMessage(db.tableBots[0],{...frame,body:{...frame.body,msgid:'timeout'}},db,async()=>{},cryptoApi,client,rt);assert.equal(replies,1);
 class FakeClient extends EventEmitter{connect(){this.emit('authenticated');}disconnect(){this.emit('disconnected');}}
 const entities=rowSets(db).get('officehub_entities');for(const kind of ['tableBots','tableChatRules','tableChatJobs'])assert([...entities.rows.values()].some(r=>r[0]===kind));
 const connected=chat.connect(db.tableBots[0],db,async()=>{},cryptoApi,FakeClient);assert.equal(connected.status,'connected');chat.stop(db);

 const {WebSocketServer}=require('ws'),{WSClient}=require('@wecom/aibot-node-sdk');
 const server=new WebSocketServer({host:'127.0.0.1',port:0});await new Promise(resolve=>server.on('listening',resolve));let protocolReply;
 server.on('connection',socket=>socket.on('message',raw=>{const data=JSON.parse(raw);if(data.cmd==='aibot_subscribe'){assert.equal(data.body.bot_id,'official-bot');socket.send(JSON.stringify({headers:data.headers,errcode:0}));setTimeout(()=>socket.send(JSON.stringify({cmd:'aibot_msg_callback',headers:{req_id:'real-sdk-request'},body:{...frame.body,msgid:'real-sdk-message'}})),20);}else if(data.cmd==='aibot_respond_msg'){protocolReply=data;socket.send(JSON.stringify({headers:data.headers,errcode:0}));}}));
 class LocalSDK extends WSClient{constructor(options){super({...options,wsUrl:`ws://127.0.0.1:${server.address().port}`,maxReconnectAttempts:0});}}
 try{const sdkMessageKey=require('node:crypto').createHash('sha256').update('bot\0real-sdk-message').digest('hex');chat.connect(db.tableBots[0],db,async()=>{},cryptoApi,LocalSDK);for(let i=0;i<100&&!db.tableChatJobs.some(job=>job.status==='sent'&&job.id===sdkMessageKey&&protocolReply);i++)await new Promise(resolve=>setTimeout(resolve,20));assert.ok(db.tableChatJobs.some(job=>job.id===sdkMessageKey&&job.status==='sent'),'必须等待回复ACK后持久化成功');assert.ok(protocolReply,'官方SDK应通过实际WebSocket发出回复');assert.equal(protocolReply.headers.req_id,'real-sdk-request');assert.equal(protocolReply.body.stream.finish,true);assert.match(protocolReply.body.stream.content,/合同/);}
 finally{chat.stop(db);for(const client of server.clients)client.terminate();await new Promise(resolve=>server.close(resolve));}
 chat.start({...db,tableBots:[],tableChatJobs:[{id:'interrupted',status:'sending'}]},async()=>{},cryptoApi);
 console.log('PASS: 表格组合条件、逐行读取、Excel工作表/标题行、消息预览及冷却；聊天查询限制返回列、成员权限、重复回调去重与超时不重发，官方SDK实际WebSocket模拟认证及回复帧。');
})().catch(error=>{console.error(error);process.exitCode=1;});
