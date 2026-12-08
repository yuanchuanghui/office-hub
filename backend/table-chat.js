const crypto=require('node:crypto');
const query=require('./table-query');
const writeback=require('./table-chat-writeback');
const help=require('./table-chat-help');
const search=require('./chat-search');
const {fetchRows}=require('./inspections');
const runtimes=new WeakMap();
const clean=(v,n=160)=>String(v??'').trim().slice(0,n);
const admin=actor=>['superadmin','admin'].includes(actor?.role);
const ids=v=>[...new Set((Array.isArray(v)?v:String(v||'').split(/[,，\s]+/)).map(v=>clean(v)).filter(Boolean))].slice(0,100);
const runtime=db=>{if(!runtimes.has(db))runtimes.set(db,new Map());return runtimes.get(db);};
function safe(bot,db,actor){const {secret,...value}=bot;const rt=runtime(db).get(bot.id);return {...value,botId:admin(actor)?bot.botId:undefined,hasSecret:!!secret,status:rt?.status||'disconnected',lastError:rt?.error||null,lastMessage:admin(actor)?rt?.lastMessage:undefined};}
function normalizeRule(input,existing,db){
 const rule={...existing,id:existing?.id||crypto.randomUUID(),name:clean(input.name||existing?.name||'聊天查表'),botId:clean(input.botId||existing?.botId),tableId:clean(input.tableId||existing?.tableId),prefix:clean(input.prefix??existing?.prefix,40),lookupField:clean(input.lookupField??existing?.lookupField,100),matchFields:Array.isArray(input.matchFields)?input.matchFields.map(x=>clean(x,100)).filter(Boolean):existing?.matchFields||[],operator:input.operator==='eq'?'eq':'contains',columns:input.columns||existing?.columns||[],template:clean(input.template??existing?.template,2000),filters:query.normalizeFilter(input.filters||existing?.filters),maxRows:Math.max(1,Math.min(10,Number(input.maxRows)||5)),refresh:input.refresh!==false,enabled:input.enabled!==false};
 rule.dateField=clean(input.dateField??existing?.dateField,100);
 rule.rowLayout=input.rowLayout==='lines'?'lines':'blocks';
 rule.separator=String(input.separator??existing?.separator??' —— ').slice(0,32).replace(/[\r\n\u0000-\u001f]/g,' ');if(!rule.separator.trim())rule.separator=' —— ';
 if(!db.tableBots?.some(bot=>bot.id===rule.botId))throw Error('请选择智能机器人');
 const table=db.tables.find(t=>t.id===rule.tableId);if(!table)throw Error('请选择已连接的表格');
 if(/^(?:回填|确认回填|取消回填)(?:\s|$)/.test(rule.prefix))throw Error('该指令名称保留给回填操作，请更换查询指令');
 if(!rule.matchFields.length&&rule.lookupField)rule.matchFields=[rule.lookupField];
 if(!rule.matchFields.length||!rule.prefix||!Array.isArray(rule.columns)||!rule.columns.length||rule.columns.length>20)throw Error('请设置查询指令、至少一个匹配字段及回复列（最多20列）');
 rule.lookupField=rule.matchFields[0];
 rule.writeKeyField=clean(input.writeKeyField??existing?.writeKeyField??rule.lookupField,100);
 if(db.tableChatRules?.some(r=>r.id!==rule.id&&r.botId===rule.botId&&(r.prefix.startsWith(rule.prefix)||rule.prefix.startsWith(r.prefix))))throw Error('同一机器人查询指令不能重复或互为开头');
 const headers=query.schema(table.rows||[]).headers;if(headers.length)query.validateFields(headers,[rule.dateField,rule.writeEnabled?rule.writeKeyField:'',...rule.matchFields,...rule.columns,...rule.filters.conditions.map(c=>c.field)]);
 rule.writeEnabled=input.writeEnabled===true;rule.writeColumns=ids(input.writeColumns);rule.writeUsers=ids(input.writeUsers);
 if(rule.writeEnabled){if(!rule.writeColumns.length||!rule.writeUsers.length)throw Error('开启回填需要选择授权成员并指定可修改列');if(!rule.writeKeyField||!rule.columns.includes(rule.writeKeyField))throw Error('请把用于定位记录的唯一编号列勾选为回复列');if(rule.writeColumns.includes(rule.writeKeyField)||rule.writeColumns.some(c=>!rule.columns.includes(c)))throw Error('可修改列必须属于回复列，且不能是定位记录的编号列');}
 if(rule.template)query.render(rule.template,Object.fromEntries(rule.columns.map(c=>[c,'示例'])),{'行号':1,'表格':table.name,'查询词':'示例'});
 return rule;
}
async function answer(rule,content,db,cryptoApi,loadedData){
 const text=help.stripMention(clean(content,2000));if(!text.startsWith(rule.prefix))return {text:'消息没有匹配指令，请以“'+rule.prefix+'”开头。',matched:0};
 const term=text.slice(rule.prefix.length).trim().replace(/^[:：]\s*/, '');
 const table=db.tables.find(t=>t.id===rule.tableId);if(!table)throw Error('查询表格已移除');
 const loaded=loadedData||(rule.refresh?await fetchRows(table,cryptoApi):{rows:table.rows||[]});
 const result=query.query(loaded.rows,{filters:rule.filters,columns:rule.columns,pageSize:100},loaded.records);
 query.validateFields(result.headers,[rule.dateField,...search.fieldsFor(rule)]);
 const parsed=search.search(rule,term,result,{zone:db.settings?.timezone||'Asia/Shanghai'});
 if(parsed.error)return {text:parsed.error,matched:0};
 const {found,listField,interpreted}=parsed;
 let output='';
 if(listField){
  const counts=new Map();for(const row of found){const v=query.cleanCell(row.fields[listField])||'（空值）';counts.set(v,(counts.get(v)||0)+1);}
  const limit=rule.maxRows||5,header='查询条件：'+interpreted+'\n'+listField+' · '+found.length+' 条记录，'+counts.size+' 个不同值\n\n',visible=[];
  for(const [value,count] of counts){if(visible.length>=limit)break;const line=value+'（'+count+' 条）';if(Buffer.byteLength(header+visible.join('\n')+'\n'+line)>16000)break;visible.push(line);}
  output=header+visible.join('\n');
  if(counts.size>visible.length)output+='\n还有 '+(counts.size-visible.length)+' 个不同值未展示；本次查询最多显示 '+limit+' 个。请补充条件缩小范围。';
 }
 else {
  const limit=rule.maxRows||5,separator=rule.rowLayout==='lines'?'\n':'\n\n',fieldSeparator=rule.separator||' —— ';
  const header='查询条件：'+interpreted+'\n查询结果 · '+table.name+'（共 '+found.length+' 条）\n\n';
  const lines=[];
  for(const row of found.slice(0,limit)){
   const fields=Object.fromEntries(rule.columns.map(col=>[col,query.cleanCell(row.fields[col])||'（空值）']));
   const rendered=rule.template?query.render(rule.template,fields,{'行号':row.rowNumber,'表格':table.name,'查询词':term}):rule.columns.map(col=>col+'：'+fields[col]).join(rule.rowLayout==='lines'?fieldSeparator:'\n');
   const line=rule.rowLayout==='lines'?rendered.replace(/\s*\r?\n\s*/g,()=>fieldSeparator):rendered;
   if(Buffer.byteLength(header+lines.join(separator)+separator+line)>16000)break;
   lines.push(line);
  }
  if(found.length&&!lines.length){const row=found[0],fields=Object.fromEntries(rule.columns.map(col=>[col,query.cleanCell(row.fields[col])||'（空值）']));const rendered=rule.template?query.render(rule.template,fields,{'行号':row.rowNumber,'表格':table.name,'查询词':term}):rule.columns.map(col=>col+'：'+fields[col]).join(rule.rowLayout==='lines'?fieldSeparator:'\n');let clipped='';for(const char of rendered){if(Buffer.byteLength(header+clipped+char)>15000)break;clipped+=char;}lines.push(clipped+'…（本条内容过长，已截断）');}
  output=header+lines.join(separator);
  if(found.length>lines.length)output+='\n还有 '+(found.length-lines.length)+' 条未展示；本次查询最多显示 '+limit+' 条。请补充条件缩小范围。';
  if(rule.writeEnabled&&lines.length){const key=rule.writeKeyField||rule.lookupField,value=query.cleanCell(found[0].fields[key]);if(value&&rule.writeColumns?.length)output+='\n\n需要修改？复制示例：回填 '+rule.prefix+' '+key+'='+value+'；'+rule.writeColumns[0]+'=新内容。机器人会先展示原值，确认后才修改。';}
 }
 if(!found.length)output='查询条件：'+interpreted+'\n没有找到匹配记录。'+(!result.total?'表格中尚无数据。':!result.matched?'管理员固定筛选已排除全部记录，请检查规则中的固定范围。':'请检查查询日期和字段内容；可在网站用“表格真实数据模拟”查看有效示例。')+'\n数据来源：'+(rule.refresh&&table.connected?'云端读取':'OfficeHub 已导入副本（修改电脑文件后需重新导入）');
 if(Buffer.byteLength(output)>18000)output=Array.from(output).slice(0,5000).join('')+'\n（内容过长，已截断，请补充条件）';
 return {text:output,matched:found.length,interpreted,source:rule.refresh&&table.connected?'cloud':'snapshot'};
}
async function handleMessage(bot,frame,db,save,cryptoApi,client,rt){
 if(!bot.enabled||frame.body?.msgtype!=='text')return;
 const b=frame.body,userid=clean(b.from?.userid),chatid=clean(b.chatid),msgid=clean(b.msgid,256);
 if(!msgid||!frame.headers?.req_id||b.aibotid!==bot.botId)return;
 rt.lastMessage={userid,chatid,chattype:b.chattype,at:new Date().toISOString()};
 const allowed=bot.access==='bot'||(bot.allowedUsers||[]).includes(userid)||(b.chattype==='group'&&(bot.allowedChats||[]).includes(chatid));
 const rawContent=clean(b.text?.content,2000),withoutMention=help.stripMention(rawContent),mentioned=withoutMention!==rawContent;
 const recognizable=help.isHelp(withoutMention)||/^(?:回填 |确认回填(?:\s|$)|取消回填(?:\s|$)|确认$|取消$)/.test(withoutMention)||(db.tableChatRules||[]).some(r=>r.botId===bot.id&&withoutMention.startsWith(r.prefix));
 const content=mentioned&&recognizable?withoutMention:rawContent;
 const edit=allowed?writeback.select(bot,content,db,b):null;
 const rule=allowed?(edit?.rule||(edit?.pending?db.tableChatRules.find(r=>r.id===edit.pending.ruleId):null)||(db.tableChatRules||[]).find(r=>r.enabled&&r.botId===bot.id&&content.startsWith(r.prefix))):null;
 const showHelp=help.isHelp(content)||(mentioned&&!rule&&!edit);
 if(!allowed&&!showHelp)return;if(!showHelp&&!rule&&!edit)return;
 const key=crypto.createHash('sha256').update(bot.id+'\0'+msgid).digest('hex');
 db.tableChatJobs||=[];if(db.tableChatJobs.some(j=>j.id===key))return;
 const now=Date.now();rt.limits||=new Map();for(const [id,limit] of rt.limits)if(now-limit.at>60000)rt.limits.delete(id);
 const limit=rt.limits.get(userid)||{at:now,count:0};if(limit.count>=10||rt.active>=5)return;limit.count++;rt.limits.set(userid,limit);
 const job={id:key,botId:bot.id,ruleId:rule?.id||null,status:'preparing',createdAt:new Date().toISOString()};db.tableChatJobs.unshift(job);rt.active=(rt.active||0)+1;
 try{
  await save();let result;if(showHelp)result=help.describe(bot,b,db,allowed);else if(edit){try{result=await writeback.execute(edit,bot,b,db,save,cryptoApi);}catch(error){result={text:error.message,matched:0};}}else result=await answer(rule,content,db,cryptoApi);if(!result)return;
  if(!bot.enabled||(rule&&(!rule.enabled||!db.tableChatRules.includes(rule))))throw Error('规则已暂停或移除');
  job.status='sending';await save();
  await client.replyStream(frame,crypto.randomUUID(),result.text,true);
  job.status='sent';job.matched=result.matched;job.finishedAt=new Date().toISOString();await save();
 }catch(error){job.status=job.status==='sending'?'unknown':'failed';job.error=job.status==='unknown'?'回复结果待确认，重复回调不会重发':'读取表格失败，请检查连接诊断及查询字段';job.finishedAt=new Date().toISOString();await save().catch(()=>{});}
 finally{rt.active--;if(rt.retired&&!rt.active&&runtime(db).get(bot.id)===rt)runtime(db).delete(bot.id);}
}
function connect(bot,db,save,cryptoApi,Client){
 if(runtime(db).get(bot.id)?.active)throw Object.assign(Error('机器人正在回复，请稍后重新连接或修改配置'),{statusCode:409});
 disconnect(bot.id,db);const rt={status:'connecting',error:null,active:0};runtime(db).set(bot.id,rt);
 try{
  const WSClient=Client||require('@wecom/aibot-node-sdk').WSClient;
  const client=new WSClient({botId:bot.botId,secret:cryptoApi.decrypt(bot.secret),maxReconnectAttempts:-1,logger:{debug(){},info(){},warn(){},error(){}}});rt.client=client;
  client.on('authenticated',()=>{rt.status='connected';rt.error=null;});
  client.on('disconnected',()=>{rt.status='disconnected';});
  client.on('reconnecting',()=>{rt.status='reconnecting';});
  client.on('error',()=>{rt.status='error';rt.error='连接或认证失败，请核对 BotID、Secret、网络及平台连接限制';});
  client.on('message.text',frame=>{void handleMessage(bot,frame,db,save,cryptoApi,client,rt).catch(()=>{});});client.connect();
 }catch{rt.status='error';rt.error='智能机器人启动失败，请核对密钥及服务依赖';}
 return rt;
}
function disconnect(id,db){const rt=runtime(db).get(id);rt?.client?.disconnect();if(rt?.active){rt.status='disconnected';rt.retired=true;}else runtime(db).delete(id);}
function start(db,save,cryptoApi){db.tableChatJobs||=[];writeback.recover(db);for(const job of db.tableChatJobs)if(['preparing','sending'].includes(job.status)){job.status=job.status==='sending'?'unknown':'failed';job.error='上次服务中断，重复回调不会再次回复';}for(const bot of db.tableBots||[])if(bot.enabled)connect(bot,db,save,cryptoApi);}
function stop(db){for(const id of [...runtime(db).keys()])disconnect(id,db);}
function busy(db){return [...runtime(db).values()].some(rt=>rt.active>0);}
function prune(db){let changed=false;for(const job of db.tableChatJobs||[])if(job.kind==='table-edit'&&job.status==='waiting'&&Date.parse(job.expiresAt)<Date.now()){job.status='expired';changed=true;}const cutoff=Date.now()-30*86400000,previous=db.tableChatJobs||[],next=previous.filter(j=>Date.parse(j.createdAt)>cutoff).slice(0,10000);if(next.length!==previous.length){db.tableChatJobs=next;return true;}return changed;}
async function route(req,res,url,db,save,body,reply,cryptoApi,actor){
 const sendReply=reply;reply=(...args)=>{sendReply(...args);return true;};
 const path=url.pathname;if(!path.startsWith('/api/table-chat'))return false;
 db.tableBots||=[];db.tableChatRules||=[];db.tableChatJobs||=[];
 if(path==='/api/table-chat'&&req.method==='GET')return reply(res,200,{bots:db.tableBots.map(bot=>safe(bot,db,actor)),rules:db.tableChatRules,jobs:db.tableChatJobs.slice(0,50)});
 if(!admin(actor))return reply(res,403,{error:'仅管理员可以配置聊天机器人或执行查表预览'});
 const parts=path.split('/').filter(Boolean),id=parts[3];
 if(parts[2]==='writeback-check'&&req.method==='POST'){
  const d=await body(req),rule=normalizeRule({...d,writeEnabled:true},db.tableChatRules.find(r=>r.id===d.id),db),table=db.tables.find(t=>t.id===rule.tableId);
  const loaded=await fetchRows(table,cryptoApi),result=query.query(loaded.rows,{filters:rule.filters,pageSize:100},loaded.records),key=rule.writeKeyField;
  query.validateFields(result.headers,[key,...rule.writeColumns]);
  const counts=new Map();let empty=0;
  for(const row of result.all){const value=query.cleanCell(row.fields[key]);if(!value){empty++;continue;}counts.set(value,(counts.get(value)||0)+1);}
  const duplicates=[...counts].filter(([,count])=>count>1),sample=result.all.find(row=>{const value=query.cleanCell(row.fields[key]);return value&&counts.get(value)===1;});
  return reply(res,200,{rows:result.all.length,empty,duplicateValues:duplicates.length,sample:sample?'回填 '+rule.prefix+' '+key+'='+query.cleanCell(sample.fields[key])+'；'+rule.writeColumns[0]+'=新内容':null,source:table.provider});
 }
 if(parts[2]==='preview'&&req.method==='POST'){const d=await body(req),rule=normalizeRule(d,db.tableChatRules.find(r=>r.id===d.id),db);let content=clean(d.content,2000),sampleQuery='',sampleData;if(d.sample===true){const table=db.tables.find(t=>t.id===rule.tableId),loaded=rule.refresh?await fetchRows(table,cryptoApi):{rows:table.rows||[]},result=query.query(loaded.rows,{filters:rule.filters,columns:rule.columns,pageSize:100},loaded.records),fields=rule.matchFields?.length?rule.matchFields:[rule.lookupField];sampleData=loaded;const row=result.all.find(r=>fields.every(f=>String(r.fields[f]??'').trim()!==''));if(!row)return reply(res,200,{text:'目前没有可用于模拟的完整记录。请确认表格至少有一行数据，且所选查询字段都不为空；也可减少查询字段后再试。',matched:0});sampleQuery=rule.prefix+' '+fields.map(f=>`${f}=${row.fields[f]}`).join('；');content=sampleQuery;}const result=await answer(rule,content,db,cryptoApi,sampleData)||{text:'消息没有匹配查询指令',matched:0};return reply(res,200,{...result,sampleQuery});}
 if(parts[2]==='bots'){
  const existing=db.tableBots.find(b=>b.id===id);
  if(id&&!existing)return reply(res,404,{error:'机器人不存在'});
  if(existing&&runtime(db).get(existing.id)?.active&&parts[4]!=='disconnect')throw Object.assign(Error('机器人正在回复，请稍后再修改配置'),{statusCode:409});
  if(req.method==='DELETE'){existing.enabled=false;disconnect(id,db);db.tableBots=db.tableBots.filter(b=>b!==existing);db.tableChatRules=db.tableChatRules.filter(r=>r.botId!==id);await save();return reply(res,200,{ok:true});}
  if(parts[4]==='connect'&&req.method==='POST'){existing.enabled=true;await save();connect(existing,db,save,cryptoApi);return reply(res,200,safe(existing,db,actor));}
  if(parts[4]==='disconnect'&&req.method==='POST'){existing.enabled=false;disconnect(id,db);await save();return reply(res,200,safe(existing,db,actor));}
  if(['POST','PUT'].includes(req.method)){
   const d=await body(req),bot={id:existing?.id||crypto.randomUUID(),name:clean(d.name||existing?.name),botId:clean(d.botId||existing?.botId),secret:existing?.secret,access:d.access==='bot'?'bot':'members',allowedUsers:ids(d.allowedUsers),allowedChats:ids(d.allowedChats),enabled:d.enabled===true};
   if(!bot.name||!bot.botId||(!d.secret&&!bot.secret))throw Error('请填写名称、BotID 和 Secret');
   if(db.tableBots.some(b=>b!==existing&&b.botId===bot.botId))throw Error('此 BotID 已连接，请编辑已有机器人');
   if(d.secret)bot.secret=cryptoApi.encrypt(clean(d.secret,512));
   if(existing){existing.enabled=false;disconnect(existing.id,db);db.tableBots[db.tableBots.indexOf(existing)]=bot;}else db.tableBots.push(bot);
   await save();if(bot.enabled)connect(bot,db,save,cryptoApi);return reply(res,200,safe(bot,db,actor));
  }
 }
 if(parts[2]==='rules'){
  const existing=db.tableChatRules.find(r=>r.id===id);if(id&&!existing)return reply(res,404,{error:'查询规则不存在'});
  if(req.method==='DELETE'){existing.enabled=false;db.tableChatRules=db.tableChatRules.filter(r=>r!==existing);await save();return reply(res,200,{ok:true});}
  if(['POST','PUT'].includes(req.method)){const rule=normalizeRule(await body(req),existing,db);if(existing)db.tableChatRules[db.tableChatRules.indexOf(existing)]=rule;else db.tableChatRules.push(rule);await save();return reply(res,200,rule);}
 }
 return reply(res,404,{error:'聊天查表接口不存在'});
}
module.exports={route,start,stop,prune,busy,answer,normalizeRule,handleMessage,connect};
