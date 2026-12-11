const {recordPage}=require('./archive-record-page');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const localArchive=require('./archive-local');
const identityModule=require('./archive-identity');
const archiveRelease=require('./archive-release');
const memberStatus=require('./archive-member-status');
const storageUsageModule=require('./archive-storage-usage');
const credentialModule=require('./archive-credentials');
const permissionModule=require('./archive-permissions');
const queryModule=require('./archive-query');
const retentionModule=require('./archive-retention');
const healthModule=require('./archive-health');
const readAuditModule=require('./archive-read-audit');
const archiveAudio=require('./archive-audio');
const replyAlertsModule=require('./archive-reply-alerts');
const {AsyncLocalStorage}=require('node:async_hooks');

const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const now=()=>new Date().toISOString();
const id=()=>crypto.randomUUID();
const SCOPES=['view','download','export','config','stats','audit'];
const safeText=(x,n=200)=>String(x??'').slice(0,n);
function create({db,save,encrypt,decrypt,dataDir,context,sdkCall,readArchiveConfig,storageInfo=async()=>({driver:process.env.DB_DRIVER||'json',file:path.resolve(dataDir,'officehub.json')})}){
  const local=localArchive.create({dataDir,encrypt,decrypt,workspace:()=>context.getStore()||'default'});
  const busy=new Set();
  const readCache=new AsyncLocalStorage(),rawDecrypt=decrypt;
  decrypt=value=>{const cache=readCache.getStore();if(!cache)return rawDecrypt(value);cache.decrypted||=new Map();if(!cache.decrypted.has(value))cache.decrypted.set(value,rawDecrypt(value));return cache.decrypted.get(value);};
  const memo=(key,read)=>{const cache=readCache.getStore();if(!cache)return read();if(!(key in cache))cache[key]=read();return cache[key];};
  for(const name of ['messages','conversations','contacts','media']){const read=local[name];local[name]=(...args)=>args.length?read(...args):memo('local:'+name,()=>read());}
  const config=()=>db.details?.wecomArchive||{};
  const storageMode=()=>config().storageMode||(config().autoSync&&config().corpId?'wecom':'local');
  const state=()=>db.details?.wecomArchiveState||{};
  function putConfig(value){db.details||={};db.details.wecomArchive=value;}
  function putState(value){db.details||={};db.details.wecomArchiveState=value;}
  const credentials=credentialModule.create({config,workspace:()=>context.getStore()||'default',decrypt,state,putState,save});
  const rows=key=>db[key]||[];
  const allMessages=()=>memo('messages',()=>[...identities.projectAll(rows('wecomArchiveMessages').filter(x=>!x.corpId||x.corpId===config().corpId)),...local.messages()]);
  const allConversations=()=>memo('conversations',()=>[...rows('wecomArchiveConversations').filter(x=>!x.corpId||x.corpId===config().corpId),...local.conversations()]);
  const allContacts=()=>memo('contacts',()=>[...rows('wecomArchiveContacts').filter(x=>!x.corpId||x.corpId===config().corpId),...local.contacts()]);
  const allMedia=()=>memo('media',()=>[...rows('wecomArchiveMedia'),...local.media()]);
  const conversationGroups=()=>db.details?.wecomArchiveConversationGroups||[];
  const conversationGroupId=conversation=>conversationGroups().some(group=>group.id===conversation.groupId)?conversation.groupId:null;
  const archiveEnabled=()=>config().archiveEnabled!==false;
  const mediaCacheEnabled=type=>config().mediaCache?.[['image','voice','video'].includes(type)?type:'file']!==false;
  const mediaEnabled=type=>!textOnly()&&config().mediaEnabled?.[mediaKind(type)]!==false;
  const mediaRequests=new Map();
  const conversationEnabled=kind=>config().conversationSync?.[kind]!==false;
  const dailyConversationEnabled=kind=>conversationEnabled(kind)&&config().dailyConversationSync?.[kind]!==false;
  const mediaKind=type=>['image','voice','video'].includes(type)?type:'file';
  const textOnly=()=>config().textOnly===true;
  const mediaType=type=>['image','voice','video'].includes(type)||['file','emotion'].includes(type);
  const workspace=()=>context.getStore()||'default';
  const readAudit=readAuditModule.create({dataDir,workspace,corp:()=>config().corpId||'',encrypt,decrypt});
  const readAuditActions=new Set(['message.list','conversation.list','media.list','media.download','customer.detail','message.export']);
  const mediaRoot=()=>path.join(dataDir,'archive-media',workspace());
  function summaryOf(message){try{return message.summaryEncrypted?decrypt(message.summaryEncrypted):message.summary||'';}catch{return '[内容无法解密]';}}
  function rawOf(message){try{return message.rawEncrypted?JSON.parse(decrypt(message.rawEncrypted)):null;}catch{return null;}}
  function grants(account){
    if(account?.role==='superadmin')return {view:true,download:true,export:true,config:true,stats:true,audit:true,memberIds:[],departmentIds:[]};
    return rows('wecomArchivePermissions').find(x=>x.userId===account?.id)||{};
  }
  function allowed(account,scope){return account?.role==='superadmin'||grants(account)[scope]===true;}
  function requireScope(account,scope){if(!account)throw fail('请先登录',401);if(!allowed(account,scope))throw fail('没有会话存档'+scope+'权限',403);}
  function memberAllowed(account,userId){if(account?.role==='superadmin')return true;return permissionModule.matches(grants(account),userId,identities.member(userId));}
  function within(account,message){
    if(account?.role==='superadmin')return true;
    const g=grants(account);
    if(permissionModule.mode(g)==='all')return true;
    const participants=[message.from,...(message.to||[])];
    return participants.some(x=>memberAllowed(account,x));
  }
  async function audit(account,action,target,details){const entry={id:id(),userId:account.id,action,target:safeText(target,120),...(details?{details}:{}),at:now()};if(readAuditActions.has(action)){readAudit.append(entry);return;}db.wecomArchiveAuditLogs||=[];db.wecomArchiveAuditLogs.unshift(entry);await save();}
  function configurationChecks(){
    const c=config(),s=state(),checks=s.lastDiagnostics?.checks||[],employees=identities.scoped('wecomArchiveMembers'),customers=identities.scoped('wecomArchiveContacts'),groups=identities.scoped('wecomArchiveGroups');
    const configured=(key,label,yes)=>({key,label,status:yes?'success':'pending',detail:yes?'已配置':'尚未配置'});
    const api=(key,label)=>checks.find(x=>x.key===key)||{key,label,status:'pending',detail:'尚未运行真实接口检测'};
    const coverage=(key,label,items,recognized)=>({key,label,status:items.length&&items.every(recognized)?'success':'pending',detail:items.filter(recognized).length+' / '+items.length+' 已识别'});
    return [configured('corp','企业ID',!!c.corpId),configured('archive-credential-config','会话存档Secret',!!c.secretEncrypted),configured('app-credential-config','自建应用Secret',credentials.publicView().directory.usable),api('directory','通讯录接口权限'),api('customer','客户联系接口权限'),{key:'permit-sync',label:'存档成员同步',status:s.lastMembersSyncAt?'success':'pending',detail:s.lastMembersSyncAt||'尚未同步'},coverage('employee-names','员工姓名识别',employees,x=>!!memberStatus.displayName(x,identities.open).displayName),coverage('customer-names','客户昵称识别',customers,x=>!!identities.open(x.nameEncrypted)),coverage('group-names','群聊身份识别',groups,x=>!!identities.open(x.nameEncrypted)),api('sdk','SDK初始化'),api('chat','消息拉取'),api('decrypt','消息解密'),{key:'automatic-sync',label:'最近自动同步',status:s.lastIdentityAttemptAt?'success':'pending',detail:s.lastIdentityAttemptAt||'尚未自动同步'}];
  }
  function safeConfig(req){const c=config(),s=state(),mode=storageMode();return {archiveVersion:c.archiveVersion||'all',corpName:c.corpName||'',corpId:c.corpId||'',egressIp:c.egressIp||'',secretConfigured:!!c.secretEncrypted,appSecretConfigured:credentials.publicView().directory.configured,memberSecretConfigured:credentials.publicView().directory.configured,customerSecretConfigured:!!c.customerSecretEncrypted,customerCredentialSource:c.customerCredentialSource||(c.customerSecretEncrypted?'dedicated':'app'),credentials:credentials.publicView(),tokenConfigured:!!c.tokenEncrypted,aesKeyConfigured:!!c.aesKeyEncrypted,publicKeys:(c.keys||[]).map(k=>({version:k.version,publicKey:k.publicKey})),publicKeyVersion:c.publicKeyVersion||'',conversationSync:Object.fromEntries(['customer','internal','group'].map(kind=>[kind,conversationEnabled(kind)])),dailyConversationSync:Object.fromEntries(['customer','internal','group'].map(kind=>[kind,dailyConversationEnabled(kind)])),lastAttemptAt:s.lastAttemptAt||null,nextSyncAt:c.autoSync&&s.lastAttemptAt?new Date(Date.parse(s.lastAttemptAt)+(c.intervalSeconds||60)*1000).toISOString():null,syncRunning:busy.has(workspace()),reconcilePending:!!s.reconcilePending,lastReconcileAt:s.lastReconcileAt||null,failedMessages:rows('wecomArchiveMessages').filter(m=>m.status==='failed').length,mediaEnabled:Object.fromEntries(['image','voice','video','file'].map(type=>[type,c.mediaEnabled?.[type]!==false])),intervalSeconds:c.intervalSeconds||60,retentionDays:retention.days(),retentionEnabled:c.retentionEnabled!==false,nextRetentionAt:s.nextRetentionAt||null,capacityWarningPercent:c.capacityWarningPercent||80,capacityCriticalPercent:c.capacityCriticalPercent||90,storageMode:mode,identityAutoSync:c.identityAutoSync!==false,lastIdentitySyncAt:s.lastIdentitySyncAt||null,lastIdentityAttemptAt:s.lastIdentityAttemptAt||null,identityResults:s.identityResults||{},lastMembersSyncAt:s.lastMembersSyncAt||null,autoSync:!!c.autoSync,archiveEnabled:c.archiveEnabled!==false,textOnly:c.textOnly===true,mediaCache:{image:c.mediaCache?.image!==false,voice:c.mediaCache?.voice!==false,video:c.mediaCache?.video!==false,file:c.mediaCache?.file!==false},callbackUrl:`${req.headers['x-forwarded-proto']||'http'}://${req.headers['x-forwarded-host']||req.headers.host}/api/wecom-archive/callback/${encodeURIComponent(workspace())}`,lastSyncAt:s.lastSyncAt||null,lastTestAt:s.lastTestAt||null,cursor:s.cursor||'0',lastError:s.lastError||null,status:mode!=='wecom'?'文件导入模式 · 保存到OfficeHub运行设备':c.archiveEnabled===false?'已暂停新存档':!c.corpId||!c.secretEncrypted||!c.keys?.length?'待配置':s.lastSyncAt?'已同步':s.lastTestAt?'SDK 已初始化':'待测试'};}
  async function sdk(op,extra={}){
    if(sdkCall)return sdkCall(op,extra);
    const c=config();if(op!=='status'&&(!c.corpId||!c.secretEncrypted))throw fail('请先配置企业 ID 和会话存档 Secret',409);
    const command={op,...(op==='status'?{}:{corpId:c.corpId,secret:decrypt(c.secretEncrypted)}),...extra};
    const python=process.env.OFFICEHUB_WECOM_ARCHIVE_PYTHON||'python3';
    const script=path.resolve(__dirname,'../scripts/wecom-archive-sdk.py');
    return new Promise((resolve,reject)=>{
      const child=spawn(python,[script],{stdio:['pipe','pipe','pipe'],windowsHide:true,env:process.env});
      let output='',errors='';const timer=setTimeout(()=>child.kill(),op==='media'?120000:30000);
      child.stdout.on('data',chunk=>{output+=chunk;if(output.length>145e6)child.kill();});
      child.stderr.on('data',chunk=>{errors+=chunk;if(errors.length>500)errors=errors.slice(0,500);});
      child.on('error',e=>{clearTimeout(timer);reject(fail('无法运行 SDK 适配器：'+e.message,503));});
      child.on('close',code=>{clearTimeout(timer);try{const parsed=JSON.parse(output);if(!parsed.ok)throw fail(parsed.error,502);resolve(parsed.result);}catch(e){reject(e.statusCode?e:fail('SDK 适配器失败'+(code?` (${code})`:''),502));}});
      child.stdin.end(JSON.stringify(command));
    });
  }
  const identityProgress=new Map(),queuedIdentityJobs=new Map();
  const jobContext=new AsyncLocalStorage(),pauseWaiters=new WeakMap();
  const dailySections=['members','departments','directory','customers','groups','repair','historicalPairs'];
  function dailySettings(){
    const c=config();
    return {enabled:c.identityAutoSync!==false,sections:dailySections.filter(key=>(c.identityDailySections||dailySections).includes(key)&&(!(key==='groups')||dailyConversationEnabled('group'))&&(!['customers','historicalPairs'].includes(key)||dailyConversationEnabled('customer'))&&(!['directory','departments'].includes(key)||dailyConversationEnabled('customer')||dailyConversationEnabled('internal')))};
  }
  async function checkpoint(){
    const log=jobContext.getStore();
    if(!log)return;
    while(log.status==='pausing'||log.status==='paused'){
      // Register before awaiting storage so an immediate resume cannot be lost.
      const gate=Promise.withResolvers();
      pauseWaiters.set(log,gate.resolve);log.status='paused';
      await save();await gate.promise;
    }
  }
  async function reportProgress(progress){
    const log=jobContext.getStore();if(!log)return;
    log.progress={...progress,at:now()};
    if(Date.now()-(log.progressSavedAt||0)>1000){log.progressSavedAt=Date.now();await save();}
    await checkpoint();
  }
  const diagnosticContext=new AsyncLocalStorage();
  async function persistedConfig(){
    try{return readArchiveConfig?await readArchiveConfig(workspace()):config();}
    catch{throw Object.assign(fail('读取当前工作空间的存档配置失败',503),{category:'database_configuration'});}
  }
  const apiWindows=new Map(), identityBusy=new Set(), rebuilding=new Set(), identityTicks=new Set();
  const identities=identityModule.create({db,config,save,encrypt,decrypt,request:officialRequest,dataDir,workspace,memberAllowed,report:reportProgress,checkpoint});
  const queryCustomerCache=new Map();
  function queryCustomer(id){if(identityModule.external(id))return true;const key=workspace()+':'+(config().corpId||''),ref=rows('wecomArchiveContacts'),revision=local.revision();let item=queryCustomerCache.get(key);if(!item||item.ref!==ref||item.length!==ref.length||item.revision!==revision){item={ref,length:ref.length,revision,ids:new Set(allContacts().map(x=>x.id))};queryCustomerCache.set(key,item);}return item.ids.has(id);}
  const messageQuery=queryModule.create({dataDir,workspace,corp:()=>config().corpId||'',token:()=>{const a=rows('wecomArchiveMessages'),b=rows('wecomArchiveMessageIndex'),c=rows('wecomArchiveConversations'),d=rows('wecomArchiveContacts'),g=rows('wecomArchiveGroupMembers');return [a,b,a.length,b.length,local.revision(),config().corpId||'',a.at(-1)?.status,a.at(-1)?.rawEncrypted,c,c.length,d,d.length,g,g.length];},messages:()=>allMessages().map(m=>m.source==='local'?m:identities.originalFields(m)),append:start=>rows('wecomArchiveMessages').slice(start).filter(m=>!m.corpId||m.corpId===config().corpId).map(m=>identities.originalFields(identities.project(m))),conversations:allConversations,isCustomer:queryCustomer});
  const replyAlerts=replyAlertsModule.create({db,config,state,cycles:filters=>messageQuery.replyCycles(filters),conversations:()=>allConversations().map(c=>({...c,memberId:c.memberId||c.participants?.find(id=>id!==c.customerId&&!queryCustomer(id))})),save,encrypt,decrypt});
  function queryFilters(account,url){
    const get=key=>url?.searchParams.get(key),g=grants(account),all=account?.role==='superadmin'||permissionModule.mode(g)==='all';
    const known=rows('wecomArchiveMembers').filter(m=>!m.corpId||m.corpId===config().corpId);
    const allowedIds=all?null:[...new Set([...(g.memberIds||[]).filter(id=>memberAllowed(account,id)),...known.filter(m=>memberAllowed(account,m.id)).map(m=>m.id)])];
    const department=get('department'),authorization=get('authorization');if(authorization&&!['all','authorized','not_authorized','unknown','local'].includes(authorization))throw fail('授权筛选范围无效');
    const from=get('from'),to=get('to');if(from)dateBoundary(from);if(to)dateBoundary(to,true);if(from&&to&&from>to)throw fail('开始日期不能晚于结束日期');
    let authorizationIds=null;
    if(authorization&&authorization!=='all'){
      const observed=messageQuery.employeeSummary({allowedIds}),candidates=new Map(known.map(m=>[m.id,m]));for(const m of observed)if(!candidates.has(m.id))candidates.set(m.id,{id:m.id,source:m.source});
      authorizationIds=[...candidates.values()].filter(m=>memberStatus.describe(m,config(),state(),identities.open,m.source==='local'?'local':'wecom').authorizationStatus===authorization).map(m=>m.id);
    }
    return {allowedIds,conversation:get('conversation'),member:get('member'),departmentIds:department?known.filter(m=>m.departmentIds?.includes(department)&&memberAllowed(account,m.id)).map(m=>m.id):null,authorizationIds,type:get('type'),source:get('source'),kind:get('kind'),from:from?new Date(dateBoundary(from)).toISOString():null,to:to?new Date(dateBoundary(to,true)).toISOString():null,groups:get('groups')==='1',direct:get('direct')==='1'};
  }
  const indexedFilters=url=>!['q','tag','attachment'].some(key=>url.searchParams.get(key));
  function cursorScope(account,url){const params=new URLSearchParams(url.searchParams);for(const key of ['cursor','offset','around','limit'])params.delete(key);params.sort();return crypto.createHash('sha256').update(JSON.stringify([workspace(),config().corpId,account.id,grants(account),params.toString()])).digest('hex');}
  function decodeCursor(account,url){const value=url.searchParams.get('cursor');if(!value)return null;let decoded;try{if(value.length>4096)throw Error();decoded=JSON.parse(decrypt(Buffer.from(value,'base64url').toString()));if(typeof decoded.value?.id!=='string'||typeof decoded.value?.sentAt!=='string')throw Error();}catch{throw fail('分页游标无效，请重新打开会话');}if(decoded.scope!==cursorScope(account,url))throw fail('查询范围或权限已变化，请重新打开会话',409);return decoded.value;}
  const encodeCursor=(account,url,value)=>value?Buffer.from(encrypt(JSON.stringify({scope:cursorScope(account,url),value}))).toString('base64url'):null;
  function permissionPreview(input){
    const target=db.accounts?.find(account=>account.id===input.userId),space=(db.workspaces||[]).find(x=>x.id===workspace());if(!target)throw fail('账号不存在',404);if(space&&!space.members.some(x=>x.userId===target.id))throw fail('该账号尚未加入当前工作空间',403);if(target.role==='superadmin'||space?.ownerId===target.id)throw fail('系统管理员和空间所有者的固定管理权限不能通过独立授权缩小');
    const previous=rows('wecomArchivePermissions').find(x=>x.userId===input.userId),entry=permissionModule.normalize(input,previous),members=employeeList({role:'superadmin'});
    if(entry.memberIds.some(id=>identities.isCustomer(id)))throw fail('员工范围不能填写客户ID');
    const effective=members.filter(m=>permissionModule.matches(entry,m.id,m));
    const filters={allowedIds:entry.accessMode==='all'?null:effective.map(x=>x.id)},messageCount=messageQuery.page(filters,{limit:1}).total;
    return {entry:permissionModule.describe(entry),employees:effective.map(x=>({id:x.id,name:x.name,departmentNames:x.departmentNames,authorizationStatus:x.authorizationStatus})),employeeCount:effective.length,messageCount,includesHistorical:effective.some(x=>x.authorizationStatus!=='authorized'),fingerprint:crypto.createHash('sha256').update(JSON.stringify([permissionModule.fingerprint(entry,members),previous||null])).digest('hex')};
  }
  function apiError(endpoint,data,secretField){
    const credential=typeof secretField==='object'?secretField:{kind:secretField==='memberSecretEncrypted'?'self_built_app':secretField==='customerSecretEncrypted'?'customer_app':'archive',source:'unknown',label:'接口配置凭证'};
    const location=Number(data.errcode)===48009?'OfficeHub → 会话存档 → 接口配置 → OfficeHub自建应用Secret及客户联系凭证来源':credential.kind==='self_built_app'?'企业微信管理后台 → 应用管理 → 自建应用 → 可见范围 / API权限 / 企业可信IP':credential.kind==='customer_app'?'企业微信管理后台 → 客户与上下游 → 客户联系 → API配置 / 可调用应用 / 使用范围 / 企业可信IP':'企业微信管理后台 → 管理工具 → 会话内容存档 → Secret / 可信IP / 授权成员';
    const reason=Number(data.errcode)===48009?'官方返回api forbidden for contact assistant：当前接口可能使用了受限通讯录同步助手凭证。请核对OfficeHub实际保存的自建应用Secret和凭证来源，刷新接口凭证后重测；无需因此重配可信IP、域名或购买服务':Number(data.errcode)===301052?'所选存档版本未开通，切换全部版本或已开通版本；其他版本及历史存档不受影响':safeText(data.errmsg||'响应格式异常',140).replace(/(access_token|corpsecret)=[^\s&]+/gi,'$1=***');
    return Object.assign(fail('/cgi-bin/'+endpoint+' ['+credential.label+' / '+credential.source+'] 返回 '+data.errcode+'：'+reason+'。配置位置：'+location,502),{errcode:Number(data.errcode),endpoint:'/cgi-bin/'+endpoint,location,credentialType:credential.kind,credentialSource:credential.source});
  }
  async function officialJson(url,options,endpoint,credential,sensitiveValues){
    let response,data;
    try{
      response=await fetch(url,{...options,signal:AbortSignal.timeout(15000),redirect:'error'});
      data=await response.json();
    }catch{
      throw Object.assign(fail('/cgi-bin/'+endpoint+' 网络连接或 JSON 响应异常',502),{endpoint:'/cgi-bin/'+endpoint,httpStatus:response?.status??null,category:'upstream'});
    }
    const httpStatus=response.status??null;
    if(!data||typeof data!=='object'||Array.isArray(data)||data.errcode==null||!Number.isInteger(Number(data.errcode))||response.ok===false&&!Number(data.errcode)){
      throw Object.assign(fail('/cgi-bin/'+endpoint+' 响应状态或格式异常',502),{httpStatus,endpoint:'/cgi-bin/'+endpoint,category:'upstream'});
    }
    let message=String(data.errmsg||'');
    for(const value of [...sensitiveValues,data.access_token])if(typeof value==='string'&&value)message=message.split(value).join('***');
    message=message.replace(/(access_token|corpsecret)=[^&\s]+/gi,'$1=***').slice(0,180);
    if(Number(data.errcode)!==0){
      const error=apiError(endpoint,{errcode:data.errcode,errmsg:message},credential);
      const code=error.errcode;
      const category=code===48009?'wrong_credential_source':[40001,40013,40026,41004].includes(code)?'credential_invalid':[40014,42001].includes(code)?'token_invalid':[48002,60011,60020,301002].includes(code)?'permission_denied':'upstream';
      throw Object.assign(error,{category,httpStatus,wecomMessage:message});
    }
    return {...data,_httpStatus:httpStatus,_message:message};
  }
  async function officialRequest(endpoint,params={},secretField='secretEncrypted',post=false){
    const purpose=credentialModule.purposeFor(endpoint,secretField);
    const probe=diagnosticContext.getStore();
    const credential=credentials.select(purpose,{probe:!!probe?.fresh,savedConfig:probe?.config});
    credentials.assertCurrent(credential);
    const trace=probe?.trace||{};
    Object.assign(trace,{corpId:credential.corpId,credentialField:credential.field,credentialType:credential.kind,credentialSource:credential.source,secretFingerprint:'sha256:'+credential.fingerprint});
    let force=!!probe?.fresh&&!probe.loaded.has(purpose),tokenRetry=false,networkRetries=0;
    for(;;){
      await checkpoint();
      let phase='gettoken';
      try{
        const token=await credentials.token(credential,async()=>{
          if(readArchiveConfig&&!probe){
            const stored=await persistedConfig();
            const selected=credentials.select(purpose,{savedConfig:stored,probe:true});
            if(selected.key!==credential.key||selected.field!==credential.field)throw Object.assign(fail('数据库中的凭证与运行进程不一致，已停止本次 Token 请求',409),{category:'database_configuration'});
          }
          const url=new URL('https://qyapi.weixin.qq.com/cgi-bin/gettoken');
          url.searchParams.set('corpid',credential.corpId);
          url.searchParams.set('corpsecret',credential.secret);
          const data=await officialJson(url,{},phase,credential,[credential.secret]);
          if(typeof data.access_token!=='string'||!data.access_token)throw Object.assign(fail('gettoken 成功响应缺少 AccessToken',502),{httpStatus:data._httpStatus,category:'upstream'});
          return data;
        },{fresh:force});
        probe?.loaded.add(purpose);force=false;
        trace.token=credential.tokenObservation;delete trace.failedEndpoint;
        if(!endpoint){
          await credentials.record(credential,phase,null,{httpStatus:trace.token.httpStatus});
          Object.assign(trace,{httpStatus:trace.token.httpStatus,wecomCode:0,wecomMessage:trace.token.wecomMessage});
          return {verified:true,credentialType:credential.kind,credentialSource:credential.source};
        }
        phase=endpoint;
        const slot=Math.max(Date.now(),apiWindows.get(credential.key)||0);
        apiWindows.set(credential.key,slot+100);
        if(apiWindows.size>200)for(const [key,until] of apiWindows)if(until<Date.now()-60000)apiWindows.delete(key);
        if(slot>Date.now())await new Promise(resolve=>setTimeout(resolve,slot-Date.now()));
        await checkpoint();
        credentials.assertCurrent(credential);
        const url=new URL('https://qyapi.weixin.qq.com/cgi-bin/'+endpoint);
        url.searchParams.set('access_token',token);
        if(!post)for(const [key,value] of Object.entries(params))url.searchParams.set(key,String(value));
        const data=await officialJson(url,{method:post?'POST':'GET',headers:{'content-type':'application/json'},...(post?{body:JSON.stringify(params)}:{})},phase,credential,[credential.secret,token]);
        credentials.assertCurrent(credential);
        const identityProof=endpoint==='user/get'&&data.userid===params.userid||endpoint==='externalcontact/get'&&data.external_contact?.external_userid===params.external_userid||endpoint==='msgaudit/get_permit_user_list'&&Array.isArray(data.ids);
        Object.assign(trace,{httpStatus:data._httpStatus,wecomCode:0,wecomMessage:data._message,category:trace.retriedCode?'token_refreshed':null});
        await credentials.record(credential,phase,null,{httpStatus:data._httpStatus,identityProof});
        return data;
      }catch(error){
        if(['configuration_changed','database_configuration'].includes(error.category))throw error;
        credentials.assertCurrent(credential);
        const code=error.errcode??null,httpStatus=error.httpStatus??null;
        if(phase==='gettoken')credential.tokenObservation={...credential.tokenObservation,outcome:'error',httpStatus,wecomCode:code};
        Object.assign(trace,{token:credential.tokenObservation,httpStatus,wecomCode:code,wecomMessage:error.wecomMessage,failedEndpoint:'/cgi-bin/'+phase,category:error.category||'upstream'});
        if(phase!=='gettoken'&&!tokenRetry&&([40014,42001].includes(code)||code===48009&&['cache_hit','shared_pending'].includes(trace.token?.status))){
          tokenRetry=true;trace.retriedCode=code;force=true;continue;
        }
        if(phase!=='gettoken'&&networkRetries<2&&(code===45009||code===-1||code===null&&error.category==='upstream')){
          await new Promise(resolve=>setTimeout(resolve,500*2**networkRetries++));continue;
        }
        Object.assign(error,{credentialType:credential.kind,credentialSource:credential.source,endpoint:error.endpoint||'/cgi-bin/'+phase});
        await credentials.record(credential,phase,error,{httpStatus});
        throw error;
      }
    }
  }
  const officialApi=(endpoint,payload={})=>officialRequest(endpoint?'msgaudit/'+endpoint:null,payload,'secretEncrypted',true);
  const officialGet=(endpoint,params,secretField)=>officialRequest(endpoint,params,secretField);
  const diagnosticSpecs={
    token:['自建应用 AccessToken','directory','gettoken'],
    directory:['员工详情','directory','user/get'],
    departments:['部门列表','directory','department/list'],
    members:['存档授权名单','archive','msgaudit/get_permit_user_list'],
    customer:['客户详情','customer','externalcontact/get']
  };
  async function testCredential(key,input={}){
    const [label,purpose,endpoint]=diagnosticSpecs[key];
    const trace={key,label,purpose,endpoint:'/cgi-bin/'+endpoint,httpStatus:null,wecomCode:null,token:null,at:now()};
    try{
      const stored=await persistedConfig(),descriptor=credentialModule.descriptor(stored,purpose);
      Object.assign(trace,{credentialField:descriptor.field,credentialType:descriptor.kind,credentialSource:descriptor.source,corpId:stored.corpId||''});
      if(config().corpId!==stored.corpId||credentialModule.descriptor(config(),purpose).field!==descriptor.field||JSON.stringify(config()[descriptor.field])!==JSON.stringify(stored[descriptor.field])){
        throw Object.assign(fail('当前进程与数据库中的凭证配置不同，请核对运行目录、工作空间和进程版本',409),{category:'database_configuration'});
      }
      trace.detail=await diagnosticContext.run({config:stored,trace,fresh:input.fresh===true,loaded:new Set()},async()=>{
        if(key==='token'){await officialRequest(null,{},'appSecretEncrypted');return '自建应用 Token 有效';}
        if(key==='members'){
          const data=await officialApi('get_permit_user_list',permitPayload());
          if(!Array.isArray(data.ids))throw fail('官方响应缺少授权名单',502);
          return '官方返回 '+data.ids.length+' 名授权成员';
        }
        if(key==='departments'){const result=await identities.departments();return '已同步 '+result.count+' 个部门';}
        if(key==='directory'){
          const userId=input.userid||rows('wecomArchiveMembers').find(x=>(!x.corpId||x.corpId===stored.corpId)&&x.source!=='local')?.id;
          if(!userId)throw Object.assign(fail('请输入需要检测的员工 userid',409),{category:'target_required'});
          const member=await identities.employee(userId);
          if(member.profileState!=='resolved')throw Object.assign(fail(member.lastError,409),{category:'profile_incomplete'});
          return '已按 userid 更新员工 '+userId+' 的资料';
        }
        const externalId=input.external_userid||rows('wecomArchiveContacts').find(x=>(!x.corpId||x.corpId===stored.corpId)&&x.source!=='local')?.id;
        if(!externalId)throw Object.assign(fail('请输入授权范围内的客户 external_userid',409),{category:'target_required'});
        const customer=await identities.customer(externalId);
        return customer.profileState==='resolved'?'已更新客户昵称和跟进关系':'接口成功，官方未返回昵称';
      });
      trace.status='success';
    }catch(error){
      trace.status=error.category==='target_required'?'pending':'error';
      trace.category=error.category||'upstream';trace.detail=safeText(error.message,800);
      trace.code=error.errcode??null;
      if(error.quarantined){trace.category='quarantined';trace.previousCode=48009;}
      if(error.secretFingerprint)trace.secretFingerprint=error.secretFingerprint;
    }
    trace.at=now();
    return trace;
  }
  function runtimeInfo(){
    return {...archiveRelease,pid:process.pid,moduleDirectory:__dirname,workspace:workspace(),startedAt:new Date(Date.now()-process.uptime()*1000).toISOString()};
  }
  const permitPayload=()=>config().archiveVersion&&config().archiveVersion!=='all'?{type:Number(config().archiveVersion)}:{};
  async function syncMembers(options={}){
    if(!options.permitOnly)await identities.discoverEmployees();
    await reportProgress({phase:'members',processed:0,total:0});
    const data=await officialApi('get_permit_user_list',permitPayload());
    if(!Array.isArray(data.ids)||data.ids.some(x=>typeof x!=='string'||!x.trim()))throw fail('企业微信成员返回格式异常，保留原成员数据',502);
    const ids=[...new Set(data.ids)], previous=new Map(rows('wecomArchiveMembers').filter(x=>!x.corpId||x.corpId===config().corpId).map(x=>[x.userId||x.id,x]));
    const members=ids.map(userId=>({...previous.get(userId),id:userId,userId,corpId:config().corpId,enabled:true,permitSyncedAt:now()}));
    const rest=rows('wecomArchiveMembers').filter(x=>x.corpId&&x.corpId!==config().corpId||!ids.includes(x.userId||x.id));
    db.wecomArchiveMembers=[...members,...rest.map(x=>config().archiveVersion&&config().archiveVersion!=='all'||x.corpId&&x.corpId!==config().corpId?x:{...x,enabled:false})];
    const s=state();s.lastMembersSyncAt=now();if(!config().archiveVersion||config().archiveVersion==='all')s.permitSnapshot={corpId:config().corpId,complete:true,at:s.lastMembersSyncAt,ids};putState(s);await save();
    if(options.permitOnly)return {count:ids.length,version:config().archiveVersion||'all'};
    const detail=await identities.directory(options);
    return {count:ids.length,...detail,version:config().archiveVersion||'all',message:detail.failed?'存档授权成员已同步；通讯录权限不足的资料保留待识别状态':'成员及资料已同步'};
  }
  const syncContacts=()=>identities.customers();
  async function identityMutation(run){
    const w=workspace();if(identityBusy.has(w)||rebuilding.has(w)||queuedIdentityJobs.has(w))throw fail('身份同步或索引操作正在运行，请稍后重试',409);
    identityBusy.add(w);try{return await run();}finally{identityBusy.delete(w);}
  }
  async function identitySync(operation,jobId,options={}){
    const w=workspace();if(identityBusy.has(w))throw fail('身份同步任务正在运行',409);identityBusy.add(w);
    const log={id:jobId||id(),corpId:config().corpId,at:now(),status:'running',operation,count:0,memberScope:options.memberScope||'all',progress:{phase:operation,processed:0,total:0}};identityProgress.set(w,log);db.wecomArchiveSyncLogs||=[];db.wecomArchiveSyncLogs.unshift(log);
    return jobContext.run(log,async()=>{
      try{
        await save();
        const results=log.results={};
        async function run(key,fn){
          await checkpoint();
          log.progress={phase:key,processed:0,total:0};
          try{results[key]=await fn();}catch(e){results[key]={failed:1,error:safeText(e.message,500)};}
        }
        if(operation==='daily'){
          const operations={
            members:()=>syncMembers({permitOnly:true}), departments:()=>identities.departments(),
            directory:()=>identities.directory({useSavedDepartments:true}), customers:()=>identities.customers(),
            groups:()=>identities.groups(), repair:()=>identities.repairMissing(), historicalPairs:()=>identities.repairHistoricalPairs()
          };
          for(const key of options.sections)await run(key,operations[key]);
        }else{
          if(['all','members'].includes(operation))await run('members',()=>syncMembers(options));
          if(operation==='departments')await run('departments',()=>identities.departments());
          if(operation==='directory'||operation==='history'||operation==='all'&&results.members?.error)await run('directory',()=>identities.directory(options));
          if(['all','customers','history'].includes(operation))await run('customers',()=>identities.customers());
          if(['all','groups','history'].includes(operation))await run('groups',()=>identities.groups());
          if(['all','repair'].includes(operation))await run('repair',()=>identities.repairMissing());
          if(['all','history'].includes(operation))await run('historicalPairs',()=>identities.repairHistoricalPairs());
        }
        await checkpoint();
        log.status=Object.values(results).some(x=>x?.failed||x?.error||x?.errors?.length)?'partial':'success';
        log.credentials=credentials.publicView();log.finishedAt=now();
        const s=state();s.lastIdentitySyncAt=now();s.identityResults=results;putState(s);await save();return {status:log.status,results};
      }catch(e){log.status='failed';log.error=safeText(e.message);await save();throw e;}
      finally{identityBusy.delete(w);identityProgress.delete(w);}
    });
  }
  function identityJobView(log){return {id:log.id,operation:log.operation,memberScope:log.memberScope||'all',status:log.status,at:log.at,finishedAt:log.finishedAt||null,progress:log.progress||null,results:log.results||{},credentials:log.credentials||null,error:log.error||null};}
  async function startIdentityJob(operation,account,memberScope='all'){
    if(!['all','authorized','not_authorized','unknown','local'].includes(memberScope))throw fail('同步范围无效');
    const w=workspace();if(!['all','members','directory','departments','customers','groups','repair','history'].includes(operation))throw fail('同步操作无效');
    const existing=queuedIdentityJobs.get(w);if(existing){if(existing.operation===operation&&existing.memberScope===memberScope)return {jobId:existing.id,status:'running',reused:true};throw fail('另一个身份同步任务正在运行，请等待完成',409);}
    if(identityBusy.has(w)||identityTicks.has(w)||rebuilding.has(w))throw fail('身份同步或索引重建正在运行',409);
    const job={id:id(),operation,memberScope};queuedIdentityJobs.set(w,job);
    try{await audit(account,'identity.sync.request',operation);}catch(error){queuedIdentityJobs.delete(w);throw error;}
    const run=async()=>{try{await identitySync(operation,job.id,{memberScope});}catch{}finally{queuedIdentityJobs.delete(w);}};
    setImmediate(()=>{if(context.run)void context.run(w,run);else void run();});return {jobId:job.id,status:'running'};
  }
  async function ingest(row,{saveRecord=save}={}){
    const seq=String(row.seq||'');if(!/^\d+$/.test(seq))throw fail('SDK 返回无效 seq',502);
    let record=rows('wecomArchiveMessages').find(x=>x.seq===seq);
    const fresh=!record;
    if(!record)record={id:id(),seq,corpId:config().corpId,publickeyVer:String(row.publickey_ver||''),encryptedKey:row.encrypt_random_key,encryptedPayload:row.encrypt_chat_msg,status:'pending',receivedAt:now()};
    const retain=()=>{if(fresh&&!rows('wecomArchiveMessages').includes(record))db.wecomArchiveMessages.push(record);};
    if(record.status==='ready')return record;
    const key=config().keys?.find(k=>k.version===record.publickeyVer);
    if(!key){retain();record.status='failed';record.error='缺少公钥版本 '+record.publickeyVer;await saveRecord();return record;}
    try{
      const randomKey=crypto.privateDecrypt({key:decrypt(key.privateEncrypted),padding:crypto.constants.RSA_PKCS1_PADDING},Buffer.from(record.encryptedKey,'base64')).toString('utf8');
      const raw=await sdk('decrypt',{randomKey,encryptChatMsg:record.encryptedPayload});
      const classification=identities.describe({corpId:config().corpId,msgId:raw.msgid||seq,from:raw.from,to:Array.isArray(raw.tolist)?raw.tolist:[],roomId:raw.roomid||''});
      if(fresh&&!conversationEnabled(classification.kind))return {seq,status:'excluded',kind:classification.kind};
      retain();
      if(textOnly()&&mediaType(raw.msgtype))delete raw[raw.msgtype];
      record.rawEncrypted=encrypt(JSON.stringify(raw));
      record.msgId=safeText(raw.msgid||seq,128);record.type=safeText(raw.msgtype||'unknown',40);
      if(rows('wecomArchiveMessages').some(x=>x!==record&&x.msgId===record.msgId&&x.status==='ready')){record.status='duplicate';record.error=null;await saveRecord();return record;}
      record.from=safeText(raw.from,128);record.to=Array.isArray(raw.tolist)?raw.tolist.map(x=>safeText(x,128)):[];
      record.corpId=config().corpId;record.action=safeText(raw.action,40);record.roomId=safeText(raw.roomid,128);
      const descriptor=identities.describe(record);record.conversationId=descriptor.id;record.memberId=descriptor.memberId;
      record.sentAt=raw.msgtime?new Date(Number(raw.msgtime)).toISOString():record.receivedAt;
      record.summaryEncrypted=encrypt(safeText(raw.text?.content||raw[record.type]?.title||`[${record.type}]`,1000));
      delete record.summary;
      const fileIds=new Set();
      function findFiles(value,depth=0){if(depth>5||!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){if(key==='sdkfileid'&&typeof item==='string'&&item)fileIds.add(item);else if(typeof item==='object')findFiles(item,depth+1);}}
      findFiles(raw);
      record.mediaIds=[];
      for(const fileId of fileIds){const mediaId=crypto.createHash('sha256').update(record.msgId+':'+fileId).digest('hex');record.mediaIds.push(mediaId);if(!rows('wecomArchiveMedia').some(m=>m.id===mediaId))db.wecomArchiveMedia.push({id:mediaId,messageId:record.id,sdkfileidEncrypted:encrypt(fileId),status:'pending',createdAt:now()});}
      record.status='ready';record.error=null;await saveRecord();
      db.wecomArchiveConversations||=[];identities.index(record);await saveRecord();
    }catch(e){retain();record.status='failed';record.error=safeText(e.message);await saveRecord();}
    return record;
  }
  // Persisted cursor is the next sequence number. GetChatData expects the last
  // received number (exclusive). Keep existing checkpoints and local exports valid.
  const sdkSequence=cursor=>String(BigInt(cursor)>0n?BigInt(cursor)-1n:0n);
  async function sync(force=false,reconcile=false){
    const w=workspace(),c=config(),s=state();
    if(!archiveEnabled())throw fail('服务器存档已暂停；开启后才能同步新消息',409);
    if(['customer','internal','group'].every(kind=>!conversationEnabled(kind)))return {count:0,cursor:s.cursor||'0',retried:0,skipped:true,reason:'全部会话类型已暂停'};
    if(busy.has(w)||rebuilding.has(w))throw fail('当前工作空间正在同步或重建索引',409);
    if(!force&&!c.autoSync)return {skipped:true};
    if(!force&&Date.now()-Date.parse(s.lastAttemptAt||0)<(c.intervalSeconds||60)*1000)return {skipped:true};
    busy.add(w);s.lastAttemptAt=now();putState(s);await save();
    const recovering=reconcile||!!s.reconcilePending||s.cursorProtocol!==2&&BigInt(s.cursor||'0')>0n;
    const log={id:id(),corpId:config().corpId,at:now(),status:'running',operation:'messages',count:0,reconcile:recovering,error:null};db.wecomArchiveSyncLogs.unshift(log);await save();
    try{
      let cursor=BigInt(recovering?(s.reconcilePending?s.reconcileCursor||'0':'0'):s.cursor||'0'),pages=0,hasMore=false;
      if(recovering){s.reconcilePending=true;s.reconcileCursor=String(cursor);}
      while(pages++<20){
        if(!archiveEnabled()){log.status='paused';log.finishedAt=now();await save();return {count:log.count,cursor:s.cursor||'0',paused:true};}
        const data=await sdk('chat',{seq:sdkSequence(cursor),limit:100});
        if(Number(data.errcode||0)!==0)throw fail(`GetChatData 返回 ${data.errcode}: ${safeText(data.errmsg)}`,502);
        const batch=Array.isArray(data.chatdata)?data.chatdata:[];
        if(batch.some(row=>!/^\d{1,20}$/.test(String(row.seq))||BigInt(row.seq)>18446744073709551615n))throw fail('SDK 返回无效消息序号，已保留同步进度',502);
        batch.sort((a,b)=>BigInt(a.seq)<BigInt(b.seq)?-1:BigInt(a.seq)>BigInt(b.seq)?1:0);
        const previous=cursor;
        for(const item of batch){
          if(!archiveEnabled()){log.status='paused';log.finishedAt=now();await save();return {count:log.count,cursor:s.cursor||'0',paused:true};}
          const seq=BigInt(item.seq);if(seq<cursor)continue;
          const ingested=await ingest(item,{saveRecord:async()=>{}});if(ingested.status==='excluded')log.excluded=(log.excluded||0)+1;cursor=seq+1n;if(cursor>BigInt(s.cursor||'0'))s.cursor=String(cursor);if(recovering)s.reconcileCursor=String(cursor);putState(s);log.count++;
        }
        // Message bodies and their next cursor are committed together per page.
        // A crash before this save safely replays the page instead of losing it.
        await save();hasMore=batch.length>=100;
        if(!hasMore||cursor===previous){hasMore=false;break;}
      }
      // Failed encrypted records remain durable; retry a bounded set without
      // blocking subsequent messages or requiring an administrator to notice.
      let retried=0;
      for(const record of rows('wecomArchiveMessages').filter(m=>(!m.corpId||m.corpId===c.corpId)&&m.status==='failed'&&Date.now()-Date.parse(m.lastRetryAt||m.receivedAt||0)>60000).slice(0,20)){
        record.lastRetryAt=now();if((await ingest(record)).status==='ready')retried++;
      }
      messageQuery.invalidate();
      if(recovering){s.reconcilePending=hasMore;if(!hasMore){s.lastReconcileAt=now();s.reconcileCursor='0';}}
      s.cursorProtocol=2;s.lastSyncAt=now();s.lastFetchCount=log.count;s.moreAvailable=hasMore;s.lastError=null;log.status='success';log.retried=retried;log.finishedAt=now();await save();return {count:log.count,cursor:s.cursor||'0',retried,reconcilePending:!!s.reconcilePending};
    }catch(e){s.lastError=safeText(e.message);log.status='failed';log.error=s.lastError;log.finishedAt=now();db.alerts||=[];if(!db.alerts.some(a=>a.title==='企业微信会话存档同步失败'&&Date.now()-Date.parse(a.createdAt||0)<3600e3))db.alerts.unshift({id:id(),severity:'error',title:'企业微信会话存档同步失败',message:s.lastError,acknowledged:false,createdAt:now()});await save();throw e;}
    finally{busy.delete(w);}
  }
  function signature(token,timestamp,nonce,encrypted){return crypto.createHash('sha1').update([token,timestamp,nonce,encrypted].sort().join('')).digest('hex');}
  function decodeEvent(encrypted){const c=config(),key=Buffer.from(decrypt(c.aesKeyEncrypted)+'=','base64');if(key.length!==32)throw fail('EncodingAESKey 无效');const iv=key.subarray(0,16),decipher=crypto.createDecipheriv('aes-256-cbc',key,iv);decipher.setAutoPadding(false);const raw=Buffer.concat([decipher.update(Buffer.from(encrypted,'base64')),decipher.final()]);const pad=raw.at(-1);if(pad<1||pad>32)throw fail('回调填充无效');const body=raw.subarray(0,raw.length-pad),length=body.readUInt32BE(16),corp=body.subarray(20+length).toString('utf8');if(corp!==c.corpId)throw fail('回调企业 ID 不一致',403);return body.subarray(20,20+length).toString('utf8');}
  function xmlValue(xml,key){return (xml.match(new RegExp(`<${key}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${key}>`))||[])[1]||'';}
  async function callback(req,res,url){
    const c=config();if(!c.tokenEncrypted||!c.aesKeyEncrypted)throw fail('回调未配置',404);
    const timestamp=url.searchParams.get('timestamp')||'',nonce=url.searchParams.get('nonce')||'',sig=url.searchParams.get('msg_signature')||'';
    if(!/^\d{1,15}$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300)throw fail('回调时间无效',403);
    let encrypted;
    if(req.method==='GET')encrypted=url.searchParams.get('echostr')||'';
    else if(req.method==='POST'){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>100000)throw fail('回调内容过大',413);}encrypted=xmlValue(raw,'Encrypt');}
    else throw fail('请求方法不支持',405);
    const expected=signature(decrypt(c.tokenEncrypted),timestamp,nonce,encrypted);
    if(sig.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))throw fail('回调签名无效',403);
    const plain=decodeEvent(encrypted);
    if(req.method==='POST'){const event=xmlValue(plain,'Event'),change=xmlValue(plain,'ChangeType');if(event==='change_external_contact'){const externalId=xmlValue(plain,'ExternalUserID'),userId=xmlValue(plain,'UserID');identities.queue('customer',externalId,true);if(change==='del_external_contact'||change==='del_follow_user'){const rel=identities.relation(userId,externalId);if(rel){rel.status='deleted';rel.deletedAt=now();}}await save();}if(event==='change_external_chat'){identities.queue('group',xmlValue(plain,'ChatId'),true);await save();}const scope=workspace();if(c.autoSync&&archiveEnabled())setImmediate(()=>context.run(scope,()=>sync(true).catch(()=>{})));res.writeHead(200,{'content-type':'text/plain'});res.end('success');}
    else{res.writeHead(200,{'content-type':'text/plain'});res.end(plain);}
  }
  function scheduleIdentitySync(){
    const w=workspace(),c=config();if(storageMode()!=='wecom'||queuedIdentityJobs.has(w)||identityTicks.has(w)||identityBusy.has(w)||rebuilding.has(w))return;
    identityTicks.add(w);
    const run=async()=>{try{const s=state();if((credentials.publicView().directory.configured&&s.identityCredentialRepair?.revision!==9||s.identityCredentialRepair?.status==='pending')||c.identityAutoSync!==false&&Date.now()-Date.parse(s.lastIdentityAttemptAt||0)>=86400000){s.lastIdentityAttemptAt=now();s.identityCredentialRepair={revision:9,status:'running',startedAt:now()};putState(s);await save();const repaired=await identitySync('daily',null,{sections:dailySettings().sections});const after=state();after.identityCredentialRepair={revision:9,status:repaired.status,finishedAt:now()};putState(after);await save();}else{identityBusy.add(w);try{await identities.processQueue();}finally{identityBusy.delete(w);}}}catch{}finally{identityTicks.delete(w);}};
    // Directory calls run independently so missing API permissions never stall automation or message pulls.
    void (context.run?context.run(w,run):run());
  }
  async function tick(){
    await identities.migrate();await retention.initialize?.();if(rebuilding.has(workspace()))return;
    const c=config();scheduleIdentitySync();const s=state();if(storageMode()==='wecom'&&c.autoSync&&archiveEnabled()&&Date.now()-Date.parse(s.lastAttemptAt||0)>=(c.intervalSeconds||60)*1000)await sync().catch(()=>{});
    if(!busy.has(workspace())&&!identityBusy.has(workspace())){rebuilding.add(workspace());try{await retention.tick();await storageUsage.sampleDaily();await storageUsage.monitorCapacity();}finally{rebuilding.delete(workspace());}}
  }
  function filtered(account,url){const searchIn=url.searchParams.get('searchIn')||'all';if(!['all','messages','customers'].includes(searchIn))throw fail('关键词搜索范围无效');const authScope=url.searchParams.get('authorization');if(authScope&&!['all','authorized','not_authorized','unknown','local'].includes(authScope))throw fail('授权筛选范围无效');const scopedEmployees=authScope&&authScope!=='all'?new Set(employeeList(account).filter(x=>x.authorizationStatus===authScope).map(x=>x.id)):null;const rangeFrom=url.searchParams.get('from'),rangeTo=url.searchParams.get('to');if(rangeFrom)dateBoundary(rangeFrom);if(rangeTo)dateBoundary(rangeTo,true);if(rangeFrom&&rangeTo&&rangeFrom>rangeTo)throw fail('开始日期不能晚于结束日期');const query=url.searchParams.get('q'),kind=url.searchParams.get('kind'),tag=url.searchParams.get('tag'),conversations=kind||query?new Map(allConversations().map(x=>[x.id,x])):null,contacts=tag||query?allContacts():[],mediaNames=query?new Map():null;if(mediaNames)for(const item of allMedia())if(item.filename)mediaNames.set(item.messageId,[...(mediaNames.get(item.messageId)||[]),item.filename]);return messageQuery.candidates(queryFilters(account,url)).filter(m=>{
    if(m.status!=='ready'||!within(account,m))return false;
    if(scopedEmployees&&![m.from,...(m.to||[])].some(id=>scopedEmployees.has(id)))return false;
    const get=k=>url.searchParams.get(k);
    if(get('department')&&![m.from,...(m.to||[])].some(id=>memberAllowed(account,id)&&identities.member(id)?.departmentIds?.includes(get('department'))))return false;
    if(get('source')&&get('source')!==(m.source||'wecom'))return false;
    if(get('conversation')&&m.conversationId!==get('conversation'))return false;
    if(get('member')&&(!memberAllowed(account,get('member'))||![m.from,...(m.to||[])].includes(get('member'))))return false;
    if(get('type')&&m.type!==get('type'))return false;
    if(get('attachment')&&!allMedia().some(file=>file.messageId===m.id))return false;
    if(get('direct')==='1'&&m.roomId)return false;
    if(get('groups')==='1'&&!m.roomId)return false;
    if(kind&&conversations.get(m.conversationId)?.kind!==kind)return false;
    if(tag&&!contacts.some(x=>[m.from,...(m.to||[])].includes(x.id)&&((x.source==='local'&&x.tagsEncrypted&&JSON.parse(decrypt(x.tagsEncrypted)).includes(tag))||identities.scoped('wecomArchiveRelations').some(r=>r.externalId===x.id&&memberAllowed(account,r.userId)&&[m.from,...(m.to||[])].includes(r.userId)&&identities.list(r.tagsEncrypted).includes(tag)))))return false;
    if(get('from')&&/^\d{4}-\d{2}-\d{2}$/.test(get('from'))&&Date.parse(m.sentAt)<Date.parse(get('from')+'T00:00:00+08:00'))return false;
    if(get('to')&&/^\d{4}-\d{2}-\d{2}$/.test(get('to'))&&Date.parse(m.sentAt)>Date.parse(get('to')+'T23:59:59.999+08:00'))return false;
    if(query){const raw=rawOf(m),detail=raw?.[m.type]||{},participants=[m.from,...(m.to||[])],members=rows('wecomArchiveMembers').filter(x=>(!x.corpId||x.corpId===config().corpId)&&participants.includes(x.id)),matchingContacts=contacts.filter(x=>participants.includes(x.id)||x.id===conversations.get(m.conversationId)?.customerId);const names=[...members.map(x=>x.nameEncrypted?decrypt(x.nameEncrypted):''),...matchingContacts.flatMap(x=>[identities.open(x.nameEncrypted),identities.open(x.manualNameEncrypted)])],tags=matchingContacts.flatMap(x=>x.source==='local'&&x.tagsEncrypted?JSON.parse(decrypt(x.tagsEncrypted)):[]);const customerIds=new Set(matchingContacts.map(x=>x.id)),customerTerms=[...matchingContacts.flatMap(x=>[identities.open(x.nameEncrypted),identities.open(x.manualNameEncrypted)]),...identities.scoped('wecomArchiveRelations').filter(r=>customerIds.has(r.externalId)&&participants.includes(r.userId)&&memberAllowed(account,r.userId)).map(r=>identities.open(r.remarkEncrypted))];
      const contains=value=>String(value||'').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
      if(searchIn==='customers')return customerTerms.some(contains);
      const textParts=[summaryOf(m),raw?.text?.content,detail.title,detail.filename,detail.file_name];
      function scanText(value,depth=0){if(depth>6||!value||typeof value!=='object')return;for(const [key,entry]of Object.entries(value)){if(['content','title','filename','file_name'].includes(key)&&typeof entry==='string')textParts.push(entry);else if(typeof entry==='object')scanText(entry,depth+1);}}scanText(detail);
      if(searchIn==='messages')return textParts.some(contains);
      if(![...textParts,...customerTerms,identities.open(conversations.get(m.conversationId)?.nameEncrypted),summaryOf(m),raw?.text?.content,detail.title,detail.filename,detail.file_name,m.from,m.type,m.conversationId,m.roomId,...names,...tags,...participants.filter(id=>memberAllowed(account,id)).flatMap(id=>{const x=identities.member(id);return [identities.open(x?.aliasEncrypted),identities.open(x?.manualNameEncrypted),...(x?.departmentNames||[])];}),...identities.scoped('wecomArchiveRelations').filter(r=>participants.includes(r.externalId)&&participants.includes(r.userId)&&memberAllowed(account,r.userId)).flatMap(r=>[identities.open(r.remarkEncrypted),...identities.list(r.tagsEncrypted)]),...identities.scoped('wecomArchiveGroups').filter(g=>g.roomId===m.roomId).map(g=>identities.open(g.nameEncrypted)),...(mediaNames.get(m.id)||[])].some(v=>String(v||'').toLowerCase().includes(query.trim().toLowerCase())))return false;}
    return true;
  }).sort((a,b)=>a.sentAt.localeCompare(b.sentAt));}
  function readIdentity(userId,ownerId,roomId){
    const cache=memo('messageIdentity',()=>new Map()),key=JSON.stringify([userId,ownerId,roomId]);
    if(!cache.has(key))cache.set(key,identities.identity(userId,ownerId,roomId));
    return cache.get(key);
  }
  function localContactsById(){return memo('localContactsById',()=>new Map(local.contacts().map(c=>[c.id,c])));}
  function messageParties(message){
    if(message.source!=='local'){
     const key=JSON.stringify([message.from,message.to,message.roomId]),cache=memo('messageParties',()=>new Map());
     if(!cache.has(key))cache.set(key,identities.describe(message));
     const descriptor=cache.get(key);return {employee:message.memberId||descriptor.memberId?readIdentity(message.memberId||descriptor.memberId):null,customer:descriptor.customerId?readIdentity(descriptor.customerId,message.memberId):null};
    }
    const conversation=memo('localConversationsById',()=>new Map(local.conversations().map(c=>[c.id,c]))).get(message.conversationId),customer=localContactsById().get(conversation?.customerId),employeeId=[...(conversation?.participants||[]),message.from,...(message.to||[])].find(id=>id&&id!==customer?.id&&!identityModule.external(id));
    return {employee:employeeId?employeeDisplay(employeeId,'local'):null,customer:customer?{id:customer.id,name:identities.open(customer.nameEncrypted)||'待识别客户',nickname:identities.open(customer.nameEncrypted),kind:'customer'}:null};
  }
  function safeMessage(m){
    const payload=rawOf(m),parties=messageParties(m);
    if(!mediaEnabled(m.type)&&payload&&mediaType(m.type))delete payload[m.type];
    let sender;
    if(m.source==='local'){const contact=localContactsById().get(m.from);sender={id:m.from,name:contact?.nameEncrypted?decrypt(contact.nameEncrypted):m.from,kind:contact?'customer':'employee'};}
    else sender=readIdentity(m.from,parties.employee?.id||m.memberId,m.roomId);
    return {sender,...parties,action:m.action||payload?.action||'',corpId:m.corpId||config().corpId,id:m.id,seq:m.seq,msgId:m.msgId,type:m.type,from:m.from,to:m.to,roomId:m.roomId,conversationId:m.conversationId,sentAt:m.sentAt,summary:summaryOf(m),mediaDisabled:!mediaEnabled(m.type),mediaIds:mediaEnabled(m.type)?m.mediaIds||[]:[],attachments:mediaEnabled(m.type)&&m.source==='local'?local.mediaForMessage(m.id):[],payload,status:m.status,source:m.source||'wecom'};
  }
  function employeeDisplay(userId,source){const display=identities.identity(userId);return source==='local'&&!identities.member(userId)?{...display,name:userId||'待识别员工'}:display;}
  function employeeList(account,messages,scopedAggregates){
    if(messages===undefined||scopedAggregates){
      const aggregates=new Map((scopedAggregates||messageQuery.employeeSummary(queryFilters(account))).filter(x=>memberAllowed(account,x.id)).map(x=>[x.id,x]));
      const candidates=new Map(rows('wecomArchiveMembers').filter(x=>(!x.corpId||x.corpId===config().corpId)&&memberAllowed(account,x.id)&&!identities.isCustomer(x.id)).map(x=>[x.id,{...x,source:'wecom'}]));
      for(const item of aggregates.values())if(!candidates.has(item.id))candidates.set(item.id,{id:item.id,source:item.source,enabled:false});
      return [...candidates.values()].map(member=>{const stats=aggregates.get(member.id)||{},display=identities.identity(member.id),status=memberStatus.describe(member,config(),state(),identities.open,member.source);return {...display,id:member.id,userId:member.id,name:member.source==='local'&&display.name==='待识别员工'?member.id:display.name,...status,source:member.source,departmentIds:member.departmentIds||[],enabled:member.enabled===true,archiveAuthorized:status.authorizationStatus==='authorized',status:member.status,employmentStatus:member.status===5?'已离职':member.status===2?'已禁用':member.status===1?'已激活':member.status===4?'未激活':'待确认',syncedAt:member.syncedAt,observed:!!stats.messageCount,messageCount:stats.messageCount||0,conversationCount:stats.conversationCount||0,customerCount:stats.customerCount||0,lastMessageAt:stats.lastMessageAt||null};}).sort(memberStatus.compare);
    }
    const candidates=new Map(rows('wecomArchiveMembers').filter(x=>(!x.corpId||x.corpId===config().corpId)&&memberAllowed(account,x.id)&&!identities.isCustomer(x.id)).map(x=>[x.id,{...x,source:'wecom'}]));
    const customers=new Set(allContacts().map(x=>x.id)),byEmployee=new Map();
    // Decrypt historical fields once per message, never once per employee row.
    for(const message of messages){
      const actual=message;
      for(const userId of new Set([actual.from,...(actual.to||[])])){
        if(!userId||userId==='未知发送人'||identities.isCustomer(userId)||customers.has(userId)||!memberAllowed(account,userId))continue;
        if(!candidates.has(userId))candidates.set(userId,{id:userId,userId,enabled:false,source:actual.source==='local'?'local':'wecom',observed:true});
        const related=byEmployee.get(userId)||[];related.push(actual);byEmployee.set(userId,related);
      }
    }
    return [...candidates.values()].map(member=>{
      const related=(byEmployee.get(member.id)||[]).sort((a,b)=>(a.sentAt||'').localeCompare(b.sentAt||''));
      const display=identities.identity(member.id),localName=member.source==='local'&&display.name==='待识别员工'?member.id:null,status=memberStatus.describe(member,config(),state(),identities.open,member.source);
      return {...display,id:member.id,userId:member.id,name:localName||display.name,...status,source:member.source,departmentIds:member.departmentIds||[],enabled:member.enabled===true,archiveAuthorized:status.authorizationStatus==='authorized',status:member.status,employmentStatus:member.status===5?'已离职':member.status===2?'已禁用':member.status===1?'已激活':member.status===4?'未激活':'待确认',syncedAt:member.syncedAt,observed:related.length>0,messageCount:related.length,conversationCount:new Set(related.map(m=>m.conversationId)).size,customerCount:new Set(related.flatMap(m=>[m.from,...(m.to||[])].filter(id=>identityModule.external(id)||customers.has(id)))).size,lastMessageAt:related.at(-1)?.sentAt||null};
    }).sort(memberStatus.compare);
  }
  const storageUsage=storageUsageModule.create({db,dataDir,workspace,config,save,local,allMessages:()=>messageQuery.candidates({}),allMedia,employeeList,within,memberAllowed,storageInfo});
  const retention=retentionModule.create({db,dataDir,config,putConfig,state,putState,save,encrypt,decrypt,workspace,messages:()=>messageQuery.candidates({}),media:allMedia,local,mediaRoot,invalidate:()=>messageQuery.invalidate()});
  const health=healthModule.create({db,config,state,workspace,queryFilters,messageQuery,within,memberAllowed,identities,employeeList,busy,identityProgress,retention});
  function dateBoundary(value,end=false){
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw fail('日期格式不正确');
    const time=Date.parse(value+(end?'T23:59:59.999+08:00':'T00:00:00+08:00'));
    if(!Number.isFinite(time)||new Date(time+(end?-86399999:0)+8*3600000).toISOString().slice(0,10)!==value)throw fail('日期无效');
    return time;
  }
  function cleanupPlan(input){
    const mode=input?.mode;if(!['messages','media'].includes(mode))throw fail('请选择删除聊天记录或附件');
    if(mode==='media'&&!Array.isArray(input.types))throw fail('请选择要删除的附件类型');
    const types=mode==='media'?[...new Set(input.types)]:[];
    if(mode==='media'&&(!types.length||types.some(x=>!['image','voice','video','file'].includes(x))))throw fail('请选择要删除的附件类型');
    const from=input.from||'',to=input.to||input.before||'',conversation=input.conversation||'',member=input.member||'',source=input.source||'',kind=input.kind||'';
    const start=from?dateBoundary(from):null,end=to?dateBoundary(to,true):null;if(from&&to&&from>to)throw fail('开始日期不能晚于结束日期');
    if(kind&&!['customer','internal','group','unresolved'].includes(kind))throw fail('会话类型无效');const conversationKinds=kind?new Map(allConversations().map(x=>[x.id,x.kind])):null;
    if([conversation,member,source].some(x=>typeof x!=='string'))throw fail('筛选条件无效');if(source&&!['wecom','local'].includes(source))throw fail('数据来源无效');
    let mediaIds=[];if(input.mediaIds!==undefined){if(mode!=='media'||!Array.isArray(input.mediaIds)||!input.mediaIds.length||input.mediaIds.length>500||input.mediaIds.some(x=>typeof x!=='string'||!x||x.length>191))throw fail('请选择有效的附件');mediaIds=[...new Set(input.mediaIds)];}
    if(mode==='messages'&&!from&&!to&&!conversation&&!member&&!input.all)throw fail('删除全部聊天记录需要明确选择“全部”');
    const messages=allMessages().filter(m=>(!kind||(conversationKinds.get(m.conversationId)||identities.describe(m).kind)===kind)&&(!conversation||m.conversationId===conversation)&&(!member||[m.from,...(m.to||[])].includes(member))&&(!source||(m.source||'wecom')===source)&&(!from||m.sentAt&&Date.parse(m.sentAt)>=start)&&(!to||m.sentAt&&Date.parse(m.sentAt)<=end));
    const byMessage=new Map(messages.map(m=>[m.id,m]));
    const media=allMedia().filter(x=>byMessage.has(x.messageId)&&(!mediaIds.length||mediaIds.includes(x.id))&&(mode==='messages'||types.includes(x.kind||mediaKind(byMessage.get(x.messageId)?.type))));
    if(mediaIds.length&&media.length!==mediaIds.length)throw fail('部分附件已变化或不在当前筛选范围，请重新查询',409);
    const fingerprint=crypto.createHash('sha256').update(JSON.stringify({mode,types,from,to,member,source,kind,conversation,mediaIds,messages:messages.map(m=>[m.id,m.sentAt,m.conversationId,m.mediaIds]),media:media.map(m=>[m.id,m.messageId,m.size,m.sha256])})).digest('hex');
    return {mode,types,messages,media,conversation,before:to,from,to,member,source,kind,mediaIds,fingerprint};
  }
  const affectedMediaMessages=plan=>new Set([...(plan.mediaIds.length?[]:plan.messages.filter(x=>plan.types.includes(mediaKind(x.type))).map(x=>x.id)),...plan.media.map(x=>x.messageId)]).size;
  async function applyCleanup(plan,account){messageQuery.invalidate();
    const removedMedia=new Set(plan.media.map(x=>x.id));
    if(plan.mode==='messages'){
      const removed=new Set(plan.messages.filter(x=>x.source!=='local').map(x=>x.id));
      db.wecomArchiveMessages=rows('wecomArchiveMessages').filter(x=>!removed.has(x.id));
      db.wecomArchiveMessageIndex=rows('wecomArchiveMessageIndex').filter(x=>rows('wecomArchiveMessages').some(m=>m.id===x.messageId));db.wecomArchiveConversations=rows('wecomArchiveConversations').filter(x=>allMessages().some(m=>m.source!=='local'&&m.conversationId===x.id));
      local.removeMessages(plan.messages.filter(x=>x.source==='local').map(x=>x.id));
    }else{
      for(const projected of plan.messages.filter(x=>x.source!=='local')){const message=rows('wecomArchiveMessages').find(x=>x.id===projected.id);if(!message||(!plan.mediaIds.length?!plan.types.includes(mediaKind(message.type)):!(message.mediaIds||[]).some(id=>removedMedia.has(id))))continue;
        const raw=rawOf(message);if(raw&&mediaType(message.type)&&(!(message.mediaIds||[]).length||(message.mediaIds||[]).every(id=>removedMedia.has(id)))){delete raw[message.type];message.rawEncrypted=encrypt(JSON.stringify(raw));}
        message.mediaIds=(message.mediaIds||[]).filter(x=>!removedMedia.has(x));
      }
      local.removeMedia(plan.media.filter(x=>x.id.startsWith('local-media-')).map(x=>x.id));
    }
    db.wecomArchiveMedia=rows('wecomArchiveMedia').filter(x=>!removedMedia.has(x.id));
    await audit(account,plan.mode==='messages'?'messages.delete':'media.delete',`${plan.messages.length} messages; ${plan.media.length} media`,{from:plan.from,to:plan.to,member:plan.member,conversation:plan.conversation,source:plan.source,types:plan.types,selectedMedia:plan.mediaIds});
    for(const item of plan.media.filter(x=>!x.id.startsWith('local-media-'))){try{fs.unlinkSync(path.join(mediaRoot(),item.id+'.enc'));}catch(e){if(e.code!=='ENOENT')throw e;}}
    return {messages:plan.mode==='messages'?plan.messages.length:0,affectedMessages:plan.mode==='media'?affectedMediaMessages(plan):0,media:plan.media.length};
  }
  async function route(req,res,url,account,body,reply){
    if(!url.pathname.startsWith('/api/wecom-archive/'))return false;
    const part=url.pathname.slice('/api/wecom-archive/'.length).replace(/\/+$/,''),method=req.method;
    if(retention.isRunning()&&!['health','access','retention'].includes(part))throw fail('过期数据清理正在提交，请稍后重试',409);
    if(part==='access'&&method==='GET'){reply(res,200,{scopes:grants(account),isSuperadmin:account?.role==='superadmin',textOnly:textOnly()});return true;}
    if(account&&allowed(account,'config'))await identities.migrate();
    if(part==='reply-alerts/policy'&&['GET','PUT'].includes(method)){
      if(method==='PUT'){requireScope(account,'config');const input=await body(req);if(Array.isArray(input.employeeIds)&&input.employeeIds.some(id=>!memberAllowed(account,id)))throw fail('无权选择该员工',403);reply(res,200,{policy:await replyAlerts.update(input,account)});}
      else{if(!account)throw fail('请先登录',401);if(!allowed(account,'view')&&!allowed(account,'config'))throw fail('没有预警查看权限',403);const policy=replyAlerts.policy();if(!allowed(account,'config'))policy.employeeIds=policy.employeeIds.filter(id=>memberAllowed(account,id));reply(res,200,{policy,canManage:allowed(account,'config')});}return true;
    }
    if(part==='reply-alerts'&&method==='GET'){requireScope(account,'view');const f=queryFilters(account,url);reply(res,200,replyAlerts.snapshot({allowedIds:f.allowedIds,member:f.member}));return true;}
    if(part.startsWith('reply-alerts/conversations/')&&method==='POST'){
      requireScope(account,'view');const conversation=decodeURIComponent(part.slice('reply-alerts/conversations/'.length)),f=queryFilters(account,url);
      if(!messageQuery.page({...f,conversation},{limit:1}).items.length)throw fail('会话不存在或无权处理',404);
      reply(res,200,await replyAlerts.act(conversation,await body(req),account,{allowedIds:f.allowedIds}));return true;
    }
    if(part==='storage-usage'&&['GET','POST'].includes(method)){requireScope(account,'config');const result=await storageUsage.read(account,{force:method==='POST'});if(method==='POST')await audit(account,'storage.measure',workspace());reply(res,200,result);return true;}
    if(part==='capacity/settings'&&method==='PUT'){
      if(account?.role!=='superadmin')throw fail('仅空间所有者或系统管理员可配置容量告警',403);const d=await body(req),warning=Number(d.warningPercent),critical=Number(d.criticalPercent);if(!Number.isInteger(warning)||!Number.isInteger(critical)||warning<1||critical>99||warning>=critical)throw fail('预警阈值须小于严重阈值，范围1—99%');
      putConfig({...config(),capacityWarningPercent:warning,capacityCriticalPercent:critical});await audit(account,'capacity.thresholds',workspace(),{warning,critical});reply(res,200,{warningPercent:warning,criticalPercent:critical});return true;
    }
    if(part==='retention'&&method==='GET'){
      requireScope(account,'config');const info=retention.status();reply(res,200,account.role==='superadmin'?{...info,canManage:true}:{days:info.days,enabled:info.enabled,nextRunAt:info.nextRunAt,lastRunAt:info.lastRunAt,canManage:false});return true;
    }
    if(['retention/preview','retention','retention/run'].includes(part)&&['POST','PUT'].includes(method)){
      if(account?.role!=='superadmin')throw fail('仅空间所有者或系统管理员可修改或执行保留策略',403);if(busy.has(workspace())||identityBusy.has(workspace())||rebuilding.has(workspace()))throw fail('同步或索引操作正在运行，请稍后处理保留策略',409);const d=await body(req);
      if(part==='retention/preview'&&method==='POST'){reply(res,200,retention.preview(d.days));return true;}
      identityBusy.add(workspace());rebuilding.add(workspace());try{reply(res,200,part==='retention/run'?await retention.run(d,account):await retention.update(d,account));}finally{identityBusy.delete(workspace());rebuilding.delete(workspace());}return true;
    }
    if(part==='health'&&method==='GET'){requireScope(account,'stats');reply(res,200,health.snapshot(account,allowed(account,'view')||allowed(account,'config'),url.searchParams));return true;}
    if(part==='identity/tasks/retry'&&method==='POST'){requireScope(account,'config');const count=health.retryTasks(account);await audit(account,'identity.retry-exhausted',workspace(),{count});reply(res,200,{count});return true;}
    if(part==='storage-summary'&&['GET','POST'].includes(method)){
      if(!account)throw fail('请先登录',401);if(!['view','stats','config'].some(scope=>allowed(account,scope)))throw fail('没有查看存档存储占用的权限',403);
      const result=await storageUsage.summary(account,{force:method==='POST'});if(method==='POST')await audit(account,'storage.measure',workspace());reply(res,200,result);return true;
    }
    if(part==='capabilities'&&method==='GET'){requireScope(account,'view');reply(res,200,{...archiveRelease,identitySync:'background',routes:{start:'/api/wecom-archive/identity-sync',status:'/api/wecom-archive/identity-sync-status',indexPreview:'/api/wecom-archive/index-preview',indexRebuild:'/api/wecom-archive/index-rebuild'}});return true;}
    if(part==='identity-daily'&&method==='GET'){requireScope(account,'config');reply(res,200,dailySettings());return true;}
    if(part==='identity-daily'&&method==='PUT'){
      requireScope(account,'config');const input=await body(req);
      if(typeof input.enabled!=='boolean'||!Array.isArray(input.sections)||!input.sections.length||input.sections.some(key=>!dailySections.includes(key)))throw fail('请至少选择一项有效的每日更新内容');
      putConfig({...config(),identityAutoSync:input.enabled,identityDailySections:dailySections.filter(key=>input.sections.includes(key))});
      await audit(account,'identity.daily.update','archive');reply(res,200,dailySettings());return true;
    }
    if(part==='identity-sync-control'&&method==='POST'){
      requireScope(account,'config');const input=await body(req),log=identityProgress.get(workspace());
      if(!log||log.id!==input.jobId||!['running','pausing','paused'].includes(log.status))throw fail('这次任务已结束，请刷新任务状态',409);
      if(input.action==='pause'){
        if(log.status==='running')log.status='pausing';
      }else if(input.action==='resume'){
        log.status='running';pauseWaiters.get(log)?.();pauseWaiters.delete(log);
      }else throw fail('同步控制操作无效');
      await audit(account,'identity.sync.'+input.action,log.id);reply(res,200,identityJobView(log));return true;
    }
    if(part==='identity-sync'&&method==='POST'){requireScope(account,'config');const input=await body(req);reply(res,202,await startIdentityJob(input.operation,account,input.memberScope||'all'));return true;}
    if(part==='identity-sync-status'&&method==='GET'){
      requireScope(account,'config');const jobId=url.searchParams.get('job')||'';const log=rows('wecomArchiveSyncLogs').find(x=>x.id===jobId&&(!x.corpId||x.corpId===config().corpId));
      if(!log){const job=queuedIdentityJobs.get(workspace());if(job?.id===jobId){reply(res,200,{id:jobId,status:'running',operation:job.operation,results:{}});return true;}throw fail('同步任务不存在或已过期，请重新同步',404);}
      if(['running','pausing','paused'].includes(log.status)&&identityProgress.get(workspace())?.id!==jobId&&queuedIdentityJobs.get(workspace())?.id!==jobId){log.status='interrupted';log.error='服务重启，身份同步未完成；保留已有资料，可重新同步';await save();}
      reply(res,200,identityJobView(log));return true;
    }
    if(['identity-sync','identity-sync-status'].includes(part))throw fail('请求方法错误：提交同步使用 POST，读取进度使用 GET',405);
    if(part==='local/status'&&method==='GET'){requireScope(account,'view');reply(res,200,{mode:storageMode(),messages:local.messages().length,conversations:local.conversations().length,contacts:local.contacts().length,media:local.media().length,sdkRequired:false});return true;}
    if(part==='local/import'&&method==='POST'){
      requireScope(account,'config');const d=await body(req);
      if(!['json','csv'].includes(d.format))throw fail('请选择 JSON 或 CSV 格式');
      const result=local.importRecords(d.format,d.content,{allowAttachments:!textOnly()});
      await audit(account,'local.import',`${d.format}: ${result.imported} imported, ${result.duplicates} duplicate`);
      reply(res,200,result);return true;
    }
    if(part==='local/attachments'&&method==='POST'){
      requireScope(account,'config');if(textOnly())throw fail('仅查看文字模式下不能上传附件',403);
      const messageId=url.searchParams.get('messageId')||'',filename=url.searchParams.get('filename')||'',mime=url.searchParams.get('mime')||'application/octet-stream';
      if(!/^local-[a-f0-9]{48}$/.test(messageId))throw fail('请选择本地导入的消息');
      const limit=100*1024*1024;if(Number(req.headers['content-length'])>limit)throw fail('附件不能超过 100 MB',413);
      const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>limit)throw fail('附件不能超过 100 MB',413);chunks.push(chunk);}
      const result=local.addAttachment(messageId,filename,mime,Buffer.concat(chunks));await audit(account,'local.attachment',result.id);reply(res,201,result);return true;
    }
    if(part==='sync-status'&&method==='GET'){
      if(!allowed(account,'view')&&!allowed(account,'config'))requireScope(account,'view');
      const c=config(),s=state(),mode=storageMode();reply(res,200,{storageMode:mode,status:mode==='local'?'文件导入模式':c.archiveEnabled===false?'消息存档已暂停':c.autoSync?'自动拉取已开启':'自动拉取已关闭',autoSync:!!c.autoSync,archiveEnabled:archiveEnabled(),intervalSeconds:c.intervalSeconds||60,lastSyncAt:s.lastSyncAt||null,lastAttemptAt:s.lastAttemptAt||null,nextSyncAt:c.autoSync&&s.lastAttemptAt?new Date(Date.parse(s.lastAttemptAt)+(c.intervalSeconds||60)*1000).toISOString():null,lastError:allowed(account,'config')?s.lastError||null:null,failedMessages:allowed(account,'config')?rows('wecomArchiveMessages').filter(m=>m.status==='failed').length:null,reconcilePending:!!s.reconcilePending,textOnly:textOnly(),mediaCache:Object.fromEntries(['image','voice','video','file'].map(type=>[type,mediaCacheEnabled(type)])),mediaEnabled:Object.fromEntries(['image','voice','video','file'].map(type=>[type,mediaEnabled(type)])),conversationSync:Object.fromEntries(['customer','internal','group'].map(kind=>[kind,conversationEnabled(kind)])),dailyConversationSync:Object.fromEntries(['customer','internal','group'].map(kind=>[kind,dailyConversationEnabled(kind)]))});return true;
    }
    if(part==='config'&&method==='GET'){requireScope(account,'config');local.ready();const response={...safeConfig(req),checks:configurationChecks()};if(response.storageMode==='wecom'&&url.searchParams.get('sdk')==='1')try{response.sdk=await sdk('status');}catch{response.sdk={installed:false};}else response.sdk={deferred:true,optional:response.storageMode!=='wecom'};reply(res,200,response);return true;}
    if(part==='config'&&method==='PUT'){
      requireScope(account,'config');const d=await body(req);
      const scheduleOnly=Object.keys(d).every(key=>key==='intervalSeconds'||key==='autoSync');
      if(!scheduleOnly&&(busy.has(workspace())||identityBusy.has(workspace())))throw fail('同步或索引重建运行中，请稍后修改配置',409);
      const c={...config(),storageMode:storageMode()};
      if(d.archiveVersion!==undefined){if(!['all','1','2','3'].includes(String(d.archiveVersion)))throw fail('存档版本无效');c.archiveVersion=String(d.archiveVersion);}
      if(d.corpId!==undefined&&c.corpId&&String(d.corpId).trim()!==c.corpId&&(rows('wecomArchiveMessages').length||rows('wecomArchiveMembers').length||rows('wecomArchiveContacts').length))throw fail('当前空间已有会话存档数据。更换企业 ID 请新建独立工作空间，避免混合企业数据',409);
      for(const key of ['corpName','corpId'])if(d[key]!==undefined)c[key]=safeText(d[key],100).trim();
      if(d.egressIp!==undefined)c.egressIp=safeText(d.egressIp,80).trim();
      for(const [field,target] of [['secret','secretEncrypted'],['customerSecret','customerSecretEncrypted'],['token','tokenEncrypted'],['encodingAESKey','aesKeyEncrypted']])if(d[field])c[target]=encrypt(String(d[field]));
      if(d.memberSecret)throw fail('旧页面提交了 memberSecret，请刷新到当前版本并在自建应用 Secret 栏保存',409);
      if(d.appSecret){
        if(typeof d.appSecret!=='string'||!d.appSecret.trim())throw fail('自建应用 Secret 为空');
        c.appSecretEncrypted=encrypt(d.appSecret.trim());c.appCredentialType='self_built_app';
      }
      if(d.customerSecret){c.customerCredentialType='customer_app';if(!d.customerCredentialSource)c.customerCredentialSource='dedicated';}
      if(d.customerCredentialSource!==undefined){if(!['app','dedicated'].includes(d.customerCredentialSource))throw fail('客户联系凭证来源无效');c.customerCredentialSource=d.customerCredentialSource;}
      if(d.publicKeyVersion!==undefined)c.publicKeyVersion=safeText(d.publicKeyVersion,30);
      if(d.intervalSeconds!==undefined){const n=Number(d.intervalSeconds);if(!Number.isInteger(n)||n<30||n>3600)throw fail('同步间隔须为30至3600秒');c.intervalSeconds=n;}
      if(d.retentionDays!==undefined){const n=Number(d.retentionDays);if(!Number.isInteger(n)||n<1||n>3650)throw fail('保留期限须为1至3650天');if(n!==retention.days())throw fail('修改保留期限请先在保留策略中预览并确认');c.retentionDays=n;}
      if(d.archiveEnabled!==undefined){if(typeof d.archiveEnabled!=='boolean')throw fail('服务器存档开关无效');c.archiveEnabled=d.archiveEnabled;if(!c.archiveEnabled)c.autoSync=false;}
      if(d.textOnly!==undefined){if(typeof d.textOnly!=='boolean')throw fail('纯文字模式设置无效');c.textOnly=d.textOnly;}
      if(d.storageMode!==undefined){if(!['local','wecom'].includes(d.storageMode))throw fail('存储模式无效');c.storageMode=d.storageMode;if(c.storageMode==='local')c.autoSync=false;}
      if(d.mediaCache!==undefined){if(!d.mediaCache||typeof d.mediaCache!=='object'||Array.isArray(d.mediaCache))throw fail('附件保存选项无效');c.mediaCache={...(c.mediaCache||{})};for(const type of ['image','voice','video','file'])if(d.mediaCache[type]!==undefined){if(typeof d.mediaCache[type]!=='boolean')throw fail('附件保存选项无效');c.mediaCache[type]=d.mediaCache[type];}}
      for(const field of ['conversationSync','dailyConversationSync'])if(d[field]!==undefined){if(!d[field]||typeof d[field]!=='object'||Array.isArray(d[field]))throw fail('会话同步范围无效');c[field]={...(c[field]||{})};for(const kind of ['customer','internal','group'])if(d[field][kind]!==undefined){if(typeof d[field][kind]!=='boolean')throw fail('会话同步范围无效');c[field][kind]=d[field][kind];}}
      if(d.mediaEnabled!==undefined){if(!d.mediaEnabled||typeof d.mediaEnabled!=='object'||Array.isArray(d.mediaEnabled))throw fail('附件类型设置无效');c.mediaEnabled={...(c.mediaEnabled||{})};for(const type of ['image','voice','video','file'])if(d.mediaEnabled[type]!==undefined){if(typeof d.mediaEnabled[type]!=='boolean')throw fail('附件类型设置无效');c.mediaEnabled[type]=d.mediaEnabled[type];}}
      if(d.identityAutoSync!==undefined)c.identityAutoSync=d.identityAutoSync===true;
      if(d.autoSync!==undefined)c.autoSync=!!d.autoSync;
      if(c.autoSync&&c.storageMode!=='wecom')throw fail('请先切换到“本地导入 + 企业微信官方自动同步”模式',409);
      if(c.autoSync&&c.archiveEnabled===false)throw fail('服务器存档已暂停，不能开启自动同步',409);
      if(c.autoSync&&(!c.corpId||!c.secretEncrypted||!c.keys?.length))throw fail('开启自动同步前，请先填写企业 ID、存档 Secret 并生成公钥',409);
      const purposes=['directory','archive','customer'].filter(purpose=>{
        const before=credentialModule.descriptor(config(),purpose),after=credentialModule.descriptor(c,purpose);
        return config().corpId!==c.corpId||before.field!==after.field||config()[before.field]!==c[after.field];
      });
      if(purposes.length){credentials.invalidate(purposes);const s=state();s.lastTestAt=null;s.lastDiagnostics=null;s.identityCredentialRepair={revision:9,status:'pending',requestedAt:now()};putState(s);}
      putConfig(c);await audit(account,'config.update','archive');
      if(purposes.length){
        const stored=await persistedConfig();
        for(const purpose of purposes){
          const {field}=credentialModule.descriptor(c,purpose);
          if(stored.corpId!==c.corpId||JSON.stringify(stored[field])!==JSON.stringify(c[field])||credentialModule.descriptor(stored,purpose).field!==field)throw fail('数据库回读与提交的凭证配置不一致，请重新检查保存结果',503);
        }
      }
      reply(res,200,safeConfig(req));return true;
    }
    if(part==='keys'&&method==='POST'){
      requireScope(account,'config');const d=await body(req),version=safeText(d.version||config().publicKeyVersion,30);
      if(!/^\d+$/.test(version))throw fail('请先输入企业微信公钥版本号');
      const c={...config()};if(c.keys?.some(k=>k.version===version))throw fail('此版本密钥已存在，请使用新版本号',409);
      const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs1',format:'pem'}});
      c.keys=[...(c.keys||[]),{version,publicKey,privateEncrypted:encrypt(privateKey)}];c.publicKeyVersion=version;putConfig(c);await audit(account,'key.generate',version);reply(res,201,{version,publicKey});return true;
    }
    if(part==='credentials/test'&&method==='POST'){
      requireScope(account,'config');const d=await body(req);
      if(!Object.hasOwn(diagnosticSpecs,d.key))throw fail('检测项目无效');
      for(const key of ['userid','external_userid'])if(d[key]!==undefined&&(typeof d[key]!=='string'||d[key].length>191))throw fail('检测 ID 无效');
      const result=await identityMutation(async()=>{
        const check=await testCredential(d.key,d),s=state();
        s.credentialDiagnosticResults={...s.credentialDiagnosticResults,[d.key]:check};
        putState(s);await audit(account,'credentials.test',d.key);
        return {check,runtime:runtimeInfo()};
      });
      reply(res,200,result);return true;
    }
    if(part==='credentials/tests'&&method==='GET'){
      requireScope(account,'config');reply(res,200,{checks:state().credentialDiagnosticResults||{},runtime:runtimeInfo()});return true;
    }
    if(part==='credentials/refresh'&&method==='POST'){
      requireScope(account,'config');if(identityBusy.has(workspace())||busy.has(workspace()))throw fail('身份或消息同步正在运行，请等待完成后刷新凭证',409);
      const refreshed=credentials.invalidate(),checks=[];for(const [purpose,field] of [['archive','secretEncrypted'],['directory','appSecretEncrypted'],['customer','customerSecretEncrypted']]){try{const stored=await persistedConfig();const result=await diagnosticContext.run({config:stored,fresh:true,loaded:new Set(),trace:{}},()=>officialRequest(null,{},field));checks.push({purpose,status:'success',...result});}catch(error){checks.push({purpose,status:'error',code:error.errcode??error.statusCode,credentialType:error.credentialType,credentialSource:error.credentialSource,reason:error.message});}}
      const s=state();s.identityCredentialRepair={revision:9,status:'pending',requestedAt:now()};putState(s);await audit(account,'credentials.refresh','archive');reply(res,200,{...refreshed,checks,credentials:credentials.publicView()});return true;
    }
    if(part==='diagnostics'&&method==='POST'){
      requireScope(account,'config');if(identityBusy.has(workspace())||busy.has(workspace()))throw fail('同步正在运行，完成后再重新检测接口',409);const checks=[];let permitted=[],batch=[];
      const check=async(key,label,fn)=>{try{const detail=await fn();checks.push({key,label,status:'success',detail,...(key==='directory'||key==='departments'?{credential:credentials.publicView().directory}:key==='customer'?{credential:credentials.publicView().customer}:key==='token'||key==='members'?{credential:credentials.publicView().archive}:{})});}catch(error){checks.push({key,label,status:error.statusCode===409?'pending':'error',detail:safeText(error.message,800),code:error.errcode??error.statusCode,endpoint:error.endpoint,credentialType:error.credentialType,credentialSource:error.credentialSource});}};
      for(const key of ['token','members','directory','departments','customer'])checks.push(await testCredential(key,{fresh:true}));
      await check('sdk','SDK 初始化',async()=>{await sdk('test');return '官方 SDK 初始化成功';});
      await check('chat','消息拉取',async()=>{const data=await sdk('chat',{seq:String(state().cursor||'0'),limit:1});if(Number(data.errcode||0))throw fail('GetChatData 返回 '+data.errcode,502);batch=data.chatdata||[];return '官方接口成功，返回 '+batch.length+' 条；检测不推进游标';});
      await check('decrypt','消息解密',async()=>{const row=batch[0];if(!row)throw fail('暂无新消息可验证解密',409);const key=config().keys?.find(x=>x.version===String(row.publickey_ver));if(!key)throw fail('缺少对应版本 RSA 私钥',409);const randomKey=crypto.privateDecrypt({key:decrypt(key.privateEncrypted),padding:crypto.constants.RSA_PKCS1_PADDING},Buffer.from(row.encrypt_random_key,'base64')).toString('utf8');await sdk('decrypt',{randomKey,encryptChatMsg:row.encrypt_chat_msg});return '真实消息解密成功；检测不保存正文';});
      const s=state();s.lastDiagnostics={checks,at:now()};putState(s);await audit(account,'connection.diagnostics','archive');reply(res,200,{credentials:credentials.publicView(),checks,configurationChecks:configurationChecks(),version:config().archiveVersion||'all',at:now()});return true;
    }
    if(part==='test'&&method==='POST'){requireScope(account,'config');const result=await sdk('test');const s=state();s.lastTestAt=now();putState(s);await audit(account,'connection.test','archive');reply(res,200,result);return true;}
    if(part==='sync'&&method==='POST'){requireScope(account,'config');const result=await sync(true);await audit(account,'sync.manual','archive');reply(res,200,result);return true;}
    if(part==='sync/reconcile'&&method==='POST'){requireScope(account,'config');const result=await sync(true,true);await audit(account,'sync.reconcile','archive');reply(res,200,result);return true;}
    if((part==='cleanup/preview'||part==='cleanup/apply')&&method==='POST'){
      if(account?.role!=='superadmin')throw fail('只有超级管理员可以删除存档数据',403);
      const input=await body(req),plan=cleanupPlan(input),result={messages:plan.mode==='messages'?plan.messages.length:0,affectedMessages:plan.mode==='media'?affectedMediaMessages(plan):0,media:plan.media.length,cached:plan.media.filter(x=>x.status==='ready').length,fingerprint:plan.fingerprint};
      if(part==='cleanup/preview'){reply(res,200,result);return true;}
      if((input.from||input.to||input.member||input.kind||input.mediaIds)&&input.fingerprint!==result.fingerprint)throw fail('数据已变化，请重新预览并确认删除',409);
      if(busy.has(workspace())||identityBusy.has(workspace()))throw fail('同步正在运行，请稍后再删除',409);
      if(input.confirm!=='DELETE'||input.expectedMessages!==result.messages||input.expectedAffectedMessages!==result.affectedMessages||input.expectedMedia!==result.media||input.fingerprint!==undefined&&input.fingerprint!==result.fingerprint)throw fail('数据已变化，请重新预览并确认删除',409);
      reply(res,200,await applyCleanup(plan,account));return true;
    }
    if(part==='local-pull'&&method==='POST'){
      requireScope(account,'config');requireScope(account,'export');
      const d=await body(req),cursor=String(d.cursor??'0');if(!/^\d{1,20}$/.test(cursor)||BigInt(cursor)>18446744073709551615n)throw fail('本机同步游标无效');
      const result=await sdk('chat',{seq:sdkSequence(cursor),limit:100});if(Number(result.errcode||0)!==0)throw fail('GetChatData 返回 '+safeText(result.errcode),502);
      let next=BigInt(cursor);const items=[];
      for(const row of result.chatdata||[]){const seq=BigInt(row.seq);if(seq<BigInt(cursor))continue;const item={seq:String(seq),publickeyVer:String(row.publickey_ver||''),status:'failed'};const key=config().keys?.find(x=>x.version===item.publickeyVer);
        try{if(!key)throw Error('缺少公钥版本 '+item.publickeyVer);const randomKey=crypto.privateDecrypt({key:decrypt(key.privateEncrypted),padding:crypto.constants.RSA_PKCS1_PADDING},Buffer.from(row.encrypt_random_key,'base64')).toString('utf8');item.raw=await sdk('decrypt',{randomKey,encryptChatMsg:row.encrypt_chat_msg});item.status='ready';const files=new Set();function scan(value,depth=0){if(depth>5||!value||typeof value!=='object')return;for(const [name,v] of Object.entries(value)){if(name==='sdkfileid'&&typeof v==='string'&&v)files.add(v);else if(typeof v==='object')scan(v,depth+1);}}if(textOnly()&&mediaType(item.raw.msgtype))delete item.raw[item.raw.msgtype];else scan(item.raw);item.mediaFileIds=[...files];}
        catch(error){item.error=safeText(error.message,200);item.ciphertext={encrypt_random_key:row.encrypt_random_key,encrypt_chat_msg:row.encrypt_chat_msg};}
        items.push(item);if(seq>=next)next=seq+1n;
      }
      await audit(account,'local.pull',cursor+'→'+next);
      reply(res,200,{items,nextCursor:String(next),hasMore:(result.chatdata||[]).length===100});return true;
    }
    if(part==='local-media'&&method==='POST'){
      if(textOnly())throw fail('当前空间已开启仅查看文字，附件读取已关闭',403);
      requireScope(account,'config');requireScope(account,'download');const d=await body(req),sdkfileid=safeText(d.sdkfileid,4096);if(!sdkfileid)throw fail('缺少附件标识');const result=await sdk('media',{sdkfileid}),buffer=Buffer.from(result.data,'base64');await audit(account,'local.media','download');const mime=buffer.subarray(0,3).toString('hex')==='ffd8ff'?'image/jpeg':buffer.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':buffer.subarray(4,8).toString()==='ftyp'?'video/mp4':'application/octet-stream';res.writeHead(200,{'content-type':mime,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(buffer);return true;
    }
    if(['identity/status','identity-status'].includes(part)&&method==='GET'){
      requireScope(account,'config');const c=config(),s=state();reply(res,200,{revision:archiveRelease.revision,activeJob:identityProgress.get(workspace())?identityJobView(identityProgress.get(workspace())):null,corpIdConfigured:!!c.corpId,archiveSecretConfigured:!!c.secretEncrypted,directorySecretConfigured:credentials.publicView().directory.configured,customerSecretConfigured:!!c.customerSecretEncrypted,credentials:credentials.publicView(),membersSyncedAt:s.lastMembersSyncAt||null,employees:{known:rows('wecomArchiveMembers').filter(x=>identities.open(x.nameEncrypted)||identities.open(x.aliasEncrypted)||identities.open(x.manualNameEncrypted)).length,total:rows('wecomArchiveMembers').length,authorized:rows('wecomArchiveMembers').filter(x=>memberStatus.describe(x,c,s,identities.open).authorizationStatus==='authorized').length,unverified:rows('wecomArchiveMembers').filter(x=>memberStatus.describe(x,c,s,identities.open).authorizationStatus==='unknown').length,notAuthorized:rows('wecomArchiveMembers').filter(x=>memberStatus.describe(x,c,s,identities.open).authorizationStatus==='not_authorized').length},customers:{known:allContacts().filter(x=>identities.open(x.nameEncrypted)||identities.open(x.manualNameEncrypted)).length,total:allContacts().length},groups:{known:identities.scoped('wecomArchiveGroups').filter(x=>identities.open(x.nameEncrypted)).length,total:allConversations().filter(x=>x.roomId).length},lastAutomaticAt:s.lastIdentityAttemptAt||null,lastSyncAt:s.lastIdentitySyncAt||null,results:s.identityResults||{},tasks:identities.scoped('wecomArchiveIdentityTasks').map(x=>({kind:x.kind,status:x.status,attempts:x.attempts,error:x.error,nextAt:x.nextAt}))});return true;
    }
    if(part.startsWith('identity/sync/')&&method==='POST'){
      requireScope(account,'config');const op=part.slice('identity/sync/'.length);if(!['all','members','directory','customers','groups','repair'].includes(op))throw fail('同步操作无效');
      const result=await identitySync(op);await audit(account,'identity.sync',op);reply(res,200,result);return true;
    }
    if(['identity/mapping','identity-mapping'].includes(part)&&method==='PATCH'){
      requireScope(account,'config');const d=await body(req);if(!['employee','customer'].includes(d.kind))throw fail('身份类型无效');if(d.kind==='employee'?!memberAllowed(account,d.id):!((identities.contact(d.id)?.memberIds||[]).some(id=>memberAllowed(account,id))||allMessages().some(m=>within(account,m)&&[m.from,...(m.to||[])].includes(d.id))))throw fail('无权修改此身份映射',403);await identities.manual(d.kind,safeText(d.id,128),safeText(d.name,200),account.id);reply(res,200,{ok:true});return true;
    }
    if(['index/preview','index-preview'].includes(part)&&method==='POST'){requireScope(account,'config');reply(res,200,identities.preview());return true;}
    if(part==='index/backups'&&method==='GET'){requireScope(account,'config');reply(res,200,identities.backups());return true;}
    if(['index/restore-preview','index/restore'].includes(part)&&method==='POST'){
      requireScope(account,'config');const d=await body(req);
      if(busy.has(workspace())||identityBusy.has(workspace())||queuedIdentityJobs.has(workspace()))throw fail('同步或索引重建正在运行，请稍后恢复',409);
      if(part==='index/restore-preview'){reply(res,200,identities.restorePreview(d.backup));return true;}
      if(d.confirm!=='RESTORE')throw fail('请先预览并确认恢复');
      identityBusy.add(workspace());rebuilding.add(workspace());try{reply(res,200,await identities.restore(d.backup,d.fingerprint,account.id));}finally{identityBusy.delete(workspace());rebuilding.delete(workspace());}return true;
    }
    if(['index/rebuild','index-rebuild'].includes(part)&&method==='POST'){
      requireScope(account,'config');const d=await body(req);if(busy.has(workspace())||identityBusy.has(workspace())||queuedIdentityJobs.has(workspace()))throw fail('同步正在运行，请稍后重建',409);if(d.confirm!=='REBUILD')throw fail('请先预览并确认重建');
      identityBusy.add(workspace());rebuilding.add(workspace());try{const result=await identities.rebuild(d.fingerprint,account.id);reply(res,200,result);}finally{identityBusy.delete(workspace());rebuilding.delete(workspace());}return true;
    }
    if(part.startsWith('contacts/')&&method==='GET'){
      requireScope(account,'view');const externalId=decodeURIComponent(part.slice(9)),ownerId=url.searchParams.get('member')||'';
      const visible=allMessages().filter(m=>m.status==='ready'&&within(account,m)&&[m.from,...(m.to||[])].includes(externalId));
      if(!visible.length||ownerId&&!memberAllowed(account,ownerId))throw fail('客户不存在或无权查看',404);
      const detail=identities.customerView(externalId,account,ownerId);if(!detail)throw fail('客户不存在',404);
      detail.lastSeenAt=visible.filter(m=>!ownerId||[m.from,...(m.to||[])].includes(ownerId)).map(m=>m.sentAt).filter(Boolean).sort().at(-1)||null;
      detail.conversations=allConversations().filter(c=>c.customerId===externalId&&visible.some(m=>m.conversationId===c.id)).map(c=>({id:c.id,employee:identities.identity(c.memberId).name,memberId:c.memberId,lastMessageAt:c.lastMessageAt}));
      await audit(account,'customer.detail',externalId);reply(res,200,detail);return true;
    }
    if(part==='members/sync'&&method==='POST'){requireScope(account,'config');const result=await identityMutation(()=>syncMembers());await audit(account,'members.sync','archive');reply(res,200,result);return true;}
    if(part==='contacts/sync'&&method==='POST'){requireScope(account,'config');const result=await identityMutation(()=>syncContacts());await audit(account,'contacts.sync','archive');reply(res,200,result);return true;}
    if(part==='retry'&&method==='POST'){requireScope(account,'config');const w=workspace();if(busy.has(w)||rebuilding.has(w))throw fail('消息同步或索引操作正在运行，请稍后重试',409);busy.add(w);try{let count=0;for(const m of rows('wecomArchiveMessages').filter(x=>x.status==='failed')){if((await ingest(m)).status==='ready')count++;}messageQuery.invalidate();await audit(account,'sync.retry','archive');reply(res,200,{count});return true;}finally{busy.delete(w);}}
    if(part==='permission-options'&&method==='GET'){
      if(account?.role!=='superadmin')throw fail('仅超级管理员可分配会话存档权限',403);const employees=employeeList(account),departments=new Map();for(const employee of employees)for(const [i,id]of (employee.departmentIds||[]).entries())departments.set(id,employee.departmentNames?.[i]||'部门 '+id);
      const space=(db.workspaces||[]).find(x=>x.id===workspace());reply(res,200,{accounts:(db.accounts||[]).filter(x=>!space||space.members.some(m=>m.userId===x.id)).map(x=>({id:x.id,name:x.name||x.email,email:x.email,status:x.status,scopeFixed:x.role==='superadmin'||space?.ownerId===x.id})),employees:employees.map(x=>({id:x.id,name:x.name,departmentNames:x.departmentNames,authorizationStatus:x.authorizationStatus})),departments:[...departments].map(([id,name])=>({id,name}))});return true;
    }
    if(part==='permissions/preview'&&method==='POST'){if(account?.role!=='superadmin')throw fail('仅超级管理员可分配会话存档权限',403);reply(res,200,permissionPreview(await body(req)));return true;}
    if(part==='permissions'&&method==='GET'){if(account?.role!=='superadmin')throw fail('仅超级管理员可分配会话存档权限',403);reply(res,200,rows('wecomArchivePermissions').map(permissionModule.describe));return true;}
    if(part==='permissions'&&method==='PUT'){
      if(account?.role!=='superadmin')throw fail('仅超级管理员可分配会话存档权限',403);const d=await body(req),preview=permissionPreview(d);if(d.accessMode!==undefined&&d.previewFingerprint!==preview.fingerprint)throw fail('请先预览实际可访问范围；成员或原授权变化后需要重新预览',409);
      const entry={...preview.entry,updatedAt:now(),updatedBy:account.id};delete entry.legacyScope;delete entry.scopeLabel;
      db.wecomArchivePermissions=rows('wecomArchivePermissions').filter(x=>x.userId!==entry.userId).concat(entry);await audit(account,'permissions.update',entry.userId);reply(res,200,entry);return true;
    }
    if(part==='members'&&method==='GET'){requireScope(account,'view');const scope=url.searchParams.get('authorization')||'all';if(!['all','authorized','not_authorized','unknown','local'].includes(scope))throw fail('员工范围无效');reply(res,200,employeeList(account).filter(x=>scope==='all'||x.authorizationStatus===scope));return true;}
    if(part==='contacts'&&method==='GET'){
      requireScope(account,'view');reply(res,200,allContacts().filter(x=>x.memberIds?.some(id=>memberAllowed(account,id))||account.role==='superadmin').map(x=>{const visibleIds=(x.memberIds||[]).filter(id=>memberAllowed(account,id));return {id:x.id,name:x.source==='local'?identities.open(x.nameEncrypted):identities.identity(x.id).name,avatar:x.avatar||'',memberIds:visibleIds,tags:[...new Set(identities.scoped('wecomArchiveRelations').filter(r=>r.externalId===x.id&&visibleIds.includes(r.userId)).flatMap(r=>identities.list(r.tagsEncrypted)))],source:x.source==='local'?'local':'wecom'};}));return true;
    }
    if(part==='consent'&&method==='POST'){
      requireScope(account,'view');const d=await body(req),roomid=safeText(d.roomid,128),userid=safeText(d.userid,128),externalId=safeText(d.externalId,128);
      if(roomid){
        if(!rows('wecomArchiveMessages').some(m=>m.roomId===roomid&&m.status==='ready'&&within(account,m)))throw fail('群聊不存在或无权查看',403);
        const result=await officialApi('check_room_agree',{roomid});await audit(account,'consent.check-room',roomid);
        reply(res,200,{items:result.agreeinfo||[]});return true;
      }
      if(!userid||!externalId)throw fail('请输入员工 UserID 和外部联系人 ID');
      if(!memberAllowed(account,userid))throw fail('无权查看该员工的会话同意情况',403);
      const result=await officialApi('check_single_agree',{info:[{userid,exteranalopenid:externalId}]});
      await audit(account,'consent.check',userid);
      reply(res,200,{items:result.agreeinfo||[]});return true;
    }
    if(part==='conversation-groups'&&method==='GET'){
      requireScope(account,'view');reply(res,200,{items:conversationGroups(),canManage:allowed(account,'config'),shared:true});return true;
    }
    if((part==='conversation-groups'||part.startsWith('conversation-groups/'))&&['POST','PATCH','DELETE'].includes(method)){
      requireScope(account,'config');const d=method==='DELETE'?{}:await body(req);if(rebuilding.has(workspace()))throw fail('会话索引操作正在运行，请稍后管理分组',409);
      const groups=conversationGroups(),groupId=part==='conversation-groups'?null:decodeURIComponent(part.slice('conversation-groups/'.length)),existing=groups.find(group=>group.id===groupId);
      if(method==='POST'&&groupId||method!=='POST'&&!groupId)throw fail('分组操作不存在',404);
      if(method!=='POST'&&!existing)throw fail('分组不存在或已删除',404);
      let name;
      if(method!=='DELETE'){
        if(typeof d.name!=='string'||!d.name.trim()||Array.from(d.name.trim()).length>40)throw fail('分组名称须为1—40个字');
        name=d.name.trim();if(groups.some(group=>group.id!==groupId&&group.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw fail('已有同名分组',409);
        if(method==='POST'&&groups.length>=50)throw fail('每个工作空间最多创建50个会话分组');
      }
      const changed=method==='POST'?{id:id(),name,createdAt:now()}:method==='PATCH'?{...existing,name}:existing;
      const next=method==='POST'?[...groups,changed]:method==='PATCH'?groups.map(group=>group.id===groupId?changed:group):groups.filter(group=>group.id!==groupId);
      db.details||={};db.details.wecomArchiveConversationGroups=next;
      try{await audit(account,'conversation.group.'+({POST:'create',PATCH:'rename',DELETE:'delete'})[method],changed.id);}
      catch(error){db.details.wecomArchiveConversationGroups=groups;throw error;}
      // Deleted group IDs resolve to ungrouped. Do not rewrite or delete messages,
      // or touch independent favorite/after-sales flags on any conversation.
      reply(res,method==='POST'?201:200,{...changed,deleted:method==='DELETE'});return true;
    }
    if(part==='conversations'&&method==='GET'){
      requireScope(account,'view');const fast=indexedFilters(url),byConversation=new Map();if(fast){for(const entry of messageQuery.conversationsSummary(queryFilters(account,url)))byConversation.set(entry.id,entry);}else{for(const m of filtered(account,url)){const list=byConversation.get(m.conversationId)||[];list.push(m);byConversation.set(m.conversationId,list);}}
      const alertRows=new Map(replyAlerts.snapshot({allowedIds:queryFilters(account,url).allowedIds}).items.map(x=>[x.conversationId,x]));
      const result=allConversations().filter(c=>byConversation.has(c.id)).map(c=>{
        const messages=byConversation.get(c.id),last=fast?messages.last:messages.at(-1),participants=fast?messages.participants:[...new Set(messages.flatMap(m=>[m.from,...(m.to||[])]))],messageCount=fast?messages.messageCount:messages.length,ownerId=c.memberId||url.searchParams.get('member')||c.participants?.find(id=>!identityModule.external(id)),customer=c.customerId?(c.source==='local'?{id:c.customerId,kind:'customer',name:identities.open(localContactsById().get(c.customerId)?.nameEncrypted)||c.customerId,nickname:identities.open(localContactsById().get(c.customerId)?.nameEncrypted),avatar:localContactsById().get(c.customerId)?.avatar||''}:identities.identity(c.customerId,ownerId)):null,employee=ownerId?employeeDisplay(ownerId,c.source):null,group=identities.scoped('wecomArchiveGroups').find(g=>g.roomId===c.roomId),rel=identities.relation(ownerId,c.customerId);
        return {id:c.id,corpId:c.corpId||config().corpId,roomId:c.roomId,kind:c.kind,memberId:ownerId,customerId:c.customerId,employee,customer,name:c.source==='local'?identities.open(c.nameEncrypted):c.roomId?identities.open(group?.nameEncrypted)||'群名未获取 · '+String(c.roomId).slice(-10):customer?.name||c.participants?.map(id=>{const identity=identities.identity(id);return identity.name==='待识别员工'?'姓名未识别 · '+id:identity.name;}).join('、')||'待识别会话',participants,messageCount,tags:identities.list(rel?.tagsEncrypted),lastMessageAt:last?.sentAt,lastSummary:summaryOf(last),note:identities.open(c.noteEncrypted),flag:!!c.flag,favorite:!!c.favorite,groupId:conversationGroupId(c),source:c.source||'wecom'};
      }).map(c=>({...c,replyAlert:alertRows.get(c.id)||null,replyExcluded:replyAlerts.isExcluded(c.id)})).sort((a,b)=>(b.lastMessageAt||'').localeCompare(a.lastMessageAt||''));await audit(account,'conversation.list','archive');reply(res,200,result);return true;
    }
    if(part.startsWith('conversations/')&&method==='PATCH'){
      requireScope(account,'view');const d=await body(req);if(rebuilding.has(workspace()))throw fail('会话索引操作正在运行，请稍后修改备注',409);const id=decodeURIComponent(part.slice('conversations/'.length));
      const conv=allConversations().find(x=>x.id===id),message=messageQuery.page({...queryFilters(account,url),conversation:id},{limit:1}).items[0];
      if(!conv||!message)throw fail('会话不存在或无权编辑',404);
      for(const key of ['flag','favorite'])if(d[key]!==undefined&&typeof d[key]!=='boolean')throw fail('收藏和售后标记须为布尔值');
      if(d.groupId!==undefined&&d.groupId!==null&&!conversationGroups().some(group=>group.id===d.groupId))throw fail('分组不存在或已删除，请重新选择',409);
      const before={...conv};
      try{
        if(d.note!==undefined)conv.noteEncrypted=encrypt(safeText(d.note,2000));if(d.flag!==undefined)conv.flag=d.flag;if(d.favorite!==undefined)conv.favorite=d.favorite;if(d.groupId!==undefined)conv.groupId=d.groupId;
        if(conv.source==='local')local.updateConversation(id,conv);
        await audit(account,'conversation.annotate',id);
      }catch(error){for(const key of Object.keys(conv))delete conv[key];Object.assign(conv,before);if(conv.source==='local')local.updateConversation(id,before);throw error;}
      reply(res,200,{ok:true,favorite:!!conv.favorite,flag:!!conv.flag,groupId:conversationGroupId(conv)});return true;
    }
    if(part==='messages'&&method==='GET'){
      requireScope(account,'view');const offset=Math.max(0,Math.floor(Number(url.searchParams.get('offset'))||0)),limit=Math.min(url.searchParams.get('conversation')?200:100,Math.max(1,Math.floor(Number(url.searchParams.get('limit'))||50))),around=url.searchParams.get('around'),order=url.searchParams.get('matchOrder');let result;
      if(indexedFilters(url)){const page=messageQuery.page(queryFilters(account,url),{offset,limit,around,before:decodeCursor(account,url),oldestFirst:order==='old'});result={total:page.total,offset:page.offset,items:page.items.map(safeMessage),nextCursor:encodeCursor(account,url,page.before),engine:page.engine};}
      else{if(url.searchParams.has('cursor'))throw fail('关键词和标签检索请使用结果页分页');const all=filtered(account,url),index=around?all.findIndex(x=>x.id===around):-1,start=index>=0?Math.max(0,index-Math.floor(limit/2)):order==='old'?offset:Math.max(0,all.length-limit-offset);result={total:all.length,offset:start,items:all.slice(start,order==='recent'?Math.max(0,all.length-offset):start+limit).map(safeMessage),nextCursor:null,engine:'filtered-index-candidates'};}
      if(order==='recent')result.items.reverse();
      await audit(account,'message.list',url.searchParams.get('conversation')||'all');reply(res,200,result);return true;
    }
    if(part==='files'&&method==='GET'){
      requireScope(account,'view');const messages=filtered(account,url),byMessage=new Map(messages.map(m=>[m.id,m])),type=url.searchParams.get('fileType')||'';
      if(type&&!['image','voice','video','file'].includes(type))throw fail('附件类型无效');
      const selected=allMedia().filter(file=>byMessage.has(file.messageId)&&(!type||(file.kind||mediaKind(byMessage.get(file.messageId).type))===type)).sort((a,b)=>byMessage.get(b.messageId).sentAt.localeCompare(byMessage.get(a.messageId).sentAt)||a.id.localeCompare(b.id));
      const limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit'))||50)),offset=Math.max(0,Number(url.searchParams.get('offset'))||0);
      reply(res,200,{total:selected.length,offset,limit,items:selected.slice(offset,offset+limit).map(file=>{const message=byMessage.get(file.messageId),descriptor=identities.describe(message),raw=rawOf(message),detail=raw?.[message.type]||{};return {id:file.id,messageId:message.id,conversationId:message.conversationId,memberId:messageParties(message).employee?.id||null,from:message.from,sender:identities.identity(message.from,message.memberId,message.roomId),employee:messageParties(message).employee,sentAt:message.sentAt,kind:file.kind||mediaKind(message.type),filename:file.filename||safeText(detail.filename||detail.file_name||'附件',180),mime:file.mime||'',size:file.size||null,status:file.status,storage:storageUsage.mediaStorage(file,account.role==='superadmin'&&rows('accounts').some(a=>a.id===account.id&&a.role==='superadmin')),source:message.source||'wecom'};})});await audit(account,'media.list','archive');return true;
    }
    if(part.startsWith('media/')&&method==='GET'){
      if(textOnly())throw fail('当前空间已开启仅查看文字，附件读取已关闭',403);
      requireScope(account,'download');const media=allMedia().find(x=>x.id===part.slice(6));if(!media)throw fail('文件不存在',404);
      const message=messageQuery.get(media.messageId);if(!message||!within(account,message))throw fail('无权访问此文件',403);
      const kind=media.kind||mediaKind(message.type);if(!mediaEnabled(kind))throw fail('此类附件已在同步与设置中关闭',403);
      let buffer,filename=media.filename||media.id+'.bin',contentType;
      if(media.id.startsWith('local-media-')){const file=local.getAttachment(media.id);if(!file)throw fail('文件不存在',404);buffer=file.buffer;filename=file.filename;contentType=file.mime;}
      else{
        const key=workspace()+':'+media.id;
        let request=mediaRequests.get(key);
        if(!request){request=(async()=>{
          const cached=path.join(mediaRoot(),media.id+'.enc');
          if(media.status==='ready'&&fs.existsSync(cached))return Buffer.from(decrypt(fs.readFileSync(cached,'utf8')),'base64');
          const result=await sdk('media',{sdkfileid:decrypt(media.sdkfileidEncrypted)}),bytes=Buffer.from(result.data,'base64');
          if(mediaCacheEnabled(kind)){fs.mkdirSync(mediaRoot(),{recursive:true,mode:0o700});const temp=cached+'.tmp-'+id();fs.writeFileSync(temp,encrypt(result.data),{mode:0o600,flag:'wx'});fs.renameSync(temp,cached);media.sha256=crypto.createHash('sha256').update(bytes).digest('hex');media.size=bytes.length;media.status='ready';await save();}
          return bytes;
        })();mediaRequests.set(key,request);request.finally(()=>{if(mediaRequests.get(key)===request)mediaRequests.delete(key);}).catch(()=>{});}
        buffer=await request;
        if(media.sha256&&crypto.createHash('sha256').update(buffer).digest('hex')!==media.sha256)throw fail('媒体文件完整性校验失败',500);
      }
      if(url.searchParams.get('play')==='1'&&kind==='voice'){const result=await archiveAudio.playable(buffer,'voice');buffer=result.buffer;contentType=result.mime;filename=media.id+(contentType==='audio/wav'?'.wav':'.audio');}
      else {const detected=archiveAudio.mime(buffer,kind);contentType=detected==='application/octet-stream'?contentType||detected:detected;}
      const inline=(url.searchParams.get('view')==='1'||url.searchParams.get('play')==='1')&&/^(image\/(jpeg|png|gif|webp)|audio\/(wav|mpeg|ogg|mp4|webm|flac)|video\/(mp4|webm))$/.test(contentType);
      if(!media.filename){const extension=({'image/jpeg':'jpg','image/png':'png','image/gif':'gif','image/webp':'webp','audio/wav':'wav','audio/mpeg':'mp3','audio/amr':'amr','audio/silk':'silk','audio/ogg':'ogg','audio/mp4':'m4a','video/mp4':'mp4','video/webm':'webm'})[contentType];if(extension)filename=media.id+'.'+extension;}
      const safeType=/^(image\/(jpeg|png|gif|webp)|audio\/(wav|mpeg|ogg|mp4|webm|flac|amr|silk)|video\/(mp4|webm)|application\/pdf|text\/plain)$/.test(contentType)?contentType:'application/octet-stream';
      await audit(account,'media.download',media.id);
      archiveAudio.send(req,res,buffer,safeType,filename,inline);return true;
    }
    if(part==='stats'&&method==='GET'){
      requireScope(account,'stats');const messages=filtered(account,url);
      const localDay=value=>new Date(Date.parse(value)+8*3600e3).toISOString().slice(0,10),today=localDay(new Date().toISOString());
      const counts={};for(const m of messages)if(m.sentAt)counts[localDay(m.sentAt)]=(counts[localDay(m.sentAt)]||0)+1;
      const endDay=url.searchParams.get('to')||today,endTime=dateBoundary(endDay);const days=Array.from({length:30},(_,i)=>{const day=localDay(new Date(endTime-(29-i)*864e5).toISOString());return {day,count:counts[day]||0};});
      const employees=employeeList(account,messages,indexedFilters(url)?messageQuery.employeeSummary(queryFilters(account,url)):null),messageIds=new Set(messages.map(m=>m.id)),media=allMedia().filter(x=>messageIds.has(x.messageId));
      reply(res,200,{total:messages.length,today:counts[today]||0,conversations:new Set(messages.filter(m=>!m.roomId).map(m=>m.conversationId)).size,groupConversations:new Set(messages.filter(m=>m.roomId).map(m=>m.conversationId)).size,members:employees.length,activeMembers:employees.filter(x=>x.messageCount>0).length,trend:days,types:Object.entries(messages.reduce((a,m)=>(a[m.type]=(a[m.type]||0)+1,a),{})).map(([type,count])=>({type,count})),byMember:employees.map(x=>({memberId:x.id,name:x.name,count:x.messageCount,conversations:x.conversationCount,lastMessageAt:x.lastMessageAt})),mediaCount:media.length,mediaBytes:media.reduce((n,x)=>n+(x.size||0),0),syncSuccess:rows('wecomArchiveSyncLogs').filter(x=>x.status==='success').length,syncFailed:rows('wecomArchiveSyncLogs').filter(x=>x.status==='failed').length});return true;
    }
    if(part==='logs'&&method==='GET'){
      requireScope(account,'config');
      const logs=rows('wecomArchiveSyncLogs').filter(x=>!x.corpId||x.corpId===config().corpId);
      if(!url.searchParams.has('page')){reply(res,200,recordPage(logs,1,200,x=>x.at).items);return true;}
      const module=url.searchParams.get('module')||'all';
      const scope=logs.filter(x=>module==='all'||module===(x.operation==='daily'?'daily':x.operation?'identity':'messages'));
      const page=recordPage(scope,url.searchParams.get('page'),10,x=>x.at);
      page.items=page.items.map(({id,at,finishedAt,operation,count,status,error,progress,results})=>({
        id,at,finishedAt,operation,count,status,error,progress,
        sections:Object.entries(results||{}).map(([key,value])=>({key,error:value?.error||value?.errors?.[0]?.message||null,failed:value?.failed||0}))
      }));
      reply(res,200,page);return true;
    }
    if(part==='audit'&&method==='GET'){requireScope(account,'audit');reply(res,200,[...readAudit.recent(200),...rows('wecomArchiveAuditLogs')].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,200));return true;}
    if(part==='export'&&method==='GET'){
      requireScope(account,'export');if(!url.searchParams.get('conversation')&&url.searchParams.get('scope')!=='all')throw fail('导出须指定会话或明确选择全部已授权会话');const data=filtered(account,url),header=['生成时间','导出人员','会话','消息ID','序号','发送时间','发送人','消息类型','内容'];
      const generated=now(),columns=[...header,'SHA256','媒体ID','数据来源'];const entries=data.map(m=>[generated,account.name,m.conversationId,m.msgId,m.seq,m.sentAt,m.from,m.type,rawOf(m)?.text?.content||summaryOf(m),crypto.createHash('sha256').update(m.rawEncrypted||m.encryptedPayload||'').digest('hex'),(m.mediaIds||[]).join(','),m.source==='local'?'本地导入':'企业微信官方同步']);
      const format=url.searchParams.get('format')||'csv';if(!['csv','xlsx','pdf'].includes(format))throw fail('不支持的导出格式');
      let buffer,type;
      if(format==='csv'){
        const esc=x=>{let value=String(x??'');if(/^[=+@\-\t\r]/.test(value))value="'"+value;return '"'+value.replaceAll('"','""')+'"';};
        buffer=Buffer.from('\ufeff'+[columns,...entries].map(row=>row.map(esc).join(',')).join('\r\n'));type='text/csv; charset=utf-8';
      }else if(format==='xlsx'){
        const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook(),sheet=book.addWorksheet('会话存档');sheet.addRow(columns);entries.forEach(row=>sheet.addRow(row));sheet.getRow(1).font={bold:true};sheet.columns.forEach(column=>column.width=24);buffer=Buffer.from(await book.xlsx.writeBuffer());type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      }else{
        const fontCandidates=[process.env.OFFICEHUB_ARCHIVE_PDF_FONT,'/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf','/usr/share/fonts/truetype/arphic/ukai.ttf','C:\\Windows\\Fonts\\NotoSansSC-Regular.ttf'].filter(Boolean),font=fontCandidates.find(file=>fs.existsSync(file));if(!font)throw fail('PDF 导出需要中文 TTF 字体，请设置 OFFICEHUB_ARCHIVE_PDF_FONT',503);
        const PDFDocument=require('pdfkit'),doc=new PDFDocument({size:'A4',margin:42}),chunks=[];const finished=new Promise((resolve,reject)=>{doc.on('data',x=>chunks.push(x));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(chunks)));});doc.font(font).fontSize(17).text('OfficeHub 会话存档导出');doc.moveDown().fontSize(9).text(`会话：${url.searchParams.get('conversation')}`);doc.text(`生成时间：${generated}  导出人员：${account.name}`);doc.moveDown();for(const entry of entries){doc.fontSize(9).text(`${entry[5]}  ${entry[6]}  ${entry[7]}  seq ${entry[4]}`);doc.fontSize(11).text(entry[8]||'[空内容]',{width:510});doc.fontSize(7).fillColor('#778399').text(`msgid ${entry[3]}  SHA256 ${entry[9]}  media ${entry[10]}`).fillColor('#000');doc.moveDown();}doc.end();buffer=await finished;type='application/pdf';
      }
      await audit(account,'message.export',(url.searchParams.get('conversation')||'all')+':'+format);res.writeHead(200,{'content-type':type,'content-disposition':`attachment; filename="officehub-archive.${format}"`,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(buffer);return true;
    }
    throw fail('会话存档接口不存在：'+method+' /api/wecom-archive/'+safeText(part,100)+'；当前API版本 '+archiveRelease.revision+'。请核对静态前端与运行后端版本',404);
  }
  return {route:(req,...args)=>req.method==='GET'?readCache.run({},()=>route(req,...args)):route(req,...args),tick,callback,grants,allowed,ingest,sync,safeConfig,identities,initialize:retention.initialize,queryMetrics:messageQuery.metrics,close:()=>{messageQuery.close();local.close();}};
}
module.exports={create,release:archiveRelease};
