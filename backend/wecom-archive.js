const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawn}=require('node:child_process');

const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const now=()=>new Date().toISOString();
const id=()=>crypto.randomUUID();
const SCOPES=['view','download','export','config','stats','audit'];
const safeText=(x,n=200)=>String(x??'').slice(0,n);
function create({db,save,encrypt,decrypt,dataDir,context,sdkCall}){
  const busy=new Set();
  const tokens=new Map();
  const config=()=>db.details?.wecomArchive||{};
  const state=()=>db.details?.wecomArchiveState||{};
  function putConfig(value){db.details||={};db.details.wecomArchive=value;}
  function putState(value){db.details||={};db.details.wecomArchiveState=value;}
  const rows=key=>db[key]||[];
  const archiveEnabled=()=>config().archiveEnabled!==false;
  const mediaCacheEnabled=type=>config().mediaCache?.[['image','voice','video'].includes(type)?type:'file']!==false;
  const workspace=()=>context.getStore()||'default';
  const mediaRoot=()=>path.join(dataDir,'archive-media',workspace());
  function summaryOf(message){try{return message.summaryEncrypted?decrypt(message.summaryEncrypted):message.summary||'';}catch{return '[内容无法解密]';}}
  function rawOf(message){try{return message.rawEncrypted?JSON.parse(decrypt(message.rawEncrypted)):null;}catch{return null;}}
  function grants(account){
    if(account?.role==='superadmin')return {view:true,download:true,export:true,config:true,stats:true,audit:true,memberIds:[],departmentIds:[]};
    return rows('wecomArchivePermissions').find(x=>x.userId===account?.id)||{};
  }
  function allowed(account,scope){return account?.role==='superadmin'||grants(account)[scope]===true;}
  function requireScope(account,scope){if(!account)throw fail('请先登录',401);if(!allowed(account,scope))throw fail('没有会话存档'+scope+'权限',403);}
  function memberAllowed(account,userId){if(account?.role==='superadmin')return true;const g=grants(account);if(!g.memberIds?.length&&!g.departmentIds?.length)return true;if(g.memberIds?.includes(userId))return true;const member=rows('wecomArchiveMembers').find(x=>x.id===userId);return !!member?.departmentIds?.some(d=>g.departmentIds?.includes(String(d)));}
  function within(account,message){
    if(account?.role==='superadmin')return true;
    const g=grants(account);
    if(!g.memberIds?.length&&!g.departmentIds?.length)return true;
    const participants=[message.from,...(message.to||[])];
    return participants.some(x=>memberAllowed(account,x));
  }
  async function audit(account,action,target){db.wecomArchiveAuditLogs||=[];db.wecomArchiveAuditLogs.unshift({id:id(),userId:account.id,action,target:safeText(target,120),at:now()});await save();}
  function safeConfig(req){const c=config(),s=state();return {corpName:c.corpName||'',corpId:c.corpId||'',egressIp:c.egressIp||'',secretConfigured:!!c.secretEncrypted,memberSecretConfigured:!!c.memberSecretEncrypted,customerSecretConfigured:!!c.customerSecretEncrypted,tokenConfigured:!!c.tokenEncrypted,aesKeyConfigured:!!c.aesKeyEncrypted,publicKeys:(c.keys||[]).map(k=>({version:k.version,publicKey:k.publicKey})),publicKeyVersion:c.publicKeyVersion||'',intervalSeconds:c.intervalSeconds||60,retentionDays:c.retentionDays||365,autoSync:!!c.autoSync,archiveEnabled:c.archiveEnabled!==false,mediaCache:{image:c.mediaCache?.image!==false,voice:c.mediaCache?.voice!==false,video:c.mediaCache?.video!==false,file:c.mediaCache?.file!==false},callbackUrl:`${req.headers['x-forwarded-proto']||'http'}://${req.headers['x-forwarded-host']||req.headers.host}/api/wecom-archive/callback/${encodeURIComponent(workspace())}`,lastSyncAt:s.lastSyncAt||null,lastTestAt:s.lastTestAt||null,cursor:s.cursor||'0',lastError:s.lastError||null,status:c.archiveEnabled===false?'已暂停新存档':!c.corpId||!c.secretEncrypted||!c.keys?.length?'待配置':s.lastSyncAt?'已同步':s.lastTestAt?'SDK 已初始化':'待测试'};}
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
  async function officialApi(endpoint,payload){
    const c=config();if(!c.corpId||!c.secretEncrypted)throw fail('请先配置企业 ID 和会话存档 Secret',409);
    const tokenKey=workspace()+':'+c.corpId;let token=tokens.get(tokenKey);
    if(!token||Date.now()>token.expiresAt){
      const url=new URL('https://qyapi.weixin.qq.com/cgi-bin/gettoken');url.searchParams.set('corpid',c.corpId);url.searchParams.set('corpsecret',decrypt(c.secretEncrypted));
      const response=await fetch(url,{signal:AbortSignal.timeout(15000)}),data=await response.json();
      if(data.errcode!==0||!data.access_token)throw fail('企业微信凭证校验失败：'+safeText(data.errmsg||data.errcode,120),502);
      token={value:data.access_token,expiresAt:Date.now()+Math.max(60,Number(data.expires_in||7200)-120)*1000};tokens.set(tokenKey,token);
    }
    const url=new URL('https://qyapi.weixin.qq.com/cgi-bin/msgaudit/'+endpoint);url.searchParams.set('access_token',token.value);
    const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)}),data=await response.json();
    if(data.errcode!==0)throw fail('企业微信接口返回 '+data.errcode+'：'+safeText(data.errmsg,120),502);
    return data;
  }
  async function officialGet(endpoint,params,secretField){
    const c=config();if(!c.corpId||!c[secretField])throw fail('请先配置对应的企业微信接口 Secret',409);
    const tokenKey=workspace()+':'+c.corpId+':'+secretField;let token=tokens.get(tokenKey);
    if(!token||Date.now()>token.expiresAt){const url=new URL('https://qyapi.weixin.qq.com/cgi-bin/gettoken');url.searchParams.set('corpid',c.corpId);url.searchParams.set('corpsecret',decrypt(c[secretField]));const response=await fetch(url,{signal:AbortSignal.timeout(15000)}),data=await response.json();if(data.errcode!==0||!data.access_token)throw fail('企业微信扩展凭证校验失败：'+safeText(data.errmsg||data.errcode,120),502);token={value:data.access_token,expiresAt:Date.now()+Math.max(60,Number(data.expires_in||7200)-120)*1000};tokens.set(tokenKey,token);}
    const url=new URL('https://qyapi.weixin.qq.com/cgi-bin/'+endpoint);url.searchParams.set('access_token',token.value);for(const [key,value] of Object.entries(params))url.searchParams.set(key,String(value));const response=await fetch(url,{signal:AbortSignal.timeout(15000)}),data=await response.json();if(data.errcode!==0)throw fail('企业微信接口返回 '+data.errcode+'：'+safeText(data.errmsg,120),502);return data;
  }
  async function syncMembers(){const data=await officialApi('get_permit_user_list',{type:1}),ids=Array.isArray(data.ids)?data.ids:[],previous=new Map(rows('wecomArchiveMembers').map(x=>[x.id,x]));db.wecomArchiveMembers=ids.map(userId=>({...previous.get(String(userId)),id:String(userId),userId:String(userId),enabled:true,syncedAt:now()}));await save();let enriched=0,failed=0;if(config().memberSecretEncrypted)for(const member of db.wecomArchiveMembers){try{const detail=await officialGet('user/get',{userid:member.id},'memberSecretEncrypted');if(detail.name)member.nameEncrypted=encrypt(safeText(detail.name,200));member.departmentIds=Array.isArray(detail.department)?detail.department.map(String):[];enriched++;}catch{failed++;}await save();}return {count:ids.length,enriched,failed};}
  async function syncContacts(){if(!config().customerSecretEncrypted)throw fail('请先填写客户联系接口 Secret',409);let enriched=0,failed=0;for(const contact of rows('wecomArchiveContacts')){try{const detail=await officialGet('externalcontact/get',{external_userid:contact.id},'customerSecretEncrypted'),profile=detail.external_contact||{};if(profile.name)contact.nameEncrypted=encrypt(safeText(profile.name,200));const tags=(detail.follow_user||[]).flatMap(u=>u.tags||[]).map(t=>safeText(t.tag_name||t.tag_id,100));contact.tagsEncrypted=encrypt(JSON.stringify([...new Set(tags)]));enriched++;}catch{failed++;}await save();}return {count:rows('wecomArchiveContacts').length,enriched,failed};}
  async function ingest(row){
    const seq=String(row.seq||'');if(!/^\d+$/.test(seq))throw fail('SDK 返回无效 seq',502);
    let record=rows('wecomArchiveMessages').find(x=>x.seq===seq);
    if(!record){record={id:id(),seq,publickeyVer:String(row.publickey_ver||''),encryptedKey:row.encrypt_random_key,encryptedPayload:row.encrypt_chat_msg,status:'pending',receivedAt:now()};db.wecomArchiveMessages.push(record);await save();}
    if(record.status==='ready')return record;
    const key=config().keys?.find(k=>k.version===record.publickeyVer);
    if(!key){record.status='failed';record.error='缺少公钥版本 '+record.publickeyVer;await save();return record;}
    try{
      const randomKey=crypto.privateDecrypt({key:decrypt(key.privateEncrypted),padding:crypto.constants.RSA_PKCS1_PADDING},Buffer.from(record.encryptedKey,'base64')).toString('utf8');
      const raw=await sdk('decrypt',{randomKey,encryptChatMsg:record.encryptedPayload});
      record.rawEncrypted=encrypt(JSON.stringify(raw));
      record.msgId=safeText(raw.msgid||seq,128);record.type=safeText(raw.msgtype||'unknown',40);
      if(rows('wecomArchiveMessages').some(x=>x!==record&&x.msgId===record.msgId&&x.status==='ready')){record.status='duplicate';record.error=null;await save();return record;}
      record.from=safeText(raw.from,128);record.to=Array.isArray(raw.tolist)?raw.tolist.map(x=>safeText(x,128)):[];
      record.memberId=record.from;record.roomId=safeText(raw.roomid,128);
      record.conversationId=record.roomId||'direct-'+crypto.createHash('sha256').update([record.from,...record.to].sort().join('|')).digest('hex').slice(0,40);
      record.sentAt=raw.msgtime?new Date(Number(raw.msgtime)).toISOString():record.receivedAt;
      record.summaryEncrypted=encrypt(safeText(raw.text?.content||raw[record.type]?.title||`[${record.type}]`,1000));
      delete record.summary;
      const fileIds=new Set();
      function findFiles(value,depth=0){if(depth>5||!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){if(key==='sdkfileid'&&typeof item==='string'&&item)fileIds.add(item);else if(typeof item==='object')findFiles(item,depth+1);}}
      findFiles(raw);
      record.mediaIds=[];
      for(const fileId of fileIds){const mediaId=crypto.createHash('sha256').update(record.msgId+':'+fileId).digest('hex');record.mediaIds.push(mediaId);if(!rows('wecomArchiveMedia').some(m=>m.id===mediaId))db.wecomArchiveMedia.push({id:mediaId,messageId:record.id,sdkfileidEncrypted:encrypt(fileId),status:'pending',createdAt:now()});}
      record.status='ready';record.error=null;await save();
      let conversation=rows('wecomArchiveConversations').find(x=>x.id===record.conversationId);
      const externalIds=[record.from,...record.to].filter(x=>/^w[mo]/.test(x));
      if(!conversation){conversation={id:record.conversationId,roomId:record.roomId,kind:record.roomId?'group':externalIds.length?'customer':'internal',participants:[record.from,...record.to],customerId:externalIds[0]||null};db.wecomArchiveConversations.push(conversation);}
      for(const externalId of externalIds){let contact=rows('wecomArchiveContacts').find(x=>x.id===externalId);if(!contact){contact={id:externalId,externalId,source:'wecom-archive',firstSeenAt:record.sentAt,memberIds:[]};db.wecomArchiveContacts.push(contact);}contact.lastSeenAt=record.sentAt;const internals=[record.from,...record.to].filter(x=>x!==externalId&&!/^w[mo]/.test(x));contact.memberIds=[...new Set([...(contact.memberIds||[]),...internals])];}
      conversation.lastMessageAt=record.sentAt;conversation.lastSummaryEncrypted=record.summaryEncrypted;delete conversation.lastSummary;await save();
    }catch(e){record.status='failed';record.error=safeText(e.message);await save();}
    return record;
  }
  async function sync(force=false){
    const w=workspace(),c=config(),s=state();
    if(!archiveEnabled())throw fail('服务器存档已暂停；开启后才能同步新消息',409);
    if(busy.has(w))throw fail('当前工作空间正在同步',409);
    if(!force&&!c.autoSync)return {skipped:true};
    if(!force&&Date.now()-Date.parse(s.lastAttemptAt||0)<(c.intervalSeconds||60)*1000)return {skipped:true};
    busy.add(w);s.lastAttemptAt=now();putState(s);await save();
    const log={id:id(),at:now(),status:'running',count:0,error:null};db.wecomArchiveSyncLogs.unshift(log);await save();
    try{
      let cursor=BigInt(s.cursor||'0'),pages=0;
      while(pages++<20){
        if(!archiveEnabled()){log.status='paused';log.finishedAt=now();await save();return {count:log.count,cursor:s.cursor||'0',paused:true};}
        const data=await sdk('chat',{seq:String(cursor),limit:100});
        if(Number(data.errcode||0)!==0)throw fail(`GetChatData 返回 ${data.errcode}: ${safeText(data.errmsg)}`,502);
        const batch=Array.isArray(data.chatdata)?data.chatdata:[];
        for(const item of batch){
          if(!archiveEnabled()){log.status='paused';log.finishedAt=now();await save();return {count:log.count,cursor:s.cursor||'0',paused:true};}
          const seq=BigInt(item.seq);if(seq<cursor)continue;
          await ingest(item);s.cursor=String(seq+1n);putState(s);await save();cursor=seq+1n;log.count++;
        }
        if(batch.length<100)break;
      }
      s.lastSyncAt=now();s.lastError=null;log.status='success';log.finishedAt=now();await save();return {count:log.count,cursor:s.cursor||'0'};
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
    if(req.method==='POST'){const scope=workspace();if(c.autoSync&&archiveEnabled())setImmediate(()=>context.run(scope,()=>sync(true).catch(()=>{})));res.writeHead(200,{'content-type':'text/plain'});res.end('success');}
    else{res.writeHead(200,{'content-type':'text/plain'});res.end(plain);}
  }
  async function tick(){const c=config(),s=state();if(c.autoSync&&archiveEnabled()&&Date.now()-Date.parse(s.lastAttemptAt||0)>=(c.intervalSeconds||60)*1000)await sync().catch(()=>{});if(c.retentionDays&&Date.now()-Date.parse(s.lastPrunedAt||0)>864e5){const cutoff=new Date(Date.now()-c.retentionDays*864e5).toISOString();const expired=rows('wecomArchiveMessages').filter(x=>x.status==='ready'&&x.sentAt<cutoff),expiredIds=new Set(expired.map(x=>x.id));if(expired.length){const media=rows('wecomArchiveMedia').filter(x=>expiredIds.has(x.messageId));db.wecomArchiveMessages=rows('wecomArchiveMessages').filter(x=>!expiredIds.has(x.id));db.wecomArchiveMedia=rows('wecomArchiveMedia').filter(x=>!expiredIds.has(x.messageId));db.wecomArchiveConversations=rows('wecomArchiveConversations').filter(x=>db.wecomArchiveMessages.some(m=>m.conversationId===x.id));await save();for(const item of media)if(item.status==='ready')try{fs.unlinkSync(path.join(mediaRoot(),item.id+'.enc'));}catch{}}s.lastPrunedAt=now();putState(s);await save();}}
  function filtered(account,url){return rows('wecomArchiveMessages').filter(m=>{
    if(m.status!=='ready'||!within(account,m))return false;
    const get=k=>url.searchParams.get(k);
    if(get('conversation')&&m.conversationId!==get('conversation'))return false;
    if(get('member')&&![m.from,...(m.to||[])].includes(get('member')))return false;
    if(get('type')&&m.type!==get('type'))return false;
    if(get('kind')&&rows('wecomArchiveConversations').find(c=>c.id===m.conversationId)?.kind!==get('kind'))return false;
    if(get('tag')&&!rows('wecomArchiveContacts').some(x=>[m.from,...(m.to||[])].includes(x.id)&&x.tagsEncrypted&&JSON.parse(decrypt(x.tagsEncrypted)).includes(get('tag'))))return false;
    if(get('from')&&/^\d{4}-\d{2}-\d{2}$/.test(get('from'))&&Date.parse(m.sentAt)<Date.parse(get('from')+'T00:00:00+08:00'))return false;
    if(get('to')&&/^\d{4}-\d{2}-\d{2}$/.test(get('to'))&&Date.parse(m.sentAt)>Date.parse(get('to')+'T23:59:59.999+08:00'))return false;
    if(get('q')){const raw=rawOf(m),detail=raw?.[m.type]||{},participants=[m.from,...(m.to||[])],members=rows('wecomArchiveMembers').filter(x=>participants.includes(x.id)),contacts=rows('wecomArchiveContacts').filter(x=>participants.includes(x.id));const names=[...members.map(x=>x.nameEncrypted?decrypt(x.nameEncrypted):''),...contacts.map(x=>x.nameEncrypted?decrypt(x.nameEncrypted):'')],tags=contacts.flatMap(x=>x.tagsEncrypted?JSON.parse(decrypt(x.tagsEncrypted)):[]);if(![summaryOf(m),raw?.text?.content,detail.title,detail.filename,detail.file_name,m.from,m.type,m.conversationId,m.roomId,...names,...tags].some(v=>String(v||'').toLowerCase().includes(get('q').toLowerCase())))return false;}
    return true;
  }).sort((a,b)=>a.sentAt.localeCompare(b.sentAt));}
  function safeMessage(m){return {id:m.id,seq:m.seq,msgId:m.msgId,type:m.type,from:m.from,to:m.to,roomId:m.roomId,conversationId:m.conversationId,sentAt:m.sentAt,summary:summaryOf(m),mediaIds:m.mediaIds||[],payload:rawOf(m),status:m.status};}
  async function route(req,res,url,account,body,reply){
    if(!url.pathname.startsWith('/api/wecom-archive/'))return false;
    const part=url.pathname.slice('/api/wecom-archive/'.length),method=req.method;
    if(part==='access'&&method==='GET'){reply(res,200,{scopes:grants(account),isSuperadmin:account?.role==='superadmin'});return true;}
    if(part==='config'&&method==='GET'){requireScope(account,'config');const response=safeConfig(req);try{response.sdk=await sdk('status');}catch{response.sdk={installed:false};}reply(res,200,response);return true;}
    if(part==='config'&&method==='PUT'){
      requireScope(account,'config');const d=await body(req),c={...config()};
      if(d.corpId&&c.corpId&&String(d.corpId).trim()!==c.corpId&&rows('wecomArchiveMessages').length)throw fail('当前空间已有会话存档数据。更换企业 ID 请新建独立工作空间，避免混合企业数据',409);
      for(const key of ['corpName','corpId'])if(d[key]!==undefined)c[key]=safeText(d[key],100).trim();
      if(d.egressIp!==undefined)c.egressIp=safeText(d.egressIp,80).trim();
      for(const [field,target] of [['secret','secretEncrypted'],['memberSecret','memberSecretEncrypted'],['customerSecret','customerSecretEncrypted'],['token','tokenEncrypted'],['encodingAESKey','aesKeyEncrypted']])if(d[field])c[target]=encrypt(String(d[field]));
      if(d.publicKeyVersion!==undefined)c.publicKeyVersion=safeText(d.publicKeyVersion,30);
      if(d.intervalSeconds!==undefined){const n=Number(d.intervalSeconds);if(!Number.isInteger(n)||n<30||n>3600)throw fail('同步间隔须为30至3600秒');c.intervalSeconds=n;}
      if(d.retentionDays!==undefined){const n=Number(d.retentionDays);if(!Number.isInteger(n)||n<1||n>3650)throw fail('保留期限须为1至3650天');c.retentionDays=n;}
      if(d.archiveEnabled!==undefined){if(typeof d.archiveEnabled!=='boolean')throw fail('服务器存档开关无效');c.archiveEnabled=d.archiveEnabled;if(!c.archiveEnabled)c.autoSync=false;}
      if(d.mediaCache!==undefined){if(!d.mediaCache||typeof d.mediaCache!=='object'||Array.isArray(d.mediaCache))throw fail('附件保存选项无效');c.mediaCache={...(c.mediaCache||{})};for(const type of ['image','voice','video','file'])if(d.mediaCache[type]!==undefined){if(typeof d.mediaCache[type]!=='boolean')throw fail('附件保存选项无效');c.mediaCache[type]=d.mediaCache[type];}}
      if(d.autoSync!==undefined)c.autoSync=!!d.autoSync;
      if(c.autoSync&&c.archiveEnabled===false)throw fail('服务器存档已暂停，不能开启自动同步',409);
      if(c.autoSync&&(!c.corpId||!c.secretEncrypted||!c.keys?.length))throw fail('开启自动同步前，请先填写企业 ID、存档 Secret 并生成公钥',409);
      if(c.corpId!==config().corpId||d.secret||d.memberSecret||d.customerSecret){for(const key of [...tokens.keys()])if(key.startsWith(workspace()+':'+config().corpId))tokens.delete(key);const s=state();s.lastTestAt=null;putState(s);}
      putConfig(c);await audit(account,'config.update','archive');reply(res,200,safeConfig(req));return true;
    }
    if(part==='keys'&&method==='POST'){
      requireScope(account,'config');const d=await body(req),version=safeText(d.version||config().publicKeyVersion,30);
      if(!/^\d+$/.test(version))throw fail('请先输入企业微信公钥版本号');
      const c={...config()};if(c.keys?.some(k=>k.version===version))throw fail('此版本密钥已存在，请使用新版本号',409);
      const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs1',format:'pem'}});
      c.keys=[...(c.keys||[]),{version,publicKey,privateEncrypted:encrypt(privateKey)}];c.publicKeyVersion=version;putConfig(c);await audit(account,'key.generate',version);reply(res,201,{version,publicKey});return true;
    }
    if(part==='test'&&method==='POST'){requireScope(account,'config');const result=await sdk('test');const s=state();s.lastTestAt=now();putState(s);await audit(account,'connection.test','archive');reply(res,200,result);return true;}
    if(part==='sync'&&method==='POST'){requireScope(account,'config');const result=await sync(true);await audit(account,'sync.manual','archive');reply(res,200,result);return true;}
    if(part==='local-pull'&&method==='POST'){
      requireScope(account,'config');requireScope(account,'export');
      const d=await body(req),cursor=String(d.cursor??'0');if(!/^\d{1,20}$/.test(cursor)||BigInt(cursor)>18446744073709551615n)throw fail('本机同步游标无效');
      const result=await sdk('chat',{seq:cursor,limit:100});if(Number(result.errcode||0)!==0)throw fail('GetChatData 返回 '+safeText(result.errcode),502);
      let next=BigInt(cursor);const items=[];
      for(const row of result.chatdata||[]){const seq=BigInt(row.seq);if(seq<BigInt(cursor))continue;const item={seq:String(seq),publickeyVer:String(row.publickey_ver||''),status:'failed'};const key=config().keys?.find(x=>x.version===item.publickeyVer);
        try{if(!key)throw Error('缺少公钥版本 '+item.publickeyVer);const randomKey=crypto.privateDecrypt({key:decrypt(key.privateEncrypted),padding:crypto.constants.RSA_PKCS1_PADDING},Buffer.from(row.encrypt_random_key,'base64')).toString('utf8');item.raw=await sdk('decrypt',{randomKey,encryptChatMsg:row.encrypt_chat_msg});item.status='ready';const files=new Set();function scan(value,depth=0){if(depth>5||!value||typeof value!=='object')return;for(const [name,v] of Object.entries(value)){if(name==='sdkfileid'&&typeof v==='string'&&v)files.add(v);else if(typeof v==='object')scan(v,depth+1);}}scan(item.raw);item.mediaFileIds=[...files];}
        catch(error){item.error=safeText(error.message,200);item.ciphertext={encrypt_random_key:row.encrypt_random_key,encrypt_chat_msg:row.encrypt_chat_msg};}
        items.push(item);if(seq>=next)next=seq+1n;
      }
      await audit(account,'local.pull',cursor+'→'+next);
      reply(res,200,{items,nextCursor:String(next),hasMore:(result.chatdata||[]).length===100});return true;
    }
    if(part==='local-media'&&method==='POST'){
      requireScope(account,'config');requireScope(account,'download');const d=await body(req),sdkfileid=safeText(d.sdkfileid,4096);if(!sdkfileid)throw fail('缺少附件标识');const result=await sdk('media',{sdkfileid}),buffer=Buffer.from(result.data,'base64');await audit(account,'local.media','download');const mime=buffer.subarray(0,3).toString('hex')==='ffd8ff'?'image/jpeg':buffer.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':buffer.subarray(4,8).toString()==='ftyp'?'video/mp4':'application/octet-stream';res.writeHead(200,{'content-type':mime,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(buffer);return true;
    }
    if(part==='members/sync'&&method==='POST'){requireScope(account,'config');const result=await syncMembers();await audit(account,'members.sync','archive');reply(res,200,result);return true;}
    if(part==='contacts/sync'&&method==='POST'){requireScope(account,'config');const result=await syncContacts();await audit(account,'contacts.sync','archive');reply(res,200,result);return true;}
    if(part==='retry'&&method==='POST'){requireScope(account,'config');let count=0;for(const m of rows('wecomArchiveMessages').filter(x=>x.status==='failed')){if((await ingest(m)).status==='ready')count++;}await audit(account,'sync.retry','archive');reply(res,200,{count});return true;}
    if(part==='permissions'&&method==='GET'){if(account?.role!=='superadmin')throw fail('仅超级管理员可分配会话存档权限',403);reply(res,200,rows('wecomArchivePermissions'));return true;}
    if(part==='permissions'&&method==='PUT'){
      if(account?.role!=='superadmin')throw fail('仅超级管理员可分配会话存档权限',403);const d=await body(req);if(!db.accounts?.some(a=>a.id===d.userId))throw fail('账号不存在',404);
      const entry={id:String(d.userId),userId:String(d.userId)};for(const scope of SCOPES)entry[scope]=d[scope]===true;
      entry.memberIds=Array.isArray(d.memberIds)?d.memberIds.map(x=>safeText(x,128)):[];
      entry.departmentIds=Array.isArray(d.departmentIds)?d.departmentIds.map(x=>safeText(x,128)):[];
      db.wecomArchivePermissions=rows('wecomArchivePermissions').filter(x=>x.userId!==entry.userId).concat(entry);await audit(account,'permissions.update',entry.userId);reply(res,200,entry);return true;
    }
    if(part==='members'&&method==='GET'){requireScope(account,'view');reply(res,200,rows('wecomArchiveMembers').filter(x=>memberAllowed(account,x.id)).map(x=>({id:x.id,userId:x.userId,name:x.nameEncrypted?decrypt(x.nameEncrypted):'',departmentIds:x.departmentIds||[],enabled:x.enabled})));return true;}
    if(part==='contacts'&&method==='GET'){requireScope(account,'view');const g=grants(account);reply(res,200,rows('wecomArchiveContacts').filter(x=>account.role==='superadmin'||!g.memberIds?.length&&!g.departmentIds?.length||x.memberIds?.some(id=>memberAllowed(account,id))).map(x=>({id:x.id,name:x.nameEncrypted?decrypt(x.nameEncrypted):'',memberIds:x.memberIds||[],tags:x.tagsEncrypted?JSON.parse(decrypt(x.tagsEncrypted)):[]})));return true;}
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
    if(part==='conversations'&&method==='GET'){requireScope(account,'view');const ids=new Set(filtered(account,new URL('/api/wecom-archive/messages',url)).map(x=>x.conversationId));reply(res,200,rows('wecomArchiveConversations').filter(x=>ids.has(x.id)).map(c=>{const contact=rows('wecomArchiveContacts').find(x=>x.id===c.customerId),member=rows('wecomArchiveMembers').find(x=>c.participants?.includes(x.id)&&x.nameEncrypted);return {id:c.id,roomId:c.roomId,kind:c.kind,name:contact?.nameEncrypted?decrypt(contact.nameEncrypted):member?.nameEncrypted?decrypt(member.nameEncrypted):'',participants:c.participants,lastMessageAt:c.lastMessageAt,lastSummary:c.lastSummaryEncrypted?decrypt(c.lastSummaryEncrypted):c.lastSummary||'',note:c.noteEncrypted?decrypt(c.noteEncrypted):'',flag:!!c.flag,favorite:!!c.favorite};}));await audit(account,'conversation.list','archive');return true;}
    if(part.startsWith('conversations/')&&method==='PATCH'){
      requireScope(account,'view');const id=decodeURIComponent(part.slice('conversations/'.length));
      const conv=rows('wecomArchiveConversations').find(x=>x.id===id),message=rows('wecomArchiveMessages').find(x=>x.conversationId===id&&x.status==='ready'&&within(account,x));
      if(!conv||!message)throw fail('会话不存在或无权编辑',404);
      const d=await body(req);if(d.note!==undefined)conv.noteEncrypted=encrypt(safeText(d.note,2000));if(d.flag!==undefined)conv.flag=!!d.flag;if(d.favorite!==undefined)conv.favorite=!!d.favorite;
      await audit(account,'conversation.annotate',id);reply(res,200,{ok:true});return true;
    }
    if(part==='messages'&&method==='GET'){requireScope(account,'view');const all=filtered(account,url),offset=Math.max(0,Number(url.searchParams.get('offset'))||0),limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit'))||50)),around=url.searchParams.get('around'),index=around?all.findIndex(x=>x.id===around):-1,start=index>=0?Math.max(0,index-Math.floor(limit/2)):Math.max(0,all.length-limit-offset);reply(res,200,{total:all.length,offset:start,items:all.slice(start,start+limit).map(safeMessage)});await audit(account,'message.list',url.searchParams.get('conversation')||'all');return true;}
    if(part.startsWith('media/')&&method==='GET'){
      requireScope(account,'download');const media=rows('wecomArchiveMedia').find(x=>x.id===part.slice(6));if(!media)throw fail('文件不存在',404);
      const message=rows('wecomArchiveMessages').find(x=>x.id===media.messageId);if(!message||!within(account,message))throw fail('无权访问此文件',403);
      let buffer;
      if(media.status==='ready')buffer=Buffer.from(decrypt(fs.readFileSync(path.join(mediaRoot(),media.id+'.enc'),'utf8')),'base64');
      else{const result=await sdk('media',{sdkfileid:decrypt(media.sdkfileidEncrypted)});buffer=Buffer.from(result.data,'base64');if(mediaCacheEnabled(message.type)){fs.mkdirSync(mediaRoot(),{recursive:true,mode:0o700});const target=path.join(mediaRoot(),media.id+'.enc'),temp=target+'.tmp-'+id();fs.writeFileSync(temp,encrypt(result.data),{mode:0o600,flag:'wx'});fs.renameSync(temp,target);media.sha256=crypto.createHash('sha256').update(buffer).digest('hex');media.size=buffer.length;media.status='ready';await save();}}
      if(media.sha256&&crypto.createHash('sha256').update(buffer).digest('hex')!==media.sha256)throw fail('媒体文件完整性校验失败',500);
      await audit(account,'media.download',media.id);
      const mime=buffer.subarray(0,3).toString('hex')==='ffd8ff'?'image/jpeg':buffer.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':buffer.subarray(0,4).toString()==='GIF8'?'image/gif':buffer.subarray(4,8).toString()==='ftyp'?'video/mp4':buffer.subarray(0,3).toString()==='ID3'?'audio/mpeg':'application/octet-stream';
      const inline=url.searchParams.get('view')==='1'&&mime!=='application/octet-stream';
      res.writeHead(200,{'content-type':mime,'content-disposition':`${inline?'inline':'attachment'}; filename="${media.id}.${mime.split('/')[1]||'bin'}"`,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(buffer);return true;
    }
    if(part==='stats'&&method==='GET'){
      requireScope(account,'stats');
      const messages=filtered(account,new URL('/api/wecom-archive/messages',url));
      const localDay=value=>new Date(Date.parse(value)+8*3600e3).toISOString().slice(0,10);
      const counts=Object.fromEntries(messages.filter(m=>m.sentAt).map(m=>[localDay(m.sentAt),0]));
      for(const m of messages)if(m.sentAt)counts[localDay(m.sentAt)]++;
      const days=Array.from({length:30},(_,i)=>{const day=localDay(new Date(Date.now()-(29-i)*864e5).toISOString());return {day,count:counts[day]||0};});
      const memberIds=new Set(rows('wecomArchiveMembers').filter(m=>memberAllowed(account,m.id)).map(m=>m.id));
      const byMember={};for(const m of messages)for(const userId of new Set([m.from,...(m.to||[])]))if(memberIds.has(userId))byMember[userId]=(byMember[userId]||0)+1;
      const messageIds=new Set(messages.map(m=>m.id));
      reply(res,200,{total:messages.length,today:days.at(-1).count,conversations:new Set(messages.filter(m=>!m.roomId).map(m=>m.conversationId)).size,groupConversations:new Set(messages.filter(m=>m.roomId).map(m=>m.conversationId)).size,members:memberIds.size,trend:days,types:Object.entries(messages.reduce((a,m)=>(a[m.type]=(a[m.type]||0)+1,a),{})).map(([type,count])=>({type,count})),byMember:Object.entries(byMember).map(([memberId,count])=>({memberId,count})),mediaBytes:rows('wecomArchiveMedia').filter(x=>messageIds.has(x.messageId)).reduce((n,x)=>n+(x.size||0),0),syncSuccess:rows('wecomArchiveSyncLogs').filter(x=>x.status==='success').length,syncFailed:rows('wecomArchiveSyncLogs').filter(x=>x.status==='failed').length});
      return true;
    }
    if(part==='logs'&&method==='GET'){requireScope(account,'config');reply(res,200,rows('wecomArchiveSyncLogs').slice(0,200));return true;}
    if(part==='audit'&&method==='GET'){requireScope(account,'audit');reply(res,200,rows('wecomArchiveAuditLogs').slice(0,200));return true;}
    if(part==='export'&&method==='GET'){
      requireScope(account,'export');if(!url.searchParams.get('conversation')&&url.searchParams.get('scope')!=='all')throw fail('导出须指定会话或明确选择全部已授权会话');const data=filtered(account,url),header=['生成时间','导出人员','会话','消息ID','序号','发送时间','发送人','消息类型','内容'];
      const generated=now(),columns=[...header,'SHA256','媒体ID'];const entries=data.map(m=>[generated,account.name,m.conversationId,m.msgId,m.seq,m.sentAt,m.from,m.type,rawOf(m)?.text?.content||summaryOf(m),crypto.createHash('sha256').update(m.rawEncrypted||m.encryptedPayload||'').digest('hex'),(m.mediaIds||[]).join(',')]);
      const format=url.searchParams.get('format')||'csv';if(!['csv','xlsx','pdf'].includes(format))throw fail('不支持的导出格式');
      let buffer,type;
      if(format==='csv'){
        const esc=x=>{let value=String(x??'');if(/^[=+@\-\t\r]/.test(value))value="'"+value;return '"'+value.replaceAll('"','""')+'"';};
        buffer=Buffer.from('\ufeff'+[columns,...entries].map(row=>row.map(esc).join(',')).join('\r\n'));type='text/csv; charset=utf-8';
      }else if(format==='xlsx'){
        const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook(),sheet=book.addWorksheet('会话存档');sheet.addRow(columns);entries.forEach(row=>sheet.addRow(row));sheet.getRow(1).font={bold:true};sheet.columns.forEach(column=>column.width=24);buffer=Buffer.from(await book.xlsx.writeBuffer());type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      }else{
        const fontCandidates=[process.env.OFFICEHUB_ARCHIVE_PDF_FONT,'/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf','/usr/share/fonts/truetype/arphic/ukai.ttf','C:\\Windows\\Fonts\\NotoSansSC-Regular.ttf'].filter(Boolean),font=fontCandidates.find(file=>fs.existsSync(file));if(!font)throw fail('PDF 导出需要中文 TTF 字体，请设置 OFFICEHUB_ARCHIVE_PDF_FONT',503);
        const PDFDocument=require('pdfkit'),doc=new PDFDocument({size:'A4',margin:42}),chunks=[];const finished=new Promise((resolve,reject)=>{doc.on('data',x=>chunks.push(x));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(chunks)));});doc.font(font).fontSize(17).text('企业微信会话存档导出');doc.moveDown().fontSize(9).text(`会话：${url.searchParams.get('conversation')}`);doc.text(`生成时间：${generated}  导出人员：${account.name}`);doc.moveDown();for(const entry of entries){doc.fontSize(9).text(`${entry[5]}  ${entry[6]}  ${entry[7]}  seq ${entry[4]}`);doc.fontSize(11).text(entry[8]||'[空内容]',{width:510});doc.fontSize(7).fillColor('#778399').text(`msgid ${entry[3]}  SHA256 ${entry[9]}  media ${entry[10]}`).fillColor('#000');doc.moveDown();}doc.end();buffer=await finished;type='application/pdf';
      }
      await audit(account,'message.export',(url.searchParams.get('conversation')||'all')+':'+format);res.writeHead(200,{'content-type':type,'content-disposition':`attachment; filename="wecom-archive.${format}"`,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(buffer);return true;
    }
    throw fail('会话存档接口不存在',404);
  }
  return {route,tick,callback,grants,allowed,ingest,sync,safeConfig};
}
module.exports={create};
