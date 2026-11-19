const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const wecom = require('./wecom');
const integrations = require('./integrations');
const accounts = require('./accounts');
const tableRoutes = require('./tables');
const recordRoutes = require('./records');
const { normalizeSchedule, nextRun } = require('./schedule');
const messageTemplate = require('../shared/message');
const recycle = require('./recycle');
const { Storage, defaults, mergeDefaults } = require('./storage');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'frontend', 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
fs.mkdirSync(DATA_DIR, { recursive: true });
const KEY_FILE = path.join(DATA_DIR, '.encryption-key');
let storage = new Storage();
const {clientIp}=require('./request-safety');
let activeRequests=0,recovering=false,retryAt=0,recoveryFailures=0;
let secret;
try { secret=fs.readFileSync(KEY_FILE); }
catch { secret=crypto.randomBytes(48); fs.writeFileSync(KEY_FILE,secret,{mode:0o600,flag:'wx'}); }
const KEY = crypto.createHash('sha256').update(secret).digest();
const verificationTickets = new Map();
const runningFlows = new Set();
const requestWindows = new Map();
const MAX_BODY = 3_000_000;
const API_TOKEN = String(process.env.OFFICEHUB_API_TOKEN || '').trim();
const ALLOWED_ORIGINS = String(process.env.OFFICEHUB_ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean);
const RATE_LIMIT = Math.max(30, Number(process.env.OFFICEHUB_RATE_LIMIT || 180));
let db = defaults();
let ready = false;
const MIME = { '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8' };
function saveDb() { return storage.save(db); }
const customerGroups=require('./customer-groups')({db:()=>db,save:saveDb,encrypt,decrypt,broken:()=>!!storage.lastError});
function cleanupTrash(){const kept=recycle.purgeExpired(db.flows);if(kept.length!==db.flows.length){db.flows=kept;return saveDb();}return Promise.resolve();}
function log(level, event, fields = {}) {
  const entry = { time: new Date().toISOString(), level, event, ...fields };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line); else console.log(line);
  if (process.env.LOG_FILE) {
    try { fs.appendFileSync(process.env.LOG_FILE, line + '\n', { encoding: 'utf8', mode: 0o600 }); } catch (error) { console.error(JSON.stringify({ time:new Date().toISOString(), level:'error', event:'log.write_failed', message:error.message })); }
  }
}
function alert(level, title, message, flowId = null) {
  db.alerts.unshift({ id:id(), severity:level, title:String(title).slice(0,160), message:String(message).slice(0,500), flowId, acknowledged:false, createdAt:new Date().toISOString() });

  log(level === 'error' ? 'error' : 'warn', 'alert.created', { title, flowId });
}
function encrypt(value) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}
function decrypt(value) {
  const data = Buffer.from(value, 'base64'), iv = data.subarray(0,12), tag = data.subarray(12,28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv); decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}
const id = () => crypto.randomUUID();
const safeChannel = c => ({ id:c.id, name:c.name, createdAt:c.createdAt, provider:decrypt(c.secret).includes('open.feishu.cn')?'feishu':'wecom', status:c.status || 'unverified', verifiedAt:c.verifiedAt || null, lastError:c.lastError || null, webhookMask:'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=••••••••' });
const safeFlow = f => ({ ...f, channelName:db.channels.find(c=>c.id===f.channelId)?.name || '已删除的连接', eventToken: undefined });
function corsOrigin(req) {
  const origin = req?.headers?.origin;
  if (!origin) return null;
  if (ALLOWED_ORIGINS.includes('*')) return '*';
  if (ALLOWED_ORIGINS.length) return ALLOWED_ORIGINS.includes(origin) ? origin : null;
  return origin === 'null' || origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:') ? origin : null;
}
function sendJson(res, status, data, req) {
  if(res.destroyed||res.writableEnded)return;
  const headers = {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'same-origin','access-control-allow-methods':'GET,POST,PUT,DELETE,OPTIONS','access-control-allow-headers':'content-type, x-officehub-key, authorization, idempotency-key'};
  const origin = corsOrigin(req || res._officehubRequest); if (origin) headers['access-control-allow-origin'] = origin;
  res.writeHead(status, headers); res.end(JSON.stringify(data));
}
async function bodyJson(req) {
  if(Number(req.headers['content-length'])>MAX_BODY)throw Object.assign(Error('请求内容过大'),{statusCode:413});
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)throw Object.assign(Error('请求内容过大'),{statusCode:413});chunks.push(chunk);}
  const raw=Buffer.concat(chunks).toString('utf8');
  return raw?JSON.parse(raw):{};
}
function authOk(req, pathname) {
  if (!API_TOKEN || pathname === '/api/health' || pathname.startsWith('/api/hooks/')) return true;
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const presented = String(req.headers['x-officehub-key'] || bearer);
  return presented.length === API_TOKEN.length && crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(API_TOKEN));
}
function rateOk(req, pathname) {
  if (pathname === '/api/health') return true;
  const ip = clientIp(req) || 'unknown';
  const key = `${ip}:${pathname.startsWith('/api/hooks/') ? 'hook' : 'api'}`;
  const now = Date.now();
  const recent = (requestWindows.get(key) || []).filter(time => now - time < 60_000);
  if (recent.length >= RATE_LIMIT) { requestWindows.set(key, recent); return false; }
  recent.push(now); requestWindows.set(key, recent);
  if (requestWindows.size > 5000) for (const [k, times] of requestWindows) if (!times.some(time => now - time < 60_000)) requestWindows.delete(k);
  return true;
}
function resolveTemplate(template, data={}) {
  return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/gu, (_, key)=>{const value=key.split('.').reduce((v,k)=>Object.hasOwn(v || {},k)?v[k]:undefined,data);if(value===undefined)throw Error(`缺少模板变量：${key}`);return String(value)});
}
async function sendWeCom(webhook, message) {
  const credential=webhook.startsWith('{')?JSON.parse(webhook):{url:webhook};
  return integrations.send(credential.url,message,credential.sign);
}
function validTimezone(value) {
  try { new Intl.DateTimeFormat('en-US', { timeZone:value }).format(); return value; }
  catch { throw Error('时区无效，请使用 IANA 时区，例如 Asia/Shanghai'); }
}
function nextScheduled(flow, from = new Date()) {
  return nextRun(flow, from, db.settings.timezone || 'Asia/Shanghai');
}
function jobFor(flow, scheduledAt) {
  const key = `${flow.id}:${new Date(scheduledAt).toISOString()}`;
  let job = db.jobs.find(item => item.idempotencyKey === key);
  if (!job) {
    const now = new Date().toISOString();
    job = { id:id(), flowId:flow.id, idempotencyKey:key, scheduledAt:new Date(scheduledAt).toISOString(), status:'pending', attempts:0, runId:null, lastError:null, createdAt:now, updatedAt:now };
    db.jobs.unshift(job);
  }
  return job;
}
function pendingConfirmation(flowId){return db.runs.some(r=>r.flowId===flowId&&r.status==='unknown');}
async function executeFlow(flow, trigger='manual', payload={}, renderAt=new Date(), job=null) {
  if(storage.lastError)throw Object.assign(Error('数据库写入故障，发送已暂停；修复并重启后再试'),{statusCode:503});
  if(flow.deletedAt)throw Error('任务在回收站中，请先恢复');
  if(pendingConfirmation(flow.id))throw Object.assign(Error('此任务有待确认的发送记录，请在任务恢复中确认群聊结果后继续'),{statusCode:409});
  if(runningFlows.has(flow.id))throw Object.assign(Error('该流程正在执行，请等待上一次发送完成'),{statusCode:409});
  runningFlows.add(flow.id);
  const channel=db.channels.find(c=>c.id===flow.channelId);
  const run={id:id(),flowId:flow.id,name:flow.name,channel:channel?.name||'未配置渠道',trigger,startedAt:new Date().toISOString(),success:false,status:'preparing'};
  try {
    if(job){job.status='running';job.attempts=(job.attempts||0)+1;job.runId=run.id;job.updatedAt=run.startedAt;}
    db.runs.unshift(run);
    await saveDb(); // Never perform a network side effect before durable intent.
    try {
      if(!channel)throw Error('发送渠道不存在');
      const rendered=messageTemplate.render(flow,payload,renderAt,db.settings.timezone||'Asia/Shanghai');
      if(trigger==='test')run.testClock=messageTemplate.context(renderAt,db.settings.timezone||'Asia/Shanghai')['当前时间'];
      const message=wecom.buildMessage(flow.format,rendered.content,rendered);
      if(trigger!=='test'&&flow.counter?.enabled)run.counterAfter=messageTemplate.advanceCounter(rendered.counter);
      run.status='running';run.deliveryStartedAt=new Date().toISOString();
      await saveDb();
      await sendWeCom(decrypt(channel.secret),message);
      if(run.counterAfter)flow.counter=run.counterAfter;
      run.success=true;run.status='success';run.result='官方接口已接受消息';
    } catch(error) {
      if(storage.lastError)throw error;
      run.status=error.deliveryUnknown?'unknown':'failed';
      run.error=String(error.message||error).slice(0,300);
      alert('error',run.status==='unknown'?'任务结果待确认':'自动化执行失败',run.error,flow.id);
    }
    run.finishedAt=new Date().toISOString();
    if(job){job.status=run.status;job.updatedAt=run.finishedAt;job.lastError=run.error||null;}
    if(trigger!=='test')flow.lastRunAt=run.finishedAt;
    await saveDb();
    log(run.success?'info':'error','flow.execution',{flowId:flow.id,runId:run.id,trigger,status:run.status});
    return run;
  } finally { runningFlows.delete(flow.id); }
}
function recoverInterrupted() {
  customerGroups.recover();
  for(const run of db.runs)if(['preparing','running'].includes(run.status)){
    run.status=run.status==='preparing'?'failed':'unknown';run.success=false;run.finishedAt=new Date().toISOString();
    run.error=run.status==='unknown'?'服务中断，无法确认消息是否已送达；请核对群聊后处理':'服务在发送前中断，未发出消息，可重新运行';
    alert('error',run.status==='unknown'?'任务结果待确认':'发送前中断',run.error,run.flowId);
  }
  for(const job of db.jobs)if(job.status==='running'||job.status==='unknown'){
    const run=db.runs.find(r=>r.id===job.runId);
    job.status=run?.status||'unknown';job.lastError=run?.error||'历史任务结果不明，请核对目标群';
    job.updatedAt=new Date().toISOString();
    if(!run){
      const flow=db.flows.find(f=>f.id===job.flowId);
      const orphan={id:job.runId||id(),flowId:job.flowId,name:flow?.name||'历史任务',trigger:flow?.trigger||'schedule',startedAt:job.createdAt,finishedAt:job.updatedAt,status:'unknown',success:false,error:job.lastError};
      job.runId=orphan.id;db.runs.unshift(orphan);
    }
  }
}
async function recoveryRoutes(req,res,url) {
  if(!url.pathname.startsWith('/api/recovery'))return false;
  const actor=accounts.user(req,db);
  if(!['superadmin','admin'].includes(actor?.role)){sendJson(res,403,{error:'仅管理员可以处理任务恢复'});return true;}
  if(url.pathname==='/api/recovery'&&req.method==='GET'){
    const offset=Math.max(0,parseInt(url.searchParams.get('offset'))||0);
    const failed=db.jobs.filter(j=>j.status==='failed').map(j=>({...j,name:db.flows.find(f=>f.id===j.flowId)?.name||'已删除任务'}));
    sendJson(res,200,{unknown:db.runs.filter(r=>r.status==='unknown'),failed:failed.slice(offset,offset+30),failedTotal:failed.length});return true;
  }
  const parts=url.pathname.split('/'),action=parts[4],key=parts[3];
  if(action==='resolve'&&req.method==='POST'){
    const run=db.runs.find(r=>r.id===key);
    if(!run||run.status!=='unknown'){sendJson(res,409,{error:'此记录已处理或不存在'});return true;}
    const d=await bodyJson(req);if(!['sent','not-sent'].includes(d.outcome))throw Error('请选择已送达或未送达');
    // Recheck after reading the body to make two simultaneous resolutions idempotent.
    if(run.status!=='unknown'){sendJson(res,409,{error:'此记录已被处理'});return true;}
    const flow=db.flows.find(f=>f.id===run.flowId);
    if(d.outcome==='sent'&&flow&&run.counterAfter)flow.counter=run.counterAfter;
    run.status=d.outcome==='sent'?'success':'failed';run.success=d.outcome==='sent';run.resolution=d.outcome;run.resolvedAt=new Date().toISOString();run.resolvedBy=actor.id;
    run.result=d.outcome==='sent'?'管理员核对群聊：已送达':'管理员核对群聊：未送达';
    for(const job of db.jobs.filter(j=>j.runId===run.id)){job.status=run.status;job.updatedAt=run.resolvedAt;}
    accounts.audit(db,req,actor,'run.resolve',run.id,{outcome:d.outcome});
    await saveDb();sendJson(res,200,{ok:true});return true;
  }
  if(action==='retry'&&req.method==='POST'){
    const job=db.jobs.find(j=>j.id===key),flow=db.flows.find(f=>f.id===job?.flowId&&!f.deletedAt);
    if(!job||job.status!=='failed'||!flow||!flow.enabled||flow.trigger!=='schedule'){sendJson(res,409,{error:'仅可补发已确认失败且仍启用的定时任务'});return true;}
    accounts.audit(db,req,actor,'job.retry',job.id);
    sendJson(res,200,await executeFlow(flow,'schedule',{},new Date(),job));return true;
  }
  sendJson(res,404,{error:'恢复操作不存在'});return true;
}
async function api(req,res,url) {
  res._officehubRequest = req;
  if(url.pathname==='/api/health')return sendJson(res,(storage.lastError||recovering)?503:200,{ok:!recovering&&!storage.lastError,ready:ready&&!recovering&&!storage.lastError,version:3,storage:storage.driver,timezone:db.settings.timezone,pendingJobs:db.jobs.filter(j=>j.status==='pending').length});
  await cleanupTrash();
  const method=req.method, parts=url.pathname.split('/').filter(Boolean).slice(1);
  if(parts[0]==='flows'&&parts[2]==='event-token'&&method==='GET') {if(accounts.user(req,db)?.role==='viewer')return sendJson(res,403,{error:'只读成员无法获取触发密钥'});const f=db.flows.find(f=>f.id===parts[1]&&!f.deletedAt&&f.trigger==='event');return sendJson(res,f?200:404,f?{token:f.eventToken}:{error:'事件流程不存在'});}
  if(await recoveryRoutes(req,res,url))return;
  if(await recordRoutes(req,res,url,db,saveDb,bodyJson,sendJson))return;
  if(url.pathname==='/api/runs'&&method==='GET'){const offset=Math.max(0,parseInt(url.searchParams.get('offset'))||0),status=url.searchParams.get('status');const rows=db.runs.filter(r=>!status||r.status===status);return sendJson(res,200,{total:rows.length,items:rows.slice(offset,offset+50)});}
  if(url.pathname==='/api/state'&&method==='GET') return sendJson(res,200,{channels:db.channels.map(safeChannel),flows:db.flows.filter(f=>!f.deletedAt).map(safeFlow),trash:db.flows.filter(f=>f.deletedAt).map(safeFlow),runs:db.runs.slice(0,100),meetings:db.meetings.slice(0,100),docs:db.docs.slice(0,100),settings:db.settings,alerts:db.alerts.slice(0,20),ops:{storage:storage.driver,timezone:db.settings.timezone,auth:'session',pendingJobs:db.jobs.filter(j=>j.status==='pending').length,unknownJobs:db.runs.filter(r=>r.status==='unknown').length,storageError:storage.lastError?.message||null}});
  if(parts[0]==='alerts'&&parts[1]&&parts[2]==='ack'&&method==='POST'){const item=db.alerts.find(a=>a.id===parts[1]);if(!item)return sendJson(res,404,{error:'告警不存在'});item.acknowledged=true;await saveDb();return sendJson(res,200,{ok:true});}
  if(url.pathname==='/api/channels'&&method==='POST') {
    const data=await bodyJson(req); const webhook=integrations.normalizeWebhook(data.webhook);
    if(!String(data.name||'').trim()) return sendJson(res,400,{error:'连接名称必填'});
    const ticket=verificationTickets.get(data.ticket);
    if(!ticket||ticket.webhook!==webhook||ticket.sign!==String(data.sign||'')||ticket.expires<Date.now())return sendJson(res,400,{error:'请先发送测试消息并验证成功；修改地址后需要重新测试'});
    verificationTickets.delete(data.ticket);
    const channel={id:id(),name:String(data.name).trim().slice(0,60),secret:encrypt(data.sign?JSON.stringify({url:webhook,sign:String(data.sign)}):webhook),status:'verified',verifiedAt:new Date().toISOString(),createdAt:new Date().toISOString()};db.channels.push(channel);await saveDb();return sendJson(res,201,safeChannel(channel));
  }
  if(url.pathname==='/api/channels/test'&&method==='POST') {
    const data=await bodyJson(req);const webhook=integrations.normalizeWebhook(data.webhook);
    try{const result=await sendWeCom(data.sign?JSON.stringify({url:webhook,sign:String(data.sign)}):webhook,wecom.buildMessage('text','【OfficeHub 连接测试】这是一条测试通知，请确认当前群是预期接收群。'));const ticket=id();for(const [key,v] of verificationTickets)if(v.expires<Date.now())verificationTickets.delete(key);verificationTickets.set(ticket,{webhook,sign:String(data.sign||''),expires:Date.now()+10*60_000});return sendJson(res,200,{ok:true,ticket,message:result.message})}
    catch(error){return sendJson(res,502,{error:error.message})}
  }
  if(parts[0]==='channels'&&parts[1]&&parts[2]==='test'&&method==='POST'){
    const c=db.channels.find(x=>x.id===parts[1]);if(!c)return sendJson(res,404,{error:'连接不存在'});
    try{const result=await sendWeCom(decrypt(c.secret),wecom.buildMessage('text','【OfficeHub 连接复测】请确认此机器人仍然可用。'));c.status='verified';c.verifiedAt=new Date().toISOString();c.lastError=null;await saveDb();return sendJson(res,200,{ok:true,message:result.message})}catch(e){c.status='error';c.lastError=e.message;await saveDb();return sendJson(res,502,{error:e.message})}
  }
  if(parts[0]==='channels'&&parts[1]&&parts.length===2&&method==='PUT'){
    const c=db.channels.find(c=>c.id===parts[1]);if(!c)return sendJson(res,404,{error:'连接不存在'});
    const d=await bodyJson(req);if(!String(d.name||'').trim())return sendJson(res,400,{error:'连接名称必填'});
    if(d.webhook){const webhook=integrations.normalizeWebhook(d.webhook),ticket=verificationTickets.get(d.ticket);if(!ticket||ticket.webhook!==webhook||ticket.sign!==String(d.sign||'')||ticket.expires<Date.now())return sendJson(res,400,{error:'更换机器人必须重新测试成功'});c.secret=encrypt(d.sign?JSON.stringify({url:webhook,sign:String(d.sign)}):webhook);c.status='verified';c.verifiedAt=new Date().toISOString();c.lastError=null;verificationTickets.delete(d.ticket);}
    c.name=String(d.name).trim().slice(0,60);await saveDb();return sendJson(res,200,safeChannel(c));
  }
  if(parts[0]==='channels'&&parts[1]&&method==='DELETE') {if(db.flows.some(f=>f.channelId===parts[1]))return sendJson(res,409,{error:'有流程或回收站任务使用此连接，请先更换这些流程的发送渠道'});const before=db.channels.length;db.channels=db.channels.filter(c=>c.id!==parts[1]);if(before===db.channels.length)return sendJson(res,404,{error:'连接不存在'});await saveDb();return sendJson(res,200,{ok:true});}
  if(parts[0]==='hooks'&&parts[1]&&parts[2]&&method==='POST'){
    const f=db.flows.find(x=>x.id===parts[1]&&!x.deletedAt);
    if(!f||f.trigger!=='event'||f.eventToken!==parts[2])return sendJson(res,404,{error:'事件 Webhook 不存在或已失效'});
    if(!f.enabled)return sendJson(res,409,{error:'流程已暂停'});
    const payload=await bodyJson(req);if(!payload||typeof payload!=='object'||Array.isArray(payload))return sendJson(res,400,{error:'事件数据必须是 JSON 对象'});
    const requestKey=req.headers['idempotency-key'];let job=null;
    if(requestKey){
      if(typeof requestKey!=='string'||!/^[A-Za-z0-9._:-]{1,128}$/.test(requestKey))throw Error('Idempotency-Key 必须为1—128位字母、数字或 . _ : -');
      const key=f.id+':event:'+crypto.createHash('sha256').update(requestKey).digest('hex');
      const payloadHash=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      job=db.jobs.find(j=>j.idempotencyKey===key);
      if(job){
        if(job.payloadHash!==payloadHash)return sendJson(res,409,{error:'同一 Idempotency-Key 不能用于不同事件数据'});
        const run=db.runs.find(r=>r.id===job.runId);
        return sendJson(res,['pending','running'].includes(job.status)?202:200,{...(run||{status:job.status}),duplicate:true});
      }
      if(runningFlows.has(f.id)||pendingConfirmation(f.id))return sendJson(res,409,{error:'任务执行中或结果待确认，请稍后重试'});
      const now=new Date().toISOString();
      job={id:id(),flowId:f.id,idempotencyKey:key,payloadHash,scheduledAt:now,status:'pending',attempts:0,createdAt:now,updatedAt:now};db.jobs.unshift(job);
    }
    return sendJson(res,200,await executeFlow(f,'event',payload,new Date(),job));
  }
  if(url.pathname==='/api/flows/test'&&method==='POST'){
    const d=await bodyJson(req);if(!db.channels.some(c=>c.id===d.channelId))return sendJson(res,400,{error:'请选择已保存的机器人连接'});
    if(typeof d.message!=='string'||!d.message.trim())return sendJson(res,400,{error:'请填写要测试的消息内容'});
    const config=messageTemplate.options(d);
    const flow={id:id(),name:'测试 · '+String(d.name||'未保存的任务').slice(0,80),trigger:'test',enabled:false,channelId:d.channelId,format:d.format==='markdown'?'markdown':'text',message:d.message,...config};
    const payload=d.sampleData||{};if(typeof payload!=='object'||payload===null||Array.isArray(payload))return sendJson(res,400,{error:'测试变量必须为 JSON 对象'});
    const renderAt=messageTemplate.previewInstant(d.testClock,new Date(),db.settings.timezone||'Asia/Shanghai');
    const result=await executeFlow(flow,'test',payload,renderAt);return sendJson(res,200,result);
  }
  if((url.pathname==='/api/flows'&&method==='POST')||(parts[0]==='flows'&&parts.length===2&&method==='PUT')) {
    const existing=method==='PUT'?db.flows.find(f=>f.id===parts[1]&&!f.deletedAt):null;
    if(method==='PUT'&&!existing)return sendJson(res,404,{error:'流程不存在'});
    if(existing&&(runningFlows.has(existing.id)||pendingConfirmation(existing.id)))return sendJson(res,409,{error:'任务正在发送或有待确认记录，请先处理后再编辑'});
    const d=await bodyJson(req);if(!String(d.name||'').trim()||!d.channelId||!db.channels.some(c=>c.id===d.channelId)||!String(d.message||'').trim())return sendJson(res,400,{error:'流程名称、有效发送渠道和消息内容均为必填'});
    if(!['manual','schedule','event'].includes(d.trigger))return sendJson(res,400,{error:'不支持的触发方式'});
    const schedule=d.trigger==='schedule'?normalizeSchedule(d):{};
    const messageOptions=messageTemplate.options(d);
    messageOptions.counter=messageTemplate.counter(d.counter===undefined?existing?.counter:d.counter,existing?.counter||{enabled:false});
    messageOptions.counter=messageTemplate.effectiveCounter(messageOptions.counter,new Date(),db.settings.timezone||'Asia/Shanghai');
    if(d.format==='markdown'&&messageOptions.mentionMode!=='none')return sendJson(res,400,{error:'@成员提醒请使用文本格式'});
    const f={id:existing?.id||id(),name:String(d.name).trim().slice(0,80),trigger:d.trigger,triggerLabel:d.trigger==='manual'?'手动触发':d.trigger==='schedule'?'定时触发':'事件触发',channelId:d.channelId,format:d.format==='markdown'?'markdown':'text',message:String(d.message).slice(0,4000),...messageOptions,enabled:existing?existing.enabled:true,createdAt:existing?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString(),...schedule,lastRunAt:existing?.lastRunAt||null,nextRunAt:d.trigger==='schedule'&&(existing?existing.enabled:true)?nextScheduled(schedule):null,eventToken:d.trigger==='event'?(existing?.eventToken||crypto.randomBytes(24).toString('hex')):null};if(existing)db.flows[db.flows.indexOf(existing)]=f;else db.flows.unshift(f);await saveDb();return sendJson(res,existing?200:201,safeFlow(f));
  }
  if(parts[0]==='flows'&&parts[1]&&parts[2]==='restore'&&method==='POST'){const f=db.flows.find(x=>x.id===parts[1]&&x.deletedAt);if(!f)return sendJson(res,404,{error:'回收站中不存在该任务，可能已到期清理'});recycle.restore(f);await saveDb();return sendJson(res,200,safeFlow(f));}
  if(parts[0]==='flows'&&parts[1]&&parts[2]==='run'&&method==='POST'){const f=db.flows.find(x=>x.id===parts[1]&&!x.deletedAt);if(!f)return sendJson(res,404,{error:'流程不存在或已移入回收站'});if(!f.enabled)return sendJson(res,409,{error:'流程已暂停'});return sendJson(res,200,await executeFlow(f,'manual',await bodyJson(req)));}
  if(parts[0]==='flows'&&parts[1]&&parts[2]==='toggle'&&method==='POST'){const f=db.flows.find(x=>x.id===parts[1]&&!x.deletedAt);if(!f)return sendJson(res,404,{error:'流程不存在或已移入回收站'});f.enabled=!f.enabled;f.nextRunAt=f.enabled&&f.trigger==='schedule'?nextScheduled(f):null;await saveDb();return sendJson(res,200,safeFlow(f));}
  if(parts[0]==='flows'&&parts.length===2&&method==='DELETE'){const f=db.flows.find(x=>x.id===parts[1]);if(!f)return sendJson(res,404,{error:'任务不存在'});if(runningFlows.has(f.id)||pendingConfirmation(f.id))return sendJson(res,409,{error:'任务正在发送或有待确认记录，请先处理后再移入回收站'});recycle.moveToTrash(f);await saveDb();return sendJson(res,200,{ok:true,deletedAt:f.deletedAt,purgeAt:f.purgeAt});}
  if(url.pathname==='/api/meetings'&&method==='POST'){const d=await bodyJson(req);if(!String(d.title||'').trim()||!d.date||!d.time)return sendJson(res,400,{error:'会议主题、日期和时间均为必填'});const m={id:id(),title:String(d.title).trim().slice(0,100),date:d.date,time:d.time,owner:String(d.owner||'Leo Su').slice(0,60),status:'待开始',createdAt:new Date().toISOString()};db.meetings.unshift(m);await saveDb();return sendJson(res,201,m)}
  if(parts[0]==='meetings'&&parts[1]&&method==='DELETE'){db.meetings=db.meetings.filter(x=>x.id!==parts[1]);await saveDb();return sendJson(res,200,{ok:true})}
  if(url.pathname==='/api/docs'&&method==='POST'){const d=await bodyJson(req);if(!String(d.title||'').trim())return sendJson(res,400,{error:'文件标题必填'});const doc={id:id(),title:String(d.title).trim().slice(0,100),type:String(d.type||'模板').slice(0,20),updatedAt:new Date().toISOString()};db.docs.unshift(doc);await saveDb();return sendJson(res,201,doc)}
  if(parts[0]==='docs'&&parts[1]&&method==='DELETE'){db.docs=db.docs.filter(x=>x.id!==parts[1]);await saveDb();return sendJson(res,200,{ok:true})}
  if(url.pathname==='/api/settings'&&method==='POST'){const d=await bodyJson(req);const timezone=validTimezone(String(d.timezone||db.settings.timezone));db.settings={...db.settings,company:String(d.company||db.settings.company).slice(0,80),timezone};for(const f of db.flows)if(!f.deletedAt&&f.trigger==='schedule'&&f.enabled)f.nextRunAt=nextScheduled(f);await saveDb();return sendJson(res,200,db.settings)}
  return sendJson(res,404,{error:'接口不存在'});
}
async function tick() {
  if (!ready || recovering || storage.lastError) return;
  await cleanupTrash();
  await customerGroups.tick();
  const now=Date.now();
  for (const job of db.jobs.filter(item => item.status === 'pending' && Date.parse(item.scheduledAt) <= now)) {
    const flow = db.flows.find(item => item.id === job.flowId && !item.deletedAt);
    if (!flow || !flow.enabled || flow.trigger !== 'schedule') { job.status='cancelled'; job.updatedAt=new Date().toISOString(); await saveDb(); continue; }
    if (runningFlows.has(flow.id)||pendingConfirmation(flow.id)) continue;
    flow.nextRunAt=nextScheduled(flow,new Date(now)); await saveDb(); await executeFlow(flow,'schedule',{},new Date(job.scheduledAt),job);
  }
  for(const f of db.flows){
    if(!f.deletedAt&&f.enabled&&!runningFlows.has(f.id)&&!pendingConfirmation(f.id)&&f.trigger==='schedule'&&f.nextRunAt&&Date.parse(f.nextRunAt)<=now){
      const scheduledAt=f.nextRunAt; const job=jobFor(f,scheduledAt);
      if (job.status === 'success' || job.status === 'failed' || job.status === 'unknown') { f.nextRunAt=nextScheduled(f,new Date(now)); await saveDb(); continue; }
      f.nextRunAt=nextScheduled(f,new Date(now)); await saveDb(); await executeFlow(f,'schedule',{},new Date(scheduledAt),job);
    }
  }
}
let tickBusy = false;
const schedulerTimer=setInterval(()=>{ if(tickBusy)return; tickBusy=true; tick().catch(e=>{log('error','scheduler.failed',{message:e.message});if(!storage.lastError){alert('error','调度器异常',e.message);void saveDb().catch(()=>{});}}).finally(()=>{tickBusy=false}); },5000);
async function handleRequest(req,res){
  const url=new URL(req.url,'http://localhost');
  decodeURIComponent(url.pathname); // Validate encoding inside the outer error boundary.
  if(recovering&&url.pathname!=='/api/health')return sendJson(res,503,{error:'数据库正在恢复，请稍后重试'},req);
  if (req.method === 'OPTIONS' && url.pathname.startsWith('/api/')) { const headers={'access-control-allow-methods':'GET,POST,PUT,DELETE,OPTIONS', 'access-control-allow-headers':'content-type, x-officehub-key, authorization, idempotency-key', 'access-control-max-age':'600'}; const origin=corsOrigin(req); if(origin)headers['access-control-allow-origin']=origin; res.writeHead(204, headers); return res.end(); }
  if(url.pathname.startsWith('/api/')){
    
    if (!rateOk(req,url.pathname)) return sendJson(res,429,{error:'接口访问过于频繁，请稍后再试'},req);
    try{
      res._officehubRequest=req;
      if(req.headers.origin && req.headers.origin!==`${process.env.NODE_ENV==='production'?'https':'http'}://${req.headers.host}` && !ALLOWED_ORIGINS.includes(req.headers.origin)) return sendJson(res,403,{error:'请求来源不允许'},req);
      if(storage.lastError&&url.pathname!=='/api/health')return sendJson(res,503,{error:'数据库写入异常，服务已暂停操作。MySQL 临时连接故障将自动重连；其他存储故障请检查服务日志'},req);
      const sessionActor=accounts.user(req,db);
      if(sessionActor?.mustChangePassword&&!['/api/auth/me','/api/auth/password','/api/auth/logout'].includes(url.pathname))return sendJson(res,403,{error:'请先修改临时密码'},req);
      if(await accounts.route(req,res,url,db,saveDb,bodyJson,sendJson))return;
      const actor=accounts.user(req,db);
      const publicRoute=url.pathname==='/api/health'||url.pathname.startsWith('/api/hooks/');
      if(!publicRoute&&!actor)return sendJson(res,401,{error:'请先登录'},req);
      if(!publicRoute&&req.method!=='GET'&&(actor.role==='viewer'||(url.pathname==='/api/settings'&&!['superadmin','admin'].includes(actor.role))))return sendJson(res,403,{error:'当前角色无权执行此操作'},req);
      if(await customerGroups.route(req,res,url,bodyJson,sendJson))return;
      if(await tableRoutes(req,res,url,db,saveDb,bodyJson,sendJson))return;
      return await api(req,res,url)}catch(e){log('error','api.failed',{path:url.pathname.replace(/(\/api\/hooks\/[^/]+\/)[^/]+/,'$1[redacted]'),method:req.method,message:e.message});return sendJson(res,e.statusCode||(e instanceof TypeError?500:400),{error:e instanceof SyntaxError?'请求 JSON 格式无效':e instanceof TypeError?'服务器处理异常，请稍后重试':e.message||'服务器错误'},req)}
  }
  if(process.env.OFFICEHUB_SERVE_FRONTEND!=='true'){res.writeHead(404);return res.end('OfficeHub API server. Open the frontend on port 5173.');}
  const pathname=url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname);
  if(!['/index.html','/app.js','/message.js','/styles.css','/triggers.css','/modules.css','/connection.css','/readability.css','/workspace.js','/workspace.css','/authentication.js','/trigger-guide.js','/operations.js','/operations.css','/admin.js','/admin.css','/customer-ui.js','/customer-ui.css','/navigation.js','/navigation.css'].includes(pathname)){res.writeHead(404);return res.end('Not found')}
  const target=pathname==='/message.js'?path.join(ROOT,'shared','message.js'):path.resolve(PUBLIC_DIR,`.${pathname}`);
  if(pathname!=='/message.js'&&!target.startsWith(PUBLIC_DIR+path.sep)){res.writeHead(403);return res.end('Forbidden')}
  fs.readFile(target,(err,buf)=>{if(res.destroyed||res.writableEnded)return;if(err){res.writeHead(404);return res.end('Not found')}res.writeHead(200,{'content-type':MIME[path.extname(target)]||'application/octet-stream','cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'DENY'});res.end(buf)});
}
// Every request, including static files and URL parsing, has an error boundary.
const server=http.createServer((req,res)=>{
  activeRequests++;
  Promise.resolve().then(()=>handleRequest(req,res)).catch(error=>{
    const status=error.statusCode||(error instanceof URIError||error instanceof SyntaxError||error.code==='ERR_INVALID_URL'?400:500);
    log('error','request.failed',{status,code:error.code||error.name});
    if(!res.headersSent&&!res.destroyed)sendJson(res,status,{error:status===400?'请求地址或格式无效':status===413?'请求内容过大':'服务暂时无法处理请求'},req);
    else if(!res.destroyed)res.destroy();
  }).finally(()=>{activeRequests--;});
});
server.requestTimeout=30000;server.headersTimeout=15000;
server.on('clientError',(_error,socket)=>{if(socket.writable)socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');});
const transientStorageCodes=new Set(['ECONNREFUSED','ECONNRESET','ETIMEDOUT','EPIPE','PROTOCOL_CONNECTION_LOST','PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR','ER_SERVER_SHUTDOWN','ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT']);
let monitorBusy=false;
async function monitorStorage(){
  if(stopping||recovering||storage.driver!=='mysql')return;
  if(!storage.lastError){
    try{await storage.lockConnection.query({sql:'SELECT 1',timeout:5000});}
    catch(error){storage.lastError=error;}
  }
  if(!storage.lastError)return;
  if(!transientStorageCodes.has(storage.lastError.code))return;
  if(activeRequests||runningFlows.size||customerGroups.busy.size||tickBusy||Date.now()<retryAt)return;
  recovering=true;ready=false;
  let candidate;
  try{
    await storage.close();
    candidate=new Storage();
    const persisted=await candidate.init();
    // No active handler or scheduler can reference the old state at this point.
    db=persisted;storage=candidate;verificationTickets.clear();
    recoverInterrupted();await saveDb();
    ready=true;recoveryFailures=0;retryAt=0;
    log('info','storage.recovered');
  }catch(error){
    if(candidate)await candidate.close().catch(()=>{});
    storage.lastError=error;
    // Keep retrying connection/lock availability failures, never flush old memory.
    if(!storage.lastError.code)storage.lastError.code='ECONNREFUSED';
    retryAt=Date.now()+Math.min(300000,30000*2**Math.min(recoveryFailures++,4));
    log('error','storage.recovery_failed',{retryInSeconds:Math.ceil((retryAt-Date.now())/1000)});
  }finally{recovering=false;}
}
const monitorTimer=setInterval(()=>{if(monitorBusy)return;monitorBusy=true;monitorStorage().catch(()=>{}).finally(()=>{monitorBusy=false;});},10000);
async function start() {
  try {
    db = await storage.init();
    accounts.upgradeOwner(db);
    recoverInterrupted();
    await saveDb();
    ready = true;
    server.listen(PORT,HOST,()=>log('info','server.started',{host:HOST,port:PORT,storage:storage.driver,timezone:db.settings.timezone,auth:'session'}));
  } catch (error) { log('error','server.start_failed',{message:error.message}); clearInterval(schedulerTimer);clearInterval(monitorTimer);await storage.close();process.exitCode=1; }
}
let stopping=false;
async function stop(){
  if(stopping)return;stopping=true;ready=false;clearInterval(schedulerTimer);clearInterval(monitorTimer);
  server.close();
  const deadline=Date.now()+20000;
  while((runningFlows.size||customerGroups.busy.size||tickBusy||activeRequests||monitorBusy)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,100));
  await storage.close();process.exit(0);
}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
start();
// OfficeHub backend.
