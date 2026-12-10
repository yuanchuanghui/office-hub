const crypto=require('node:crypto');
const {normalizeSchedule,nextRun}=require('./schedule');
const message=require('../shared/message');
const accounts=require('./accounts');
const fail=(text,statusCode=400)=>Object.assign(Error(text),{statusCode});
function officialError(data){
 if(data.errcode===60020){
  const value=/from ip:\s*([\da-fA-F:.]+)/i.exec(String(data.errmsg||''))?.[1];
  const ip=value&&require('node:net').isIP(value)?value:null;
  return fail('企业微信错误60020：当前服务的出口公网IP未被允许访问。'+(ip?'企业微信识别到的IP：'+ip+'。':'')+'请到企业微信管理后台，为本次Secret所属应用配置企业可信IP；客户联系Secret请检查客户联系API配置。填写出口公网IP，不能填localhost、127.0.0.1或192.168等内网IP。保存后重新验证；部署服务器后需配置服务器出口IP。');
 }
 return fail('企业微信接口错误 '+data.errcode+'：请检查客户联系权限、可见范围、可信IP或发送额度');
}
module.exports=function customerGroups(ctx){
 const tokens=new Map(),busy=new Set();
 const init=()=>{const d=ctx.db();for(const k of ['customerConnections','customerPlans','customerRuns'])d[k]||=[];return d;};
 const admin=req=>['admin','superadmin'].includes(accounts.user(req,ctx.db())?.role);
 const safe=c=>({id:c.id,name:c.name,corpId:c.corpId,groups:c.groups||[],syncedAt:c.syncedAt,verifiedAt:c.verifiedAt});
 async function http(endpoint,token,body){
  const url=new URL('https://qyapi.weixin.qq.com/cgi-bin/'+endpoint);
  if(token)url.searchParams.set('access_token',token);
  let response,data;
  try{response=await fetch(url,{method:body?'POST':'GET',headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000),redirect:'error'});data=await response.json();}
  catch{throw Object.assign(Error('官方接口连接中断，无法确认请求结果'),{uncertain:true});}
  if(!response.ok||typeof data.errcode!=='number')throw Object.assign(Error('官方接口响应异常'),{uncertain:true});
  if(data.errcode!==0)throw officialError(data);
  return data;
 }
 async function token(c){
  const cacheKey=JSON.stringify([c.id,c.corpId,'customer_app',crypto.createHash('sha256').update(ctx.decrypt(c.secret)).digest('hex')]);
  const cached=tokens.get(cacheKey);if(cached&&cached.until>Date.now())return cached.value;
  const secret=ctx.decrypt(c.secret),endpoint='gettoken?corpid='+encodeURIComponent(c.corpId)+'&corpsecret='+encodeURIComponent(secret);
  const data=await http(endpoint);
  if(!data.access_token)throw fail('未获取到接口凭证');
  tokens.set(cacheKey,{value:data.access_token,until:Date.now()+Math.max(60,(data.expires_in||7200)-120)*1000});return data.access_token;
 }
 async function call(c,path,body){return http('externalcontact/'+path,await token(c),body);}
 async function pages(c,path,body,key){
  const all=[];let cursor='';const seen=new Set();
  do{const data=await call(c,path,{...body,limit:100,cursor});all.push(...(data[key]||[]));cursor=data.next_cursor||'';if(cursor&&seen.has(cursor))throw fail('官方分页游标重复，请稍后重试');seen.add(cursor);if(all.length>10000)throw fail('同步结果过多，请缩小成员范围');}while(cursor);
  return all;
 }
 async function sync(c){
  const list=await pages(c,'groupchat/list',{status_filter:0},'group_chat_list'),groups=[];
  for(const g of list){const data=await call(c,'groupchat/get',{chat_id:g.chat_id,need_name:0});const v=data.group_chat;groups.push({id:v.chat_id,name:v.name||v.chat_id,owner:v.owner});}
  c.groups=groups;c.syncedAt=new Date().toISOString();
 }
 const unknown=(db,id)=>db.customerRuns.some(r=>r.planId===id&&r.status==='unknown');
 async function execute(plan,scheduledAt=null,actor=null,req=null){
  const db=init();if(busy.has(plan.id)||unknown(db,plan.id))throw fail('此计划执行中或有待核对记录，请先处理',409);
  const key=scheduledAt?plan.id+':'+scheduledAt:null;
  if(key&&db.customerRuns.some(r=>r.key===key))return;
  const c=db.customerConnections.find(c=>c.id===plan.connectionId),now=new Date().toISOString();
  const run={id:crypto.randomUUID(),planId:plan.id,name:plan.name,connectionId:plan.connectionId,sender:plan.sender,groups:[...plan.groups],content:message.render({message:plan.content,greeting:'none',mentionMode:'none'}, {},new Date(),db.settings.timezone).content,status:'preparing',createdAt:now,key};
  busy.add(plan.id);
  try{
   if(!c)throw fail('官方连接不存在');
   if(!plan.groups.every(id=>c.groups.some(g=>g.id===id&&g.owner===plan.sender)))throw fail('群主或群信息已变化，请同步客户群并重新编辑计划');
   if(Buffer.byteLength(run.content)>4000)throw fail('渲染后的文本超过4000字节');
   db.customerRuns.unshift(run);await ctx.save();
   try{
    await token(c); // A credential failure cannot mean a group task was created.
    run.status='creating';await ctx.save();
    const result=await call(c,'add_msg_template',{chat_type:'group',sender:plan.sender,chat_id_list:plan.groups,text:{content:run.content}});
    if(!result.msgid)throw Object.assign(Error('官方未返回msgid，请核对企业微信群发记录'),{uncertain:true});
    run.msgid=result.msgid;run.status='waiting';run.failList=result.fail_list||[];run.result='群发任务已创建，等待员工在企业微信确认';
   }catch(e){if(ctx.broken())throw e;run.status=e.uncertain&&run.status==='creating'?'unknown':'failed';run.error=e.message;}
   run.updatedAt=new Date().toISOString();
   if(actor)accounts.audit(db,req,actor,'customer.create-task',run.id);
   await ctx.save();return run;
  }finally{busy.delete(plan.id);}
 }
 async function refresh(run){
  const db=init(),c=db.customerConnections.find(c=>c.id===run.connectionId);if(!c||!run.msgid)throw fail('此记录缺少可查询的连接或msgid');
  const rows=await pages(c,'get_groupmsg_send_result',{msgid:run.msgid,userid:run.sender},'send_list');
  run.results=run.groups.map(id=>{const row=rows.find(x=>x.chat_id===id);return {chatId:id,status:row?.status??0,sendTime:row?.send_time||null};});
  const sent=run.results.filter(r=>r.status===1).length,failed=run.results.filter(r=>r.status>1).length;
  run.status=sent===run.groups.length?'sent':failed===run.groups.length?'failed':sent||failed?'partial':'waiting';
  run.checkedAt=new Date().toISOString();await ctx.save();
 }
 async function route(req,res,url,body,reply){
  if(!url.pathname.startsWith('/api/customer-groups'))return false;
  const db=init(),actor=accounts.user(req,db),p=url.pathname.split('/').slice(3),method=req.method;
  if(!['superadmin','admin'].includes(actor?.role))throw fail('客户群运营仅管理员可操作',403);
  if(!p[0]&&method==='GET'){reply(res,200,{connections:db.customerConnections.map(safe),plans:db.customerPlans,runs:db.customerRuns.slice(0,100),runTotal:db.customerRuns.length,timezone:db.settings.timezone});return true;}
  if(p[0]==='connections'&&method==='POST'&&!p[1]){
   const d=await body(req);if(!String(d.name||'').trim()||!/^ww[\w-]+$/.test(d.corpId||'')||typeof d.secret!=='string'||!d.secret.trim())throw fail('请填写连接名称、企业ID和有效Secret');
   const c={id:crypto.randomUUID(),name:String(d.name).trim().slice(0,60),corpId:d.corpId,secret:ctx.encrypt(d.secret.trim()),groups:[]};
   try{await token(c);await sync(c);}catch(e){for(const key of tokens.keys())if(JSON.parse(key)[0]===c.id)tokens.delete(key);throw e;}
   c.verifiedAt=new Date().toISOString();db.customerConnections.push(c);accounts.audit(db,req,actor,'customer.connect',c.id);await ctx.save();reply(res,201,safe(c));return true;
  }
  if(p[0]==='connections'&&p[2]==='sync'&&method==='POST'){
   const c=db.customerConnections.find(c=>c.id===p[1]);if(!c)throw fail('连接不存在',404);if(busy.has(c.id))throw fail('正在同步，请稍后',409);busy.add(c.id);try{await sync(c);await ctx.save();reply(res,200,safe(c));}finally{busy.delete(c.id);}return true;
  }
  if(p[0]==='connections'&&p[1]&&method==='DELETE'){
   if(db.customerPlans.some(f=>f.connectionId===p[1])||db.customerRuns.some(r=>r.connectionId===p[1]))throw fail('已有计划或历史记录使用此连接，请保留连接用于查询',409);
   db.customerConnections=db.customerConnections.filter(c=>c.id!==p[1]);for(const key of tokens.keys())if(JSON.parse(key)[0]===p[1])tokens.delete(key);await ctx.save();reply(res,200,{ok:true});return true;
  }
  if(p[0]==='plans'&&['POST','PUT'].includes(method)&&!p[2]){
   const d=await body(req),old=p[1]?db.customerPlans.find(p=>p.id===p[1]):null;
   if(method==='PUT'&&!old)throw fail('计划不存在',404);
   if(old&&(busy.has(old.id)||unknown(db,old.id)))throw fail('执行中或待核对计划不能编辑',409);
   const c=db.customerConnections.find(c=>c.id===d.connectionId),groups=[...new Set(Array.isArray(d.groups)?d.groups:[])];
   if(!c||!String(d.name||'').trim()||!['manual','schedule'].includes(d.trigger)||!groups.length||groups.length>2000||!groups.every(id=>c.groups.some(g=>g.id===id&&g.owner===d.sender)))throw fail('请选择同一群主名下的有效客户群和触发方式');
   if(typeof d.content!=='string'||!d.content.trim()||Buffer.byteLength(d.content)>4000)throw fail('消息内容必填且最多4000字节');
   const preview=message.render({message:d.content,greeting:'none',mentionMode:'none'}, {},new Date(),db.settings.timezone);
   if(Buffer.byteLength(preview.content)>4000)throw fail('替换时间变量后的内容超过4000字节');
   const schedule=d.trigger==='schedule'?normalizeSchedule(d):{},plan={id:old?.id||crypto.randomUUID(),name:String(d.name).slice(0,80),connectionId:c.id,sender:d.sender,groups,content:d.content,trigger:d.trigger,...schedule,enabled:old?.enabled??true,createdAt:old?.createdAt||new Date().toISOString()};
   plan.nextRunAt=plan.enabled&&plan.trigger==='schedule'?nextRun(plan,new Date(),db.settings.timezone):null;
   if(old)db.customerPlans[db.customerPlans.indexOf(old)]=plan;else db.customerPlans.unshift(plan);
   accounts.audit(db,req,actor,'customer.save-plan',plan.id);await ctx.save();reply(res,200,plan);return true;
  }
  if(p[0]==='plans'&&p[1]){
   const plan=db.customerPlans.find(pn=>pn.id===p[1]);if(!plan)throw fail('计划不存在',404);
   if(p[2]==='run'&&method==='POST'){if(!plan.enabled)throw fail('计划已暂停',409);reply(res,200,await execute(plan,null,actor,req));return true;}
   if(p[2]==='toggle'&&method==='POST'){plan.enabled=!plan.enabled;plan.nextRunAt=plan.enabled&&plan.trigger==='schedule'?nextRun(plan,new Date(),db.settings.timezone):null;await ctx.save();reply(res,200,plan);return true;}
  }
  if(p[0]==='runs'&&p[1]){
   const run=db.customerRuns.find(r=>r.id===p[1]);if(!run)throw fail('记录不存在',404);
   if(p[2]==='refresh'&&method==='POST'){await refresh(run);reply(res,200,run);return true;}
   if(p[2]==='resolve'&&method==='POST'){
    if(run.status!=='unknown')throw fail('此记录无需核对',409);const d=await body(req);
    if(run.status!=='unknown')throw fail('记录已被处理',409);
    if(d.msgid){if(!/^[\w-]{1,256}$/.test(d.msgid))throw fail('msgid格式无效');run.msgid=d.msgid;await refresh(run);}
    else if(d.notCreated===true){run.status='failed';run.result='管理员确认官方群发任务未创建';}
    else throw fail('填写官方msgid，或确认未创建');
    accounts.audit(db,req,actor,'customer.resolve',run.id);await ctx.save();reply(res,200,run);return true;
   }
  }
  throw fail('客户群操作不存在',404);
 }
 async function tick(){
  const db=init();
  const pending=db.customerRuns.find(r=>['waiting','partial'].includes(r.status)&&r.msgid&&Date.now()-Date.parse(r.checkedAt||r.createdAt)>60000);
  if(pending)try{await refresh(pending);pending.queryError=null;}catch(e){if(ctx.broken())throw e;pending.checkedAt=new Date().toISOString();pending.queryError=e.message;await ctx.save();}
  for(const plan of db.customerPlans)if(plan.enabled&&plan.trigger==='schedule'&&plan.nextRunAt&&Date.parse(plan.nextRunAt)<=Date.now()&&!busy.has(plan.id)&&!unknown(db,plan.id)){
   const due=plan.nextRunAt;
   await execute(plan,due);
   plan.nextRunAt=nextRun(plan,new Date(),db.settings.timezone);await ctx.save();
  }
 }
 function recover(){const db=init();tokens.clear();for(const r of db.customerRuns)if(['creating','preparing'].includes(r.status)){r.status=r.status==='creating'?'unknown':'failed';r.error='服务中断，请核对企业微信群发任务记录';}}
 return {route,tick,recover,busy};
};
// OfficeHub backend.
