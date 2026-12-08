const {spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-table-actions-')),port=18837;
const entry=`global.fetch=async(url)=>new Response(JSON.stringify(String(url).includes('openapi.wps.cn')?{code:0,data:{fields_schema:[{id:'task',name:'任务'},{id:'amount',name:'金额'}],records:[{id:'record-1',fields:{任务:'云端预览任务',金额:125}}]}}:{errcode:0,errmsg:'ok'}),{status:200});require(${JSON.stringify(path.join(__dirname,'..','backend/server.js'))});`;
let child;
function launch(){child=spawn(process.execPath,['-e',entry],{cwd:path.join(__dirname,'..'),env:{...process.env,DATA_DIR:dir,PORT:String(port),DB_DRIVER:'json',NODE_ENV:'test'},stdio:'ignore'});}
async function ready(){for(let i=0;i<100;i++){try{if((await fetch(`http://127.0.0.1:${port}/api/health`)).ok)return;}catch{}await new Promise(r=>setTimeout(r,50));}throw Error('startup failed');}
let cookie;
async function call(url,method='GET',body){const res=await fetch(`http://127.0.0.1:${port}/api`+url,{method,headers:{'content-type':'application/json',...(cookie?{cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});const data=await res.json();return {status:res.status,data,cookie:res.headers.get('set-cookie')?.split(';')[0]};}
async function shutdown(){const current=child;if(!current||current.exitCode!==null)return;await new Promise(r=>{current.once('exit',r);current.kill();});child=null;}
(async()=>{
 launch();await ready();const auth=await call('/auth/register','POST',{email:'table-owner@example.test',password:'123456'});cookie=auth.cookie;
 const tested=await call('/channels/test','POST',{webhook:'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=table-test'});const channel=await call('/channels','POST',{name:'测试群',webhook:'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=table-test',ticket:tested.data.ticket});
 const table=await call('/tables','POST',{name:'任务表',provider:'excel',rows:[['编号','任务','状态'],['A001','补合同','未完成'],['A002','归档','已完成']]});assert.equal(table.status,200);
 const snapshot=await call('/tables/'+table.data.id+'/query','POST',{includeData:true});assert.equal(snapshot.data.data.length,3);assert.equal(snapshot.data.fields[0].name,'编号');
 const beforePreview=(await call('/tables')).data.length;
 const cloudPreview=await call('/tables/preview','POST',{provider:'wps-dbsheet',fileId:'file',sheetId:'sheet',accessToken:'private-preview-token'});assert.equal(cloudPreview.status,200);assert.equal(cloudPreview.data.data[1][0],'云端预览任务');assert.equal(cloudPreview.data.fields[1].type,'number');assert.equal((await call('/tables')).data.length,beforePreview,'云端预览不创建或修改表格连接');
 const csv='编号,数量,日期\n'+Array.from({length:65},(_,i)=>`X${i+1},${i+1},2026-11-26`).join('\n');
 const imported=await call('/tables/import-preview','POST',{file:Buffer.from(csv).toString('base64'),filename:'preview.csv'});assert.equal(imported.status,200);assert.equal(imported.data.count,65);assert.equal(imported.data.data.length,66);assert.equal(imported.data.data[65][0],'X65');assert.equal(imported.data.fields[2].type,'date');
 const tolerable=await call('/tables','POST',{name:'空白重名表头',provider:'excel',rows:[['编号','','状态','状态'],[],['B1','备注','未完成','等待'],[' ','\u3000','','']]});assert.equal(tolerable.status,200);
 const tolerableRead=await call('/tables/'+tolerable.data.id+'/query','POST',{includeData:true});assert.equal(tolerableRead.status,200);assert.deepEqual(tolerableRead.data.headers,['编号','列2','状态','状态（2）']);assert.equal(tolerableRead.data.skippedEmptyRows,2);assert.equal(tolerableRead.data.total,1);assert.equal(tolerableRead.data.rows[0].rowNumber,2);
 const tolerableFields=await call('/tables/'+tolerable.data.id+'/fields');assert.deepEqual(tolerableFields.data.fields,tolerableRead.data.headers);
 const tolerableRule={name:'重名列判断',tableId:tolerable.data.id,channelId:channel.data.id,trigger:'manual',conditionType:'custom',filters:{conditions:[{field:'状态（2）',operator:'eq',value:'等待'}]},messageMode:'summary',summaryTemplate:'{{明细}}',detailTemplate:'{{编号}} {{列2}} {{状态（2）}}',skipEmptyRows:true};
 const tolerablePreview=await call('/inspections/preview','POST',tolerableRule);assert.equal(tolerablePreview.status,200);assert.equal(tolerablePreview.data.checked,1);assert.match(tolerablePreview.data.messages[0],/B1 备注 等待/);
 const largeCsv='编号,内容\n'+Array.from({length:3000},(_,i)=>`L${i},`+'x'.repeat(800)).join('\n');
 assert(Buffer.byteLength(largeCsv)>2000000);const largeImport=await call('/tables/import-preview','POST',{filename:'large.csv',file:Buffer.from(largeCsv).toString('base64')});assert.equal(largeImport.status,200);assert.equal(largeImport.data.count,3000);assert.equal(largeImport.data.data[3000][0],'L2999');
 const filters={mode:'and',conditions:[{field:'状态',operator:'eq',value:'未完成'}]};
 const data=await call('/tables/'+table.data.id+'/query','POST',{columns:['任务','状态'],filters,pageSize:1});assert.equal(data.status,200);assert.equal(data.data.matched,1);assert.deepEqual(data.data.columns,['任务','状态']);assert.equal(data.data.rows[0].rowNumber,1);
 const bad=await call('/tables/'+table.data.id+'/query','POST',{filters:{conditions:[{field:'失效列',operator:'eq',value:'x'}]}});assert.equal(bad.status,400);
 const draft={name:'未完成通知',tableId:table.data.id,channelId:channel.data.id,trigger:'manual',conditionType:'custom',filters,messageMode:'summary',summaryTemplate:'{{表格}}\n{{明细}}',detailTemplate:'{{编号}}：{{任务}}',uniqueField:'编号'};
 const preview=await call('/inspections/preview','POST',draft);assert.equal(preview.status,200);assert.match(preview.data.messages[0],/A001：补合同/);
 assert.equal((await call('/inspection-runs')).data.items.length,0,'草稿预览不写执行历史');
 const invalidTemplate=await call('/inspections/preview','POST',{...draft,filters:{conditions:[{field:'状态',operator:'eq',value:'永不匹配'}]},detailTemplate:'{{不存在的列}}'});assert.equal(invalidTemplate.status,400,'无命中行时也校验模板');
 const rule=await call('/inspections','POST',draft);assert.equal(rule.status,201);
 const run=await call('/inspections/'+rule.data.id+'/run','POST',{});assert.equal(run.data.reminded,1);
 const bot=await call('/table-chat/bots','POST',{name:'查询',botId:'test-official-bot',secret:'private-bot-secret',enabled:false});assert.equal(bot.status,200);assert.equal(bot.data.secret,undefined);assert.equal(bot.data.hasSecret,true);
 const replyRule=await call('/table-chat/rules','POST',{name:'查任务',botId:bot.data.id,tableId:table.data.id,prefix:'查任务',lookupField:'编号',columns:['任务','状态'],template:'{{任务}}｜{{状态}}',operator:'eq'});assert.equal(replyRule.status,200);
 const answer=await call('/table-chat/preview','POST',{...replyRule.data,content:'查任务 A001'});assert.equal(answer.status,200);assert.match(answer.data.text,/补合同｜未完成/);
 const privateColumn=await call('/table-chat/rules/'+replyRule.data.id,'PUT',{...replyRule.data,template:'{{编号}}'});assert.equal(privateColumn.status,400,'不能在模板绕过返回列限制');
 await call('/tables/'+table.data.id,'PUT',{rows:[['编号','任务','状态'],['A001','合同已修改','未完成']]});
 const updated=await call('/table-chat/preview','POST',{...replyRule.data,content:'查任务 A001'});assert.match(updated.data.text,/合同已修改/);
 const stored=fs.readFileSync(path.join(dir,'officehub.json'),'utf8');assert.ok(!stored.includes('private-bot-secret'));
 await shutdown();launch();await ready();const persisted=await call('/table-chat');assert.equal(persisted.data.rules.length,1);assert.equal(persisted.data.bots[0].status,'disconnected');
 const duplicate=await call('/inspections/'+rule.data.id+'/run','POST',{});assert.equal(duplicate.data.reminded,1,'内容变化允许再次提醒');
 console.log('PASS: HTTP行列查询、草稿预览无副作用、实际提醒模拟、机器人凭证加密、查表模板列隔离、更新副本及重启保留配置。未连接真实机器人。');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(shutdown);
