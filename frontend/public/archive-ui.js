// WeCom archive pages. All data comes from the authenticated server API.
const archiveLabels={overview:'会话总览',alerts:'未回复预警',customers:'客户会话',followup:'收藏与售后',internal:'内部会话',groups:'群聊会话',search:'全局搜索',members:'成员与客户同步',storage:'存储位置与占用',health:'同步健康总览',stats:'数据统计',logs:'同步日志',config:'同步与设置',permissions:'权限与审计'};
let archiveCache={access:null,config:null,conversation:null};
function archiveAccessIdentity(){let selected='';try{selected=localStorage.getItem('officehubWorkspaceId')||'';}catch{}return currentUser?JSON.stringify([currentUser.id||currentUser.email,selected||state.workspaceId||'default']):'';}
let archiveAccessKey='',archiveAccessRequest=null,archiveAccessRetryAt=0,archiveAccessGeneration=0;
function resetArchiveAccessIdentity(){const key=archiveAccessIdentity();if(key!==archiveAccessKey){archiveAccessKey=key;archiveAccessGeneration++;archiveClearPageViews();archiveConversationWrites.clear();archiveCache={access:null,config:null,conversation:null};archiveAccessRequest=null;archiveAccessRetryAt=0;window.setArchiveAccess?.(null);}return key;}
async function loadArchiveAccess(){
 const key=resetArchiveAccessIdentity(),generation=archiveAccessGeneration;if(!key)return;
 if(archiveAccessRequest)return archiveAccessRequest;
 const request=(async()=>{try{
  const access=await api('/wecom-archive/access');if(generation!==archiveAccessGeneration||key!==archiveAccessIdentity())return;
  if(archiveCache.access&&JSON.stringify(archiveCache.access)!==JSON.stringify(access)){archiveClearPageViews();archiveInvalidateReads();archiveConversationWrites.clear();}archiveCache.access=access;archiveAccessRetryAt=0;window.setArchiveAccess?.(access);
 }catch(error){if(generation!==archiveAccessGeneration||key!==archiveAccessIdentity())return;
  archiveAccessRetryAt=Date.now()+30000;
  if(error.statusCode===401||error.statusCode===403){archiveCache.access=null;window.setArchiveAccess?.(null,{resolved:true});}
  // A network/server failure does not revoke the last confirmed permission.
 }})();archiveAccessRequest=request;
 try{await request;}finally{if(archiveAccessRequest===request)archiveAccessRequest=null;}
}
const archiveRefresh=refresh;
refresh=async function(){await archiveRefresh();if(currentUser&&!currentPage.startsWith('archive-'))await loadArchiveAccess();};
const archiveAuthMe=setInterval(()=>{const key=resetArchiveAccessIdentity();if(key&&!archiveCache.access&&Date.now()>=archiveAccessRetryAt)loadArchiveAccess();},500);
// Begin permission discovery as soon as login resolves, alongside the other menus.
if(typeof updateAccount==='function'){const previousUpdateAccount=updateAccount;updateAccount=function(...args){const result=previousUpdateAccount.apply(this,args);if(currentUser)void loadArchiveAccess();return result;};}
// Poll data without replacing the mounted page, forms, media or reading position.
let archiveBackgroundRefresh=null;
async function refreshArchivePage(){
 const body=page.querySelector('#archive-body'),pageName=currentPage,identity=archiveAccessIdentity();
 if(!body||!body.isConnected)return;
 if(archiveBackgroundRefresh?.body===body)return archiveBackgroundRefresh.promise;
 const operation={body,promise:null};
 operation.promise=(async()=>{
  await loadArchiveAccess();
  if(currentPage!==pageName||!body.isConnected||identity!==archiveAccessIdentity())return;
  if(body.archiveIdentity!==identity||body.archiveAccess&&body.archiveAccess!==JSON.stringify(archiveCache.access)){await renderArchivePage(true);return;}
  try{await Promise.all([body.archiveRefresh?.(),archiveRefreshStorageSummary()]);const status=page.querySelector('#archive-status');if(status?.textContent==='后台更新失败，稍后重试')status.textContent=archiveCache.config?.status||'权限范围内';}
  catch(error){if(body.isConnected&&currentPage===pageName){const status=page.querySelector('#archive-status');if(status)status.textContent='后台更新失败，稍后重试';}}
 })();archiveBackgroundRefresh=operation;
 try{await operation.promise;}finally{if(archiveBackgroundRefresh===operation)archiveBackgroundRefresh=null;}
}
function archiveMergeRows(current,next){
 const known=new Map(current.map(x=>[x.id,x]));
 current.splice(0,current.length,...next.map(row=>{const old=known.get(row.id);return old?Object.assign(old,row):row;}));
}
// Bounded, short-lived reads scoped to both identity and current archive grants.
const archiveReads=new Map();let archiveReadKey='';
const archivePageViews=new Map(),archiveConversationWrites=new Map();
const archiveScopeKey=()=>archiveAccessIdentity()+JSON.stringify(archiveCache.access||{});
function archiveClearPageViews(){for(const entry of archivePageViews.values())for(const node of entry.nodes)archiveReleaseMedia(node);archivePageViews.clear();}
function archiveRememberPage(){
 if(typeof page==='undefined')return;const body=page.querySelector('#archive-body'),mounted=page.archiveMounted;
 if(!body?.archiveReady||!mounted||mounted.scope!==archiveScopeKey()||!['overview','customers','internal','groups','search','followup','stats','logs','members','storage','health'].includes(mounted.name))return;
 page.querySelectorAll('audio,video').forEach(media=>media.pause());
 const key=mounted.scope+':'+mounted.name;archivePageViews.delete(key);archivePageViews.set(key,{...mounted,nodes:[...page.childNodes],body,at:Date.now(),scroll:window.scrollY});
 while(archivePageViews.size>7){const oldest=archivePageViews.keys().next().value,entry=archivePageViews.get(oldest);for(const node of entry.nodes)archiveReleaseMedia(node);archivePageViews.delete(oldest);}
}
window.archiveRememberPage=archiveRememberPage;
function archiveInvalidateReads(){archiveReads.clear();}
function archivePatchReadConversation(id,changes,scope=archiveScopeKey()){
 for(const [key,entry]of archiveReads)if(key.startsWith(scope)&&entry.url?.startsWith('/wecom-archive/conversations')&&Array.isArray(entry.value))for(const row of entry.value)if(row.id===id)Object.assign(row,changes);
}
function archiveWriteState(record){return {...record.confirmed,...Object.fromEntries(record.desired)};}
function archiveNotifyWrite(record){
 if(record.scope!==archiveScopeKey())return;const state=archiveWriteState(record);archivePatchReadConversation(record.id,state,record.scope);
 const bodies=new Set();if(typeof page!=='undefined'){const body=page.querySelector('#archive-body');if(body)bodies.add(body);}for(const entry of archivePageViews.values())if(entry.scope===record.scope)bodies.add(entry.body);
 for(const body of bodies)body.archiveConversationChanged?.(record.id,state,{pending:record.running||record.desired.size>0,error:record.error||'',field:record.lastField});
}
function archiveOverlayWrites(rows,started){
 if(!Array.isArray(rows))return rows;const scope=archiveScopeKey();for(const row of rows){const record=archiveConversationWrites.get(scope+':'+row.id);if(record&&(record.running||record.desired.size||record.changedAt>=started))Object.assign(row,archiveWriteState(record));}return rows;
}
function archiveQueueConversation(conversation,patch){
 const scope=archiveScopeKey(),key=scope+':'+conversation.id;let record=archiveConversationWrites.get(key);
 if(!record){record={id:conversation.id,scope,identity:archiveAccessIdentity(),confirmed:{favorite:!!conversation.favorite,flag:!!conversation.flag,groupId:conversation.groupId||null},desired:new Map(),running:false,changedAt:0};archiveConversationWrites.set(key,record);}
 if(!record.running&&!record.desired.size)record.confirmed={favorite:!!conversation.favorite,flag:!!conversation.flag,groupId:conversation.groupId||null};
 for(const [field,value]of Object.entries(patch)){record.desired.set(field,value);record.lastField=field;}record.error='';record.changedAt=Date.now();Object.assign(conversation,patch);archiveNotifyWrite(record);
 if(record.running)return;record.running=true;
 void (async()=>{
  while(record.desired.size&&record.scope===archiveScopeKey()&&archiveConversationWrites.get(key)===record){
   const sent=Object.fromEntries(record.desired);
   try{
    const saved=await api('/wecom-archive/conversations/'+encodeURIComponent(record.id),{method:'PATCH',body:JSON.stringify(sent),signal:AbortSignal.timeout(20000)});
    if(record.scope!==archiveScopeKey()||archiveConversationWrites.get(key)!==record)return;
    Object.assign(record.confirmed,sent);for(const field of ['favorite','flag','groupId'])if(saved[field]!==undefined)record.confirmed[field]=saved[field];
    for(const [field,value]of Object.entries(sent))if(record.desired.get(field)===value)record.desired.delete(field);record.error='';
   }catch(error){
    if(record.scope!==archiveScopeKey()||archiveConversationWrites.get(key)!==record)return;
    for(const [field,value]of Object.entries(sent))if(record.desired.get(field)===value)record.desired.delete(field);record.error='保存失败，界面已恢复为上次确认状态：'+error.message;
   }
   record.changedAt=Date.now();archiveNotifyWrite(record);
  }
 })().finally(()=>{record.running=false;archiveNotifyWrite(record);while(archiveConversationWrites.size>80){const old=[...archiveConversationWrites].find(([,value])=>!value.running&&!value.desired.size);if(!old)break;archiveConversationWrites.delete(old[0]);}});
}
async function archiveRead(url,{force=false,ttl=8000,stale=false}={}){
 const scope=archiveScopeKey();if(scope!==archiveReadKey){archiveReadKey=scope;archiveReads.clear();}
 const key=scope+url,previous=archiveReads.get(key);
 if(stale&&previous?.value!==undefined&&Date.now()-previous.at<120000){if(!previous.pending&&Date.now()-previous.at>=ttl)void archiveRead(url,{force:true,ttl}).catch(()=>{});return previous.value;}
 if(previous?.pending)return previous.pending;if(!force&&previous&&Date.now()-previous.at<ttl)return previous.value;
 const entry={url,at:previous?.at||0,value:previous?.value,pending:null};entry.pending=(async()=>{try{const value=await api(url,{signal:AbortSignal.timeout(15000)});entry.value=value;entry.at=Date.now();entry.pending=null;return value;}catch(error){entry.pending=null;if(entry.value===undefined&&archiveReads.get(key)===entry)archiveReads.delete(key);if(error.name==='TimeoutError'||error.name==='AbortError')throw Error('读取超时，已保留当前内容，请重试');throw error;}})();archiveReads.set(key,entry);while(archiveReads.size>56)archiveReads.delete(archiveReads.keys().next().value);return entry.pending;
}
function archivePeek(url){return archiveReads.get(archiveScopeKey()+url)?.value;}
const archiveBaseApi=api;
api=async function(url,options={}){const started=Date.now();try{
 const value=await archiveBaseApi(url,options);
 if(url.startsWith('/wecom-archive/conversations')&&(!options.method||options.method==='GET'))archiveOverlayWrites(value,started);
 if(url.startsWith('/wecom-archive/')&&options.method&&options.method!=='GET'){
  if(options.method==='PATCH'&&url.startsWith('/wecom-archive/conversations/')){let patch={};try{patch=JSON.parse(options.body||'{}');}catch{}archivePatchReadConversation(decodeURIComponent(url.split('/').at(-1)),{...patch,...value});}
  else if(url.startsWith('/wecom-archive/conversation-groups')){for(const [key,entry]of archiveReads)if(entry.url==='/wecom-archive/conversation-groups')archiveReads.delete(key);}
  else if(url.startsWith('/wecom-archive/reply-alerts')){for(const [key,entry]of archiveReads)if(entry.url?.startsWith('/wecom-archive/reply-alerts')||entry.url?.startsWith('/wecom-archive/conversations'))archiveReads.delete(key);}
  else if(/\/(storage-summary|storage-usage|cleanup\/preview|retention\/preview|permissions\/preview|index-preview|index\/restore-preview|diagnostics|credentials\/test)$/.test(url)){for(const [key,entry]of archiveReads)if(entry.url?.startsWith('/wecom-archive/storage-')||entry.url==='/wecom-archive/config')archiveReads.delete(key);}
  else{archiveInvalidateReads();if(url.includes('/cleanup/apply')||url.includes('/permissions')||url.includes('/index-rebuild')||url.includes('/index/restore')||url==='/wecom-archive/config')archiveClearPageViews();}
 }
 return value;
}catch(error){if(error.statusCode===401||error.statusCode===403){archiveInvalidateReads();archiveClearPageViews();}throw error;}};
function archiveRecentRange(months,at=new Date()){
 const now=new Date(at.getTime()+8*3600e3),day=now.getUTCDate(),start=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-months,1)),last=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();start.setUTCDate(Math.min(day,last));return {from:start.toISOString().slice(0,10),to:now.toISOString().slice(0,10)};
}
function archiveCard(title,value,caption=''){return `<article class="archive-card"><small>${archiveDisplayHtml(title)}</small><strong>${archiveDisplayHtml(value)}</strong><span>${archiveDisplayHtml(caption)}</span></article>`;}
function archiveEmpty(message,title='暂无存档数据'){return `<div class="archive-empty"><span>▧</span><h3>${archiveDisplayHtml(title)}</h3><p>${archiveDisplayHtml(message)}</p></div>`;}
function archiveWorkspaceQuery(){return 'workspace='+encodeURIComponent(state.workspaceId||'default');}
function archiveMessageMarkup(m){
 const raw=m.payload||{},type=m.type||'unknown',details=raw[type]||{},download=archiveCache.access?.scopes?.download;
 const links=archiveCache.access?.textOnly?'':(m.mediaIds||[]).map(id=>{const url='/api/wecom-archive/media/'+encodeURIComponent(id)+'?'+archiveWorkspaceQuery(),attachment=m.attachments?.find(x=>x.id===id),kind=attachment?.mime?.startsWith('image/')?'image':attachment?.mime?.startsWith('video/')?'video':attachment?.mime?.startsWith('audio/')?'voice':type;return kind==='image'&&download?`<a href="${url}" target="_blank" rel="noopener"><img class="archive-image" loading="lazy" decoding="async" src="${url}&view=1" alt="${h(attachment?.filename||'会话图片')}"></a>`:kind==='video'&&download?`<video controls preload="none" src="${url}&view=1"></video>`:kind==='voice'&&download?`<div class="archive-voice"><button type="button" class="archive-play-voice" data-play-media="${h(url)}">▶ 播放语音</button><audio controls preload="none" hidden></audio><small role="status">点击播放后获取；${archiveCache.config?.mediaCache?.voice===false?'不保留服务器副本':'获取后在网站缓存'}</small><a href="${url}" download>下载原语音</a></div>`:download?`<a href="${url}" download>下载${h(attachment?.filename||kind+'附件')}</a>`:'<span>此消息包含附件；当前账号无下载权限</span>';}).join('');
 const title=details.title||details.filename||details.file_name||'';
 const href=typeof details.link_url==='string'&&/^https:\/\//i.test(details.link_url)?details.link_url:typeof details.url==='string'&&/^https:\/\//i.test(details.url)?details.url:null;
 const extra=href?`<a href="${h(href)}" target="_blank" rel="noopener noreferrer">${archiveDisplayHtml(title||'打开链接')}</a>`:title?`<span>${archiveDisplayHtml(title)}</span>`:'';
 const selected=page.querySelector('#archive-member')?.value||m.employee?.id||'',outgoing=selected?m.from===selected:m.sender?.kind==='employee';
 return `<article class="archive-bubble ${outgoing?'archive-bubble-outgoing':'archive-bubble-incoming'}" data-archive-message="${h(m.id)}"><small>${archiveAvatar(m.sender?.avatar,m.sender?.name)} ${archiveDisplayHtml(archiveSenderLabel(m))} · ${h(sentAtLabel(m.sentAt))}</small><p>${archiveDisplayHtml(raw.text?.content||m.summary||`[${type}]`)}</p>${extra}${links}${m.mediaDisabled&&['image','voice','video','file'].includes(type)?'<small>此类附件已关闭，可在「同步与设置」中调整</small>':''}<em>${m.source==='local'?'本地导入':'企业微信官方同步'} · ${archiveTypeLabel(type)}</em></article>`;
}

function archiveTypeLabel(type){return ({text:'文字',image:'图片',voice:'语音',video:'视频',file:'文件',link:'链接',revoke:'撤回通知',emotion:'表情',mixed:'混合消息'})[type]||h(type);}
function archiveReleaseMedia(root){root?.querySelectorAll('audio[data-object-url]').forEach(audio=>{audio.pause();URL.revokeObjectURL(audio.dataset.objectUrl);});}
document.addEventListener('click',async event=>{
 const button=event.target.closest?.('[data-play-media]');if(!button||button.disabled)return;
 const box=button.closest('.archive-voice'),audio=box.querySelector('audio'),status=box.querySelector('[role=status]');
 button.disabled=true;
 try{
  if(!audio.src){
   status.textContent='正在获取并准备语音…';
   const response=await fetch(button.dataset.playMedia+'&play=1',{credentials:'same-origin',signal:AbortSignal.timeout(120000)});
   if(!response.ok){const error=await response.json().catch(()=>({}));throw Error(error.error||'获取语音失败，请重试');}
   const blob=await response.blob();if(!box.isConnected)return;if(!blob.size)throw Error('语音文件为空');
   audio.dataset.objectUrl=URL.createObjectURL(blob);audio.src=audio.dataset.objectUrl;audio.hidden=false;
   audio.onerror=()=>{status.textContent='此语音暂时无法播放，请重试或下载原文件';URL.revokeObjectURL(audio.dataset.objectUrl);delete audio.dataset.objectUrl;audio.removeAttribute('src');};
  }
  document.querySelectorAll('.archive-voice audio').forEach(other=>{if(other!==audio)other.pause();});
  audio.muted=false;audio.volume=1;await audio.play();status.textContent='正在播放';button.textContent='▶ 再次播放';
 }catch(error){status.textContent=error.name==='NotAllowedError'?'语音已准备好，请点击播放器的播放键':error.message;}
 finally{button.disabled=false;}
});

function archiveSenderLabel(message){const sender=message.sender||{},name=sender.name||'';return name&&name!=='待识别员工'&&name!=='待识别发送者'?name:'姓名未识别 · '+(sender.id||message.from||'原始ID缺失');}
// Preserve original messages in storage and exports. In the UI, SVG payloads have a text label.
function archiveDisplayText(value){
 const text=String(value??'');
 if(!/(?:<|&lt;|&#0*60;)\s*svg\b|data:image\/svg\+xml/i.test(text))return text;
 return text.replace(/<svg\b[\s\S]*?(?:<\/svg\s*>|\/>(?=\s*$)|$)/gi,'[SVG 图形]')
   .replace(/(?:&lt;|&#0*60;)svg\b[\s\S]*?(?:(?:&lt;|&#0*60;)\/svg\s*(?:&gt;|&#0*62;)|$)/gi,'[SVG 图形]')
   .replace(/data:image\/svg\+xml[^\s"']*/gi,'[SVG 图形]');
}
const archiveDisplayHtml=value=>h(archiveDisplayText(value));
function archiveAvatar(url,name=''){
 let safe=false;
 try{
   const parsed=new URL(url);
   safe=parsed.protocol==='https:'&&!parsed.username&&!parsed.password&&!/[<>"\s]/.test(url)&&!/\bsvg(?:z|\+xml)?\b/i.test(decodeURIComponent(parsed.pathname+parsed.search));
 }catch{}
 const label=archiveDisplayText(name),initial=Array.from(label)[0]||'人';
 const fallback=/[\p{L}\p{N}]/u.test(initial)?initial:'人';
 return `<span class="archive-avatar" role="img" aria-label="${h(label||'默认头像')}"><span aria-hidden="true">${archiveDisplayHtml(fallback)}</span>${safe?`<img src="${h(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`:''}</span>`;
}
document.addEventListener('error',event=>{const image=event.target;if(image?.tagName==='IMG'&&image.parentElement?.classList.contains('archive-avatar'))image.remove();},true);

function sentAtLabel(value){if(value===null||value===undefined||value==='')return '尚无记录';try{const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'时间待确认';}catch{return '时间待确认';}}
let archiveRenderId=0;
async function archiveRefreshStorageSummary(force=false){
 const wrap=page.querySelector('#archive-storage-wrap');if(wrap&&!wrap.open&&!force&&!['archive-config','archive-storage'].includes(currentPage))return;
 const panel=page.querySelector('#archive-storage-summary'),generation=archiveRenderId,scope=archiveAccessIdentity()+JSON.stringify(archiveCache.access||{});
 if(!panel||!['view','stats','config'].some(key=>archiveCache.access?.scopes?.[key]))return;
 if(panel.archiveRequest)return panel.archiveRequest;
 const active=()=>panel.isConnected&&generation===archiveRenderId&&scope===archiveAccessIdentity()+JSON.stringify(archiveCache.access||{});
 const request=(async()=>{try{
  panel.querySelector('button')?.setAttribute('disabled','');
  const report=force?await api('/wecom-archive/storage-summary',{method:'POST',body:'{}',signal:AbortSignal.timeout(15000)}):await archiveRead('/wecom-archive/storage-summary',{ttl:30000});if(!active())return;
  const localSite=['localhost','127.0.0.1','[::1]'].includes(location.hostname),device=localSite?'本机电脑上运行的OfficeHub服务':'OfficeHub网站服务器',host=report.runtime?.hostname?'（'+report.runtime.hostname+'）':'',locations=report.locations||[];
  const official=locations.find(x=>x.id==='official'),imported=locations.find(x=>x.id==='imported');
  panel.innerHTML=`<div class="archive-storage-heading"><strong>当前存储：${h(device+host)}</strong><button type="button" class="secondary-button" data-storage-measure>更新占用并记录</button></div><p>${localSite?'当前通过本机地址访问，导入聊天和附件保存在运行OfficeHub的这台电脑磁盘。':'文件导入和附件保存在运行OfficeHub的服务器磁盘。'}${report.driver==='mysql'?'官方存档消息与身份资料保存在下方列出的MySQL数据库。':'官方存档消息与身份资料保存在网站运行设备的JSON数据库。'}</p>${report.capacity?.available?`<p>数据目录所在磁盘：可用 ${h(archiveBytes(report.capacity.availableBytes))} / 共 ${h(archiveBytes(report.capacity.totalBytes))} · 已使用 ${report.capacity.usedPercent}% · ${h(({normal:'正常',warning:'预警',critical:'严重'})[report.capacity.level])}</p>`:''}<div class="archive-storage-metrics"><span>聊天记录与资料大小<strong>${archiveDisplayHtml(archiveBytes(report.logicalBytes))}</strong><small>逻辑记录大小 · ${report.messageCount??0} 条消息</small></span><span>附件实际占用<strong>${archiveDisplayHtml(archiveBytes(report.attachmentDiskBytes))}</strong><small>${report.attachmentCount??0} 个附件索引</small></span><span>已测量的网站文件总量<strong>${archiveDisplayHtml(archiveBytes(report.physicalFilesBytes))}</strong><small>${report.physicalFilesBytes==null?'仅系统管理员可查看共享文件占用':report.physicalFilesIncomplete?'部分文件未测得，当前为已知文件合计':'含附件、数据库文件和索引备份；不含外部MySQL文件'}</small></span></div><p class="archive-storage-location">官方存档：${h(official?.storage||report.driver)} · ${h(official?.location||report.databaseLocation)}<br>文件导入的聊天：${h(imported?.storage||'网站运行设备上的SQLite数据库')} · ${h(imported?.location||'具体位置仅系统管理员可见')}</p><details><summary>查看保存路径和文件占用明细</summary><dl>${locations.map(x=>`<dt>${archiveDisplayHtml(x.label)}</dt><dd>${archiveDisplayHtml(x.storage)} · ${h(x.location)}</dd>`).join('')}${(report.disk||[]).map(x=>`<dt>${archiveDisplayHtml(x.label)} · ${h(archiveBytes(x.bytes))}</dt><dd>${archiveDisplayHtml(x.location)}</dd>`).join('')}</dl></details><p class="archive-storage-measured" role="status">已记录测量时间：${h(sentAtLabel(report.measuredAt))} · 独立测量记录与90天每日趋势可在“存储位置与占用”查看。逻辑大小与文件大小不能直接相加。</p><p class="archive-storage-copy">保存到电脑文件夹或浏览器下载的是另一份副本，不计入这里的服务器占用；网站不会自动统计电脑上已有的副本。</p>`;
  panel.querySelector('[data-storage-measure]').onclick=()=>archiveRefreshStorageSummary(true);
 }catch(error){if(active()){let feedback=panel.querySelector('[role=status]');if(!feedback){panel.innerHTML='<p role="status"></p><button type="button" class="secondary-button">重新读取存储位置与占用</button>';feedback=panel.querySelector('[role=status]');}feedback.textContent='存储位置与占用暂未读取成功：'+error.message;panel.querySelector('button').onclick=()=>archiveRefreshStorageSummary(true);}}
 finally{if(active())panel.querySelector('button')?.removeAttribute('disabled');}})();panel.archiveRequest=request;try{await request;}finally{panel.archiveRequest=null;}
}
function archiveSkeleton(name){return `<div class="archive-instant-shell" aria-label="${h(archiveLabels[name]||'会话存档')}"><div class="archive-shell-line wide"></div><div class="archive-shell-line"></div><div class="archive-shell-grid"><div></div><div></div><div class="archive-shell-content"><strong>${['customers','internal','groups','search','followup'].includes(name)?'选择会话，消息将在这里显示':'页面已打开'}</strong><span>正在后台读取实际数据，可继续切换页面。</span></div></div></div>`;}
async function renderArchivePage(force=false){
 const name=currentPage.replace('archive-',''),scope=archiveScopeKey();
 if(!force&&name==='config'&&page.querySelector('#archive-config-form'))return;
 if(page.archiveMounted?.name===name&&page.archiveMounted.scope===scope&&page.querySelector('#archive-body')?.archiveReady&&['overview','customers','internal','groups','search','followup','stats','logs','members','storage','health'].includes(name)){
  const open=archiveCache.openRequest;if(open?.identity===archiveAccessIdentity()){delete archiveCache.openRequest;page.querySelector('#archive-body').archiveOpenRequest?.(open);}else if(force)void refreshArchivePage();return;
 }
 archiveRememberPage();const renderId=++archiveRenderId,viewKey=scope+':'+name,cached=archivePageViews.get(viewKey);
 if(cached&&Date.now()-cached.at<120000){
  page.replaceChildren(...cached.nodes);page.archiveMounted={name,scope};mountWorkspaceTabs();const open=archiveCache.openRequest;if(open?.identity===archiveAccessIdentity()){delete archiveCache.openRequest;cached.body.archiveOpenRequest?.(open);}requestAnimationFrame(()=>window.scrollTo({top:cached.scroll||0}));void refreshArchivePage();return;
 }
 if(cached){for(const node of cached.nodes)archiveReleaseMedia(node);archivePageViews.delete(viewKey);}
 archiveReleaseMedia(page);window.scrollTo({top:0});const label=archiveLabels[name]||'会话存档',chatPage=['overview','customers','internal','groups','search','followup'].includes(name);
 page.archiveMounted={name,scope};
 page.innerHTML=`<section class="archive-head"><div><small>OFFICEHUB · CONVERSATION ARCHIVE</small><h1>${archiveDisplayHtml(label)}</h1><p>查看对话、管理同步，按需保存附件</p></div><div class="archive-actions">${chatPage?'<button type="button" class="primary-button" data-header-new-group>＋ 新建分组</button>':''}<button type="button" class="secondary-button" id="archive-refresh-now">后台刷新</button><span class="archive-status" id="archive-status">${h(archiveCache.config?.status||'页面已打开')}</span></div></section><details id="archive-storage-wrap" class="archive-storage-wrap"><summary>保存位置与容量 <span>展开查看设备、路径与占用</span></summary><section id="archive-storage-summary" class="archive-storage-summary"><p>展开后读取保存位置与占用。</p></section></details><section id="archive-body" class="archive-body">${archiveSkeleton(name)}</section>`;
 mountWorkspaceTabs();
 const body=page.querySelector('#archive-body'),status=page.querySelector('#archive-status');body.archiveIdentity=archiveAccessIdentity();page.querySelector('#archive-storage-wrap').ontoggle=event=>{if(event.currentTarget.open)void archiveRefreshStorageSummary();};page.querySelector('#archive-refresh-now').onclick=()=>{if(body.archiveReady)void refreshArchivePage();else void renderArchivePage(true);};
 const groupButton=page.querySelector('[data-header-new-group]');if(groupButton){groupButton.hidden=!archiveCache.access?.scopes?.config;groupButton.onclick=()=>{if(body.archiveNewGroup)return body.archiveNewGroup();const info={items:archivePeek('/wecom-archive/conversation-groups')?.items||[],canManage:true};const dialog=archiveManageConversationGroups(info,async()=>body.archiveRefresh?.());dialog?.querySelector('[data-new-group] input')?.focus();void archiveRead('/wecom-archive/conversation-groups',{stale:true}).then(fresh=>{info.items=fresh.items;dialog?.archiveRefresh?.();}).catch(()=>{});};}
 try{
  if(!archiveCache.access)await loadArchiveAccess();
  if(renderId!==archiveRenderId||currentPage!=='archive-'+name)return;
  if(name==='permissions'?!archiveCache.access?.isSuperadmin&&!archiveCache.access?.scopes?.audit:!archiveCache.access?.scopes?.[name==='config'||name==='logs'||name==='storage'?'config':name==='stats'||name==='overview'||name==='health'?'stats':'view'])throw Error('当前账号没有此页面权限');
  if(groupButton)groupButton.hidden=!archiveCache.access.scopes.config;
  body.archiveAccess=JSON.stringify(archiveCache.access);page.archiveMounted.scope=archiveScopeKey();
  if(name==='config'){archiveCache.config=await archiveRead('/wecom-archive/config',{ttl:15000,stale:!force});if(renderId!==archiveRenderId||!body.isConnected)return;status.textContent=archiveCache.config.status;}
  else if(archiveCache.access.scopes.config)void archiveRead('/wecom-archive/sync-status',{ttl:15000,stale:true}).then(config=>{if(body.isConnected&&renderId===archiveRenderId){archiveCache.config={...archiveCache.config,...config};status.textContent=config.lastError?'同步异常':config.status;}}).catch(()=>{});
  else status.textContent='权限范围内';
  if(!['view','stats','config'].some(key=>archiveCache.access.scopes[key]))page.querySelector('#archive-storage-wrap').remove();
  let operation;
  if(name==='config')operation=archiveConfig(body);
  else if(name==='permissions')operation=archivePermissions(body);
  else if(name==='logs')operation=archiveLogs(body);
  else if(name==='overview')operation=archiveOverview(body);
  else if(name==='stats')operation=archiveStats(body,name);
  else if(name==='members')operation=archiveMembers(body);
  else if(name==='storage')operation=archiveStorage(body);
  else if(name==='health')operation=archiveHealth(body);
  else if(name==='alerts')operation=archiveReplyAlertsPage(body);
  else operation=archiveChat(body,name);
  await operation;if(body.isConnected&&renderId===archiveRenderId){body.archiveReady=true;if(name==='config')void archiveReplySettings(body);if(name==='overview'&&archiveCache.access?.scopes?.view){const updateReply=archiveReplyOverview(body),previousRefresh=body.archiveRefresh;body.archiveRefresh=async()=>{await Promise.all([previousRefresh?.(),updateReply()]);};}void archiveRefreshReplyCounts();}
 }catch(error){if(renderId===archiveRenderId&&body.isConnected)body.innerHTML=archiveEmpty(error.message,'暂时无法读取数据');}
}
window.archiveWarmPage=function(target){
 if(!archiveCache.access?.scopes?.view||!['archive-overview','archive-customers','archive-internal','archive-groups','archive-search','archive-followup'].includes(target))return;
 for(const url of ['/wecom-archive/conversations','/wecom-archive/members','/wecom-archive/conversation-groups'])void archiveRead(url,{stale:true,ttl:15000}).catch(()=>{});
};
async function archiveSaveToComputer(conversation,includeMedia,feedback){
 const exportUrl='/api/wecom-archive/export?format=csv&'+(conversation?'conversation='+encodeURIComponent(conversation):'scope=all')+'&'+archiveWorkspaceQuery();
 if(!window.showDirectoryPicker){const link=document.createElement('a');link.href=exportUrl;link.download='wecom-archive.csv';link.click();feedback.textContent='浏览器未提供自选文件夹功能，已开始下载 CSV（不含附件）；请在浏览器下载设置中选择保存位置。要直接选文件夹并保存附件，请使用 HTTPS 下的新版 Chrome 或 Edge。';return;}
 const folder=await window.showDirectoryPicker({mode:'readwrite'});
 let saved=0,mediaSaved=0;
 const saveResponse=async(response,name)=>{if(!response.ok)throw Error('下载失败：'+response.status);const file=await folder.getFileHandle(name,{create:true}),writer=await file.createWritable();try{if(response.body)await response.body.pipeTo(writer);else{await writer.write(await response.blob());await writer.close();}}catch(error){await writer.abort().catch(()=>{});throw error;}saved++;};
 feedback.textContent='正在保存聊天记录到你选择的电脑文件夹…';
 await saveResponse(await fetch(exportUrl,{credentials:'same-origin'}),`officehub-会话存档-${new Date().toISOString().slice(0,10)}${conversation?'-'+conversation.slice(0,12).replace(/[^a-zA-Z0-9_-]/g,'_'):'-全部'}.csv`);
 if(includeMedia){const seen=new Set();for(let offset=0;;offset+=100){const q=new URLSearchParams({limit:'100',offset:String(offset)});if(conversation)q.set('conversation',conversation);const batch=await api('/wecom-archive/messages?'+q);for(const message of batch.items||[])for(const mediaId of message.mediaIds||[]){if(seen.has(mediaId))continue;seen.add(mediaId);const response=await fetch('/api/wecom-archive/media/'+encodeURIComponent(mediaId)+'?'+archiveWorkspaceQuery(),{credentials:'same-origin'});const kind=response.headers.get('content-type')||'',extension=kind.includes('jpeg')?'jpg':kind.includes('png')?'png':kind.includes('gif')?'gif':kind.includes('mp4')?'mp4':kind.includes('mpeg')?'mp3':'bin';await saveResponse(response,'officehub-附件-'+mediaId+'.'+extension);mediaSaved++;feedback.textContent=`已保存 CSV 与 ${mediaSaved} 个附件…`;}if(offset+100>=batch.total)break;}}
 feedback.textContent=`已保存到你选择的电脑文件夹：1 个 CSV${includeMedia?`、${mediaSaved} 个附件`:''}。网页关闭后不会继续自动写入。`;
}
async function archivePullToComputer(includeMedia,feedback){
 if(!window.showDirectoryPicker)throw Error('直接同步到电脑文件夹需要 HTTPS 或 localhost 下的新版 Chrome/Edge 浏览器');
 const folder=await window.showDirectoryPicker({mode:'readwrite'}),marker='officehub-wecom-local-state.json',workspaceId=state.workspaceId||'default',corpId=archiveCache.config?.corpId||'';
 if(!corpId)throw Error('请先配置企业微信企业 ID、存档 Secret 和公钥');
 let savedState={workspaceId,corpId,cursor:'0'},stateFile;
 try{stateFile=await folder.getFileHandle(marker);savedState=JSON.parse(await (await stateFile.getFile()).text());}catch(error){if(error.name!=='NotFoundError')throw error;}
 if(savedState.workspaceId!==workspaceId||savedState.corpId!==corpId)throw Error('此文件夹属于其他企业或工作空间，请换一个文件夹');
 const write=async(directory,name,content)=>{const handle=await directory.getFileHandle(name,{create:true}),stream=await handle.createWritable();try{await stream.write(content);await stream.close();}catch(error){await stream.abort().catch(()=>{});throw error;}};
 let count=0,attachments=0,hasMore=false;
 for(let pageNumber=0;pageNumber<100;pageNumber++){
  feedback.textContent=`正在从企业微信同步到电脑… 已保存 ${count} 条`;
  const result=await api('/wecom-archive/local-pull',{method:'POST',body:JSON.stringify({cursor:savedState.cursor})}),items=result.items||[];
  if(items.length){const name=`officehub-聊天-${items[0].seq}-${items.at(-1).seq}.jsonl`;await write(folder,name,items.map(item=>JSON.stringify(item)).join('\n')+'\n');
   if(includeMedia){const mediaFolder=await folder.getDirectoryHandle('officehub-附件',{create:true});for(const item of items)for(const [index,sdkfileid] of (item.mediaFileIds||[]).entries()){const response=await fetch('/api/wecom-archive/local-media?'+archiveWorkspaceQuery(),{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({sdkfileid})});if(!response.ok)throw Error('附件下载失败：'+response.status);const kind=response.headers.get('content-type')||'',extension=kind.includes('jpeg')?'jpg':kind.includes('png')?'png':kind.includes('mp4')?'mp4':'bin';await write(mediaFolder,`seq-${item.seq}-${index}.${extension}`,await response.blob());attachments++;}}}
  if(result.nextCursor!==savedState.cursor){savedState={...savedState,cursor:result.nextCursor,updatedAt:new Date().toISOString()};await write(folder,marker,JSON.stringify(savedState,null,2));count+=items.length;}
  hasMore=!!result.hasMore;if(!hasMore||!items.length)break;
 }
 feedback.textContent=`本次同步到电脑 ${count} 条消息${includeMedia?`、${attachments} 个附件`:''}。游标保存在所选文件夹${hasMore?'；还有后续消息，可再次点击继续':''}。网页关闭后不会自动同步。`;
}
function archiveSetupCleanup(body){
 const box=body.querySelector('.archive-cleanup'),mode=box.querySelector('#archive-cleanup-mode'),types=box.querySelector('#archive-cleanup-types'),allRow=box.querySelector('#archive-cleanup-all-row'),preview=box.querySelector('#archive-cleanup-preview'),apply=box.querySelector('#archive-cleanup-apply'),status=box.querySelector('#archive-cleanup-status');let approved=null;
 const input=()=>({mode:mode.value,types:[...types.querySelectorAll('input:checked')].map(x=>x.value),before:box.querySelector('#archive-cleanup-before').value,conversation:box.querySelector('#archive-cleanup-conversation').value.trim(),all:box.querySelector('#archive-cleanup-all').checked});
 const invalidate=()=>{approved=null;apply.disabled=true;status.textContent='';};
 mode.onchange=()=>{types.hidden=mode.value!=='media';allRow.hidden=mode.value!=='messages';invalidate();};
 box.querySelectorAll('input').forEach(x=>x.addEventListener('change',invalidate));
 preview.onclick=async()=>{preview.disabled=true;invalidate();try{const selection=input(),counts=await api('/wecom-archive/cleanup/preview',{method:'POST',body:JSON.stringify(selection)});status.textContent=selection.mode==='media'?`将清理 ${counts.affectedMessages} 条媒体消息中的附件信息、${counts.media} 个附件索引，其中 ${counts.cached} 个已有服务器文件。聊天文字保留。`:`将删除 ${counts.messages} 条聊天记录和 ${counts.media} 个附件。`;if(counts.messages||counts.affectedMessages||counts.media){approved={selection,counts};apply.disabled=false;}}catch(error){status.textContent=error.message;}finally{preview.disabled=false;}};
 apply.onclick=async()=>{if(!approved)return;const {selection,counts}=approved,description=selection.mode==='media'?`清理 ${counts.affectedMessages} 条媒体消息及 ${counts.media} 个附件`:`删除 ${counts.messages} 条消息及 ${counts.media} 个附件`;if(!window.confirm(`确认从服务器${description}？此操作无法撤销，电脑里的副本不会受影响。`))return;apply.disabled=true;try{const result=await api('/wecom-archive/cleanup/apply',{method:'POST',body:JSON.stringify({...selection,confirm:'DELETE',expectedMessages:counts.messages,expectedAffectedMessages:counts.affectedMessages,expectedMedia:counts.media})});status.textContent=`清理完成：${result.messages} 条消息、${result.affectedMessages} 条媒体消息、${result.media} 个附件。`;approved=null;}catch(error){status.textContent=error.message;approved=null;}};
}
function archiveLocalPanel(body){
 const c=archiveCache.config;
 const html='<section class="archive-panel archive-local-panel"><h2>文件导入与存储位置</h2><p>导入的聊天记录保存在运行 OfficeHub 后端服务的设备磁盘（SQLite 文件），附件保存在同一设备的加密文件目录。电脑运行就存到该电脑，宝塔部署就存到宝塔服务器。实际路径和占用见上方“当前存储”。</p><div class="archive-local-tools"><label>运行模式<select id="archive-storage-mode"><option value="local" '+(c.storageMode==='local'?'selected':'')+'>文件导入（保存在网站运行设备）</option><option value="wecom" '+(c.storageMode==='wecom'?'selected':'')+'>文件导入 + 企业微信官方自动同步</option></select></label><button type="button" class="secondary-button" id="archive-save-mode">保存模式</button></div><label>导入聊天记录 JSON / CSV<input type="file" id="archive-import-file" accept=".json,.csv,application/json,text/csv"></label><p>JSON 使用消息数组或 {messages:[…]}；CSV 可用列：会话、发送人、发送时间、内容、客户名称。重复消息自动跳过。图片、视频和文件可在导入后打开对应消息上传。</p><button type="button" class="primary-button" id="archive-import">导入到网站运行设备</button><p id="archive-import-status" role="status"></p></section><h2 class="archive-optional-title">企业微信官方同步（可选）</h2>';
 body.querySelector('#archive-config-form').insertAdjacentHTML('beforebegin',html);
 const status=body.querySelector('#archive-import-status');
 body.querySelector('#archive-save-mode').onclick=async()=>{try{archiveCache.config=await api('/wecom-archive/config',{method:'PUT',body:JSON.stringify({storageMode:body.querySelector('#archive-storage-mode').value})});page.querySelector('#archive-status').textContent=archiveCache.config.status;body.archiveScheduleState?.(archiveCache.config,true);body.querySelector('.archive-official').open=archiveCache.config.storageMode==='wecom';status.textContent=archiveCache.config.storageMode==='local'?'已切换到文件导入模式；聊天保存在网站运行设备，已有官方数据仍可查询。':'已启用官方同步模式；请在下方填写凭证并开启自动同步。';}catch(error){status.textContent=error.message;}};
 body.querySelector('#archive-import').onclick=async()=>{const file=body.querySelector('#archive-import-file').files?.[0];if(!file){status.textContent='请先选择 JSON 或 CSV 文件';return;}if(file.size>24_000_000){status.textContent='单个导入文件不能超过 24 MB，请分批导入';return;}const button=body.querySelector('#archive-import');button.disabled=true;status.textContent='正在导入并去重…';try{const format=file.name.toLowerCase().endsWith('.csv')?'csv':'json',result=await api('/wecom-archive/local/import',{method:'POST',body:JSON.stringify({format,content:await file.text()})});status.textContent='已导入 '+result.imported+' 条，跳过重复 '+result.duplicates+' 条，保存附件 '+result.attachments+' 个。'+(result.errors?.length?'部分行有误：'+result.errors.map(x=>'第'+x.row+'行 '+x.error).join('；'):'')+'可到会话页查看。';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
}
function archiveConfigAutosave(form,feedback,body){
 const secrets=new Set(['secret','appSecret','customerSecret','token','encodingAESKey']);
 const dirty=new Map(),formIdentity=archiveAccessIdentity();let timer=null,saving=false;
 const configured={secret:'secretConfigured',appSecret:'appSecretConfigured',customerSecret:'customerSecretConfigured',token:'tokenConfigured',encodingAESKey:'aesKeyConfigured'};
 const showSecretState=(key,saved)=>{const note=form.elements[key]?.parentElement.querySelector('.archive-secret-state');if(note)note.textContent=saved?'已安全保存在服务器，输入框留空是正常的':'尚未保存';};
 for(const key of secrets){const note=document.createElement('small');note.className='archive-secret-state';form.elements[key].parentElement.append(note);showSecretState(key,!!archiveCache.config[configured[key]]);}
 const valueOf=element=>element.type==='checkbox'?element.checked:element.value.trim();
 const queue=element=>{
  if(!element.name||(element.name.startsWith('cache-')||element.name.startsWith('allow-'))){
   if(element.name?.startsWith('allow-'))dirty.set('mediaEnabled',Object.fromEntries(['image','voice','video','file'].map(key=>[key,form.elements['allow-'+key].checked])));
   if(element.name?.startsWith('cache-'))dirty.set('mediaCache',Object.fromEntries(['image','voice','video','file'].map(key=>[key,form.elements['cache-'+key].checked])));
  }else {dirty.set(element.name,valueOf(element));if(secrets.has(element.name)&&element.value)showSecretState(element.name,false);}
  feedback.textContent='有未保存的修改…';clearTimeout(timer);timer=setTimeout(flush,secrets.has(element.name)?1800:1000);
 };
 const flush=async()=>{
  clearTimeout(timer);if(!form.isConnected||formIdentity!==archiveAccessIdentity()){dirty.clear();return;}if(saving||!dirty.size)return;
  saving=true;
  try{
   while(dirty.size){
    const entries=[...dirty.entries()],payload=Object.fromEntries(entries);
    for(const key of ['intervalSeconds','retentionDays'])if(key in payload){const n=Number(payload[key]);if(!Number.isInteger(n)||n<(key==='intervalSeconds'?30:1)||n>(key==='intervalSeconds'?3600:3650)){feedback.textContent=key==='intervalSeconds'?'同步间隔须为 30–3600 秒，修正后会自动保存':'保留期限须为 1–3650 天，修正后会自动保存';return;}}
    feedback.textContent='正在自动保存…';
    let saved;
    try{saved=await api('/wecom-archive/config',{method:'PUT',body:JSON.stringify(payload)});}catch(error){feedback.textContent='自动保存失败：'+error.message+'。请修改后重试，或点击“保存配置”。';return;}
    archiveCache.config=saved;
    if('textOnly' in payload&&archiveCache.access)archiveCache.access.textOnly=saved.textOnly;
    for(const [key,value] of entries){if(dirty.get(key)===value){dirty.delete(key);if(secrets.has(key)&&value){form.elements[key].value='';form.elements[key].placeholder='已保存；留空保持原值';showSecretState(key,!!saved[configured[key]]);}}}
    body.archiveScheduleState?.(saved,'archiveEnabled' in payload);
    const status=page.querySelector('#archive-status');if(status)status.textContent=saved.status;
    feedback.textContent='已自动保存到服务器';
   }
  }finally{saving=false;}
 };
 form.addEventListener('input',event=>{const element=event.target;if(element.matches('input[name],select[name]')&&element.type!=='checkbox')queue(element);});
 form.addEventListener('change',event=>{const element=event.target;if(element.matches('input[name],select[name]'))queue(element);});
 form.addEventListener('focusout',event=>{if(event.target.matches('input[name]'))flush();});
 form.onsubmit=event=>{event.preventDefault();for(const element of form.querySelectorAll('input[name],select[name]')){if((element.name.startsWith('cache-')||element.name.startsWith('allow-')))continue;if(secrets.has(element.name)&&!element.value)continue;dirty.set(element.name,valueOf(element));}dirty.set('mediaCache',Object.fromEntries(['image','voice','video','file'].map(key=>[key,form.elements['cache-'+key].checked])));dirty.set('mediaEnabled',Object.fromEntries(['image','voice','video','file'].map(key=>[key,form.elements['allow-'+key].checked])));flush();};
 form.archiveFlush=flush;form.archiveHasPending=()=>dirty.size>0;
 feedback.textContent='填写后自动保存到服务器；密钥仅在服务端加密保存。';
}
function archiveIntervalLabel(seconds){return seconds%60===0?seconds/60+' 分钟':seconds+' 秒';}
function archiveMessageSchedule(body){
 const box=document.createElement('form');box.className='archive-panel archive-message-schedule';box.id='archive-message-schedule';
 const presets=[30,60,300,600,900,1800,3600];
 box.innerHTML=`<div class="archive-section-heading"><div><span class="archive-eyebrow">消息同步</span><h2>多久获取一次新消息</h2></div><span class="archive-setting-badge">当前工作空间</span></div><p data-effective></p><label class="archive-checkbox"><input type="checkbox" name="enabled"> 定时从企业微信拉取新聊天消息</label><div class="archive-schedule-fields"><label>拉取间隔<select name="preset">${presets.map(n=>`<option value="${n}">每 ${archiveIntervalLabel(n)}</option>`).join('')}<option value="custom">自定义秒数</option></select></label><label data-custom>每隔多少秒<input type="number" name="seconds" min="30" max="3600" step="1" required></label><button type="submit" class="primary-button">保存拉取设置</button></div><p>可设 30–3600 秒。服务器按间隔检查新消息，企业微信回调或手动拉取也可能提前触发。员工和客户资料的每日更新单独设置。</p><p role="status"></p>`;
 body.prepend(box);
 const {enabled,preset,seconds}=box.elements,feedback=box.querySelector('[role=status]'),effective=box.querySelector('[data-effective]');
 function toggle(){seconds.disabled=preset.value!=='custom';box.querySelector('[data-custom]').hidden=seconds.disabled;}
 function reflect(c,reset=false){
  effective.textContent=(c.storageMode!=='wecom'?'文件导入模式，官方消息不会自动同步':c.archiveEnabled===false?'新增存档已暂停':c.autoSync?'自动同步已开启':'自动同步已关闭')+' · 已保存频率：每 '+archiveIntervalLabel(c.intervalSeconds||60)+' · 上次成功：'+(c.lastSyncAt?sentAtLabel(c.lastSyncAt)+'（北京时间）':'尚无记录')+(c.autoSync&&c.nextSyncAt?' · 下次计划：'+sentAtLabel(c.nextSyncAt):'')+(c.failedMessages?' · '+c.failedMessages+' 条消息待解密，系统会重试':'')+(c.lastError?' · 最近失败：'+c.lastError:'');
  if(reset){enabled.checked=c.autoSync;seconds.value=c.intervalSeconds||60;preset.value=presets.includes(c.intervalSeconds||60)?String(c.intervalSeconds||60):'custom';toggle();}
 }
 body.archiveScheduleState=reflect;reflect(archiveCache.config,true);preset.onchange=toggle;box.addEventListener('change',()=>{feedback.textContent='尚未保存，点击「保存拉取设置」后生效';});
 box.onsubmit=async e=>{
  e.preventDefault();const submit=box.querySelector('button');if(submit.disabled)return;
  const intervalSeconds=Number(preset.value==='custom'?seconds.value:preset.value);
  if(!Number.isInteger(intervalSeconds)||intervalSeconds<30||intervalSeconds>3600){feedback.textContent='请输入 30 至 3600 的整数秒数';return;}
  const payload={autoSync:enabled.checked,intervalSeconds};submit.disabled=true;enabled.disabled=true;preset.disabled=true;seconds.disabled=true;
  try{const saved=await api('/wecom-archive/config',{method:'PUT',body:JSON.stringify(payload)});if(!body.isConnected)return;archiveCache.config=saved;reflect(saved,true);feedback.textContent='拉取设置已保存到当前工作空间。';const status=page.querySelector('#archive-status');if(status)status.textContent=saved.status;}
  catch(error){feedback.textContent='保存失败：'+error.message;}
  finally{submit.disabled=false;enabled.disabled=false;preset.disabled=false;toggle();}
 };
}
function archiveConversationSettings(body){
 const c=archiveCache.config,box=document.createElement('form');box.className='archive-panel archive-conversation-settings';box.id='archive-conversation-settings';
 box.innerHTML='<div class="archive-section-heading"><div><span class="archive-eyebrow">同步范围</span><h2>选择要保存的对话</h2></div><div class="archive-actions"><button type="button" class="secondary-button" data-scope-all>全选</button><button type="button" class="secondary-button" data-scope-none>全部暂停</button></div></div><p>可以单选、多选，也可以分别暂停。已有对话仍可查看；关闭某类新消息同步，也会暂停该类资料的每日自动更新。</p><div class="archive-conversation-options">'+[['customer','客户对话','员工与客户的单聊'],['internal','内部会话','员工之间的单聊'],['group','群聊会话','内部群和客户群']].map(([kind,label,hint])=>'<article><strong>'+label+'</strong><span>'+hint+'</span><label class="archive-checkbox"><input type="checkbox" name="sync-'+kind+'" '+(c.conversationSync?.[kind]!==false?'checked':'')+'> 同步新消息</label><label class="archive-checkbox"><input type="checkbox" name="daily-'+kind+'" '+(c.dailyConversationSync?.[kind]!==false?'checked':'')+'> 每日更新相关资料</label><small data-scope-state="'+kind+'"></small></article>').join('')+'</div><div class="archive-actions"><button type="submit" class="primary-button">保存会话同步范围</button></div><p role="status">此处控制官方消息存档，文件导入不受影响。每日更新只处理成员、客户和群资料，不会批量下载附件原文件。</p><details><summary>暂停与恢复后会怎样？</summary><p>暂停期间，这类新对话不写入存档，也不下载附件；已有记录和缓存不会删除。企业微信共用一个拉取接口，仍需读取消息头并解密以判断类型。恢复后可点击「补查可获取的历史消息」，暂停期间的记录能否补齐取决于官方接口可获取范围。</p><p>客户和内部对话共用员工姓名及部门资料，仍启用的模块可能继续更新这些共享资料。</p></details>';
 const status=box.querySelector('[role=status]');let scopeDirty=false;
 function reflect(){for(const kind of ['customer','internal','group']){const active=box.elements['sync-'+kind].checked;box.elements['daily-'+kind].disabled=!active;if(!active)box.elements['daily-'+kind].checked=false;box.querySelector('[data-scope-state="'+kind+'"]').textContent=active?(scopeDirty?'将保存新消息':'已保存 · 允许新消息'):(scopeDirty?'已选择暂停，保存后生效':'已保存 · 暂停新消息');}}
 box.onchange=()=>{scopeDirty=true;reflect();status.textContent='尚未保存，点击「保存会话同步范围」后生效';};
 box.querySelector('[data-scope-all]').onclick=()=>{for(const kind of ['customer','internal','group']){box.elements['sync-'+kind].checked=true;box.elements['daily-'+kind].checked=true;}box.onchange();};
 box.querySelector('[data-scope-none]').onclick=()=>{for(const kind of ['customer','internal','group'])box.elements['sync-'+kind].checked=false;box.onchange();};
 box.onsubmit=async event=>{event.preventDefault();const button=box.querySelector('[type=submit]');button.disabled=true;const conversationSync=Object.fromEntries(['customer','internal','group'].map(kind=>[kind,box.elements['sync-'+kind].checked])),dailyConversationSync=Object.fromEntries(['customer','internal','group'].map(kind=>[kind,box.elements['daily-'+kind].checked]));try{const saved=await api('/wecom-archive/config',{method:'PUT',body:JSON.stringify({conversationSync,dailyConversationSync})});archiveCache.config=saved;status.textContent='已保存。'+[['customer','客户对话'],['internal','内部会话'],['group','群聊会话']].map(([kind,label])=>label+'：'+(saved.conversationSync[kind]?'已允许':'已暂停')).join('；');for(const kind of ['customer','internal','group'])box.querySelector('[data-scope-state="'+kind+'"]').textContent=saved.conversationSync[kind]?'已保存 · 同步新消息':'已保存 · 暂停新消息';}catch(error){status.textContent='保存失败：'+error.message;}finally{button.disabled=false;}};
 reflect();body.querySelector('#archive-message-schedule').after(box);
}
function archiveConfig(body){const c=archiveCache.config;
 body.innerHTML=`<div class="archive-grid">${archiveCard('连接状态',c.status,c.secretConfigured?'Secret 已保存':'请先填写凭证')}${archiveCard('同步游标',c.cursor||'0',c.lastSyncAt?'最后同步 '+c.lastSyncAt:'尚未同步')}${archiveCard('官方 SDK',c.sdk?.deferred?'按需检测':c.sdk?.loaded?'可加载':c.sdk?.installed?'依赖异常':'未安装',c.sdk?.deferred?'点击“测试 SDK”确认，进入页面不等待检测':c.sdk?.error||c.sdk?.arch||'SDK 文件需安装在服务器')}</div>
 <form id="archive-config-form" class="archive-panel archive-form"><h2>企业微信会话存档接口</h2><p>在企业微信管理后台开通会话内容存档，并配置出口 IP、成员范围和公钥。凭证仅在服务器加密保存。管理员应先完成员工告知，并按官方同意状态和最小权限管理存档；请设置符合业务需要的保留期限。</p><div class="archive-fields"><label>企业名称<input name="corpName" value="${h(c.corpName)}" maxlength="100"></label><label>企业 ID<input name="corpId" value="${h(c.corpId)}" maxlength="100" placeholder="ww…"></label><label>服务器公网出口 IP<input name="egressIp" value="${h(c.egressIp||'')}" placeholder="填写服务器实际出口 IP"></label><label>会话存档 Secret<input type="password" name="secret" autocomplete="new-password" placeholder="${c.secretConfigured?'已保存；留空保持原值':'填写专用 Secret'}"></label><label>公钥版本号<input name="publicKeyVersion" value="${h(c.publicKeyVersion)}" placeholder="例如 1"></label><label>回调 Token<input type="password" name="token" autocomplete="new-password" placeholder="${c.tokenConfigured?'已保存；留空保持原值':'在企业微信管理后台设置'}"></label><label>EncodingAESKey<input type="password" name="encodingAESKey" autocomplete="new-password" placeholder="${c.aesKeyConfigured?'已保存；留空保持原值':'43 位密钥'}"></label><label>保留期限（天）<input name="retentionDays" type="number" min="1" max="3650" value="${c.retentionDays}"></label></div><div class="archive-actions"><button class="primary-button" type="submit">保存配置</button><button type="button" class="secondary-button" data-archive-action="key">生成 RSA 密钥</button><button type="button" class="secondary-button" data-archive-action="test">测试 SDK</button><button type="button" class="secondary-button" data-archive-action="sync">立即同步</button><button type="button" class="secondary-button" data-archive-action="retry">重试失败消息</button></div><p class="archive-feedback" role="status"></p></form>
 <div class="archive-panel"><h2>企业微信后台需要填写</h2><p>复制公钥到会话存档配置；公钥版本号必须与后台一致。回调地址需以公网 HTTPS 可达，事件回调验证通过后仍会保留定时拉取。</p><label>接收事件服务器 URL<input readonly value="${h(c.callbackUrl)}" id="archive-callback"></label>${c.publicKeys.map(k=>`<div class="archive-key"><b>公钥版本 ${h(k.version)}</b><textarea readonly rows="4">${archiveDisplayHtml(k.publicKey)}</textarea><button class="secondary-button" type="button" data-copy-key="${h(k.version)}">复制公钥</button></div>`).join('')}</div>`;
 archiveLocalPanel(body);
 if(c.storageMode==='local'){const cards=body.querySelectorAll('.archive-card');cards[0]?.querySelector('span')&&(cards[0].querySelector('span').textContent='可直接导入 JSON / CSV');cards[2]?.querySelector('strong')&&(cards[2].querySelector('strong').textContent='可选');cards[2]?.querySelector('span')&&(cards[2].querySelector('span').textContent='启用官方同步时再安装 SDK');}
 body.querySelector('.archive-fields').insertAdjacentHTML('beforeend',`<label>OfficeHub 自建应用 Secret<input type="password" name="appSecret" autocomplete="new-password" placeholder="${c.appSecretConfigured?'已保存；留空保持原值':'用于读取员工姓名、别名、部门及头像'}"></label><label>独立客户联系应用 Secret（选择独立凭证时使用）<input type="password" name="customerSecret" autocomplete="new-password" placeholder="${c.customerSecretConfigured?'已保存；留空保持原值':'用于读取客户名称与标签'}"></label>`);
 body.querySelector('.archive-actions').insertAdjacentHTML('beforebegin',`<div class="archive-storage-settings"><h3>服务器存档与附件缓存</h3><label class="archive-checkbox"><input type="checkbox" name="archiveEnabled" ${c.archiveEnabled?'checked':''}> 允许服务器新增保存聊天记录</label><p>关闭后停止服务器自动与手动同步；仍可点击下方按钮直接同步到电脑。已有服务器记录和密钥不会自动删除。</p><h4>查看或下载附件时，是否在服务器保留加密副本</h4><div class="archive-checks">${[['image','图片'],['voice','语音'],['video','视频'],['file','文件及其他附件']].map(([key,label])=>`<label><input type="checkbox" name="cache-${key}" ${c.mediaCache[key]?'checked':''}> ${label}</label>`).join('')}</div><p>取消勾选只影响之后首次下载的附件；以前已缓存的文件不会自动删除。未缓存的附件每次查看都需要从企业微信重新获取。</p></div>`);
 body.querySelector('.archive-fields').insertAdjacentHTML('beforeend',`<label>客户联系凭证来源<select name="customerCredentialSource"><option value="app" ${c.customerCredentialSource==='app'?'selected':''}>OfficeHub 自建应用（须已获客户联系授权）</option><option value="dedicated" ${c.customerCredentialSource==='dedicated'?'selected':''}>独立客户联系应用凭证</option></select></label><p>员工详情始终使用上方自建应用凭证，不使用通讯录同步助手Secret。客户联系按所选来源获取独立Token；失败时不切换到其他凭证。</p>`);
 body.querySelector('.archive-storage-settings').insertAdjacentHTML('afterbegin',`<label class="archive-checkbox"><input type="checkbox" name="textOnly" ${c.textOnly?'checked':''}> 仅查看文字（隐藏并禁止读取图片、语音、视频和文件）</label><p>开启后不再提供附件预览、下载或同步到电脑的附件选项；新同步的媒体消息只保留类型与时间等基础信息。已有附件不会自动删除，可在下方批量清理。</p>`);
 body.querySelector('.archive-storage-settings h3').textContent='企业微信官方同步与附件缓存';
 body.querySelector('.archive-storage-settings input[name="archiveEnabled"]').parentElement.lastChild.textContent=' 允许企业微信官方同步保存新消息';
 body.querySelector('.archive-storage-settings > p:nth-of-type(2)').textContent='关闭后只暂停企业微信官方同步，不影响本地 JSON/CSV 导入。已有记录和密钥不会自动删除。';
 body.querySelector('.archive-fields').insertAdjacentHTML('afterbegin',`<label>存档版本<select name="archiveVersion">${[['all','全部版本（推荐）'],['1','办公版'],['2','服务版'],['3','企业版']].map(([v,n])=>`<option value="${v}" ${String(c.archiveVersion||'all')===v?'selected':''}>${n}</option>`).join('')}</select></label>`);
 const form=body.querySelector('form'),feedback=body.querySelector('.archive-feedback');const mediaSettings=body.querySelector('.archive-storage-settings');const updateMediaControls=()=>{const hidden=form.elements.textOnly.checked;mediaSettings.querySelector('h4').hidden=hidden;mediaSettings.querySelector('.archive-checks').hidden=hidden;body.querySelector('.archive-attachment-options')?.toggleAttribute('hidden',hidden);mediaSettings.lastElementChild.hidden=hidden;body.querySelector('#archive-local-media')?.closest('label')?.toggleAttribute('hidden',hidden);};
 form.elements.textOnly.addEventListener('change',updateMediaControls);
 body.querySelector('.archive-actions').insertAdjacentHTML('beforeend','<button type="button" class="secondary-button" data-archive-action="contacts/sync">同步客户资料</button>');
 body.querySelector('#archive-config-form').insertAdjacentHTML('afterend','<div class="archive-panel"><h2>保存到我的电脑</h2><p>「同步新消息到电脑」直接从企业微信读取并写入你选的文件夹；即使关闭服务器新增存档也可以使用。电脑关机或网页关闭后不会自动同步。已在服务器保存的记录可另行导出为 CSV。</p><label class="archive-checkbox"><input id="archive-local-media" type="checkbox"> 同时下载图片、语音、视频及文件（可能耗时较长）</label><div class="archive-actions"><button type="button" class="primary-button" id="archive-pull-local">选择文件夹并同步新消息</button><button type="button" class="secondary-button" id="archive-save-all-local">导出服务器已有记录</button></div><p id="archive-local-feedback" role="status"></p></div>');
 {const title=body.querySelector('.archive-optional-title'),official=document.createElement('details'),summary=document.createElement('summary'),officialForm=body.querySelector('#archive-config-form'),computer=officialForm.nextElementSibling,backendInfo=computer.nextElementSibling;official.className='archive-official';official.open=c.storageMode==='wecom';summary.textContent='企业微信官方同步（可选）· 配置 SDK、凭证与电脑同步';title.replaceWith(official);official.append(summary,officialForm,computer,backendInfo);}
 updateMediaControls();
 if(archiveCache.access?.isSuperadmin){body.insertAdjacentHTML('beforeend',`<section class="archive-panel archive-cleanup"><h2>手动清理服务器存档</h2><p>先预览数量，再确认删除。清理服务器数据不会删除电脑文件夹中的副本，也不会重置企业微信同步游标。</p><label>清理内容<select id="archive-cleanup-mode"><option value="media">批量删除附件内容</option><option value="messages">删除聊天记录及其附件</option></select></label><div class="archive-checks" id="archive-cleanup-types">${[['image','图片'],['voice','语音'],['video','视频'],['file','文件及其他附件']].map(([key,label])=>`<label><input type="checkbox" value="${key}"> ${label}</label>`).join('')}</div><label>截止日期（可留空）<input id="archive-cleanup-before" type="date"></label><label>会话 ID（可留空）<input id="archive-cleanup-conversation" placeholder="仅清理指定会话"></label><label class="archive-checkbox" id="archive-cleanup-all-row" hidden><input id="archive-cleanup-all" type="checkbox"> 删除全部聊天记录</label><div class="archive-actions"><button type="button" class="secondary-button" id="archive-cleanup-preview">预览数量</button><button type="button" class="archive-danger" id="archive-cleanup-apply" disabled>确认删除</button></div><p id="archive-cleanup-status" role="status"></p></section>`);archiveSetupCleanup(body);}
 form.elements.retentionDays?.closest('label')?.remove();
 archiveConfigAutosave(form,feedback,body);
 void archiveRetentionPanel(body);
 body.querySelector('.archive-actions').insertAdjacentHTML('beforeend','<button type="button" class="secondary-button" id="archive-diagnostics">重新检测全部接口</button>');
 const refreshCredentials=document.createElement('button');refreshCredentials.type='button';refreshCredentials.className='secondary-button';refreshCredentials.id='archive-refresh-credentials';refreshCredentials.textContent='刷新接口凭证';body.querySelector('.archive-actions').append(refreshCredentials);refreshCredentials.onclick=async()=>{refreshCredentials.disabled=true;try{await form.archiveFlush();if(form.archiveHasPending())return;const result=await api('/wecom-archive/credentials/refresh',{method:'POST',body:'{}'});feedback.textContent=result.checks.map(x=>x.purpose+'：'+(x.status==='success'?'凭证已刷新':x.reason)).join('；');}catch(error){feedback.textContent=error.message;}finally{refreshCredentials.disabled=false;}};
 const probePanel=document.createElement('section');
 probePanel.className='archive-panel archive-form';
 probePanel.innerHTML=`<h2>企业微信接口凭证诊断</h2><p data-runtime></p><div class="archive-fields"><label>员工 userid<input name="probeUser" placeholder="留空使用已记录员工"></label><label>客户 external_userid<input name="probeCustomer" placeholder="留空使用已记录客户"></label></div><label class="archive-checkbox"><input type="checkbox" name="fresh">绕过旧Token缓存重新检测</label><div data-tests></div>`;
 form.after(probePanel);
 const testNames={token:'自建应用 AccessToken',directory:'员工详情',departments:'部门列表',members:'存档授权名单',customer:'客户详情'};
 const tests=probePanel.querySelector('[data-tests]');
 const categories={credential_invalid:'凭证无效',wrong_credential_source:'凭证用途受限',quarantined:'此前返回 48009，本次未发起请求',token_invalid:'Token 失效',token_refreshed:'旧 Token 失败，刷新后成功',permission_denied:'接口权限或访问范围受限',database_configuration:'数据库配置异常',configuration_changed:'运行配置已变化',upstream:'企业微信接口异常',target_required:'缺少检测对象',profile_incomplete:'资料不完整'};
 function showProbe(row,result){
   const token=result.token;
   row.querySelector('pre').textContent=[
     result.detail,categories[result.category],result.endpoint,
     'CorpID '+(result.corpId||'—')+' · '+(result.credentialType||'—')+' · '+(result.credentialSource||'—')+' · 数据库字段 '+(result.credentialField||'—'),
     'Secret 指纹 '+(result.secretFingerprint||'—'),
     'gettoken '+(token?.outcome||'未取得')+' · HTTP '+(token?.httpStatus??'—')+' · errcode '+(token?.wecomCode??'—')+' · 缓存 '+(token?.status||'未使用'),
     '接口 HTTP '+(result.httpStatus??'—')+' · errcode '+(result.wecomCode??'—')+' '+(result.wecomMessage||'')+(result.failedEndpoint?' · 失败接口 '+result.failedEndpoint:''),
     '最后检测 '+sentAtLabel(result.at)
   ].filter(Boolean).join('\\n');
 }
 function showRuntime(runtime){
   const message=probePanel.querySelector('[data-runtime]');
   message.textContent='页面 '+ARCHIVE_PROTOCOL_REVISION+' · 后端 '+runtime.revision+' · PID '+runtime.pid+' · '+runtime.moduleDirectory+' · 工作空间 '+runtime.workspace;
   if(runtime.revision!==ARCHIVE_PROTOCOL_REVISION){message.textContent+=' · 前后端版本不一致';return false;}return true;
 }
 for(const [key,label] of Object.entries(testNames)){
   const row=document.createElement('div');row.dataset.check=key;
   row.innerHTML='<button type="button" class="secondary-button"></button><pre>尚未检测</pre>';
   const button=row.querySelector('button');button.textContent='检测'+label;tests.append(row);
   button.onclick=async()=>{
     button.disabled=true;
     try{
       await form.archiveFlush();if(form.archiveHasPending())return;
       const version=await api('/wecom-archive/credentials/tests');if(!showRuntime(version.runtime))return;
       const result=await api('/wecom-archive/credentials/test',{method:'POST',body:JSON.stringify({key,fresh:probePanel.querySelector('[name=fresh]').checked,userid:probePanel.querySelector('[name=probeUser]').value.trim(),external_userid:probePanel.querySelector('[name=probeCustomer]').value.trim()})});
       showRuntime(result.runtime);showProbe(row,result.check);
     }catch(error){row.querySelector('pre').textContent=error.message;}finally{button.disabled=false;}
   };
 }
 api('/wecom-archive/credentials/tests').then(result=>{
   showRuntime(result.runtime);
   for(const [key,check] of Object.entries(result.checks))if(Object.hasOwn(testNames,key))showProbe(tests.querySelector('[data-check="'+key+'"]'),check);
 }).catch(error=>{probePanel.querySelector('[data-runtime]').textContent='无法读取当前版本的诊断接口，请核对前后端版本。'+error.message;});
 const identityStatus=document.createElement('section');identityStatus.className='archive-panel';form.after(identityStatus);api('/wecom-archive/identity-status').then(status=>{if(!identityStatus.isConnected)return;identityStatus.innerHTML='<h3>身份配置与缓存状态</h3>'+[['企业ID',status.corpIdConfigured?'已配置':'待配置'],['会话存档Secret',status.archiveSecretConfigured?'已配置':'待配置'],['自建应用Secret',status.directorySecretConfigured?'已配置':'待配置'],['客户联系Secret',status.customerSecretConfigured?'已配置':'待配置'],['存档成员同步',status.membersSyncedAt||'尚未同步'],['员工姓名',status.employees.known+'/'+status.employees.total],['客户昵称',status.customers.known+'/'+status.customers.total],['群聊身份',status.groups.known+'/'+status.groups.total],['最近自动同步',status.lastAutomaticAt||'尚未执行'],...Object.entries(status.credentials||{}).map(([purpose,x])=>['实际凭证 · '+purpose,x.label+' · 来源 '+x.source+(x.legacy?'（旧字段，来源待核实）':'')+(x.lastCheck?' · 最近接口 '+x.lastCheck.endpoint+' / '+x.lastCheck.code:'')])].map(([key,value])=>`<p><b>${archiveDisplayHtml(key)}</b>：${h(value)}</p>`).join('');}).catch(error=>identityStatus.textContent=error.message);
 const diagnostics=document.createElement('section');diagnostics.className='archive-panel';diagnostics.innerHTML='<h3>接口配置与最近检测状态</h3>'+(c.checks?.map(x=>`<p><b>${archiveDisplayHtml(x.label)} · ${x.status==='success'?'成功':x.status==='error'?'失败':'待验证'}</b>：${h(x.detail)}</p>`).join('')||'<p>尚未检测。检查凭证、成员、通讯录、客户联系、SDK、拉取及解密；不推进同步游标。</p>');form.after(diagnostics);
 body.querySelector('#archive-diagnostics').onclick=async event=>{const button=event.currentTarget;button.disabled=true;try{await form.archiveFlush();if(form.archiveHasPending())return;diagnostics.querySelector('p').textContent='正在逐项检测，请稍候…';const result=await api('/wecom-archive/diagnostics',{method:'POST',body:'{}'});diagnostics.innerHTML='<h3>真实接口检测</h3>'+result.checks.map(x=>`<p><b>${archiveDisplayHtml(x.label)} · ${x.status==='success'?'成功':x.status==='pending'?'待配置 / 待验证':'失败'}</b>：${h(x.detail)}${x.credential?' · 凭证：'+h(x.credential.label)+' / '+h(x.credential.source):x.credentialType?' · 凭证：'+h(x.credentialType)+' / '+h(x.credentialSource):''}</p>`).join('');}catch(error){diagnostics.querySelector('p').textContent=error.message;}finally{button.disabled=false;}};
 body.querySelector('#archive-save-all-local').onclick=async event=>{const button=event.currentTarget,status=body.querySelector('#archive-local-feedback');button.disabled=true;try{await archiveSaveToComputer('',body.querySelector('#archive-local-media').checked,status);}catch(error){status.textContent=error.name==='AbortError'?'已取消选择文件夹':error.message;}finally{button.disabled=false;}};
 body.querySelector('#archive-pull-local').onclick=async event=>{const button=event.currentTarget,status=body.querySelector('#archive-local-feedback');button.disabled=true;try{await archivePullToComputer(body.querySelector('#archive-local-media').checked,status);}catch(error){status.textContent=error.name==='AbortError'?'已取消选择文件夹':error.message;}finally{button.disabled=false;}};
 body.querySelectorAll('[data-archive-action]').forEach(button=>button.onclick=async()=>{button.disabled=true;try{await form.archiveFlush();if(form.archiveHasPending())return;feedback.textContent='正在处理…';const action=button.dataset.archiveAction,d=action==='key'?{version:form.elements.publicKeyVersion.value}:{};const result=await api('/wecom-archive/'+(action==='key'?'keys':action),{method:'POST',body:JSON.stringify(d)});feedback.textContent=action==='sync'?`同步完成：处理 ${result.count} 条，游标 ${result.cursor}`:action==='retry'?`已重新解密 ${result.count} 条`:'操作成功';if(action==='key')renderArchivePage(true);}catch(error){feedback.textContent=error.message;}finally{button.disabled=false;}});
 const attachmentSettings=document.createElement('section');attachmentSettings.className='archive-panel archive-attachment-settings';
 attachmentSettings.innerHTML='<div class="archive-section-heading"><div><span class="archive-eyebrow">附件与语音</span><h2>选择允许读取和缓存的内容</h2></div><span class="archive-setting-badge">修改后自动保存</span></div><p>聊天消息与附件原文件分开处理。消息定时增量同步；语音点击播放、视频点击播放、图片进入可见区域、文件点击下载后，才获取原文件。每日成员更新只更新姓名、客户和群资料。</p><div class="archive-attachment-options">'+[['image','图片','进入可见区域时读取'],['voice','语音','点击播放后读取并转为可播放格式'],['video','视频','点击播放后读取'],['file','文件','点击下载后读取']].map(([type,label,hint])=>'<article><strong>'+label+'</strong><span>'+hint+'</span><label class="archive-checkbox"><input type="checkbox" name="allow-'+type+'" '+(c.mediaEnabled?.[type]!==false?'checked':'')+'> 允许读取'+label+'</label><div data-cache-slot="'+type+'"></div></article>').join('')+'</div><p>取消「允许读取」后保留消息类型和时间，不再提供该类原文件。缓存只影响之后的获取，已有文件不会自动删除。设置在下方高级配置中保存反馈。</p>';
 // Inputs must stay owned by the existing autosave form even when visually outside it.
 form.before(attachmentSettings);
 attachmentSettings.querySelectorAll('input').forEach(input=>input.setAttribute('form',form.id));
 for(const type of ['image','voice','video','file']){const label=form.elements['cache-'+type].closest('label');label.querySelector('input').setAttribute('form',form.id);label.lastChild.textContent=' 使用后在网站保留缓存';attachmentSettings.querySelector('[data-cache-slot="'+type+'"]').append(label);}
 const attachmentFeedback=document.createElement('p');attachmentFeedback.setAttribute('role','status');attachmentSettings.append(attachmentFeedback);
 attachmentSettings.addEventListener('change',async event=>{
  const input=event.target;if(!input.name)return;const field=input.name.startsWith('allow-')?'mediaEnabled':'mediaCache',prefix=field==='mediaEnabled'?'allow-':'cache-';
  attachmentFeedback.textContent='正在自动保存…';const payload=Object.fromEntries(['image','voice','video','file'].map(type=>[type,form.elements[prefix+type].checked]));
  try{const saved=await api('/wecom-archive/config',{method:'PUT',body:JSON.stringify({[field]:payload})});if(!body.isConnected)return;archiveCache.config=saved;attachmentFeedback.textContent='已保存，下一次读取附件时生效；已有缓存保留。';}
  catch(error){input.checked=!input.checked;attachmentFeedback.textContent='保存失败：'+error.message;}
 });
 const feedbackObserver=new MutationObserver(()=>{attachmentFeedback.textContent=feedback.textContent;});feedbackObserver.observe(feedback,{childList:true,characterData:true,subtree:true});
 const official=body.querySelector('.archive-official');official.open=false;official.querySelector('summary').textContent='高级接口配置 · 凭证、密钥与诊断';
 const oldAttachmentText=form.querySelector('.archive-storage-settings h4');if(oldAttachmentText)oldAttachmentText.hidden=true;
 archiveMessageSchedule(body);
 const schedule=body.querySelector('#archive-message-schedule');schedule.after(attachmentSettings);archiveConversationSettings(body);
 schedule.insertAdjacentHTML('beforeend','<div class="archive-actions"><button type="button" class="secondary-button" data-reconcile>补查可获取的历史消息</button><a href="#archive-health">查看失败消息与同步健康 →</a></div><p data-reconcile-status role="status">补查会自动去重并保留已有记录；只能找回企业微信接口仍可提供的消息。</p>');
 schedule.querySelector('[data-reconcile]').onclick=async event=>{const button=event.currentTarget,note=schedule.querySelector('[data-reconcile-status]');button.disabled=true;note.textContent='正在补查，请稍候…';try{const result=await api('/wecom-archive/sync/reconcile',{method:'POST',body:'{}',signal:AbortSignal.timeout(120000)});note.textContent=result.skipped?result.reason:'本轮核对 '+result.count+' 条，恢复解密 '+result.retried+' 条。'+(result.reconcilePending?'仍有历史消息待补查，可继续点击或等待下一轮自动同步。':'本轮补查完成。');}catch(error){note.textContent=error.message;}finally{button.disabled=false;}};
 body.archiveRefresh=async()=>{const saved=await api('/wecom-archive/sync-status');if(body.isConnected){archiveCache.config={...archiveCache.config,...saved};reflectSchedule();}};
 function reflectSchedule(){body.archiveScheduleState?.(archiveCache.config);}

 body.querySelectorAll('[data-copy-key]').forEach(b=>b.onclick=()=>navigator.clipboard.writeText(c.publicKeys.find(k=>k.version===b.dataset.copyKey).publicKey));
}
function archiveTrend(days){
 const max=Math.max(1,...days.map(d=>d.count));
 return `<figure class="archive-day-trend"><div class="archive-trend-plot">${days.map(d=>`<button type="button" aria-label="${h(d.day+'，'+d.count+' 条消息')}" data-day="${h(d.day)}" data-count="${h(d.count)}"><span style="height:${100*d.count/max}%"></span></button>`).join('')}<output hidden></output></div><figcaption><span>${h(days[0]?.day||'')}</span><span>北京时间</span><span>${h(days.at(-1)?.day||'')}</span></figcaption></figure>`;
}
function archiveTrendEvents(plot){
 const tip=plot.querySelector('output');
 function show(e){const b=e.target.closest('button');if(!b)return;tip.hidden=false;tip.textContent=b.dataset.day+' · '+b.dataset.count+' 条消息';tip.style.left=Math.max(0,Math.min(plot.clientWidth-tip.offsetWidth,b.offsetLeft+(b.offsetWidth-tip.offsetWidth)/2))+'px';}
 plot.onpointerover=show;plot.onfocusin=show;plot.onclick=show;
 plot.onpointerleave=()=>{if(!plot.contains(document.activeElement))tip.hidden=true;};
 plot.onfocusout=e=>{if(!plot.contains(e.relatedTarget))tip.hidden=true;};
}
async function archiveStats(body,name,prefetched){const s=prefetched||await archiveRead('/wecom-archive/stats',{stale:true});if(!body.isConnected)return;const snapshot=JSON.stringify(s);body.archiveRefresh=async()=>{const next=await api('/wecom-archive/stats');if(body.isConnected&&JSON.stringify(next)!==snapshot)await archiveStats(body,name,next);};
 body.innerHTML=`<div class="archive-grid">${archiveCard('今日新增消息',s.today)}${archiveCard('累计存档消息',s.total)}${archiveCard('存档员工',s.members)}${archiveCard('客户与内部会话',s.conversations)}${archiveCard('群聊会话',s.groupConversations)}${archiveCard('同步成功 / 失败',`${s.syncSuccess} / ${s.syncFailed}`)}</div><div class="archive-panel"><h2>最近 30 天消息趋势</h2>${archiveTrend(s.trend)}</div><div class="archive-panel"><h2>消息类型</h2>${s.types.map(x=>`<p>${archiveTypeLabel(x.type)} · ${x.count}</p>`).join('')||'<p>暂无数据</p>'}</div>`;
 archiveTrendEvents(body.querySelector('.archive-trend-plot'));
 body.querySelector('.archive-grid').insertAdjacentHTML('beforeend',archiveCard('最近七天消息',s.trend.slice(-7).reduce((n,x)=>n+x.count,0))+archiveCard('媒体文件存储',archiveBytes(s.mediaBytes)));
 if(name==='stats')body.insertAdjacentHTML('beforeend',`<div class="archive-panel"><h2>员工会话数量分布</h2>${s.byMember.sort((a,b)=>b.count-a.count).map(x=>`<p>${archiveDisplayHtml(x.name||'待识别员工')} · ${x.count} 条</p>`).join('')||'<p>暂无数据</p>'}</div>`);
 if(name==='overview'&&archiveCache.access?.scopes?.config&&archiveCache.config?.storageMode==='wecom'&&!archiveCache.config?.secretConfigured)body.insertAdjacentHTML('afterbegin','<div class="archive-note">尚未配置企业微信会话存档 Secret。官方同步需先完成接口配置；本地导入可直接使用。</div>');
}
function archiveAttachControls(target,items,onSaved){
 if(!archiveCache.access?.scopes?.config||archiveCache.access?.textOnly)return;
 for(const message of items.filter(x=>x.source==='local')){const bubble=[...target.querySelectorAll('[data-archive-message]')].find(x=>x.dataset.archiveMessage===message.id);if(!bubble||bubble.querySelector('.archive-attach'))continue;
  const button=document.createElement('button'),input=document.createElement('input');button.type='button';button.className='secondary-button archive-attach';button.textContent='添加附件';input.type='file';input.hidden=true;input.multiple=true;bubble.append(button,input);button.onclick=()=>input.click();input.onchange=async()=>{button.disabled=true;try{for(const file of input.files){const query=new URLSearchParams({messageId:message.id,filename:file.name,mime:file.type||'application/octet-stream',workspace:state.workspaceId||'default'}),headers={};try{const token=sessionStorage.getItem('officehubApiToken');if(token)headers['x-officehub-key']=token;}catch{}try{const workspaceId=localStorage.getItem('officehubWorkspaceId');if(workspaceId)headers['x-officehub-workspace']=workspaceId;}catch{}const response=await fetch(API_BASE+'/wecom-archive/local/attachments?'+query,{method:'POST',body:file,headers,credentials:'same-origin'});if(!response.ok){const error=await response.json().catch(()=>({}));throw Error(error.error||'附件上传失败');}}say('附件已保存在本地存档目录');await onSaved();}catch(error){say(error.message);}finally{button.disabled=false;}};
 }
}
function archiveOpenConversation(options={}){archiveCache.openRequest={...options,identity:archiveAccessIdentity()};setNav('archive-search');}
function archiveSortSelect(value,search=false){
 const options=search?[['recent','最新消息优先'],['old','最早消息优先']]:[['recent','最近联系优先'],['old','最早联系优先'],['count','消息数从多到少'],['countAsc','消息数从少到多'],['name','会话名称 A–Z'],['nameDesc','会话名称 Z–A']];
 return `<label class="archive-sort-control">排序 <select aria-label="${search?'搜索结果排序':'会话排序'}" data-archive-sort>${options.map(([key,label])=>`<option value="${key}" ${value===key?'selected':''}>${label}</option>`).join('')}</select></label>`;
}
function archiveSortConversations(rows,sort){
 const name=c=>c.kind==='customer'?(c.customer?.nickname||c.customer?.name||c.name||c.customerId):c.name||c.roomId;
 return rows.sort((a,b)=>{
  if(['count','countAsc'].includes(sort)&&a.messageCount!==b.messageCount)return (sort==='countAsc'?1:-1)*((a.messageCount||0)-(b.messageCount||0));
  if(['name','nameDesc'].includes(sort)){const delta=String(name(a)||'').localeCompare(String(name(b)||''),'zh-CN',{numeric:true});if(delta)return sort==='nameDesc'?-delta:delta;}
  const left=Date.parse(a.lastMessageAt),right=Date.parse(b.lastMessageAt);
  if(Number.isFinite(left)!==Number.isFinite(right))return Number.isFinite(left)?-1:1;
  return (sort==='old'?left-right:right-left)||String(a.id).localeCompare(String(b.id));
 });
}
function archiveConversationTitle(conversation={}){return conversation.kind==='customer'?(conversation.employee?.name||conversation.memberId||'员工')+' ↔ '+(conversation.customer?.nickname||conversation.customer?.name||conversation.name||conversation.customerId||'客户'):conversation.name||conversation.roomId||'会话';}
function archiveConversationBadges(conversation,groups=[]){
 const group=groups.find(item=>item.id===conversation.groupId);
 return '<span class="archive-conversation-badges">'+(conversation.favorite?'<span class="archive-badge-favorite">★ 已收藏</span>':'')+(conversation.flag?'<span class="archive-badge-aftersales">售后跟进</span>':'')+(group?'<span class="archive-badge-group">'+archiveDisplayHtml(group.name)+'</span>':'')+'</span>'+(typeof archiveReplyBadge==='function'?archiveReplyBadge(conversation.replyAlert):'');
}
function archiveKeywordPreview(value,keyword=''){
 const text=archiveDisplayText(value),needle=String(keyword).trim(),position=needle?text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase()):-1,start=position>60?position-45:0,preview=(start?'…':'')+text.slice(start,start+160)+(text.length>start+160?'…':'');
 if(!needle)return h(preview);let result='',offset=0,at;const lower=preview.toLocaleLowerCase();
 while((at=lower.indexOf(needle.toLocaleLowerCase(),offset))>=0){result+=h(preview.slice(offset,at))+'<mark>'+h(preview.slice(at,at+needle.length))+'</mark>';offset=at+needle.length;}return result+h(preview.slice(offset));
}
function archiveManageConversationGroups(info,onChanged){
 const dialog=document.createElement('dialog');dialog.className='archive-group-dialog';
 dialog.innerHTML='<div class="archive-section-heading"><div><h2>管理会话分组</h2><p>当前工作空间共享。删除分组后会话回到未分组，收藏、售后标记和聊天记录保留。</p></div><button type="button" class="secondary-button" data-close>关闭</button></div><form data-new-group><label>新分组名称<input name="name" maxlength="40" required placeholder="例如：重点客户、等待回复"></label><button type="submit" class="primary-button">新建分组</button></form><div data-group-rows></div><p role="status" aria-live="polite"></p>';
 document.body.append(dialog);dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();
 const feedback=dialog.querySelector('[role=status]');let working=false;
 async function perform(button,operation,message){if(working)return;working=true;button.disabled=true;feedback.textContent='正在保存…';try{await operation();const fresh=await api('/wecom-archive/conversation-groups');info.items=fresh.items;await onChanged();render();feedback.textContent=message;}catch(error){feedback.textContent=error.message;}finally{working=false;button.disabled=false;}}
 function render(){const list=dialog.querySelector('[data-group-rows]');list.innerHTML=info.items.map(group=>'<div class="archive-group-edit-row"><input aria-label="分组名称" maxlength="40" value="'+h(group.name)+'" data-group-name="'+h(group.id)+'"><button type="button" class="secondary-button" data-rename="'+h(group.id)+'">保存名称</button><button type="button" class="archive-danger" data-delete-group="'+h(group.id)+'">删除分组</button></div>').join('')||'<p>还没有自建分组，可以先在上方新建。</p>';
  list.querySelectorAll('[data-rename]').forEach(button=>button.onclick=()=>{const input=[...list.querySelectorAll('input')].find(input=>input.dataset.groupName===button.dataset.rename);perform(button,()=>api('/wecom-archive/conversation-groups/'+encodeURIComponent(button.dataset.rename),{method:'PATCH',body:JSON.stringify({name:input.value})}),'分组名称已保存');});
  list.querySelectorAll('[data-delete-group]').forEach(button=>button.onclick=()=>{const group=info.items.find(item=>item.id===button.dataset.deleteGroup);if(!confirm('删除「'+group.name+'」分组？其中的会话会回到未分组，聊天和标记保留。'))return;perform(button,()=>api('/wecom-archive/conversation-groups/'+encodeURIComponent(group.id),{method:'DELETE'}),'分组已删除，会话已回到未分组');});
 }
 dialog.querySelector('[data-new-group]').onsubmit=event=>{event.preventDefault();const form=event.currentTarget;perform(form.querySelector('button'),async()=>{await api('/wecom-archive/conversation-groups',{method:'POST',body:JSON.stringify({name:form.elements.name.value})});form.reset();},'分组已创建，可在会话上选择移入');};render();dialog.archiveRefresh=render;dialog.showModal();return dialog;
}
async function archiveChat(body,name){const request=archiveCache.openRequest?.identity===archiveAccessIdentity()?archiveCache.openRequest:{};delete archiveCache.openRequest;const initialQuery=new URLSearchParams();for(const key of ['from','to','source'])if(request[key])initialQuery.set(key,request[key]);const kind={customers:'customer',internal:'internal',groups:'group'}[name]||'';
 let memberSeed=archivePeek('/wecom-archive/members')||[],contactSeed=archivePeek('/wecom-archive/contacts')||[],groupSeed=archivePeek('/wecom-archive/conversation-groups')||{items:[],canManage:!!archiveCache.access?.scopes?.config};
 const metadata=Promise.allSettled([archiveRead('/wecom-archive/members',{stale:true}).then(value=>memberSeed=value),name==='customers'?archiveRead('/wecom-archive/contacts',{stale:true}).then(value=>contactSeed=value):Promise.resolve([]),archiveRead('/wecom-archive/conversation-groups',{stale:true}).then(value=>groupSeed=value)]);
 const conv=await archiveRead('/wecom-archive/conversations'+(initialQuery.size?'?'+initialQuery:''),{stale:true}),members=[...memberSeed],contacts=[...contactSeed],groupInfo={...groupSeed,items:[...groupSeed.items]},filtered=kind?conv.filter(c=>c.kind===kind):conv;
 if(!body.isConnected)return;members.sort(archiveMemberCompare);
 body.innerHTML=`<div class="archive-chat"><aside class="archive-side"><h3>会话筛选</h3><p>${kind==='customer'?'客户会话':kind==='internal'?'内部会话':kind==='group'?'群聊会话':'全部会话'}</p><label>存档成员<select id="archive-member"><option value="">全部成员</option>${members.map(m=>`<option value="${h(m.id)}">${archiveDisplayHtml(archiveMemberLabel(m))}</option>`).join('')}</select></label><label>关键词<input id="archive-query" placeholder="姓名、消息内容"></label><label>开始日期<input id="archive-from" type="date"></label><label>结束日期<input id="archive-to" type="date"></label><button class="secondary-button" id="archive-search">搜索消息</button>${name==='customers'&&archiveCache.config?.storageMode==='wecom'?'<hr><h3>查询客户存档同意状态</h3><label>员工 UserID<input id="archive-consent-user"></label><label>客户 externalopenid<input id="archive-consent-external"></label><button class="secondary-button" id="archive-consent-check">查询官方状态</button><p id="archive-consent-result" role="status"></p>':''}</aside><section class="archive-thread-list"><h3>客户与会话</h3><p>正在整理会话…</p></section><section class="archive-thread"><div id="archive-thread-content">${archiveEmpty('选择左侧会话以查看聊天记录。','选择一个会话')}</div></section></div>`;
 body.querySelector('#archive-search').insertAdjacentHTML('beforebegin','<label>数据来源<select id="archive-source"><option value="">全部来源</option><option value="local">本地导入</option><option value="wecom">企业微信官方同步</option></select></label>');
 [...body.querySelectorAll('.archive-thread-list [data-conversation]')].forEach((button,index)=>{const small=button.querySelector('small');if(small)small.prepend(filtered[index]?.source==='local'?'本地导入 · ':'官方同步 · ');});
 body.querySelector('#archive-source').onchange=()=>body.querySelector('#archive-search').click();
 let threadGeneration=0,threadLoading=false,searchActive=false,loadedMessages=new Map(),liveTotal=0;const side=body.querySelector('.archive-side');side.querySelector('h3').textContent='企业员工';
 side.querySelector('h3').insertAdjacentHTML('afterend',`<label>授权范围<select id="archive-chat-scope">${archiveScopeOptions(members)}</select></label><label>搜索姓名 / 别名 / 部门<input id="archive-employee-query" placeholder="搜索员工"></label><label>所属部门<select id="archive-department"><option value="">全部部门</option>${[...new Map(members.flatMap(m=>(m.departmentIds||[]).map((id,i)=>[id,m.departmentNames?.[i]||id]))).entries()].map(([id,label])=>`<option value="${h(id)}">${archiveDisplayHtml(label)}</option>`).join('')}</select></label><div class="archive-employee-list"></div>`);
 side.querySelector('#archive-search').insertAdjacentHTML('beforebegin',`<label>消息类型<select id="archive-type"><option value="">全部类型</option>${['text','image','voice','video','file','link','revoke'].map(type=>`<option value="${type}">${archiveTypeLabel(type)}</option>`).join('')}</select></label>`);
 const scopeControl=side.querySelector('#archive-chat-scope');scopeControl.value=request.member||name==='followup'?'all':archiveDefaultScope(members);
 const renderEmployees=()=>{const q=side.querySelector('#archive-employee-query').value.trim().toLowerCase(),department=side.querySelector('#archive-department').value;const shown=members.filter(m=>archiveInScope(m,scopeControl.value)&&(!department||m.departmentIds?.includes(department))&&[m.id,m.name,m.alias,...(m.departmentNames||[])].some(x=>String(x||'').toLowerCase().includes(q)));side.querySelector('.archive-employee-list').innerHTML=shown.map(m=>`<button type="button" data-employee="${h(m.id)}">${archiveAvatar(m.avatar,m.name)}<span><b>${archiveDisplayHtml(archiveMemberLabel(m))}</b><small>${archiveDisplayHtml(m.departmentNames?.join('、')||'部门待识别')} · ${h(archiveMemberAuthorization(m))}</small><small class="archive-employee-id" title="${h(m.id)}">${archiveDisplayHtml(m.id)}</small><small>${m.customerCount||0} 位客户 · ${h(m.lastMessageAt?sentAtLabel(m.lastMessageAt):'暂无会话')}</small></span></button>`).join('')||'<p>没有匹配员工</p>';side.querySelectorAll('[data-employee]').forEach(button=>button.onclick=()=>{side.querySelector('#archive-member').value=button.dataset.employee;renderConversations();});};
 let selectedMessage='',conversationSort='recent',matchSort='recent',messageSort='old',listLimit=60,conversationBucket='all',conversationGroup='',replyFilter='';try{conversationSort=localStorage.getItem('officehubConversationSort')||'recent';}catch{}
 if(name!=='internal'&&name!=='groups'){side.insertAdjacentHTML('beforeend',archiveReplyFilterMarkup());side.querySelector('[data-reply-filter]').onchange=event=>{replyFilter=event.target.value;renderConversations(false);};}
 const markConversation=(id=body.archiveConversationId,message=selectedMessage)=>{
  for(const button of body.querySelectorAll('.archive-thread-list [data-conversation]')){
   const active=button.dataset.conversation===id&&(!button.dataset.message||button.dataset.message===message);
   button.setAttribute('aria-pressed',String(active));
  }
 };
 body.archiveConversationChanged=(id,changes,state)=>{const conversation=conv.find(item=>item.id===id);if(conversation)Object.assign(conversation,changes);if(!searchActive)renderConversations(false);refreshGroupControls();const target=body.querySelector('#archive-thread-content');if(body.archiveConversationId===id){const feedback=target.querySelector('[data-annotation-feedback]');if(feedback)feedback.textContent=state.error||(state.pending?'界面已更新，正在后台保存…':state.field==='favorite'?(changes.favorite?'已保存到「已收藏」分组':'已取消收藏，聊天记录保留'):state.field==='flag'?(changes.flag?'已保存到「售后跟进」分组':'已取消售后标记，聊天记录保留'):changes.groupId?'已移入「'+(groupInfo.items.find(group=>group.id===changes.groupId)?.name||'所选')+'」分组':'已移回未分组');}};
 const resolveGroup=conversation=>groupInfo.items.some(group=>group.id===conversation.groupId)?conversation.groupId:'';
 const groupOptions=(selected='',filter=false)=>`${filter?'<option value="">所有自建分组</option>':''}<option value="${filter?'ungrouped':''}" ${selected===(filter?'ungrouped':'')?'selected':''}>未分组</option>`+groupInfo.items.map(group=>`<option value="${h(group.id)}" ${selected===group.id?'selected':''}>${archiveDisplayHtml(group.name)}</option>`).join('');
 const bucketMatches=(conversation,bucket)=>bucket==='favorite'?conversation.favorite:bucket==='flag'?conversation.flag:name==='followup'?conversation.favorite||conversation.flag||!!resolveGroup(conversation):true;
 function refreshGroupControls(){const current=conv.find(item=>item.id===body.archiveConversationId);if(current)body.querySelectorAll('[data-annotation]').forEach(button=>{const key=button.dataset.annotation,value=!!current[key];button.textContent=key==='flag'?(value?'已标记售后':'标记售后'):(value?'★ 已收藏':'☆ 收藏');button.setAttribute('aria-pressed',String(value));});const target=body.querySelector('[data-conversation-group]');if(target){const conversation=conv.find(item=>item.id===body.archiveConversationId);target.innerHTML=groupOptions(resolveGroup(conversation||{}));}const badges=body.querySelector('[data-current-conversation-badges]');if(badges){const conversation=conv.find(item=>item.id===body.archiveConversationId);badges.innerHTML=archiveConversationBadges(conversation||{},groupInfo.items);}}
 body.archiveNewGroup=()=>{const dialog=archiveManageConversationGroups(groupInfo,groupsChanged);dialog?.querySelector('[data-new-group] input')?.focus();};
 const groupsChanged=async()=>{const ids=new Set(groupInfo.items.map(group=>group.id));for(const conversation of conv)if(conversation.groupId&&!ids.has(conversation.groupId))conversation.groupId=null;if(conversationGroup!=='ungrouped'&&!ids.has(conversationGroup))conversationGroup='';renderConversations(false);refreshGroupControls();};
 const renderConversations=(resetThread=true)=>{
  if(conversationGroup&&conversationGroup!=='ungrouped'&&!groupInfo.items.some(group=>group.id===conversationGroup))conversationGroup='';
  if(resetThread!==false){threadGeneration++;threadLoading=false;searchActive=false;const target=body.querySelector('#archive-thread-content');target.inert=false;target.removeAttribute('aria-busy');}
  const selected=side.querySelector('#archive-member').value,scopeIds=new Set(members.filter(member=>archiveInScope(member,scopeControl.value)).map(member=>member.id)),base=filtered.filter(c=>(!selected||c.memberId===selected||c.kind!=='customer'&&c.participants?.includes(selected))&&(scopeControl.value==='all'||scopeIds.has(c.memberId)||c.kind!=='customer'&&c.participants?.some(id=>scopeIds.has(id))));
  const items=base.filter(c=>bucketMatches(c,conversationBucket)&&archiveReplyMatches(c,replyFilter)&&(!conversationGroup||(conversationGroup==='ungrouped'?!resolveGroup(c):resolveGroup(c)===conversationGroup)));
  const list=body.querySelector('.archive-thread-list');
  list.innerHTML='<div class="archive-conversation-list-head"><h3>'+(name==='followup'?'收藏与售后':'客户与会话')+' · '+items.length+'</h3>'+(groupInfo.canManage?'<button type="button" class="archive-group-manage" data-new-conversation-group>＋ 新建分组</button><button type="button" class="archive-group-manage" data-manage-conversation-groups>管理</button>':'')+'</div><nav class="archive-conversation-buckets" aria-label="会话标记分组">'+[['all',name==='followup'?'全部标记':'全部'],['favorite','★ 已收藏'],['flag','售后跟进']].map(([key,label])=>'<button type="button" data-conversation-bucket="'+key+'" aria-pressed="'+(conversationBucket===key)+'">'+label+' <span>'+base.filter(c=>bucketMatches(c,key)).length+'</span></button>').join('')+'</nav><label class="archive-custom-group-filter">自建分组<select data-conversation-group-filter>'+groupOptions(conversationGroup,true)+'</select></label>'+archiveSortSelect(conversationSort)+archiveSortConversations(items,conversationSort).slice(0,listLimit).map(c=>`<button data-conversation="${h(c.id)}">${archiveAvatar(c.customer?.avatar,c.name)}<span class="archive-conversation-copy"><b>${archiveDisplayHtml(c.kind==='customer'?(c.employee?.name||c.memberId)+' ↔ '+(c.customer?.nickname||c.customerId):c.name||'待识别会话')}</b>${archiveConversationBadges(c,groupInfo.items)}<small>${archiveDisplayHtml(c.customer?.nickname||'')} ${h((c.tags||[]).join(' · '))}</small><small>${archiveDisplayHtml(c.lastSummary||'')}</small><small>${archiveDisplayHtml(sentAtLabel(c.lastMessageAt))} · ${c.messageCount||0} 条</small></span></button>`).join('')+(items.length?'':'<p class="archive-group-empty">当前筛选下没有会话。可切换“全部”，或在会话里点击收藏、标记售后、选择分组。</p>')+'<small class="archive-group-sharing">标记和分组在当前工作空间共享；数量按当前员工及授权范围统计，不复制消息或附件。</small>';
  if(items.length>listLimit){const moreList=document.createElement('button');moreList.type='button';moreList.className='secondary-button archive-list-more';moreList.textContent='再显示 60 个会话（已显示 '+Math.min(listLimit,items.length)+' / '+items.length+'）';moreList.onclick=()=>{listLimit+=60;renderConversations(false);};list.append(moreList);}
  list.querySelectorAll('[data-conversation-bucket]').forEach(button=>button.onclick=()=>{conversationBucket=button.dataset.conversationBucket;listLimit=60;if(searchActive)threadGeneration++;searchActive=false;renderConversations(false);});
  list.querySelector('[data-conversation-group-filter]').value=conversationGroup;list.querySelector('[data-conversation-group-filter]').onchange=event=>{conversationGroup=event.target.value;listLimit=60;if(searchActive)threadGeneration++;searchActive=false;renderConversations(false);};
  list.querySelector('[data-new-conversation-group]')?.addEventListener('click',()=>body.archiveNewGroup());
  list.querySelector('[data-manage-conversation-groups]')?.addEventListener('click',()=>archiveManageConversationGroups(groupInfo,groupsChanged));
  list.querySelector('[data-archive-sort]').onchange=e=>{conversationSort=e.target.value;try{localStorage.setItem('officehubConversationSort',conversationSort);}catch{}renderConversations(false);};
  side.querySelectorAll('[data-employee]').forEach(button=>{const selectedRow=button.dataset.employee===selected;button.classList.toggle('is-selected',selectedRow);button.setAttribute('aria-pressed',String(selectedRow));});list.querySelectorAll('[data-conversation]').forEach(button=>{button.onclick=()=>show(button.dataset.conversation);let timer;const warm=()=>{const dates=new URLSearchParams();for(const key of ['from','to'])if(body.querySelector('#archive-'+key)?.value)dates.set(key,body.querySelector('#archive-'+key).value);void archiveRead('/wecom-archive/messages?conversation='+encodeURIComponent(button.dataset.conversation)+'&limit=200'+(dates.size?'&'+dates:''),{stale:true}).catch(()=>{});};button.onpointerenter=()=>{timer=setTimeout(warm,120);};button.onpointerleave=()=>clearTimeout(timer);button.onfocus=()=>{timer=setTimeout(warm,120);};});
  if(resetThread!==false){const target=body.querySelector('#archive-thread-content');archiveReleaseMedia(target);target.innerHTML=archiveEmpty('左侧可按收藏、售后或自建分组查找会话。','选择一个会话');body.archiveConversationId=null;selectedMessage='';loadedMessages.clear();}markConversation();
 };
 side.querySelector('#archive-member').onchange=renderConversations;side.querySelector('#archive-employee-query').oninput=renderEmployees;side.querySelector('#archive-department').onchange=renderEmployees;
 scopeControl.onchange=()=>{const selected=side.querySelector('#archive-member').value;side.querySelector('#archive-member').innerHTML='<option value="">当前范围全部员工</option>'+members.filter(m=>archiveInScope(m,scopeControl.value)).map(m=>`<option value="${h(m.id)}">${archiveDisplayHtml(archiveMemberLabel(m))}</option>`).join('');if(members.some(m=>m.id===selected&&archiveInScope(m,scopeControl.value)))side.querySelector('#archive-member').value=selected;renderEmployees();renderConversations();};
 scopeControl.onchange();
 if(!members.length){side.querySelector('.archive-employee-list').innerHTML='<p>尚未发现员工。导入历史记录或同步已授权存档成员后可按员工查看对话。</p>';if(archiveCache.access?.scopes?.config){const button=document.createElement('button');button.type='button';button.className='secondary-button';button.textContent='同步所有对话员工';side.querySelector('.archive-employee-list').append(button);button.onclick=()=>setNav('archive-members');}}

 if(name==='customers'){const tags=[...new Set(contacts.flatMap(x=>x.tags||[]))].sort();if(tags.length)body.querySelector('#archive-search').insertAdjacentHTML('beforebegin',`<label>客户标签<select id="archive-tag"><option value="">全部标签</option>${tags.map(x=>`<option value="${h(x)}">${archiveDisplayHtml(x)}</option>`).join('')}</select></label>`);}
 const show=async(id,around='')=>{const generation=++threadGeneration;
  threadLoading=true;markConversation(id,around);
  const conversation=conv.find(c=>c.id===id),firstLimit=200;
  const target=body.querySelector('#archive-thread-content');
  try{
   const dates=new URLSearchParams();for(const key of ['from','to'])if(body.querySelector('#archive-'+key)?.value)dates.set(key,body.querySelector('#archive-'+key).value);const url='/wecom-archive/messages?conversation='+encodeURIComponent(id)+'&limit='+firstLimit+(dates.size?'&'+dates:'')+(around?'&around='+encodeURIComponent(around):'');
   const cached=archivePeek(url),request=archiveRead(url);let data=cached||{total:conversation?.messageCount||0,offset:Math.max(0,(conversation?.messageCount||0)-firstLimit),items:[],nextCursor:null};if(generation!==threadGeneration||!body.isConnected)return;liveTotal=data.total;loadedMessages=new Map(data.items.map(m=>[m.id,m]));
   threadLoading=false;selectedMessage=around;body.archiveConversationId=id;markConversation();target.inert=false;target.removeAttribute('aria-busy');archiveReleaseMedia(target);target.innerHTML=`<div class="archive-thread-head"><div><b>${archiveDisplayHtml(archiveConversationTitle(conversation))}</b><small>${archiveDisplayHtml(conversation?.customer?.remark?'客户备注：'+conversation.customer.remark:'')} · ${h(({customer:'客户单聊',internal:'内部单聊',group:'群聊',unresolved:'待核实归属'})[conversation?.kind]||'会话')} · 最近 ${h(sentAtLabel(conversation?.lastMessageAt))} · 共 ${data.total} 条</small></div>${conversation?.customerId&&conversation?.kind==='customer'?'<button class="secondary-button" id="archive-customer-detail">客户详情</button>':''}</div><div class="archive-thread-state" id="archive-thread-state"></div><div class="archive-thread-actions"><button class="secondary-button" data-annotation="favorite">${conversation?.favorite?'★ 已收藏':'☆ 收藏'}</button><button class="secondary-button" data-annotation="flag">${conversation?.flag?'已标记售后':'标记售后'}</button>${archiveCache.access?.scopes?.export?['csv','xlsx','pdf'].map(format=>`<a href="/api/wecom-archive/export?conversation=${encodeURIComponent(id)}&format=${format}&${archiveWorkspaceQuery()}" download>导出 ${format.toUpperCase()}</a>`).join(''):''}</div><label class="archive-note-field">会话备注<input id="archive-note" value="${h(conversation?.note||'')}" maxlength="2000"><button class="secondary-button" id="archive-save-note">保存备注</button></label><button class="secondary-button" id="archive-more" ${data.offset>0?'':'hidden'}>加载更早消息</button><div class="archive-messages">${data.items.map(m=>archiveMessageMarkup(m).replace('class="archive-bubble','class="archive-bubble'+(m.id===around?' archive-match':''))).join('')||(cached?archiveEmpty('此会话还没有已解密消息。'):`<div class="archive-message-preview" data-message-preview><small>最近消息预览 · ${h(sentAtLabel(conversation?.lastMessageAt))}</small><p>${archiveDisplayHtml(conversation?.lastSummary||'正在后台读取聊天正文…')}</p><span>正文将在读取完成后自动显示，收藏和分组可直接操作。</span></div>`)}</div>`;
   const employee=members.find(m=>m.id===(side.querySelector('#archive-member').value||conversation?.memberId));const contextLabel=employee?`${archiveMemberLabel(employee)} · ${archiveMemberIdentity(employee)} · ${archiveMemberAuthorization(employee)}${employee.authorizationStatus==='not_authorized'?'。仅查看已有历史对话，不表示可新增存档。':''}`:'群聊按实际发送者显示；尚未确认具体员工的身份与授权';const threadState=target.querySelector('#archive-thread-state');if(threadState)threadState.textContent=archiveDisplayText(contextLabel)+(conversation?.customer?.identityError?' · 客户资料未更新：'+conversation.customer.identityError.message:'');archiveAttachControls(target,data.items,()=>show(id));
   const detailButton=target.querySelector('#archive-customer-detail');if(detailButton)detailButton.onclick=async()=>{try{const detail=await api('/wecom-archive/contacts/'+encodeURIComponent(conversation.customerId)+'?member='+encodeURIComponent(conversation.memberId||''));const panel=document.createElement('dialog');panel.className='archive-customer-dialog';panel.innerHTML=`<button class="secondary-button" data-close>关闭</button><h2>客户详情</h2>${archiveAvatar(detail.avatar,detail.nickname)}<h3>${archiveDisplayHtml(detail.nickname||detail.name)}</h3><p>原始 ID：${archiveDisplayHtml(detail.externalId)}</p><p>当前备注：${archiveDisplayHtml(detail.remark||'暂无')} · 类型 ${h(detail.customerType||'待识别')}</p><p>最近沟通：${h(sentAtLabel(detail.lastSeenAt))} · 关联状态 ${h(detail.status)}</p>${detail.identityError?`<p class="archive-identity-warning">资料未更新：${archiveDisplayHtml(detail.identityError.message)} · ${h(detail.identityError.credentialType||'客户联系应用')}</p>`:''}<h3>授权范围内的跟进关系</h3>${detail.relations.map(r=>`<p>${archiveDisplayHtml(r.employee)} · 备注 ${h(r.remark||'暂无')} · 添加 ${h(sentAtLabel(r.createdAt))}<br>${archiveDisplayHtml(r.tags.join(' · '))} · ${h(r.status)}</p>`).join('')}<h3>历史独立会话</h3>${detail.conversations.map(c=>`<button class="secondary-button" data-history="${h(c.id)}" data-owner="${h(c.memberId||'')}">${archiveDisplayHtml(c.employee)} · ${h(sentAtLabel(c.lastMessageAt))}</button>`).join('')}`;document.body.append(panel);panel.querySelector('[data-close]').onclick=()=>panel.close();panel.onclose=()=>panel.remove();panel.querySelectorAll('[data-history]').forEach(button=>button.onclick=()=>{side.querySelector('#archive-member').value=button.dataset.owner;panel.close();renderConversations();show(button.dataset.history);});panel.showModal();}catch(e){say(e.message);}};

   target.querySelectorAll('.archive-thread-actions a[download]').forEach(link=>link.onclick=()=>{const exportUrl=new URL(link.href,location.origin);for(const [key,selector] of [['from','#archive-from'],['to','#archive-to']]){const value=body.querySelector(selector)?.value;if(value)exportUrl.searchParams.set(key,value);else exportUrl.searchParams.delete(key);}link.href=exportUrl.pathname+exportUrl.search;});
   if(archiveCache.access?.scopes?.export){const actionBar=target.querySelector('.archive-thread-actions'),saveButton=document.createElement('button'),saveStatus=document.createElement('span');saveButton.type='button';saveButton.className='secondary-button';saveButton.textContent='保存此会话到电脑文件夹';actionBar.append(saveButton);if(archiveCache.access?.scopes?.download&&!archiveCache.access?.textOnly){const label=document.createElement('label'),checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.id='archive-save-conversation-media';label.append(checkbox,document.createTextNode('含附件'));actionBar.append(label);}actionBar.append(saveStatus);saveButton.onclick=async()=>{saveButton.disabled=true;try{await archiveSaveToComputer(id,!!target.querySelector('#archive-save-conversation-media')?.checked,saveStatus);}catch(error){saveStatus.textContent=error.name==='AbortError'?'已取消选择文件夹':error.message;}finally{saveButton.disabled=false;}};}
   if(archiveCache.access?.isSuperadmin){const actionBar=target.querySelector('.archive-thread-actions'),removeButton=document.createElement('button');removeButton.type='button';removeButton.className='archive-danger';removeButton.textContent='删除此会话记录';actionBar.append(removeButton);removeButton.onclick=async()=>{removeButton.disabled=true;try{const selection={mode:'messages',conversation:id},counts=await api('/wecom-archive/cleanup/preview',{method:'POST',body:JSON.stringify(selection)});if(!counts.messages){say('此会话没有可删除的存档消息');return;}if(!window.confirm(`将从服务器删除此会话的 ${counts.messages} 条记录和 ${counts.media} 个附件。确认继续？`))return;await api('/wecom-archive/cleanup/apply',{method:'POST',body:JSON.stringify({...selection,confirm:'DELETE',expectedMessages:counts.messages,expectedAffectedMessages:0,expectedMedia:counts.media})});say('此会话的服务器存档已删除');await archiveChat(body,name);}catch(error){say(error.message);}finally{removeButton.disabled=false;}};}
   if(conversation?.roomId){const consent=document.createElement('button');consent.className='secondary-button';consent.textContent='查询群成员存档同意状态';target.querySelector('.archive-thread-actions').append(consent);consent.onclick=async()=>{consent.disabled=true;try{const result=await api('/wecom-archive/consent',{method:'POST',body:JSON.stringify({roomid:conversation.roomId})});const info=result.items?.map(x=>`${x.exteranalopenid||'未知成员'}：${x.agree_status==='Agree'?'已同意':x.agree_status==='Disagree'?'未同意':'状态未知'}`).join('；')||'企业微信未返回状态';say(info);}catch(e){say(e.message);}finally{consent.disabled=false;}};}
   const annotationBar=target.querySelector('.archive-thread-actions');annotationBar.insertAdjacentHTML('beforebegin','<div data-current-conversation-badges>'+archiveConversationBadges(conversation||{},groupInfo.items)+'</div>');
   annotationBar.insertAdjacentHTML('beforeend','<label class="archive-thread-group-select">会话分组<select data-conversation-group>'+groupOptions(resolveGroup(conversation||{}))+'</select></label><small data-annotation-feedback role="status" aria-live="polite">标记保存在当前工作空间，可到「收藏与售后」集中查看。</small>');
   annotationBar.insertAdjacentHTML('beforeend','<button type="button" class="secondary-button" data-thread-new-group>＋ 新建分组</button>');target.querySelector('[data-thread-new-group]').hidden=!groupInfo.canManage;target.querySelector('[data-thread-new-group]').onclick=()=>body.archiveNewGroup();
   const tools=document.createElement('details');tools.className='archive-thread-extra-tools';tools.innerHTML='<summary>备注、导出与更多操作</summary><div class="archive-thread-extra-actions"></div>';annotationBar.after(tools);const extra=tools.querySelector('div');
   for(const node of [...annotationBar.children])if(!node.matches('[data-annotation],.archive-thread-group-select,[data-annotation-feedback],[data-thread-new-group]'))extra.append(node);
   for(const selector of ['.archive-note-field','#archive-thread-state']){const node=target.querySelector(selector);if(node)extra.append(node);}
   const annotationFeedback=target.querySelector('[data-annotation-feedback]');
   target.querySelector('[data-conversation-group]').onchange=event=>{archiveQueueConversation(conversation,{groupId:event.target.value||null});};
   target.querySelectorAll('[data-annotation]').forEach(button=>{const key=button.dataset.annotation;button.setAttribute('aria-pressed',String(!!conversation?.[key]));button.onclick=()=>archiveQueueConversation(conversation,{[key]:!conversation?.[key]});});
   target.querySelector('#archive-save-note').onclick=async()=>{try{const note=target.querySelector('#archive-note').value;await api('/wecom-archive/conversations/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({note})});if(conversation)conversation.note=note;say('备注已保存');}catch(e){say(e.message);}};
   archiveMountReplyThread(target,conversation,show,()=>body.archiveRefresh?.());
   let older=data.offset,beforeCursor=data.nextCursor||'';
   const more=target.querySelector('#archive-more'),container=target.querySelector('.archive-messages');
   const reading=document.createElement('div');reading.className='archive-reading-toolbar';reading.innerHTML='<span data-loaded-count></span><label>消息顺序 <select data-message-sort><option value="old">从早到晚</option><option value="recent">从晚到早</option></select></label>';container.before(reading);reading.querySelector('select').value=messageSort;
   function reflectMessages(){container.classList.toggle('archive-messages-reverse',messageSort==='recent');reading.querySelector('[data-loaded-count]').textContent='已显示 '+loadedMessages.size+' / '+liveTotal+' 条'+(older?' · 更早消息可按需加载':' · 已全部显示');}reflectMessages();reading.querySelector('select').onchange=event=>{messageSort=event.target.value;reflectMessages();};
   const active=()=>body.isConnected&&container.isConnected&&!threadLoading&&body.archiveConversationId===id;
   async function loadEarlier(limit,automatic=false){
    if(!more||more.disabled||!older||!active())return;
    more.disabled=true;more.textContent='正在读取更早消息…';
    try{
     const cursor=beforeCursor?'&cursor='+encodeURIComponent(beforeCursor):'&offset='+(liveTotal-older);
     const r=await archiveRead('/wecom-archive/messages?conversation='+encodeURIComponent(id)+cursor+'&limit='+limit+(dates.size?'&'+dates:''));
     if(!active())return;
     const fresh=r.items.filter(m=>!loadedMessages.has(m.id));
     const first=container.firstElementChild,previousTop=first?.getBoundingClientRect().top,thread=target.closest('.archive-thread');
     for(const m of fresh)loadedMessages.set(m.id,m);
     container.insertAdjacentHTML('afterbegin',fresh.map(archiveMessageMarkup).join(''));
     archiveAttachControls(target,fresh,()=>show(id));
     older=r.offset;beforeCursor=r.nextCursor||'';reflectMessages();
     if(!older)more.hidden=true;
     if(automatic&&first&&thread.scrollTop>0)thread.scrollTop+=first.getBoundingClientRect().top-previousTop;
    }catch(error){if(active())more.title=error.message;}
    finally{more.disabled=false;more.textContent=more.title?'读取失败，点击重试':'加载更早消息';}
   }
   if(more){
    more.onclick=()=>{more.title='';loadEarlier(200);};

   }
   const readingStatus=document.createElement('small');readingStatus.className='archive-reading-status';readingStatus.setAttribute('role','status');reading.append(readingStatus);readingStatus.textContent=cached?'已显示上次读取内容':'已显示最近消息预览，正文在后台读取';
   if(!cached)more.disabled=true;
   const next=await request;if(generation!==threadGeneration||!body.isConnected||body.archiveConversationId!==id)return;
   const keepHistory=loadedMessages.size>firstLimit&&next.total>=liveTotal,existing=new Map([...container.querySelectorAll('[data-archive-message]')].map(node=>[node.dataset.archiveMessage,node])),records=new Map(keepHistory?loadedMessages:[]);
   for(const message of next.items)records.set(message.id,message);const ordered=[...records.values()].sort((a,b)=>a.sentAt.localeCompare(b.sentAt)||a.id.localeCompare(b.id)),nodes=[];
   for(const message of ordered){let node=existing.get(message.id);if(!node||JSON.stringify(loadedMessages.get(message.id))!==JSON.stringify(message)){if(node)archiveReleaseMedia(node);const holder=document.createElement('div');holder.innerHTML=archiveMessageMarkup(message).replace('class="archive-bubble','class="archive-bubble'+(message.id===around?' archive-match':''));node=holder.firstElementChild;}nodes.push(node);existing.delete(message.id);}
   for(const node of existing.values())archiveReleaseMedia(node);container.replaceChildren(...nodes);if(!nodes.length)container.innerHTML=archiveEmpty('此会话还没有已解密消息。');loadedMessages=records;liveTotal=next.total;if(!keepHistory){older=next.offset;beforeCursor=next.nextCursor||'';}data=next;const title=target.querySelector('.archive-thread-head b'),detail=target.querySelector('.archive-thread-head small');if(title)title.textContent=archiveConversationTitle(conversation);if(detail)detail.textContent=detail.textContent.replace(/共\s*\d+\s*条/,'共 '+next.total+' 条');more.disabled=false;more.hidden=!older;reflectMessages();archiveAttachControls(target,next.items,()=>show(id));readingStatus.textContent='已更新 · '+sentAtLabel(new Date().toISOString());target.querySelector('.archive-match')?.scrollIntoView({block:'center'});if(!around&&messageSort==='old')requestAnimationFrame(()=>{if(active()){const thread=target.closest('.archive-thread');thread.scrollTop=thread.scrollHeight;}});
  }catch(error){if(generation===threadGeneration&&body.isConnected){threadLoading=false;target.inert=false;target.removeAttribute('aria-busy');let warning=target.querySelector('.archive-page-pending');if(!warning){warning=document.createElement('p');warning.className='archive-page-pending';warning.setAttribute('role','status');target.append(warning);}warning.textContent='正文暂未读到，已保留当前内容：'+error.message;const retry=document.createElement('button');retry.className='secondary-button';retry.textContent='重新读取正文';retry.onclick=()=>show(id,around);warning.append(retry);const more=target.querySelector('#archive-more');if(more)more.disabled=false;}}
 };
 body.querySelectorAll('[data-conversation]').forEach(b=>b.onclick=()=>show(b.dataset.conversation));
 const consentButton=body.querySelector('#archive-consent-check');if(consentButton)consentButton.onclick=async()=>{const result=body.querySelector('#archive-consent-result');result.textContent='查询中…';try{const response=await api('/wecom-archive/consent',{method:'POST',body:JSON.stringify({userid:body.querySelector('#archive-consent-user').value,externalId:body.querySelector('#archive-consent-external').value})});result.textContent=response.items?.length?response.items.map(x=>x.agree_status==='Agree'?'已同意存档':x.agree_status==='Disagree'?'不同意存档':'状态未知').join('、'):'企业微信未返回同意状态';}catch(e){result.textContent=e.message;}};
 const searchMessages=async(offset=0)=>{searchActive=true;const feedback=body.querySelector('[data-keyword-status]');if(feedback)feedback.textContent='正在搜索客户昵称和聊天记录…';if(threadLoading){threadLoading=false;const target=body.querySelector('#archive-thread-content');target.inert=false;target.removeAttribute('aria-busy');target.querySelector('.archive-page-pending')?.remove();markConversation();}const generation=++threadGeneration;const qs=new URLSearchParams();qs.set('searchIn',body.querySelector('#archive-search-in')?.value||'all');for(const [key,selector] of [['q','#archive-query'],['from','#archive-from'],['to','#archive-to'],['member','#archive-member'],['tag','#archive-tag'],['source','#archive-source'],['department','#archive-department'],['type','#archive-type']]){const value=body.querySelector(selector)?.value;if(value)qs.set(key,value);}if(scopeControl.value!=='all')qs.set('authorization',scopeControl.value);if(kind)qs.set('kind',kind);qs.set('matchOrder',matchSort);qs.set('offset',String(offset));try{const r=await archiveRead('/wecom-archive/messages?'+qs);if(generation!==threadGeneration||!body.isConnected)return;if(feedback)feedback.textContent='找到 '+r.total+' 条匹配消息'+(side.querySelector('#archive-member').value?' · 当前员工范围；可点「全部员工」扩大查找':' · 全部可访问员工');body.querySelector('.archive-thread-list').innerHTML=`<h3>搜索结果 · ${r.total}</h3>${archiveSortSelect(matchSort,true)}${r.items.map(m=>`<button data-conversation="${h(m.conversationId)}" data-message="${h(m.id)}"><span class="archive-avatar">查</span><span><b>${archiveDisplayHtml(m.employee?.name||'待识别员工')} / ${archiveKeywordPreview(m.customer?.name||'内部或群聊',body.querySelector('#archive-query').value)}</b><small>发送者 ${archiveDisplayHtml(archiveSenderLabel(m))} · ${h(sentAtLabel(m.sentAt))}</small><small>${m.source==='local'?'本地导入':'官方同步'} · ${archiveKeywordPreview(m.payload?.text?.content||m.summary,body.querySelector('#archive-query').value)}</small></span></button>`).join('')||archiveEmpty('没有找到匹配消息。')}${offset+r.items.length<r.total?'<button id="archive-search-older" class="secondary-button">下一页</button>':''}${offset>0?'<button id="archive-search-newer" class="secondary-button">上一页</button>':''}`;body.querySelector('[data-archive-sort]').onchange=e=>{matchSort=e.target.value;searchMessages();};markConversation();const older=body.querySelector('#archive-search-older'),newer=body.querySelector('#archive-search-newer');if(older)older.onclick=()=>searchMessages(offset+r.items.length);if(newer)newer.onclick=()=>searchMessages(Math.max(0,offset-50));body.querySelectorAll('[data-conversation]').forEach(b=>b.onclick=()=>{show(b.dataset.conversation,b.dataset.message);});}catch(error){if(generation===threadGeneration){if(feedback)feedback.textContent='搜索失败：'+error.message;say(error.message);}}};body.querySelector('#archive-search').onclick=()=>searchMessages();
 body.archiveRefresh=async()=>{
  if(threadLoading)return;if(body.archiveConversationId&&body.querySelector('[data-message-preview]')){void show(body.archiveConversationId,selectedMessage);return;}const generation=threadGeneration,identity=archiveAccessIdentity(),activeId=body.archiveConversationId;
  const [nextConversations,nextMembers,syncStatus,nextGroups]=await Promise.all([api('/wecom-archive/conversations'+(initialQuery.size?'?'+initialQuery:'')),api('/wecom-archive/members'),api('/wecom-archive/sync-status'),api('/wecom-archive/conversation-groups')]);if(body.isConnected){archiveCache.config={...archiveCache.config,...syncStatus};updateSyncSummary();}
  const valid=()=>body.isConnected&&body.archiveIdentity===archiveAccessIdentity()&&identity===archiveAccessIdentity()&&generation===threadGeneration;
  if(!valid())return;
  const groupsHaveChanged=JSON.stringify(groupInfo.items)!==JSON.stringify(nextGroups.items);if(groupsHaveChanged)groupInfo.items=nextGroups.items;const conversationsChanged=JSON.stringify(conv)!==JSON.stringify(nextConversations)||groupsHaveChanged,membersChanged=JSON.stringify(members)!==JSON.stringify(nextMembers);
  if(membersChanged){
   const selected=side.querySelector('#archive-member').value,scroll=side.scrollTop;
   archiveMergeRows(members,nextMembers);members.sort(archiveMemberCompare);const selectedScope=scopeControl.value;scopeControl.innerHTML=archiveScopeOptions(members);scopeControl.value=selectedScope;side.querySelector('#archive-member').innerHTML='<option value="">当前范围全部员工</option>'+members.filter(m=>archiveInScope(m,scopeControl.value)).map(m=>`<option value="${h(m.id)}">${archiveDisplayHtml(archiveMemberLabel(m))}</option>`).join('');side.querySelector('#archive-member').value=selected;
   renderEmployees();side.scrollTop=scroll;
  }
  if(conversationsChanged){archiveMergeRows(conv,nextConversations);if(filtered!==conv)filtered.splice(0,filtered.length,...conv.filter(c=>c.kind===kind));if(!searchActive){const list=body.querySelector('.archive-thread-list'),scroll=list.scrollTop;renderConversations(false);list.scrollTop=scroll;}refreshGroupControls();}
  if(!activeId)return;
  const conversation=conv.find(c=>c.id===activeId),target=body.querySelector('#archive-thread-content');
  if(!conversation){target.innerHTML=archiveEmpty('该会话已移除或不在当前访问范围');body.archiveConversationId=null;selectedMessage='';markConversation();loadedMessages.clear();return;}
  if(!target.querySelector('.archive-reply-thread [role=status]')?.textContent.includes('正在后台保存'))archiveMountReplyThread(target,conversation,show,()=>body.archiveRefresh?.());
  const range=new URLSearchParams();for(const key of ['from','to']){const value=body.querySelector('#archive-'+key)?.value;if(value)range.set(key,value);}const data=await api('/wecom-archive/messages?conversation='+encodeURIComponent(activeId)+'&limit=100'+(range.size?'&'+range:''));if(!valid()||body.archiveConversationId!==activeId)return;
  const container=target.querySelector('.archive-messages');if(!container)return;
  liveTotal=data.total;
  const header=target.querySelector('.archive-thread-head'),title=header?.querySelector('b'),detail=header?.querySelector('small');
  const titleText=archiveConversationTitle(conversation);
  const detailText=(conversation.customer?.remark?'客户备注：'+conversation.customer.remark:'')+' · '+(({customer:'客户单聊',internal:'内部单聊',group:'群聊',unresolved:'待核实归属'})[conversation.kind]||'会话')+' · 最近 '+sentAtLabel(conversation.lastMessageAt)+' · 共 '+data.total+' 条';
  if(title&&title.textContent!==titleText)title.textContent=titleText;if(detail&&detail.textContent!==detailText)detail.textContent=detailText;
  const thread=target.closest('.archive-thread'),scroll=thread.scrollTop,atBottom=thread.scrollHeight-thread.clientHeight-scroll<48;
  if(loadedMessages.size&&data.items.length&&!data.items.some(m=>loadedMessages.has(m.id))){
   if(!header.querySelector('[data-new-messages]')){const button=document.createElement('button');button.className='secondary-button';button.dataset.newMessages='true';button.textContent='有新消息，查看最新';button.onclick=()=>show(activeId);header.append(button);}return;
  }
  const oldest=[...loadedMessages.values()].map(m=>m.sentAt).sort()[0];let changed=false;
  for(const message of data.items){
   const previous=loadedMessages.get(message.id);if(previous&&JSON.stringify(previous)===JSON.stringify(message))continue;
   if(!previous&&oldest&&message.sentAt<oldest)continue;
   const existing=[...container.querySelectorAll('[data-archive-message]')].find(node=>node.dataset.archiveMessage===message.id);
   const holder=document.createElement('div');holder.innerHTML=archiveMessageMarkup(message);const node=holder.firstElementChild;
   if(existing){archiveReleaseMedia(existing);if(existing.classList.contains('archive-match'))node.classList.add('archive-match');existing.replaceWith(node);}
   else{container.querySelector('.archive-empty')?.remove();container.querySelector('[data-message-preview]')?.remove();const before=[...container.querySelectorAll('[data-archive-message]')].find(node=>(loadedMessages.get(node.dataset.archiveMessage)?.sentAt||'')>message.sentAt);container.insertBefore(node,before||null);}
   loadedMessages.set(message.id,message);changed=true;
  }
  if(changed){const count=target.querySelector('[data-loaded-count]');if(count)count.textContent='已显示 '+loadedMessages.size+' / '+liveTotal+' 条';archiveAttachControls(target,data.items,()=>show(activeId));thread.scrollTop=atBottom?thread.scrollHeight:scroll;}
 };
 const syncSummary=document.createElement('div');syncSummary.className='archive-sync-summary';body.prepend(syncSummary);
 function updateSyncSummary(){const c=archiveCache.config||{};syncSummary.innerHTML='<span class="archive-sync-dot '+(c.autoSync?'is-on':'')+'"></span><div><strong>'+(c.storageMode==='wecom'?(c.autoSync?'每 '+archiveIntervalLabel(c.intervalSeconds||60)+' 获取新消息':'自动同步已关闭'):'文件导入模式')+'</strong><small>'+(c.lastSyncAt?'上次成功：'+h(sentAtLabel(c.lastSyncAt)):'尚无官方消息同步记录')+(c.conversationSync?.[kind]===false?' · 此类新消息已暂停':'')+(c.reconcilePending?' · 正在补查历史消息':'')+'</small></div>'+(archiveCache.access?.scopes?.config?'<a href="#archive-config">设置频率与附件 →</a>':'');}updateSyncSummary();
 const filterPanel=document.createElement('details');filterPanel.className='archive-chat-filter-panel';filterPanel.innerHTML='<summary>消息筛选与时间范围</summary>';side.append(filterPanel);
 for(const selector of ['#archive-from','#archive-to','#archive-source','#archive-type','#archive-tag']){const input=side.querySelector(selector);if(input)filterPanel.append(input.closest('label'));}
 const keywordSearch=document.createElement('form');keywordSearch.className='archive-keyword-search';keywordSearch.setAttribute('role','search');keywordSearch.innerHTML='<label for="archive-query">搜索客户与聊天记录</label><div class="archive-keyword-fields"><select id="archive-search-in" aria-label="关键词搜索范围"><option value="all">客户昵称与聊天内容</option><option value="customers">仅客户昵称 / 备注</option><option value="messages">仅聊天内容</option></select><div data-keyword-input></div><div data-keyword-submit></div><button type="button" class="secondary-button" data-clear-keyword>清除搜索</button><button type="button" class="secondary-button" data-search-all-employees>全部员工</button></div><small data-keyword-status role="status" aria-live="polite">可搜索客户昵称、客户备注、会话名称或聊天正文；左侧输入框只筛选员工。</small>';
 const keyword=body.querySelector('#archive-query'),searchButton=body.querySelector('#archive-search'),oldLabel=keyword.closest('label');keyword.placeholder='输入客户昵称、聊天关键词或会话名称';keywordSearch.querySelector('[data-keyword-input]').append(keyword);oldLabel.remove();searchButton.type='submit';searchButton.textContent='搜索记录';searchButton.onclick=null;keywordSearch.querySelector('[data-keyword-submit]').append(searchButton);keywordSearch.onsubmit=event=>{event.preventDefault();searchMessages();};keywordSearch.querySelector('[data-clear-keyword]').onclick=()=>{keyword.value='';keywordSearch.querySelector('#archive-search-in').value='all';conversationBucket='all';conversationGroup='';listLimit=60;threadGeneration++;threadLoading=false;const target=body.querySelector('#archive-thread-content');target.inert=false;target.removeAttribute('aria-busy');target.querySelector('.archive-page-pending')?.remove();searchActive=false;renderConversations(false);keywordSearch.querySelector('[data-keyword-status]').textContent='已返回会话分组列表';};keywordSearch.querySelector('[data-search-all-employees]').onclick=()=>{scopeControl.value='all';scopeControl.onchange();side.querySelector('#archive-member').value='';if(keyword.value.trim())searchMessages();else renderConversations(false);};syncSummary.after(keywordSearch);
 const memberLabel=side.querySelector('#archive-member')?.closest('label');if(memberLabel){memberLabel.classList.add('archive-employee-select');memberLabel.firstChild.textContent='当前员工';side.insertBefore(memberLabel,side.querySelector('.archive-employee-list'));}
 const statusNote=document.createElement('p');statusNote.className='archive-employee-explainer';statusNote.textContent='姓名未识别的记录显示原始 ID；历史对话与当前存档授权分开标记。';side.insertBefore(statusNote,side.querySelector('.archive-employee-list'));
 void metadata.then(()=>{if(!body.isConnected)return;const selected=side.querySelector('#archive-member').value;archiveMergeRows(members,memberSeed);members.sort(archiveMemberCompare);const scope=scopeControl.value;scopeControl.innerHTML=archiveScopeOptions(members);scopeControl.value=scope;const department=side.querySelector('#archive-department'),departmentValue=department.value;department.innerHTML='<option value="">全部部门</option>'+[...new Map(members.flatMap(member=>(member.departmentIds||[]).map((id,index)=>[id,member.departmentNames?.[index]||id]))).entries()].map(([id,label])=>'<option value="'+h(id)+'">'+archiveDisplayHtml(label)+'</option>').join('');department.value=departmentValue;archiveMergeRows(contacts,contactSeed);groupInfo.items=groupSeed.items;groupInfo.canManage=groupSeed.canManage;side.querySelector('#archive-member').innerHTML='<option value="">当前范围全部员工</option>'+members.filter(m=>archiveInScope(m,scopeControl.value)).map(m=>`<option value="${h(m.id)}">${archiveDisplayHtml(archiveMemberLabel(m))}</option>`).join('');side.querySelector('#archive-member').value=selected;renderEmployees();if(!searchActive)renderConversations(false);refreshGroupControls();});
 body.archiveOpenRequest=options=>{scopeControl.value='all';scopeControl.onchange();const select=side.querySelector('#archive-member');if(options.member&&!members.some(member=>member.id===options.member)){const option=document.createElement('option');option.value=options.member;option.textContent=options.member;select.append(option);}select.value=options.member||'';for(const key of ['from','to','source']){const input=body.querySelector('#archive-'+key);if(input)input.value=options[key]||'';}renderConversations();if(options.conversation){if(!conv.some(c=>c.id===options.conversation)){const placeholder={id:options.conversation,memberId:options.member||null,name:'当前会话',messageCount:0};conv.push(placeholder);if(filtered!==conv)filtered.push(placeholder);void archiveRead('/wecom-archive/conversations?conversation='+encodeURIComponent(options.conversation),{stale:true}).then(rows=>{if(rows[0]){Object.assign(placeholder,rows[0]);renderConversations(false);}}).catch(()=>{});}void show(options.conversation,options.around||'');}};
 if(request.conversation||request.member)body.archiveOpenRequest(request);else{for(const key of ['from','to','source'])if(request[key]&&body.querySelector('#archive-'+key))body.querySelector('#archive-'+key).value=request[key];renderConversations();if(filtered.length===1)void show(filtered[0].id);}
}
const ARCHIVE_PROTOCOL_REVISION='20261211-archive-sidebar-v12.1';
function archiveMemberLabel(member){return member.name&&member.name!=='待识别员工'?member.name:'姓名未识别 · '+(member.id||'原始ID缺失');}
function archiveMemberAuthorization(member){return member.authorizationLabel||(member.enabled?'已记录授权，等待重新核实':'存档授权尚未核实');}
function archiveMemberIdentity(member){return member.identityLabel||(member.name&&member.name!=='待识别员工'?'姓名已识别':'姓名尚未识别');}
function archiveMemberTone(member){return member.authorizationStatus==='authorized'?'success':member.authorizationStatus==='not_authorized'?'neutral':'warning';}
async function archiveRequireProtocol(){
 let capabilities;try{capabilities=await api('/wecom-archive/capabilities');}catch(error){if(error.statusCode===404)throw Error('前端已更新，但运行后端未提供新版同步接口。请在宝塔重启原 OfficeHub 项目，并检查 /api/health 中的 archiveBuild；仅刷新网页不能更新后端。');throw error;}
 if(capabilities.revision!==ARCHIVE_PROTOCOL_REVISION||capabilities.protocol!==5)throw Error('前后端版本不一致：页面 '+ARCHIVE_PROTOCOL_REVISION+'，运行后端 '+(capabilities.revision||'旧版')+'。请更新完整代码并重启原项目。');return capabilities;
}
function archiveMemberCompare(a,b){const ranks={authorized:0,not_authorized:1,unknown:2,local:3};return (ranks[a.authorizationStatus]??4)-(ranks[b.authorizationStatus]??4);}
function archiveDefaultScope(members){return members.some(x=>x.authorizationStatus&&x.authorizationStatus!=='local')||archiveCache.config?.storageMode==='wecom'?'authorized':'all';}
function archiveScopeOptions(members){return [['authorized','已授权员工'],['all','全部参与者 · 授权优先'],['not_authorized','未在授权名单中'],['unknown','授权尚未核实'],['local','仅本地导入']].map(([key,label])=>`<option value="${key}">${label}（${key==='all'?members.length:members.filter(x=>x.authorizationStatus===key).length}）</option>`).join('');}
function archiveInScope(member,scope){return scope==='all'||member.authorizationStatus===scope;}
function archiveBytes(value){if(value==null)return '未测得';if(value===0)return '0 B';const i=Math.min(4,Math.floor(Math.log(value)/Math.log(1024)));return (value/1024**i).toFixed(i?2:0)+' '+['B','KB','MB','GB','TB'][i];}
async function archiveMembers(body){
 let list=(await archiveRead('/wecom-archive/members',{stale:true})).sort(archiveMemberCompare);if(!body.isConnected)return;
 const canConfig=!!archiveCache.access?.scopes?.config,actions=[['members','同步存档成员','读取官方授权名单，独立核实存档权限'],['directory','重新同步全部员工','读取自建应用中的姓名、别名、部门和头像'],['departments','重新同步全部部门','同步完整部门映射，保留多部门归属'],['history','修复历史聊天记录身份','重新补全员工、客户及群资料，保留原始消息'],['customers','同步客户资料','更新官方昵称、分员工备注和客户标签'],['groups','同步客户群信息','更新群名称及群成员身份'],['repair','检测并修复未识别昵称','扫描历史消息，将缺失身份加入识别队列'],['all','一键同步全部资料','顺序处理全部资料；部分失败保留已有记录']];
 const dailyLabels={members:'存档授权名单',departments:'部门资料',directory:'员工通讯录',customers:'客户资料',groups:'客户群资料',repair:'修复未识别身份（员工、客户和群）',historicalPairs:'历史单聊归属'};
 body.innerHTML=`<section class="archive-panel archive-identity-hub"><div class="archive-section-heading"><div><span class="archive-eyebrow">IDENTITY & AUTHORIZATION</span><h2>成员与客户同步</h2><p>分别核实姓名与存档授权，历史记录始终保留。</p></div><span class="archive-build-pill">页面 V11</span></div><div id="archive-identity-metrics" class="archive-identity-metrics"></div>${canConfig?`<div class="archive-sync-toolbar"><button type="button" class="primary-button" data-sync="all">一键同步全部资料</button><label class="archive-checkbox"><input id="archive-daily" type="checkbox" disabled>每日自动更新</label><label>通讯录同步范围<select id="archive-sync-scope">${archiveScopeOptions(list)}</select></label><a href="#archive-storage">存储位置与占用 →</a><a href="#archive-config" id="archive-identity-config-link">配置接口权限 →</a></div><details class="archive-daily-settings"><summary>每日更新内容</summary><fieldset disabled><legend>下次自动同步时更新</legend>${Object.entries(dailyLabels).map(([key,label])=>`<label><input type="checkbox" data-daily-section="${key}"> ${label}</label>`).join('')}</fieldset><small role="status" data-daily-feedback></small></details><div class="archive-sync-action-grid">${actions.filter(([op])=>op!=='all').map(([op,label,hint])=>`<button type="button" class="archive-sync-action" data-sync="${op}"><strong>${label}</strong><span>${hint}</span><i aria-hidden="true">↻</i></button>`).join('')}<button type="button" class="archive-sync-action" id="archive-rebuild"><strong>重建会话索引</strong><span>先预览和备份，再重建消息归属；保留原始记录</span><i aria-hidden="true">↗</i></button></div>`:''}<section id="archive-sync-feedback" class="archive-sync-feedback" aria-live="polite"><div class="archive-feedback-heading"><strong id="archive-sync-feedback-title">准备就绪</strong><span id="archive-sync-progress-label">选择一项操作开始同步</span></div><progress id="archive-sync-progress" value="0" max="1" hidden></progress>${canConfig?'<button type="button" class="secondary-button" id="archive-sync-control" hidden>暂停同步</button>':''}<div id="archive-sync-results"></div><p id="archive-sync-message" role="status"></p></section></section><section class="archive-panel archive-member-directory"><div class="archive-section-heading"><div><h2>员工与历史参与者</h2><p>授权成员、身份未识别和未确认授权的记录分别标记，不混为一类。</p></div><span id="archive-member-total"></span></div><div class="archive-member-filters"><label>查找员工<input id="archive-member-search" placeholder="姓名、别名、部门或原始 ID"></label><label>授权范围<select id="archive-member-state">${archiveScopeOptions(list)}</select></label><label>姓名识别<select id="archive-member-name-state"><option value="all">全部姓名状态</option><option value="chinese">已获取中文</option><option value="latin">仅字母名称 / ID</option><option value="unidentified">姓名未识别</option><option value="manual">人工映射</option></select></label></div><div class="archive-member-table-wrap"><table class="archive-member-table"><thead><tr><th>员工 / 原始 ID</th><th>姓名识别</th><th>存档授权</th><th>历史记录</th><th>操作</th></tr></thead><tbody id="archive-member-rows"></tbody></table></div><div class="archive-member-pagination"><span id="archive-member-page-label"></span><div><button type="button" class="secondary-button" id="archive-member-prev">上一页</button><button type="button" class="secondary-button" id="archive-member-next">下一页</button></div></div></section>${canConfig?`<details class="archive-panel archive-manual-mapping"><summary>人工姓名映射与未识别身份说明</summary><p>官方接口无权读取、仅返回 ID 或身份尚未匹配时，可以人工备注。人工映射不代表企业微信已授权存档。</p><form id="archive-mapping" class="archive-mapping-form"><label>身份类型<select name="kind"><option value="employee">员工</option><option value="customer">客户</option></select></label><label>原始 ID<input name="id" placeholder="userid / external_userid" required></label><label>确认后的显示名称<input name="name" maxlength="200" placeholder="输入核实的姓名或备注" required></label><button class="secondary-button" type="submit">保存映射</button></form></details>`:''}`;
 const search=body.querySelector('#archive-member-search'),filter=body.querySelector('#archive-member-state'),rows=body.querySelector('#archive-member-rows'),message=body.querySelector('#archive-sync-message'),results=body.querySelector('#archive-sync-results'),title=body.querySelector('#archive-sync-feedback-title'),progress=body.querySelector('#archive-sync-progress'),progressLabel=body.querySelector('#archive-sync-progress-label');
 const nameFilter=body.querySelector('#archive-member-name-state');filter.value=archiveDefaultScope(list);if(canConfig)body.querySelector('#archive-sync-scope').value=filter.value;
 let pageNumber=0,pageCount=0,running=false,pollJob='',refreshPromise=null,snapshot='';const pageSize=25;
 const recognized=member=>['official','manual','imported'].includes(member.identityStatus)||member.name&&member.name!=='待识别员工';
 function badge(label,tone='neutral'){return `<span class="archive-state-badge ${tone}">${archiveDisplayHtml(label)}</span>`;}
 function renderMetrics(){const confirmed=list.filter(x=>x.authorizationStatus==='authorized').length,known=list.filter(recognized).length,unknown=list.length-known;body.querySelector('#archive-identity-metrics').innerHTML=[['官方授权',confirmed,'仅按官方授权名单确认'],['姓名已识别',known,'包含独立标记的人工映射'],['姓名未识别',unknown,'查看失败原因与原始 ID'],['历史参与者',list.length,'不等同于授权员工人数']].map(([label,count,hint])=>`<article><span>${label}</span><strong>${count}</strong><small>${hint}</small></article>`).join('');body.querySelector('#archive-member-total').textContent=list.length+' 条身份记录';}
 function renderRows(){
  const q=search.value.trim().toLowerCase(),scope=filter.value,shown=list.filter(member=>[member.id,member.name,member.alias,...(member.departmentNames||[])].some(value=>String(value||'').toLowerCase().includes(q))&&archiveInScope(member,scope)&&(nameFilter.value==='all'||nameFilter.value==='unidentified'&&!recognized(member)||nameFilter.value==='manual'&&member.identityStatus==='manual'||nameFilter.value===member.nameScript||nameFilter.value==='latin'&&member.nameMatchesId));
  pageCount=Math.ceil(shown.length/pageSize);pageNumber=Math.max(0,Math.min(pageNumber,pageCount-1));const start=pageNumber*pageSize;
  rows.innerHTML=shown.slice(start,start+pageSize).map(member=>`<tr data-member-record="${h(member.id)}"><td><div class="archive-member-person">${archiveAvatar(member.avatar,recognized(member)?member.name:'?')}<div><strong>${archiveDisplayHtml(recognized(member)?member.name:'姓名未识别')}</strong><code title="${h(member.id)}">${archiveDisplayHtml(member.id)}</code><small>${archiveDisplayHtml(member.departmentNames?.join(' / ')||'部门未获取')}</small></div></div></td><td>${badge(archiveMemberIdentity(member),recognized(member)?'success':'warning')}<small class="archive-member-reason">${archiveDisplayHtml(member.identityReason||'尚未成功获取官方姓名')}</small><details class="archive-member-error"><summary>查看姓名来源字段</summary><p>官方姓名：${archiveDisplayHtml(member.officialName||'未返回')}<br>别名：${archiveDisplayHtml(member.alias||'未返回')}<br>对外名称：${archiveDisplayHtml(member.externalDisplayName||'未返回')}<br>人工名称：${archiveDisplayHtml(member.manualName||'未设置')}<br>当前采用：${h(({official:'官方姓名',alias:'官方别名',external:'官方对外名称',manual:'人工确认',none:'待识别'})[member.nameSource]||'导入或历史名称')}</p></details>${member.identityError?`<details class="archive-member-error"><summary>查看接口失败原因</summary><p>错误码：${archiveDisplayHtml(member.identityError.code??'未知')}</p><p>凭证：${archiveDisplayHtml(member.identityError.credentialType||'待核实')} / ${h(member.identityError.credentialSource||'历史调用')}</p><p>${archiveDisplayHtml(member.identityError.message)}</p><p>配置位置：${archiveDisplayHtml(member.identityError.location)}</p></details>`:''}</td><td>${badge(archiveMemberAuthorization(member),archiveMemberTone(member))}<small class="archive-member-reason">${archiveDisplayHtml(member.authorizationStatus==='not_authorized'?'仅保留已有历史对话':member.authorizationStatus==='authorized'?'官方名单已确认':'尚不能确认该 ID 当前可新增存档')}</small>${member.authorizationCheckedAt?`<small class="archive-member-checktime">核实：${h(sentAtLabel(member.authorizationCheckedAt))}</small>`:''}</td><td><strong>${member.conversationCount||0}</strong> 个会话<small>${member.messageCount||0} 条消息</small><small>${member.lastMessageAt?h(sentAtLabel(member.lastMessageAt)):'暂无历史消息'}</small></td><td><button type="button" class="secondary-button" data-member-open="${h(member.id)}">查看对话 →</button>${canConfig&&(!recognized(member)||member.nameScript!=='chinese')?`<button type="button" class="archive-inline-button" data-member-map="${h(member.id)}">人工备注</button>`:''}</td></tr>`).join('')||'<tr><td colspan="5" class="archive-member-empty">此范围没有匹配成员；可切换授权范围。已授权范围为空时，请先同步官方存档成员。</td></tr>';
  rows.querySelectorAll('[data-member-open]').forEach(button=>button.onclick=()=>archiveOpenConversation({member:button.dataset.memberOpen}));rows.querySelectorAll('[data-member-map]').forEach(button=>button.onclick=()=>{const details=body.querySelector('.archive-manual-mapping');details.open=true;details.querySelector('[name=id]').value=button.dataset.memberMap;details.querySelector('[name=name]').focus();details.scrollIntoView({block:'center',behavior:'smooth'});});
  body.querySelector('#archive-member-page-label').textContent=shown.length?`${start+1}–${Math.min(start+pageSize,shown.length)} / ${shown.length} 条`:'0 条';body.querySelector('#archive-member-prev').disabled=pageNumber===0;body.querySelector('#archive-member-next').disabled=start+pageSize>=shown.length;
 }
 renderMetrics();renderRows();search.oninput=()=>{pageNumber=0;renderRows();};filter.onchange=()=>{pageNumber=0;renderRows();};nameFilter.onchange=()=>{pageNumber=0;renderRows();};body.querySelector('#archive-member-prev').onclick=()=>{if(pageNumber>0){pageNumber--;renderRows();}};body.querySelector('#archive-member-next').onclick=()=>{if(pageNumber+1<pageCount){pageNumber++;renderRows();}};
 function setBusy(value){running=value;body.querySelectorAll('[data-sync],#archive-rebuild,#archive-mapping button').forEach(button=>button.disabled=value);}
 const control=body.querySelector('#archive-sync-control');
 const activeStatus=status=>['running','pausing','paused'].includes(status);
 let displayedJob=null,controlPending=false,controlVersion=0;
 function renderResult(result){
  if(!result)return;
  displayedJob=result;
  const labels={...dailyLabels,all:'全部资料',daily:'每日更新',history:'历史身份',discoverEmployees:'查找历史员工',discoverCustomers:'查找历史客户',discoverGroups:'查找历史群聊',discoverRepair:'扫描待修复身份',customerList:'读取客户名单',groupList:'读取客户群名单'};
  const outcomes=result.results||{},statusLabel={running:'同步进行中',pausing:'正在暂停',paused:'同步已暂停',success:'同步完成',partial:'部分资料未获取',failed:'同步失败',interrupted:'任务因重启中断'};
  title.textContent=statusLabel[result.status]||'同步结果';
  const detail=result.progress||{},active=activeStatus(result.status),phase=labels[detail.phase]||labels[result.operation]||'准备同步';
  progress.hidden=!active;
  if(detail.total>0){progress.max=detail.total;progress.value=detail.processed||0;}
  else if(result.status==='running')progress.removeAttribute('value');
  else{progress.max=1;progress.value=0;}
  progressLabel.textContent=active?phase+(detail.total>0?' · '+(detail.processed||0)+' / '+detail.total:'')+(result.status==='pausing'?' · 等待当前操作结束':result.status==='paused'?' · 继续后从此处接着处理':''):result.finishedAt?sentAtLabel(result.finishedAt):'';
  if(control){
    control.hidden=!active;control.disabled=controlPending;
    control.textContent=result.status==='paused'?'继续同步':result.status==='pausing'?'撤回暂停':'暂停同步';
  }
  results.innerHTML=Object.entries(outcomes).map(([key,value])=>{if(typeof value==='number')return `<div class="archive-sync-result"><strong>${archiveDisplayHtml(labels[key]||key)}</strong><span>已处理 ${value} 项；后续任务将继续识别</span></div>`;const errors=[...new Set([...(value.errors||[]),...(value.error?[value.error]:[])])],partial=!!(value.failed||errors.length);return `<div class="archive-sync-result"><strong>${archiveDisplayHtml(labels[key]||key)}</strong><span>${key==='members'?(value.count===undefined?'未取得官方授权名单 · ':'官方实际返回 '+value.count+' 位授权成员 · '):''}资料已补充 ${value.enriched??0} 项${value.failed?' · 未完成 '+value.failed+' 项':''}</span>${partial?`<details open><summary>查看未完成原因</summary>${errors.slice(0,8).map(error=>`<p>${archiveDisplayHtml(error)}</p>`).join('')||'<p>部分身份未能匹配，请查看员工行的具体原因。</p>'}${errors.length>8?`<small>另有 ${errors.length-8} 项原因，请在员工列表查看。</small>`:''}</details>`:''}</div>`;}).join('');
  if(result.error)message.textContent=result.error;
 }
 async function update(){
  if(!body.isConnected)return;if(refreshPromise)return refreshPromise;
  refreshPromise=(async()=>{const next=await api('/wecom-archive/members');if(!body.isConnected)return;if(JSON.stringify(next)!==JSON.stringify(list)){list=next.sort(archiveMemberCompare);const selected=filter.value;filter.innerHTML=archiveScopeOptions(list);filter.value=selected;const syncScope=body.querySelector('#archive-sync-scope');if(syncScope){const selectedSync=syncScope.value;syncScope.innerHTML=archiveScopeOptions(list);syncScope.value=selectedSync;}renderMetrics();renderRows();}if(canConfig){const status=await api('/wecom-archive/identity-status');if(!body.isConnected)return;const current=JSON.stringify(status.activeJob||status.results);if(current!==snapshot){snapshot=current;if(status.activeJob&&!pollJob)renderResult(status.activeJob);}if(status.activeJob&&!pollJob)void watchJob(status.activeJob.id);}})();try{await refreshPromise;}finally{refreshPromise=null;}
 }
 async function watchJob(jobId){
  if(pollJob)return;pollJob=jobId;setBusy(true);try{
   while(body.isConnected){const version=controlVersion;const result=await api('/wecom-archive/identity-sync-status?job='+encodeURIComponent(jobId));if(!body.isConnected)return;if(version===controlVersion&&!controlPending)renderResult(result);if(!activeStatus(result.status)){archiveInvalidateReads();await update();break;}await new Promise(resolve=>setTimeout(resolve,1200));}
  }catch(error){if(body.isConnected)message.textContent=error.statusCode===404?'后台任务接口不可用；请核对后端版本并重启原项目。':error.message;}
  finally{pollJob='';if(body.isConnected)setBusy(false);}
 }
 body.archiveRefresh=update;
 if(!canConfig)return;body.querySelector('#archive-identity-config-link').onclick=event=>{event.preventDefault();setNav('archive-config');};
 control.onclick=async()=>{
   if(controlPending||!displayedJob||!activeStatus(displayedJob.status))return;
   const job=displayedJob,action=job.status==='running'?'pause':'resume';
   controlPending=true;controlVersion++;control.disabled=true;
   try{
     const next=await api('/wecom-archive/identity-sync-control',{method:'POST',body:JSON.stringify({jobId:job.id,action})});
     if(body.isConnected&&displayedJob?.id===job.id)renderResult(next);
   }catch(error){if(body.isConnected)message.textContent=error.message;}
   finally{controlVersion++;controlPending=false;if(body.isConnected)control.disabled=false;}
 };
 const daily=body.querySelector('#archive-daily'),fields=body.querySelector('.archive-daily-settings fieldset');
 const options=[...fields.querySelectorAll('[data-daily-section]')],dailyFeedback=body.querySelector('[data-daily-feedback]');
 let savedDaily;
 function showDaily(settings){
   daily.checked=settings.enabled;
   for(const box of options)box.checked=settings.sections.includes(box.dataset.dailySection);
 }
 async function saveDaily(){
   const sections=options.filter(box=>box.checked).map(box=>box.dataset.dailySection);
   if(!sections.length){showDaily(savedDaily);dailyFeedback.textContent='请至少保留一项；要关闭每日更新，请取消「每日自动更新」。';return;}
   daily.disabled=fields.disabled=true;
   try{
     savedDaily=await api('/wecom-archive/identity-daily',{method:'PUT',body:JSON.stringify({enabled:daily.checked,sections})});
     showDaily(savedDaily);dailyFeedback.textContent=savedDaily.enabled?'已保存，下次每日更新生效。':'每日更新已关闭，已保留所选内容。';
   }catch(error){showDaily(savedDaily);dailyFeedback.textContent=error.message;}
   finally{daily.disabled=fields.disabled=false;}
 }
 try{
   savedDaily=await api('/wecom-archive/identity-daily');if(!body.isConnected)return;
   showDaily(savedDaily);daily.disabled=fields.disabled=false;
   daily.onchange=saveDaily;for(const box of options)box.onchange=saveDaily;
 }catch(error){dailyFeedback.textContent=error.message;}
 try{await update();}catch(error){message.textContent=error.message;}
 body.querySelectorAll('[data-sync]').forEach(button=>button.onclick=async()=>{if(running)return;setBusy(true);message.textContent='正在核对前后端版本…';try{await archiveRequireProtocol();const job=await api('/wecom-archive/identity-sync',{method:'POST',body:JSON.stringify({operation:button.dataset.sync,memberScope:['directory','history'].includes(button.dataset.sync)?'all':body.querySelector('#archive-sync-scope').value})});if(!body.isConnected)return;message.textContent='任务已提交。资料在后台同步，不会因网页请求超时而中断。';await watchJob(job.jobId);}catch(error){if(body.isConnected)message.textContent=error.message;}finally{if(body.isConnected&&!pollJob)setBusy(false);}});
 body.querySelector('#archive-mapping').onsubmit=async event=>{event.preventDefault();try{await archiveRequireProtocol();await api('/wecom-archive/identity-mapping',{method:'PATCH',body:JSON.stringify(Object.fromEntries(new FormData(event.target)))});archiveInvalidateReads();message.textContent='人工映射已保存；存档授权状态保持独立。';await update();}catch(error){message.textContent=error.message;}};
 body.querySelector('#archive-rebuild').onclick=async()=>{setBusy(true);try{await archiveRequireProtocol();const plan=await api('/wecom-archive/index-preview',{method:'POST',body:'{}'});message.textContent=`预览：${plan.messages} 条消息，${plan.conversations} 个会话，${plan.unresolved} 条归属尚未核实。`;if(!window.confirm(`将备份并重建 ${plan.messages} 条消息的会话索引，保留所有原始消息。是否继续？`))return;const result=await api('/wecom-archive/index-rebuild',{method:'POST',body:JSON.stringify({fingerprint:plan.fingerprint,confirm:'REBUILD'})});message.textContent='索引重建完成，加密备份：'+result.backup;await update();await body.archiveReloadBackups?.();}catch(error){message.textContent=error.message;}finally{setBusy(false);}};
 archiveIndexRestoreControls(body,setBusy,update);
}

function archiveIndexRestoreControls(body,setBusy,update){
 const panel=document.createElement('details');panel.className='archive-panel';panel.id='archive-index-restore';panel.innerHTML='<summary>恢复会话索引备份</summary><p>仅恢复会话索引和会话备注。原始消息发生变化后，旧备份不能恢复，请重新重建索引。</p><label>加密备份<select id="archive-index-backup"><option value="">正在读取…</option></select></label><button type="button" class="secondary-button" id="archive-index-restore-preview">预览恢复</button><p role="status"></p>';body.append(panel);
 const select=panel.querySelector('select'),feedback=panel.querySelector('[role=status]'),button=panel.querySelector('button');
 body.archiveReloadBackups=async()=>{try{const items=await api('/wecom-archive/index/backups');if(!panel.isConnected)return;select.innerHTML='<option value="">选择备份</option>'+items.map(x=>`<option value="${h(x.backup)}">${archiveDisplayHtml(sentAtLabel(x.createdAt))} · ${x.conversations} 个会话 · ${h(x.reason==='before-restore'?'恢复前备份':'重建前备份')}</option>`).join('');if(!items.length)feedback.textContent='暂无支持安全恢复的索引备份。';}catch(error){feedback.textContent=error.message;}};
 button.onclick=async()=>{if(!select.value){feedback.textContent='请先选择备份';return;}button.disabled=true;setBusy(true);try{const plan=await api('/wecom-archive/index/restore-preview',{method:'POST',body:JSON.stringify({backup:select.value})});feedback.textContent=`预览：恢复 ${plan.conversations} 个会话的索引与备注，备份时间 ${sentAtLabel(plan.createdAt)}`;if(!window.confirm(feedback.textContent+'。当前索引也将自动备份。确认恢复？'))return;const result=await api('/wecom-archive/index/restore',{method:'POST',body:JSON.stringify({backup:plan.backup,fingerprint:plan.fingerprint,confirm:'RESTORE'})});feedback.textContent='索引已恢复；本次恢复前备份：'+result.undoBackup;await update();await body.archiveReloadBackups();}catch(error){feedback.textContent=error.message;}finally{button.disabled=false;setBusy(false);}};
 void body.archiveReloadBackups();
}

const archiveOperationNames={messages:'消息拉取',daily:'每日自动更新',all:'全部身份资料',members:'授权员工',departments:'部门',directory:'员工通讯录',customers:'客户资料',groups:'群聊资料',repair:'待识别身份',history:'历史身份同步',historicalPairs:'历史会话关联'};
const archiveJobStates={running:'进行中',paused:'已暂停',pausing:'正在暂停',success:'成功',partial:'部分完成',failed:'失败',interrupted:'已中断'};
const archiveDateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function archiveClock(value){
 if(!value||!Number.isFinite(Date.parse(value)))return {day:'日期未记录',time:'—'};
 const [day,time]=archiveDateFormat.format(new Date(value)).split(' ');
 return {day,time};
}
function archiveDatedRows(items,render){
 let previous='';
 return items.map(item=>{
  const {day,time}=archiveClock(item.at);
  const heading=day===previous?'':`<h4 class="archive-record-date">${h(day)}</h4>`;
  previous=day;
  return `${heading}<div class="archive-record-line"><time ${time==='—'?'':`datetime="${h(item.at)}"`}>${h(time)}</time><div>${render(item)}</div></div>`;
 }).join('');
}
function archiveModuleBar(options,active){
 return `<div class="archive-module-bar" role="group" aria-label="查看模块">${options.map(([key,label])=>`<button type="button" data-module="${h(key)}" aria-pressed="${active===key}">${h(label)}</button>`).join('')}</div>`;
}
function archivePager(info){
 if(info.pages<=1)return '';
 return `<nav class="archive-record-pager" aria-label="列表分页"><button type="button" class="secondary-button" data-page="${info.page-1}" ${info.page<=1?'disabled':''}>上一页</button><span>第 ${info.page} / ${info.pages} 页 · 共 ${info.total} 条</span><button type="button" class="secondary-button" data-page="${info.page+1}" ${info.page>=info.pages?'disabled':''}>下一页</button></nav>`;
}
function archiveLogRow(item){
 const op=item.operation||'messages',status=archiveJobStates[item.status]||item.status||'未记录';
 const info=item.operation?(item.progress?`本阶段 ${item.progress.processed||0} / ${item.progress.total||0}`:''):`${item.count||0} 条消息`;
 const sections=(item.sections||[]).map(s=>[archiveOperationNames[s.key]||s.key,s.error||((s.failed||0)>0?s.failed+' 项失败':'')].filter(Boolean).join(' · '));
 return `<strong>${h(archiveOperationNames[op]||op)}</strong> <span class="archive-job-label" data-status="${h(item.status)}">${h(status)}</span> <small>${h(info)}</small>${item.error||sections.length?`<details><summary>${item.error?'查看错误':'查看分项结果'}</summary>${item.error?`<p>${archiveDisplayHtml(item.error)}</p>`:''}${sections.map(s=>`<p>${archiveDisplayHtml(s)}</p>`).join('')}</details>`:''}`;
}
async function archiveLogs(body){
 let module='all',page=1,generation=0,last='';
 body.innerHTML='<section class="archive-panel"><h2>同步日志</h2><div data-log-modules></div><p>按开始时间排序 · 北京时间</p><div data-log-list></div><p role="status"></p></section>';
 const modules=body.querySelector('[data-log-modules]'),list=body.querySelector('[data-log-list]'),status=body.querySelector('[role=status]');
 function tabs(){modules.innerHTML=archiveModuleBar([['all','全部'],['messages','消息拉取'],['identity','身份同步'],['daily','每日自动更新']],module);}
 async function load(){
  const token=++generation;
  try{
   const result=await api('/wecom-archive/logs?'+new URLSearchParams({module,page}));
   if(!body.isConnected||generation!==token)return;
   const snapshot=module+JSON.stringify(result);page=result.page;status.textContent='';
   if(snapshot===last)return;
   list.innerHTML=(archiveDatedRows(result.items,archiveLogRow)||'<p>该模块尚无同步记录。</p>')+archivePager(result);last=snapshot;
  }catch(error){if(token===generation&&body.isConnected){status.textContent=error.message;}}
 }
 modules.onclick=e=>{const b=e.target.closest('[data-module]');if(!b||b.dataset.module===module)return;module=b.dataset.module;page=1;last='';list.replaceChildren();tabs();load();};
 list.onclick=e=>{const b=e.target.closest('button[data-page]');if(b&&!b.disabled){page=Number(b.dataset.page);load();}};
 tabs();body.archiveRefresh=load;await load();
}
function archivePagedTable(headers,records,renderRow,section,pages){
 const host=document.createElement('div');
 function draw(){
  const total=records.length,count=Math.max(1,Math.ceil(total/10)),page=Math.min(count,pages.get(section)||1);
  pages.set(section,page);
  const rows=records.slice((page-1)*10,page*10).map(renderRow);
  host.innerHTML=`<div class="archive-table-wrap"><table class="archive-storage-table" aria-label="${h(section)}"><thead><tr>${headers.map(x=>`<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${rows.join('')||`<tr><td colspan="${headers.length}">暂无记录</td></tr>`}</tbody></table></div>${archivePager({page,pages:count,total})}`;
 }
 host.onclick=e=>{const b=e.target.closest('[data-page]');if(b&&!b.disabled){pages.set(section,Number(b.dataset.page));draw();}};
 draw();return host;
}
async function archiveStorage(body){
 const pages=new Map();
 body.innerHTML=`<section class="archive-panel"><div class="archive-section-heading"><div><h2>存储位置与占用</h2><p>按当前账号的数据权限统计。测量结果按账号、空间和授权范围分别保留最近30次；每日汇总保留90天。</p></div><button type="button" class="secondary-button" id="archive-storage-measure">重新测量并记录</button></div><p id="archive-storage-feedback" role="status"></p><div id="archive-storage-report"></div></section>`;
 const target=body.querySelector('#archive-storage-report'),status=body.querySelector('#archive-storage-feedback'),button=body.querySelector('#archive-storage-measure');
 function row(values){return '<tr>'+values.map(x=>`<td>${archiveDisplayHtml(x)}</td>`).join('')+'</tr>';}
 async function load(force=false){button.disabled=true;status.textContent='正在测量服务器存档…';try{const report=await api('/wecom-archive/storage-usage',{method:force?'POST':'GET',...(force?{body:'{}'}:{})});if(!body.isConnected)return;
  status.textContent='测量时间：'+sentAtLabel(report.measuredAt)+' · 保存设备：'+(report.runtime?.hostname||'OfficeHub后端运行设备')+' · 官方存档数据库：'+report.driver;
  const tables=[];
  function table(section,headers,records,renderRow){
   const index=tables.push(()=>archivePagedTable(headers,records,renderRow,section,pages))-1;
   return '<div data-storage-table="'+index+'"></div>';
  }
  target.innerHTML=`<div class="archive-grid">${archiveCard('消息及资料逻辑大小',archiveBytes(report.logicalBytes),'应用JSON记录口径，非数据库实际占用')}${archiveCard('已缓存附件实际占用',archiveBytes(report.attachmentDiskBytes),'服务器加密文件字节')}${archiveCard('已测量的网站文件总量',archiveBytes(report.physicalFilesBytes),'含附件、数据库文件和索引备份；共享文件含其他模块，不含外部MySQL文件')}${archiveCard('数据库位置',report.databaseLocation,'详细服务器路径仅系统管理员可见')}</div><h3>实际保存位置</h3>${table('实际保存位置',['内容','保存方式','实际位置'],(report.locations||[]),x=>row([x.label,x.storage,x.location]))}<h3>消息与身份记录</h3>${table('消息与身份记录',['类别','记录数','逻辑大小','保存位置'],report.categories,x=>row([x.label,x.recordCount,archiveBytes(x.logicalBytes),x.location]))}<h3>服务器文件实际占用</h3>${table('服务器文件实际占用',['文件类别','文件数','磁盘字节','保存位置 / 说明'],report.disk,x=>row([x.label,x.count,archiveBytes(x.bytes),x.location+(x.note?'；'+x.note:'')]))}<h3>附件类型</h3>${table('附件类型',['类型','索引数','已缓存 / 未缓存或不可用','实际文件占用','已知原始大小 / 大小未知数'],report.byType,x=>row([({image:'图片',voice:'语音',video:'视频',file:'文件'})[x.kind],x.count,x.cached+' / '+x.pending,archiveBytes(x.diskBytes),archiveBytes(x.knownPayloadBytes)+' / '+x.unknownPayloadCount]))}<h3>各员工关联占用</h3><p>群聊和内部会话会关联多名员工，下列各行不能直接相加。</p>${table('各员工关联占用',['员工','存档状态','消息数','消息逻辑大小','附件数','附件实际占用'],report.byEmployee.sort(archiveMemberCompare),x=>row([x.name+' · '+x.id,({authorized:'已授权',not_authorized:'未在授权名单中',unknown:'待核实',local:'本地导入'})[x.authorizationStatus]||'待核实',x.messageCount,archiveBytes(x.logicalMessageBytes),x.attachmentCount,archiveBytes(x.attachmentDiskBytes)]))}${report.database?.allocation?`<h3>MySQL共享表分配量</h3><p>${archiveDisplayHtml(report.database.note)}</p>${table('MySQL共享表分配量',['数据库表','数据分配量','索引分配量'],report.database.allocation,x=>row([x.tableName,archiveBytes(x.dataBytes),archiveBytes(x.indexBytes)]))}`:''}${report.database?.error?`<p>${archiveDisplayHtml(report.database.error)}</p>`:''}<h3>最近测量记录</h3>${table('最近测量记录',['时间','消息数','逻辑记录大小','附件实际占用','网站文件实际占用'],report.history,x=>row([sentAtLabel(x.measuredAt),x.messageCount??'未记录',archiveBytes(x.logicalBytes),archiveBytes(x.attachmentDiskBytes),archiveBytes(x.physicalFilesBytes)]))}<ul>${report.notes.map(x=>`<li>${archiveDisplayHtml(x)}</li>`).join('')}</ul>`;for(const [i,makeTable] of tables.entries())target.querySelector('[data-storage-table="'+i+'"]').replaceWith(makeTable());
  archiveCapacityPanel(target,report,()=>load(true),pages);
 }catch(error){if(body.isConnected)status.textContent=error.message;}finally{if(body.isConnected)button.disabled=false;}}
 button.onclick=()=>load(true);await load();
}
async function archiveOverview(body){
 const canView=!!archiveCache.access?.scopes?.view,canDelete=!!archiveCache.access?.isSuperadmin;const members=[...(archivePeek('/wecom-archive/members')||[])].sort(archiveMemberCompare);if(!body.isConnected)return;
 body.innerHTML=`<section class="archive-panel"><h2>按时间查看存档</h2><form id="archive-overview-filter" class="archive-overview-filters"><label>开始日期<input name="from" type="date"></label><label>结束日期<input name="to" type="date"></label><label>员工<select name="member"><option value="">全部员工</option>${members.map(m=>`<option value="${h(m.id)}">${archiveDisplayHtml(archiveMemberLabel(m))} · ${h(m.id)}</option>`).join('')}</select></label><label>会话类型<select name="kind"><option value="">全部类型</option><option value="customer">客户单聊</option><option value="internal">内部单聊</option><option value="group">群聊</option></select></label><label>来源<select name="source"><option value="">全部来源</option><option value="wecom">官方存档</option><option value="local">本地导入</option></select></label><button class="secondary-button" type="submit">查询所选范围</button><button class="secondary-button" type="button" id="archive-overview-reset">全部时间</button></form><p>日期按北京时间计算，包含开始和结束当天。点击统计卡片或列表可查看对应记录。</p><p id="archive-overview-status" role="status"></p></section><div class="archive-grid" id="archive-overview-cards"></div><section class="archive-panel"><div class="archive-actions" id="archive-overview-tabs">${[['conversations','会话明细'],['messages','消息明细'],['files','附件文件'],['employees','员工对话']].map(([view,label])=>`<button class="secondary-button" type="button" data-overview-view="${view}">${label}</button>`).join('')}</div><div id="archive-overview-results"></div><div class="archive-actions" id="archive-overview-pages"></div></section>${canDelete?`<section class="archive-panel archive-cleanup"><h2>删除所选范围的数据</h2><p>先在上方查询日期、员工和来源，再预览影响范围。删除只处理服务器存档及本地导入的服务器副本。</p><label>删除内容<select id="archive-overview-delete-mode"><option value="media">仅附件，保留聊天文字</option><option value="messages">聊天记录及其附件</option></select></label><div class="archive-checks" id="archive-overview-delete-types">${[['image','图片'],['voice','语音'],['video','视频'],['file','文件及其他附件']].map(([type,label])=>`<label><input type="checkbox" value="${type}" checked>${label}</label>`).join('')}</div><label class="archive-checkbox"><input id="archive-overview-delete-all" type="checkbox">没有日期、员工限制时，明确选择全部存档</label><div class="archive-actions"><button type="button" class="secondary-button" id="archive-overview-delete-selected" disabled>预览删除选中的附件</button><button type="button" class="secondary-button" id="archive-overview-delete-preview">预览删除查询范围</button><button type="button" class="archive-danger" id="archive-overview-delete-apply" disabled>确认删除</button></div><p id="archive-overview-delete-status" role="status"></p></section>`:''}`;
 const form=body.querySelector('#archive-overview-filter'),status=body.querySelector('#archive-overview-status'),results=body.querySelector('#archive-overview-results'),cards=body.querySelector('#archive-overview-cards'),pages=body.querySelector('#archive-overview-pages');
 body.classList.add('archive-overview-compact');const detailPanel=results.parentElement;detailPanel.classList.add('archive-overview-detail-panel');results.before(pages);pages.classList.add('archive-detail-pagination');results.setAttribute('role','region');results.setAttribute('aria-label','存档明细列表');
 const sizeControl=document.createElement('label');sizeControl.className='archive-detail-page-size';sizeControl.innerHTML='每页 <select aria-label="每页条数"><option value="10">10 条</option><option value="20" selected>20 条</option><option value="50">50 条</option></select>';body.querySelector('#archive-overview-tabs').append(sizeControl);
 const maintenance=body.querySelector('.archive-cleanup');if(maintenance){const fold=document.createElement('details');fold.className='archive-overview-maintenance';fold.innerHTML='<summary>存档清理与删除（按需展开）</summary>';maintenance.before(fold);fold.append(maintenance);}
 let filters={},view='conversations',offset=0,generation=0,snapshot='',selected=new Set(),fileRows=[],approved=null,loading=false,previewing=false,previewRevision=0;
 let overviewSort='recent',pageSize=20,latestSummary=null,summaryRange=null;
 sizeControl.querySelector('select').onchange=event=>{pageSize=Number(event.target.value);offset=0;results.scrollTop=0;invalidate();load();};
 const query=()=>new URLSearchParams(Object.entries(filters).filter(([,v])=>v));
 const dateTools=document.createElement('div');dateTools.className='archive-quick-tools';dateTools.innerHTML='<span>快捷时间：</span>'+[[1,'近一个月'],[3,'近三个月'],[6,'近半年']].map(([months,label])=>`<button type="button" class="secondary-button" data-recent-months="${months}">${label}</button>`).join('');form.after(dateTools);
 dateTools.querySelectorAll('[data-recent-months]').forEach(button=>button.onclick=()=>{const dates=archiveRecentRange(Number(button.dataset.recentMonths));form.elements.from.value=dates.from;form.elements.to.value=dates.to;filters=Object.fromEntries(new FormData(form));offset=0;invalidate();load();});
 if(canDelete){const mediaTools=document.createElement('div');mediaTools.className='archive-quick-tools';mediaTools.innerHTML=[['video','全部视频'],['voice','全部音频'],['image','全部图片'],['all','全部附件']].map(([type,label])=>`<button type="button" class="secondary-button" data-cleanup-kind="${type}">选择范围内${label}</button>`).join('');body.querySelector('#archive-overview-delete-types').after(mediaTools);mediaTools.querySelectorAll('[data-cleanup-kind]').forEach(button=>button.onclick=()=>{body.querySelector('#archive-overview-delete-mode').value='media';body.querySelector('#archive-overview-delete-types').hidden=false;body.querySelectorAll('#archive-overview-delete-types input').forEach(input=>input.checked=button.dataset.cleanupKind==='all'||input.value===button.dataset.cleanupKind);invalidate();body.querySelector('#archive-overview-delete-status').textContent='已选择查询范围内'+button.textContent.replace('选择范围内','')+'，适用于全部分页。请先预览，再确认删除。';});}
 const selectedButton=body.querySelector('#archive-overview-delete-selected'),applyButton=body.querySelector('#archive-overview-delete-apply'),deleteStatus=body.querySelector('#archive-overview-delete-status');
 function invalidate(){previewRevision++;approved=null;if(applyButton)applyButton.disabled=true;if(deleteStatus)deleteStatus.textContent='';}
 function changedFilter(){invalidate();}
 form.addEventListener('input',changedFilter);form.addEventListener('change',changedFilter);
 function selectedState(){if(selectedButton)selectedButton.disabled=!selected.size;}
 function openConversation(conversation,member='',around=''){archiveOpenConversation({...filters,conversation,member:member||filters.member||'',around});}
 const buttonCard=(label,value,target)=>`<button type="button" class="archive-card archive-card-link" data-overview-view="${target}"><small>${archiveDisplayHtml(label)}</small><strong>${archiveDisplayHtml(value)}</strong><span>点击查看明细 →</span></button>`;
 function drawSummary(summary){
  if(!summary)return;
   status.textContent=`${filters.from||'最早记录'} 至 ${filters.to||'最新记录'} · ${summary.total} 条消息 · ${summary.mediaCount||0} 个附件`;
   cards.innerHTML=buttonCard('范围内消息',summary.total,'messages')+buttonCard('有对话的员工',summary.activeMembers??summary.byMember.filter(x=>x.count).length,'employees')+buttonCard('客户与内部单聊',summary.conversations,'conversations')+buttonCard('群聊会话',summary.groupConversations,'groups')+buttonCard('附件文件',summary.mediaCount||0,'files')+buttonCard('附件存储',archiveBytes(summary.mediaBytes),'files');
   cards.querySelectorAll('[data-overview-view]').forEach(button=>button.onclick=()=>switchView(button.dataset.overviewView));
 }
 async function load(background=false){
  const current=++generation,params=query(),qs=params.size?'?'+params:'',range=query().toString(),requestedView=view;
  if(!background){loading=true;invalidate();status.textContent='明细在后台更新，当前内容可继续查看';results.setAttribute('data-refreshing','true');}
  body.querySelectorAll('#archive-overview-tabs [data-overview-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.overviewView===view)));
  if(summaryRange!==range){summaryRange=range;latestSummary=null;cards.innerHTML='<small class="archive-stat-pending">所选范围的统计在后台读取，明细优先显示。</small>';}
  const statsUrl='/wecom-archive/stats'+qs,listParams=query();if(view==='files'||view==='messages'){listParams.set('offset',String(offset));listParams.set('limit',String(pageSize));}
  const endpoint=view==='files'?'files':view==='messages'?'messages':'conversations',listUrl='/wecom-archive/'+endpoint+(listParams.size?'?'+listParams:'');
  const valid=()=>body.isConnected&&current===generation&&range===query().toString()&&requestedView===view;
  // Send the selected detail request first; statistics never gate its display.
  const listRequest=canView&&view!=='employees'?archiveRead(listUrl,{force:background,stale:!background}):null;
  if(listRequest)listRequest.catch(()=>{});
  const known=archivePeek(statsUrl);if(known){latestSummary=known;drawSummary(known);}
  const summaryRequest=(async()=>{if(listRequest)await new Promise(resolve=>setTimeout(resolve,60));return archiveRead(statsUrl,{force:background,ttl:15000,stale:!background});})();
  void summaryRequest.then(summary=>{if(valid()){latestSummary=summary;drawSummary(summary);}}).catch(error=>{if(valid())status.textContent='明细可继续查看；统计暂未更新：'+error.message;});
  try{
   if(view==='employees'||!canView){const summary=await summaryRequest;if(valid()){latestSummary=summary;drawSummary(summary);paint(summary,null,background);}}
   else{const data=await listRequest;if(!valid())return;paint(latestSummary,data,background);if(!latestSummary)status.textContent='明细已读取，统计在后台更新';}
   // A warm page is usable immediately, then the same in-flight read updates it.
   for(const [url,isStats]of [[listUrl,false],[statsUrl,true]]){const pending=archiveReads.get(archiveScopeKey()+url)?.pending;if(pending)void pending.then(value=>{if(!valid())return;if(isStats){latestSummary=value;drawSummary(value);if(view==='employees')paint(value,null,true);}else if(view!=='employees')paint(latestSummary,value,true);}).catch(()=>{});}
  }catch(error){if(valid())status.textContent=error.message;}
  finally{if(current===generation){loading=false;results.inert=false;results.removeAttribute('data-refreshing');}}
 }
 function paint(summary,data,background=false){
   const signature=JSON.stringify({data:view==='employees'?summary?.byMember:data,view,offset,filters});if(background&&signature===snapshot)return;snapshot=signature;invalidate();
   body.querySelectorAll('#archive-overview-tabs [data-overview-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.overviewView===view)));
   pages.innerHTML='';selected.clear();fileRows=[];selectedState();
   if(!canView){results.innerHTML='<p>当前账号可以查看统计，尚未获得聊天记录查看权限。</p>';return;}
   if(view==='employees'){
    results.innerHTML=summary.byMember.filter(x=>x.count>0).slice(offset,offset+pageSize).map(employee=>`<button type="button" class="archive-list-row archive-member-row" data-overview-member="${h(employee.memberId)}"><b>${archiveDisplayHtml(employee.name||'待识别员工')}</b><span>${employee.count} 条消息 · ${employee.conversations||0} 个会话 · 查看他的对话 →</span></button>`).join('')||archiveEmpty('所选范围没有员工对话。');
    results.querySelectorAll('[data-overview-member]').forEach(button=>button.onclick=()=>archiveOpenConversation({...filters,member:button.dataset.overviewMember}));pagination(summary.byMember.filter(x=>x.count>0).length,offset,pageSize);return;
   }
   if(view==='files'){
    fileRows=data.items;results.innerHTML=`<div class="archive-table-wrap"><table class="archive-file-table"><thead><tr>${canDelete?'<th><input id="archive-overview-select-all" type="checkbox" aria-label="选择本页附件"></th>':''}<th>附件</th><th>员工 / 发送者</th><th>消息时间</th><th>操作</th></tr></thead><tbody>${data.items.map(file=>`<tr>${canDelete?`<td><input type="checkbox" data-file-select="${h(file.id)}" aria-label="选择 ${h(file.filename)}"></td>`:''}<td><b>${archiveDisplayHtml(file.filename||'附件')}</b><small>${archiveTypeLabel(file.kind)} · ${file.size==null?'大小待获取':(file.size/1024).toFixed(1)+' KB'} · ${file.source==='local'?'本地导入':'官方存档'}</small><details class="archive-file-location"><summary>${file.storage?.stored?'已缓存 · '+archiveBytes(file.storage.diskBytes):'按需读取 / 尚未缓存'}</summary><small>${file.storage?.path?h(file.storage.path):'具体存储位置仅管理员可见'}</small></details></td><td>${archiveDisplayHtml(file.employee?.name||'待识别员工')}<small>发送者：${h(file.sender?.name||'待识别发送者')}</small></td><td>${archiveDisplayHtml(sentAtLabel(file.sentAt))}</td><td><button type="button" class="secondary-button" data-file-chat="${h(file.id)}">查看会话</button>${archiveCache.access?.scopes?.download&&!archiveCache.access?.textOnly?`<a href="/api/wecom-archive/media/${encodeURIComponent(file.id)}?${archiveWorkspaceQuery()}&view=1" target="_blank" rel="noopener noreferrer">打开文件</a>`:''}${canDelete?`<button type="button" class="archive-danger" data-file-delete="${h(file.id)}">预览删除</button>`:''}</td></tr>`).join('')}</tbody></table></div>${data.items.length?'':archiveEmpty('所选范围没有附件。')}`;
    results.querySelectorAll('[data-file-select]').forEach(box=>box.onchange=()=>{box.checked?selected.add(box.dataset.fileSelect):selected.delete(box.dataset.fileSelect);invalidate();selectedState();});
    const all=results.querySelector('#archive-overview-select-all');if(all)all.onchange=()=>{results.querySelectorAll('[data-file-select]').forEach(box=>{box.checked=all.checked;box.checked?selected.add(box.dataset.fileSelect):selected.delete(box.dataset.fileSelect);});invalidate();selectedState();};
    results.querySelectorAll('[data-file-chat]').forEach(button=>button.onclick=()=>{const file=fileRows.find(x=>x.id===button.dataset.fileChat);openConversation(file.conversationId,file.memberId,file.messageId);});
    results.querySelectorAll('[data-file-delete]').forEach(button=>button.onclick=()=>{const file=fileRows.find(x=>x.id===button.dataset.fileDelete);previewDelete({mode:'media',types:[file.kind],mediaIds:[file.id]});});
    pagination(data.total,offset,pageSize);return;
   }
   if(view==='messages'){
    results.innerHTML=data.items.map(message=>`<button type="button" class="archive-list-row archive-message-row" data-overview-message="${h(message.id)}"><span><b>${archiveDisplayHtml(message.employee?.name||'待识别员工')} / ${h(message.customer?.name||'内部或群聊')}</b><small>${archiveDisplayHtml(message.sender?.name||'待识别发送者')} · ${h(sentAtLabel(message.sentAt))} · ${archiveTypeLabel(message.type)}</small><small>${archiveDisplayHtml(message.summary)}</small></span><span>查看会话 →</span></button>`).join('')||archiveEmpty('所选范围没有消息。');
    results.querySelectorAll('[data-overview-message]').forEach(button=>button.onclick=()=>{const message=data.items.find(x=>x.id===button.dataset.overviewMessage);openConversation(message.conversationId,message.employee?.id,message.id);});
    pagination(data.total,offset,pageSize);return;
   }
   const rows=archiveSortConversations((data||[]).filter(c=>view!=='groups'||c.kind==='group'),overviewSort);results.innerHTML=archiveSortSelect(overviewSort)+(rows.slice(offset,offset+pageSize).map(conversation=>`<button type="button" class="archive-list-row archive-member-row" data-overview-conversation="${h(conversation.id)}"><span><b>${archiveDisplayHtml(conversation.name||'待识别会话')}</b><small>${archiveDisplayHtml(conversation.employee?.name||'待识别员工')} · ${h(({customer:'客户单聊',internal:'内部单聊',group:'群聊'})[conversation.kind]||'会话')} · ${h(sentAtLabel(conversation.lastMessageAt))}</small><small>${archiveDisplayHtml(conversation.lastSummary||'')}</small></span><span>${conversation.messageCount||0} 条 · 查看会话 →</span></button>`).join('')||archiveEmpty('所选范围没有会话。'));results.querySelector('[data-archive-sort]').onchange=e=>{overviewSort=e.target.value;offset=0;load();};results.querySelectorAll('[data-overview-conversation]').forEach(button=>button.onclick=()=>{const conversation=rows.find(x=>x.id===button.dataset.overviewConversation);openConversation(conversation.id,conversation.memberId);});pagination(rows.length,offset,pageSize);
 }
 function addPageButton(label,action,disabled=false){const button=document.createElement('button');button.className='secondary-button';button.type='button';button.textContent=label;button.disabled=disabled;button.onclick=()=>{if(button.isConnected&&!button.disabled)action();};pages.append(button);}
 function pagination(total,start,size){const count=Math.max(1,Math.ceil(total/size)),info=document.createElement('span');info.className='archive-detail-page-info';info.textContent='共 '+total+' 条 · 第 '+(Math.floor(start/size)+1)+' / '+count+' 页';pages.append(info);addPageButton('上一页',()=>{offset=Math.max(0,start-size);results.scrollTop=0;load();},start===0);addPageButton('下一页',()=>{offset=start+size;results.scrollTop=0;load();},start+size>=total);if(count>2){const jump=document.createElement('label');jump.className='archive-detail-jump';jump.innerHTML='跳至 <input type="number" min="1" max="'+count+'" value="'+(Math.floor(start/size)+1)+'" aria-label="跳转页码"> 页';const input=jump.querySelector('input'),go=()=>{const next=Math.min(count,Math.max(1,Math.floor(Number(input.value)||1)))-1;if(next*size===offset)return;offset=next*size;results.scrollTop=0;load();};input.onchange=go;input.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();go();}};pages.append(jump);}} 
 function switchView(next){view=next;offset=0;results.scrollTop=0;invalidate();load();}
 form.onsubmit=event=>{event.preventDefault();filters=Object.fromEntries(new FormData(form));offset=0;invalidate();load();};
 body.querySelector('#archive-overview-reset').onclick=()=>{form.reset();filters={};offset=0;invalidate();load();};
 body.querySelectorAll('#archive-overview-tabs [data-overview-view]').forEach(button=>button.onclick=()=>switchView(button.dataset.overviewView));
 async function previewDelete(extra={}){
  if(!canDelete)return;if(loading||previewing){deleteStatus.textContent='正在查询，请稍后再预览。';return;}invalidate();const ticket=previewRevision;const mode=body.querySelector('#archive-overview-delete-mode').value,types=[...body.querySelectorAll('#archive-overview-delete-types input:checked')].map(x=>x.value),all=body.querySelector('#archive-overview-delete-all').checked;
  const draft=Object.fromEntries(new FormData(form));if(['from','to','member','source','kind'].some(key=>(draft[key]||'')!==(filters[key]||''))){deleteStatus.textContent='筛选已修改，请先点击“查询所选范围”。';return;}
  const selection={...filters,mode,types,all,...extra};if(!selection.from&&!selection.to&&!selection.member&&!selection.mediaIds?.length&&!all){deleteStatus.textContent='请选择日期或员工，或明确勾选全部存档。';return;}
  const current=generation;previewing=true;deleteStatus.textContent='正在预览影响范围…';
  try{const counts=await api('/wecom-archive/cleanup/preview',{method:'POST',body:JSON.stringify(selection)});if(!body.isConnected||current!==generation||ticket!==previewRevision)return;deleteStatus.textContent=`范围：${selection.from||'最早'} 至 ${selection.to||'最新'}；${counts.messages} 条聊天记录、${counts.affectedMessages} 条受影响消息、${counts.media} 个附件。${selection.mode==='media'?'保留聊天文字。':''}`;if(counts.messages||counts.media||counts.affectedMessages){approved={selection,counts};applyButton.disabled=false;}}
  catch(error){if(ticket===previewRevision)deleteStatus.textContent=error.message;}finally{previewing=false;}
 }
 if(canDelete){
  body.querySelector('#archive-overview-delete-preview').onclick=()=>previewDelete();selectedButton.onclick=()=>previewDelete({mode:'media',mediaIds:[...selected]});
  body.querySelector('#archive-overview-delete-mode').onchange=event=>{body.querySelector('#archive-overview-delete-types').hidden=event.target.value!=='media';invalidate();};
  body.querySelectorAll('#archive-overview-delete-types input,#archive-overview-delete-all').forEach(input=>input.onchange=invalidate);
  applyButton.onclick=async()=>{if(!approved)return;const {selection,counts}=approved;if(!window.confirm(`确认删除预览范围内的 ${counts.messages} 条聊天记录、${counts.media} 个附件？此操作无法撤销。`))return;applyButton.disabled=true;try{await api('/wecom-archive/cleanup/apply',{method:'POST',body:JSON.stringify({...selection,confirm:'DELETE',fingerprint:counts.fingerprint,expectedMessages:counts.messages,expectedAffectedMessages:counts.affectedMessages,expectedMedia:counts.media})});approved=null;archiveInvalidateReads();await load();deleteStatus.textContent='删除完成，已刷新所选范围。';}catch(error){approved=null;deleteStatus.textContent=error.message;}};
 }
 if(canView)void archiveRead('/wecom-archive/members',{stale:true}).then(next=>{if(body.isConnected){const selected=form.elements.member.value;archiveMergeRows(members,next);form.elements.member.innerHTML='<option value="">全部员工</option>'+members.sort(archiveMemberCompare).map(member=>'<option value="'+h(member.id)+'">'+archiveDisplayHtml(archiveMemberLabel(member))+'</option>').join('');form.elements.member.value=selected;}}).catch(()=>{});
 body.archiveReady=true;body.archiveRefresh=()=>approved||previewing||loading?Promise.resolve():load(true);await load();
}
