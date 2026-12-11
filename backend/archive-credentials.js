// Explicit database-backed purpose selection. No environment or cross-purpose fallback.
const crypto=require('node:crypto');
const fail=(message,statusCode=409)=>Object.assign(Error(message),{statusCode});
const fingerprint=secret=>crypto.createHash('sha256').update(String(secret)).digest('hex');
const purposeFor=(endpoint,field)=>/^(user|department)\//.test(endpoint||'')?'directory':/^externalcontact\//.test(endpoint||'')?'customer':/^msgaudit\//.test(endpoint||'')?'archive':['memberSecretEncrypted','selfAppSecretEncrypted','appSecretEncrypted'].includes(field)?'directory':field==='customerSecretEncrypted'?'customer':'archive';
function descriptor(c,purpose){
 if(purpose==='archive')return {purpose,kind:'archive',label:'会话存档专用凭证',field:'secretEncrypted',source:'archive_config'};
 const app={purpose,kind:'self_built_app',label:'OfficeHub自建应用凭证',field:'appSecretEncrypted',source:'app_config'};
 if(purpose==='directory')return app;
 const source=c.customerCredentialSource||(c.customerSecretEncrypted?'dedicated':'app');
 return source==='app'?{...app,kind:'customer_app',label:'已选择的自建应用客户联系凭证'}:{purpose,kind:'customer_app',label:'独立客户联系凭证',field:'customerSecretEncrypted',source:'customer_app_config'};
}
function create({config,workspace,decrypt,state,putState,save}){
 const tokens=new Map(),pending=new Map(),generations=new Map();
 const generation=purpose=>generations.get(JSON.stringify([workspace(),purpose]))||0;
 function select(purpose,{probe=false,savedConfig}={}){
  const c=savedConfig||config(),d=descriptor(c,purpose),meta={credentialType:d.kind,credentialSource:d.source,credentialField:d.field,purpose,corpId:c.corpId||''};
  if(!c.corpId||!c[d.field]){
   const legacy=d.field==='appSecretEncrypted'&&(c.memberSecretEncrypted||c.selfAppSecretEncrypted);
   const message=legacy?'当前工作空间仅保存了用途未核实的历史字段，请在自建应用 Secret 栏保存终端验证过的凭证':'数据库未配置企业 ID 或'+d.label;
   throw Object.assign(fail(message),meta,{category:'database_configuration'});
  }
  let secret;try{secret=decrypt(c[d.field]);}catch{throw Object.assign(fail(d.label+'无法用原数据密钥解密'),meta,{category:'database_configuration'});}
  if(typeof secret!=='string'||!secret.trim())throw Object.assign(fail(d.label+'为空'),meta,{category:'database_configuration'});
  const digest=fingerprint(secret),quarantine=state().credentialQuarantine?.[purpose];
  const markedAssistant=d.field==='customerSecretEncrypted'&&c.customerCredentialType==='contact_assistant';
  if(markedAssistant||!probe&&quarantine?.corpId===c.corpId&&quarantine.fingerprint===digest)throw Object.assign(fail('当前数据库凭证已被标记为通讯录同步助手或曾返回48009。请保存终端已验证的自建应用Secret，或使用“绕过旧Token缓存重新检测”验证当前字段'),meta,{errcode:48009,category:'wrong_credential_source',secretFingerprint:'sha256:'+digest,quarantined:true,location:'OfficeHub → 会话存档 → 接口配置 → 企业微信接口凭证诊断'});
  const key=JSON.stringify([workspace(),c.corpId,d.kind,purpose,digest]);
  return {...d,corpId:c.corpId,secret,fingerprint:digest,key,generation:generation(purpose),workspaceId:workspace()};
 }
 function assertCurrent(credential){
  let current;try{current=select(credential.purpose,{probe:true});}catch{}
  if(credential.workspaceId!==workspace()||credential.generation!==generation(credential.purpose)||current?.fingerprint!==credential.fingerprint||current?.corpId!==credential.corpId||current?.field!==credential.field)throw Object.assign(fail('数据库凭证配置已更新，旧请求结果已丢弃；请重新检测'),{category:'configuration_changed',credentialSource:credential.source});
 }
 function observation(item,status){return {status,loadedAt:item.loadedAt,expiresAt:new Date(item.expiresAt).toISOString(),httpStatus:item.httpStatus??null,wecomCode:0,outcome:'success',wecomMessage:item.wecomMessage,tokenFingerprint:item.tokenFingerprint};}
 async function token(credential,load,{fresh=false}={}){
  assertCurrent(credential);if(fresh){invalidate([credential.purpose]);credential.generation=generation(credential.purpose);}
  const cached=tokens.get(credential.key);if(cached&&Date.now()<cached.expiresAt){credential.tokenObservation=observation(cached,'cache_hit');return cached.value;}
  if(!fresh&&pending.has(credential.key)){const item=await pending.get(credential.key);assertCurrent(credential);credential.tokenObservation=observation(item,'shared_pending');return item.value;}
  credential.tokenObservation={status:fresh?'forced_refresh':cached?'expired_refresh':'network_load',loadedAt:null,expiresAt:null,httpStatus:null,wecomCode:null};
  const promise=(async()=>{const data=await load();assertCurrent(credential);if(!data.access_token||typeof data.access_token!=='string')throw fail('gettoken 未返回有效AccessToken',502);const loadedAt=new Date().toISOString(),item={value:data.access_token,loadedAt,httpStatus:data._httpStatus??null,wecomMessage:data._message||'',tokenFingerprint:'sha256:'+fingerprint(data.access_token).slice(0,20),expiresAt:Date.now()+Math.max(1,Number(data.expires_in||7200)-120)*1000};tokens.set(credential.key,item);if(tokens.size>100)tokens.delete(tokens.keys().next().value);return item;})();pending.set(credential.key,promise);
  try{const item=await promise;credential.tokenObservation=observation(item,fresh?'forced_refresh':'network_load');return item.value;}finally{if(pending.get(credential.key)===promise)pending.delete(credential.key);}
 }
 function invalidate(purposes=['archive','directory','customer']){
  const w=workspace();for(const purpose of purposes){const key=JSON.stringify([w,purpose]);generations.set(key,generation(purpose)+1);}
  for(const key of tokens.keys()){const parts=JSON.parse(key);if(parts[0]===w&&purposes.includes(parts[3]))tokens.delete(key);}
  for(const key of pending.keys()){const parts=JSON.parse(key);if(parts[0]===w&&purposes.includes(parts[3]))pending.delete(key);}
  return {purposes,refreshedAt:new Date().toISOString()};
 }
 function drop(credential){tokens.delete(credential.key);}
 async function record(credential,endpoint,error,metadata={}){
  try{assertCurrent(credential);}catch{return;}
  const s=state(),at=new Date().toISOString();s.credentialChecks||={};
  const check={fingerprint:credential.fingerprint,corpId:credential.corpId,credentialType:credential.kind,credentialSource:credential.source,credentialField:credential.field,endpoint:'/cgi-bin/'+endpoint,code:error?(error.errcode??null):0,status:error?'error':'success',category:error?.category||null,reason:error?.message||null,at,httpStatus:metadata.httpStatus??error?.httpStatus??null,token:credential.tokenObservation||null};s.credentialChecks[credential.purpose]=check;
  s.credentialRequestTraces=[{...check,requestId:metadata.requestId||crypto.randomUUID(),purpose:credential.purpose,cacheGeneration:credential.generation,durationMs:metadata.durationMs??null},...(s.credentialRequestTraces||[])].slice(0,160);
  if(Number(error?.errcode)===48009){s.credentialQuarantine||={};s.credentialQuarantine[credential.purpose]={corpId:credential.corpId,fingerprint:credential.fingerprint,field:credential.field,code:48009,at};drop(credential);}
  if(!error&&metadata.identityProof){
   s.credentialVerified||={};s.credentialVerified[credential.purpose]={corpId:credential.corpId,fingerprint:credential.fingerprint,endpoint:'/cgi-bin/'+endpoint,at};
   if(s.credentialQuarantine?.[credential.purpose]?.fingerprint===credential.fingerprint)delete s.credentialQuarantine[credential.purpose];

  }
  putState(s);if(error)await save();
 }
 function publicView(){return Object.fromEntries(['archive','directory','customer'].map(purpose=>{
  const d=descriptor(config(),purpose),last=state().credentialChecks?.[purpose];let selected,error;try{selected=select(purpose);}catch(e){error=e;try{selected=select(purpose,{probe:true});}catch{}}
  const verified=state().credentialVerified?.[purpose],cached=selected?tokens.get(selected.key):null;
  return [purpose,{...d,configured:!!config()[d.field],usable:!!selected&&!error,legacy:d.kind==='legacy_unverified',configurationError:error?{category:error.category,code:error.errcode??error.statusCode,message:error.message}:null,corpId:config().corpId||'',secretFingerprint:selected?'sha256:'+selected.fingerprint:null,verified:!!selected&&verified?.corpId===selected.corpId&&verified.fingerprint===selected.fingerprint,verifiedAt:selected&&verified?.fingerprint===selected.fingerprint?verified.at:null,cache:cached&&cached.expiresAt>Date.now()?observation(cached,'cache_available'):{status:'empty'},lastCheck:last&&last.fingerprint===selected?.fingerprint?{...last,fingerprint:undefined}:null}];
 }));}
 return {select,assertCurrent,publicView,token,invalidate,drop,record};
}
module.exports={create,descriptor,purposeFor,fingerprint};
