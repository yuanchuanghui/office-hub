const assert=require('node:assert/strict'),crypto=require('node:crypto'),Excel=require('exceljs');
const rules=require('../shared/table-rules'),tables=require('../backend/tables'),inspections=require('../backend/inspections');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const raw=[['编号','  ','状态','状态','状态（2）','列2'],['','','','','',''],['A1','说明1','未完成','等待','人工状态','备注1'],[' \t','\u3000','\u200B','\uFEFF','\u00a0',''],['A2','','已完成','待处理','其他','备注2'],['A3']];
(async()=>{
 const before=JSON.stringify(raw),q=rules.query(raw),headers=['编号','列2（2）','状态','状态（3）','状态（2）','列2'];
 assert.deepEqual(q.headers,headers);assert.equal(q.total,3);assert.equal(q.skippedEmptyRows,2);assert.deepEqual(q.all.map(r=>r.rowNumber),[2,4,5]);assert.equal(q.all[0].fields['状态（3）'],'等待');assert.equal(q.all[0].fields['状态（2）'],'人工状态');assert.equal(q.all[0].fields['列2（2）'],'说明1');assert.equal(JSON.stringify(raw),before,'原始值与原始表头保持不变');assert.equal(new Set(q.headers).size,q.headers.length);
 assert.equal(rules.query(raw,{filters:{conditions:[{field:'列2（2）',operator:'empty'}]}}).matched,2);
 assert.equal(rules.query(raw,{skipEmptyRows:false,filters:{conditions:[{field:'编号',operator:'empty'}]}}).matched,2);
 assert.deepEqual(rules.query([['名称'],['第一条','','尾列数据']]).headers,['名称','列2','列3']);
 const sparse=[];sparse[1]='任务';assert.deepEqual(rules.query([sparse,['值','合同']]).headers,['列1','任务']);
 assert.deepEqual(rules.query([[' 状态 ','状态\u200b'],['1','2']]).headers,['状态','状态（2）']);
 assert.deepEqual(rules.schema([headers]).headers,headers,'生成列名可重复读取而不变化');
 const workbook=new Excel.Workbook();workbook.addWorksheet('空白与重复').addRows(raw);const file=Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64');const imported=await tables.readImport({filename:'tolerance.xlsx',file});assert.equal(rules.query(imported.rows).total,3);assert.deepEqual(rules.query(imported.rows).headers,headers);
 const rule={id:'r',name:'兼容性',enabled:true,tableId:'t',channelId:'c',trigger:'manual',conditionType:'custom',filters:{conditions:[{field:'状态（3）',operator:'eq',value:'等待'}]},messageMode:'summary',summaryTemplate:'{{明细}}',detailTemplate:'{{编号}}：{{列2（2）}}｜{{状态（3）}}',uniqueField:'编号',cooldownMinutes:1440,maxRows:20};
 const db={tables:[{id:'t',name:'兼容表',provider:'excel',rows:raw}],channels:[{id:'c',name:'群',secret:'mock'}],inspections:[rule],inspectionRuns:[],reminderDeliveries:[]};let messages=[];
 let run=await inspections.runInspection(rule,db,async()=>{},{decrypt:v=>v},{send:async(_,body)=>messages.push(body)});assert.equal(run.status,'success');assert.equal(run.checked,3);assert.equal(run.skippedEmptyRows,2);assert.equal(run.reminded,1);assert.match(messages[0].text.content,/A1：说明1｜等待/);
 run=await inspections.runInspection(rule,db,async()=>{},{decrypt:v=>v},{send:async()=>assert.fail('同一消息不能重复发送')});assert.equal(run.skipped,1);
 rule.skipEmptyRows=false;rule.filters={conditions:[{field:'编号',operator:'empty'}]};rule.messageMode='single';rule.messageTemplate='数据行{{行号}}为空';
 run=await inspections.runInspection(rule,db,async()=>{},{decrypt:v=>v},{send:async()=>{}});assert.equal(run.status,'success');assert.equal(run.reminded,2,'显式检查空行时按原始行号分别处理');
 // Previously valid headers with surrounding whitespace keep their old cooldown fingerprints.
 const spaced=[['编号',' 备注 ','状态'],['I1','合同','未完成']],fields={'编号':'I1',' 备注 ':'合同','状态':'未完成'};
 const previousRule={...rule,id:'previous',skipEmptyRows:true,uniqueField:'编号',filters:{conditions:[{field:'状态',operator:'ne',value:'已完成'}]},detailTemplate:'{{编号}} {{备注}}',messageMode:'summary'};db.tables[0].rows=spaced;
 db.reminderDeliveries.push({id:'old',version:2,ruleId:'previous',channelId:'c',status:'sent',sentAt:new Date().toISOString(),rows:[{key:'key:'+hash('I1'),fingerprint:hash({type:'custom',fields:Object.fromEntries(Object.keys(fields).sort().map(k=>[k,fields[k]]))})}]});
 run=await inspections.runInspection(previousRule,db,async()=>{},{decrypt:v=>v},{send:async()=>assert.fail('表头兼容升级不应重发原消息')});assert.equal(run.status,'success');assert.equal(run.skipped,1);
 // Skipping a blank line must not shift WPS writeback to another row/column.
 const savedFetch=global.fetch,writes=[];global.fetch=async(url,opts={})=>{if(opts.method==='POST'){writes.push(JSON.parse(opts.body));return new Response(JSON.stringify({code:0,data:{}}));}return new Response(JSON.stringify({code:0,data:{range_data:[['编号','','状态','状态','已提醒时间'],['','','','',''],['I1','说明','未完成','等待','']].flatMap((row,r)=>row.map((text,c)=>({row_from:r,col_from:c,cell_text:text})))}}));};
 try{const wpsRule={...previousRule,id:'wps',filters:{conditions:[{field:'状态（2）',operator:'eq',value:'等待'}]},writeBack:{enabled:true,field:'已提醒时间',value:'测试'},detailTemplate:'{{列2}}'};const cloud={...db,tables:[{id:'t',name:'云表',provider:'wps-sheet',fileId:'file',sheetId:'sheet',range:'A1:E3',credentials:JSON.stringify({accessToken:'test'})}],inspectionRuns:[],reminderDeliveries:[]};run=await inspections.runInspection(wpsRule,cloud,async()=>{},{decrypt:v=>v},{send:async()=>{}});assert.equal(run.status,'success');assert.equal(run.writeBackError,undefined);assert.equal(writes[0].range_data[0].row_from,2);assert.equal(writes[0].range_data[0].col_from,4);}finally{global.fetch=savedFetch;}
 console.log('PASS: blank/duplicate/sparse headers, generated-name collisions, whitespace rows/cells, XLSX import, rule sends/cooldown compatibility and exact WPS writeback coordinates. No real sends.');
})().catch(error=>{console.error(error);process.exitCode=1;});
