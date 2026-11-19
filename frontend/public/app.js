const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const page = $('.page-wrap');
const homeMarkup = page.innerHTML;
const modal = $('#create-modal');
const channelModal = $('#channel-modal');
const toast = $('#toast');
const root = $('#wizard-root');
const API_BASE = location.protocol === 'file:' ? 'http://127.0.0.1:8787/api' : '/api';
const accessParams = new URLSearchParams(location.search);
const accessToken = accessParams.get('access_token');
if (accessToken) { try { sessionStorage.setItem('officehubApiToken', accessToken); } catch {} if (history.replaceState) history.replaceState(null, '', location.pathname + location.hash); }
let state = { channels: [], flows: [], trash: [], runs: [], meetings: [], docs: [], settings: {}, alerts: [], ops: {} };
let currentPage = 'overview';
let flowFilter = 'all';
let step = 1;
let draft = { trigger: 'manual', format: 'text' };
let channelTicket = null;

const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const triggerName = trigger => ({ manual: '手动触发', schedule: '定时触发', event: '事件触发',test:'编辑器测试' }[trigger] || trigger);
const eventUrl = flow => `${location.protocol === 'file:' ? 'http://127.0.0.1:8787' : location.origin}/api/hooks/${flow.id}/${flow.eventToken}`;

function say(message) { toast.textContent = message; toast.classList.add('show'); clearTimeout(say.timer); say.timer = setTimeout(() => toast.classList.remove('show'), 3000); }
async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  try { const token = sessionStorage.getItem('officehubApiToken'); if (token) headers['x-officehub-key'] = token; } catch {}
  const response = await fetch(API_BASE + url, { ...options, headers, mode: location.protocol === 'file:' ? 'cors' : 'same-origin', cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '请求失败');
  return data;
}
function connectionError(message) { $('#connection-banner').hidden = false; $('#connection-message').textContent = message; }
function connectionOk() { $('#connection-banner').hidden = true; }
async function refresh() { try { state = await api('/state'); connectionOk(); } catch (error) { connectionError(`无法连接后端：${error.message}`); return; } if(!modal.classList.contains('show')&&!channelModal.classList.contains('show')&&!page.querySelector('input:focus,textarea:focus,select:focus')&&!page.querySelector('.form-card:not([hidden])')) { try { render(); } catch(e) { console.error('页面渲染失败',e); say('页面渲染异常：'+e.message); } } }
function setText(selector, value) { const element = $(selector); if (element) element.innerHTML = value; }
function setNav(name) { currentPage = name; const labels = { overview:'工作台', automations:'自动化中心', channels:'沟通渠道', runs:'运行记录', meetings:'会议与待办', knowledge:'知识与文件', settings:'设置' }; $('#crumb').textContent = labels[name] || '工作台'; $$('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.page === name)); render(); }
function render() { if (currentPage === 'overview') renderHome(); else if (currentPage === 'automations') renderAutomations(); else if (currentPage === 'channels') renderChannels(); else if (currentPage === 'runs') renderRuns(); else if (currentPage === 'meetings') renderMeetings(); else if (currentPage === 'knowledge') renderKnowledge(); else renderSettings(); }

function flowRow(flow) {
  const icon = flow.trigger === 'schedule' ? '◷' : flow.trigger === 'event' ? '⌁' : '⚡';
  const action = flow.trigger === 'manual' ? `<button class="run-now" data-run="${flow.id}" ${flow.enabled ? '' : 'disabled'}>▶ 运行</button>` : flow.trigger === 'event' ? `<button class="run-now event-copy" data-event="${flow.id}">复制地址</button>` : `<span class="run-time">${flow.nextRunAt ? '下次 ' + new Date(flow.nextRunAt).toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '已暂停'}</span>`;
  return `<article class="automation-row"><div class="automation-icon ${flow.trigger === 'schedule' ? 'icon-violet' : flow.trigger === 'event' ? 'icon-blue' : 'icon-orange'}">${icon}</div><div class="automation-main"><b>${h(flow.name)}</b><span>${h(flow.triggerLabel)} · ${h(flow.channelName)}</span></div>${action}<button class="toggle ${flow.enabled ? 'on' : ''}" data-toggle="${flow.id}"></button></article>`;
}
function channelCard(channel) { return `<div class="channel-card"><div class="channel-logo wecom-logo"><span>●</span><i>●</i></div><div class="channel-info"><b>${h(channel.name)}</b><span>${channel.status==='verified'?'已验证':channel.status==='error'?'复测失败':'待验证'} · 官方机器人</span></div><button class="more-button" data-remove="${channel.id}">×</button></div>`; }
function runRow(run) { return `<div class="activity-row"><div class="activity-status ${run.success ? 'success' : 'waiting'}">${run.success ? '✓' : '!'}</div><div class="activity-main"><b>${h(run.name)}</b><span>${h(run.channel)} · ${h(new Date(run.startedAt).toLocaleString('zh-CN'))}</span></div><span class="result-label ${run.success ? '' : 'muted'}">${run.success ? '发送成功' : run.status==='unknown'?'待确认':run.status==='running'||run.status==='preparing'?'发送中':'失败'}</span></div>`; }
function pageHeader(kicker, title, description, action = '') { return `<div class="module-header"><div><div class="section-kicker">${kicker}</div><h2>${title}</h2><p>${description}</p></div>${action}</div>`; }

function renderHome() {
  page.innerHTML = homeMarkup;
  $('.automation-list').innerHTML = state.flows.length ? state.flows.slice(0, 5).map(flowRow).join('') : '<div class="empty-state">暂无流程，创建一个自动化开始吧。</div>';
  $('.channel-grid').innerHTML = state.channels.map(channelCard).join('') + '<button class="channel-add" id="add-channel"><span>＋</span><b>添加机器人</b><small>企业微信 Webhook</small></button>';
  $('.activity-list').innerHTML = state.runs.slice(0, 5).map(runRow).join('') || '<div class="empty-state">运行记录会显示在这里。</div>';
  setText('#stat-automations', String(state.flows.length).padStart(2, '0') + ' <small>个</small>');
  setText('#stat-runs', String(state.runs.length).padStart(2, '0') + ' <small>次</small>');
  setText('#stat-channels', String(state.channels.length).padStart(2, '0') + ' <small>个</small>');
  bindPageActions();
}
function renderAutomations() {
  hideMessagePopover();
  if(flowFilter==='trash'){renderRecycleBin();return;}
  page.innerHTML = pageHeader('AUTOMATION CENTER', '自动化中心', '创建流程、设置触发器并通过企业微信群机器人执行通知。', '<button class="primary-button" data-open-create>＋ 创建自动化</button>') + `<div class="module-toolbar"><span class="filter-pill active">全部 ${state.flows.length}</span><span class="filter-pill">已启用 ${state.flows.filter(f => f.enabled).length}</span><span class="filter-pill">定时 ${state.flows.filter(f => f.trigger === 'schedule').length}</span><span class="filter-pill">事件 ${state.flows.filter(f => f.trigger === 'event').length}</span></div><section class="module-card"><div class="table-head"><span>流程</span><span>触发方式</span><span>发送渠道</span><span>状态</span><span>操作</span></div>${state.flows.map(flow => `<div class="table-row"><div><b>${h(flow.name)}</b><small>${h(flow.message || '')}</small></div><span>${h(flow.triggerLabel)}</span><span>${h(flow.channelName)}</span><span class="status-text ${flow.enabled ? 'good' : ''}">${flow.enabled ? '运行中' : '已暂停'}</span><div class="row-actions">${flow.trigger === 'manual' ? `<button data-run="${flow.id}">运行</button>` : flow.trigger === 'event' ? `<button class="event-copy" data-event="${flow.id}">复制地址</button>` : ''}<button data-toggle="${flow.id}">${flow.enabled ? '暂停' : '启用'}</button><button data-delete-flow="${flow.id}">删除</button></div></div>`).join('') || '<div class="module-empty">还没有自动化流程。</div>'}</section>`;
  page.querySelectorAll('.table-row').forEach((row,index)=>{
    const f=state.flows[index];
    attachMessagePreview(row.querySelector('small'),f);
    row.hidden=flowFilter==='enabled'?!f.enabled:flowFilter==='schedule'?f.trigger!=='schedule':flowFilter==='event'?f.trigger!=='event':false;
    const controls=row.querySelector('.row-actions');
    const edit=document.createElement('button');edit.textContent='编辑';edit.onclick=()=>editFlow(f);controls.prepend(edit);
    if(f.trigger==='schedule'){const summary=document.createElement('small');summary.textContent=scheduleSummary(f);row.firstElementChild.append(summary);}
    if(f.trigger!=='manual'){const run=document.createElement('button');run.textContent='立即运行';run.dataset.run=f.id;controls.append(run);}
  });
  page.querySelectorAll('.filter-pill').forEach((pill,i)=>{const filter=['all','enabled','schedule','event'][i];pill.classList.toggle('active',filter===flowFilter);pill.tabIndex=0;pill.setAttribute('role','button');pill.onclick=()=>{flowFilter=filter;renderAutomations()};pill.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pill.click()}};});
  const bin=document.createElement('button');bin.type='button';bin.className='filter-pill recycle-tab';bin.textContent='回收站 '+(state.trash||[]).length;bin.onclick=()=>{flowFilter='trash';renderAutomations()};page.querySelector('.module-toolbar').append(bin);
  bindPageActions();
}
function renderRecycleBin(){
  const trash=state.trash||[];
  page.innerHTML=pageHeader('RECYCLE BIN','自动化回收站','删除的任务保留 30 天，期间可以恢复。恢复后保持暂停，可检查配置后再启用。','<button type="button" class="secondary-button" id="back-to-flows">返回自动化</button>')+`<section class="module-card"><div class="table-head"><span>任务与消息</span><span>移入时间</span><span>自动清理时间</span><span>剩余保留</span><span>操作</span></div>${trash.map(f=>`<div class="table-row"><div><b>${h(f.name)}</b><small>${h(f.message)}</small></div><span>${h(new Date(f.deletedAt).toLocaleString('zh-CN'))}</span><span>${h(new Date(f.purgeAt).toLocaleString('zh-CN'))}</span><span class="status-text">${Math.max(1,Math.ceil((Date.parse(f.purgeAt)-Date.now())/86400000))} 天</span><div class="row-actions"><button type="button" data-restore-flow="${f.id}">恢复任务</button></div></div>`).join('')||'<div class="module-empty">回收站为空。移入回收站的任务不会执行或发送消息。</div>'}</section>`;
  $('#back-to-flows').onclick=()=>{flowFilter='all';renderAutomations()};
  page.querySelectorAll('.table-row').forEach((row,i)=>attachMessagePreview(row.querySelector('small'),trash[i]));
  $$('[data-restore-flow]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await api('/flows/'+b.dataset.restoreFlow+'/restore',{method:'POST',body:'{}'});await refresh();say('已恢复到自动化中心，当前为暂停状态')}catch(e){say(e.message);b.disabled=false}});
}
let messagePopover=null,messageAnchor=null,popoverTimer;
function hideMessagePopover(){clearTimeout(popoverTimer);if(messagePopover)messagePopover.hidden=true;if(messageAnchor)messageAnchor.setAttribute('aria-expanded','false');messageAnchor=null;}
function attachMessagePreview(element,flow){
  if(!element)return;element.classList.add('message-snippet');element.tabIndex=0;element.setAttribute('role','button');element.setAttribute('aria-label','查看完整消息：'+flow.name);element.setAttribute('aria-expanded','false');
  const show=()=>{
    clearTimeout(popoverTimer);
    if(!messagePopover){messagePopover=document.createElement('aside');messagePopover.id='full-message-popover';messagePopover.className='full-message-popover';messagePopover.setAttribute('role','tooltip');messagePopover.hidden=true;document.body.append(messagePopover);messagePopover.onmouseenter=()=>clearTimeout(popoverTimer);messagePopover.onmouseleave=()=>{popoverTimer=setTimeout(hideMessagePopover,160)};}
    if(messageAnchor&&messageAnchor!==element)messageAnchor.setAttribute('aria-expanded','false');
    messageAnchor=element;element.setAttribute('aria-expanded','true');element.setAttribute('aria-describedby',messagePopover.id);
    messagePopover.replaceChildren();const title=document.createElement('strong');title.textContent=flow.name+' · 完整消息';const content=document.createElement('div');content.className='full-message-content';content.textContent=flow.message||'（空消息）';const hint=document.createElement('small');hint.textContent='显示原始消息模板；时间与问候语变量在发送时替换。';messagePopover.append(title,content,hint);messagePopover.hidden=false;
    const rect=element.getBoundingClientRect(),width=Math.min(520,window.innerWidth-32);messagePopover.style.width=width+'px';messagePopover.style.left=Math.max(16,Math.min(rect.left,window.innerWidth-width-16))+'px';const height=messagePopover.getBoundingClientRect().height;messagePopover.style.top=Math.max(12,rect.bottom+height+12<window.innerHeight?rect.bottom+8:rect.top-height-8)+'px';
  };
  element.onmouseenter=show;element.onmouseleave=()=>{popoverTimer=setTimeout(hideMessagePopover,160)};element.onfocus=show;element.onblur=hideMessagePopover;element.onclick=show;element.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();show()}if(e.key==='Escape')hideMessagePopover()};
}
document.addEventListener('keydown',e=>{if(e.key==='Escape')hideMessagePopover()});
window.addEventListener('resize',hideMessagePopover);
document.addEventListener('scroll',e=>{if(!messagePopover?.contains(e.target))hideMessagePopover()},true);
document.addEventListener('click',e=>{if(messageAnchor&&!messageAnchor.contains(e.target)&&!messagePopover.contains(e.target))hideMessagePopover()});
function renderChannels() {
  page.innerHTML = pageHeader('OFFICIAL CONNECTIONS', '沟通渠道', '管理企业微信官方群机器人 Webhook，作为自动化流程的发送出口。', '<button class="primary-button" id="add-channel">＋ 添加机器人</button>') + `<section class="channel-manage-grid">${state.channels.map(channel => `<article class="module-card connection-card"><div class="connection-title"><div class="channel-logo wecom-logo"><span>●</span><i>●</i></div><div><h3>${h(channel.name)}</h3><span class="status-text good">● 已连接</span></div></div><div class="masked-webhook">${h(channel.webhookMask)}</div><p>企业微信群机器人 · 官方 Webhook · 密钥已加密保存</p><div class="card-actions"><button data-remove="${channel.id}">移除连接</button><button class="outline-action" data-copy="${channel.webhookMask}">复制掩码</button></div></article>`).join('') || '<div class="module-empty">还没有连接渠道，请添加一个企业微信群机器人。</div>'}</section><section class="module-card channel-guide"><div class="section-kicker">HOW TO CONNECT</div><h3>三步连接企业微信群机器人</h3><div class="guide-steps"><span><i>1</i>在企业微信群中添加群机器人</span><span><i>2</i>复制官方 Webhook 地址</span><span><i>3</i>粘贴到 OfficeHub 并保存</span></div></section>`;
  page.querySelectorAll('.connection-card').forEach((card,index)=>{
    const c=state.channels[index];const badge=card.querySelector('.status-text');badge.textContent=c.status==='verified'?'● 已验证':c.status==='error'?'● 复测失败':'● 待验证';badge.classList.toggle('good',c.status==='verified');
    const info=document.createElement('p');info.textContent=c.verifiedAt?'最近验证：'+new Date(c.verifiedAt).toLocaleString('zh-CN'):'尚无验证记录';card.append(info);
    const btn=document.createElement('button');btn.textContent='发送测试消息';btn.onclick=async()=>{btn.disabled=true;try{const r=await api('/channels/'+c.id+'/test',{method:'POST',body:'{}'});say(r.message)}catch(e){say(e.message)}finally{btn.disabled=false;await refresh()}};card.querySelector('.card-actions').append(btn);
  });
  bindPageActions();
}
function renderRuns() { page.innerHTML = pageHeader('EXECUTION LOG', '运行记录', '查看手动运行、定时任务和事件 Webhook 的真实发送结果。', '<button class="secondary-button" id="refresh-runs">刷新记录</button>') + `<section class="module-card"><div class="table-head run-head"><span>流程</span><span>渠道</span><span>触发方式</span><span>时间</span><span>结果</span></div>${state.runs.map(run => `<div class="table-row run-row"><div><b>${h(run.name)}</b><small>${h(run.error || run.result || '')}</small></div><span>${h(run.channel)}</span><span>${h(triggerName(run.trigger))}</span><span>${h(new Date(run.startedAt).toLocaleString('zh-CN'))}</span><span class="status-text ${run.success ? 'good' : 'bad'}">${run.success ? '成功' : '失败'}</span></div>`).join('') || '<div class="module-empty">还没有运行记录。</div>'}</section>`; bindPageActions(); }
function renderMeetings() { page.innerHTML = pageHeader('MEETINGS & TASKS', '会议与待办', '记录会议安排，把后续行动集中在一个地方。', '<button class="primary-button" id="new-meeting">＋ 新建会议</button>') + `<div class="module-layout"><section class="module-card form-card" id="meeting-form" hidden><h3>新建会议</h3><label class="field-label">会议主题<input id="meeting-title" placeholder="例如：产品周会"></label><div class="two-fields"><label class="field-label">日期<input id="meeting-date" type="date"></label><label class="field-label">时间<input id="meeting-time" type="time" value="10:00"></label></div><label class="field-label">负责人<input id="meeting-owner" value="Leo Su"></label><button class="primary-button" id="save-meeting">保存会议</button></section><section class="module-card meeting-list"><div class="section-kicker">UPCOMING</div>${state.meetings.map(m => `<div class="meeting-item"><div class="meeting-date"><b>${h(m.date.slice(5))}</b><small>${h(m.time)}</small></div><div><b>${h(m.title)}</b><small>${h(m.owner)} · ${h(m.status)}</small></div><button data-delete-meeting="${m.id}">×</button></div>`).join('') || '<div class="module-empty">暂无会议安排。</div>'}</section></div>`; bindPageActions(); }
function renderKnowledge() { page.innerHTML = pageHeader('KNOWLEDGE & FILES', '知识与文件', '保存常用通知模板、流程说明和办公资料。', '<button class="primary-button" id="new-doc">＋ 新建资料</button>') + `<div class="module-layout"><section class="module-card form-card" id="doc-form" hidden><h3>新建资料</h3><label class="field-label">标题<input id="doc-title" placeholder="例如：每日工作提醒模板"></label><label class="field-label">类型<select id="doc-type"><option>消息模板</option><option>流程说明</option><option>会议资料</option></select></label><button class="primary-button" id="save-doc">保存资料</button></section><section class="doc-grid">${state.docs.map(d => `<article class="module-card doc-card"><div class="doc-icon">▤</div><h3>${h(d.title)}</h3><p>${h(d.type)}</p><small>更新于 ${h(new Date(d.updatedAt).toLocaleDateString('zh-CN'))}</small><button data-delete-doc="${d.id}">删除</button></article>`).join('') || '<div class="module-empty">还没有资料。</div>'}</section></div>`; bindPageActions(); }
function renderSettings() {
  const ops=state.ops||{};const alerts=state.alerts||[];
  page.innerHTML = pageHeader('WORKSPACE SETTINGS', '系统设置', '管理工作空间名称、统一时区、存储和运行安全策略。', `<span class="status-text good">● 服务运行正常</span>`) + `<section class="module-card settings-card"><h3>工作空间</h3><label class="field-label">组织名称<input id="setting-company" value="${h(state.settings.company || '栖木科技')}"></label><label class="field-label">统一时区<select id="setting-timezone"><option value="Asia/Shanghai" ${state.settings.timezone === 'Asia/Shanghai' ? 'selected' : ''}>Asia/Shanghai（中国标准时间）</option><option value="UTC" ${state.settings.timezone === 'UTC' ? 'selected' : ''}>UTC</option></select></label><p class="message-help">计划任务、消息变量和运行记录统一使用此时区；数据库保存 UTC 时间点。</p><button class="primary-button" id="save-settings">保存设置</button></section><section class="module-card security-panel"><h3>服务与安全</h3><p>Webhook 由服务端 AES-256-GCM 加密保存；邮箱登录后按管理员、编辑者、只读成员控制接口权限。</p><div class="security-line"><span>接口访问</span><b>${ops.auth==='session'?'邮箱登录 · 角色权限':'访问令牌'}</b></div><div class="security-line"><span>数据库</span><b>${ops.storage==='mysql'?'MySQL · 连接池':'本地 JSON（开发模式）'}</b></div><div class="security-line"><span>任务队列</span><b>${ops.pendingJobs||0} 个待执行 · ${ops.unknownJobs||0} 个待确认</b></div>${ops.storageError?`<p class="status-text bad">数据库写入异常：${h(ops.storageError)}</p>`:''}</section><section class="module-card"><div class="section-kicker">ALERTS</div><h3>日志与告警</h3><p class="message-help">运行记录保存发送结果；失败、调度器异常和重启后无法确认的任务会生成告警。</p>${alerts.filter(a=>!a.acknowledged).map(a=>`<div class="alert-row"><span class="status-text ${a.severity==='error'?'bad':''}">${h(a.severity==='error'?'严重':'提醒')}</span><div><b>${h(a.title)}</b><small>${h(a.message)} · ${h(new Date(a.createdAt).toLocaleString('zh-CN'))}</small></div><button data-ack-alert="${h(a.id)}">已处理</button></div>`).join('')||'<div class="module-empty">暂无未处理告警。</div>'}</section>`; bindPageActions(); }

function bindPageActions() {
  $$('[data-open-create]').forEach(button => button.onclick = openWizard);
  $$('[data-nav]').forEach(button => button.onclick = () => setNav(button.dataset.nav));
  $$('[data-run]').forEach(button => button.onclick = async () => { try { const result = await api(`/flows/${button.dataset.run}/run`, { method:'POST', body:'{}' }); say(result.success ? '官方接口已接受消息' : (result.status==='unknown'?'结果待确认：':'发送失败：') + result.error); refresh(); } catch (e) { say(e.message); } });
  $$('[data-toggle]').forEach(button => button.onclick = async () => { try { await api(`/flows/${button.dataset.toggle}/toggle`, { method:'POST', body:'{}' }); refresh(); } catch (e) { say(e.message); } });
  $$('[data-delete-flow]').forEach(button => button.onclick = async () => { if (!confirm('移入回收站？任务将停止执行，30 天内可以恢复，到期后自动清理。'))return;button.disabled=true;try{await api(`/flows/${button.dataset.deleteFlow}`, { method:'DELETE' });await refresh();say('已移入回收站，30 天内可恢复');}catch(e){say(e.message);button.disabled=false} });
  $$('[data-remove]').forEach(button => button.onclick = async () => { if (confirm('移除这个机器人连接？')) { await api(`/channels/${button.dataset.remove}`, { method:'DELETE' }); refresh(); } });
  $$('[data-event]').forEach(button => button.onclick = () => { const flow = state.flows.find(item => item.id === button.dataset.event); if (flow) navigator.clipboard?.writeText(eventUrl(flow)); say('事件 Webhook 地址已复制'); });
  $('#add-channel')?.addEventListener('click', () => channelModal.classList.add('show'));
  $('#refresh-runs')?.addEventListener('click', refresh);
  $('#new-meeting')?.addEventListener('click', () => $('#meeting-form').hidden = false);
  $('#save-meeting')?.addEventListener('click', saveMeeting);
  $$('[data-delete-meeting]').forEach(button => button.onclick = async () => { await api(`/meetings/${button.dataset.deleteMeeting}`, { method:'DELETE' }); refresh(); });
  $('#new-doc')?.addEventListener('click', () => $('#doc-form').hidden = false);
  $('#save-doc')?.addEventListener('click', saveDoc);
  $$('[data-delete-doc]').forEach(button => button.onclick = async () => { await api(`/docs/${button.dataset.deleteDoc}`, { method:'DELETE' }); refresh(); });
  $('#save-settings')?.addEventListener('click', saveSettings);
  $$('[data-ack-alert]').forEach(button=>button.onclick=async()=>{try{await api('/alerts/'+button.dataset.ackAlert+'/ack',{method:'POST',body:'{}'});await refresh()}catch(e){say(e.message)}});
  $$('[data-copy]').forEach(button => button.onclick = () => { navigator.clipboard?.writeText(button.dataset.copy); say('已复制掩码地址'); });
}
async function saveMeeting() { try { await api('/meetings', { method:'POST', body:JSON.stringify({ title:$('#meeting-title').value, date:$('#meeting-date').value, time:$('#meeting-time').value, owner:$('#meeting-owner').value }) }); say('会议已保存'); refresh(); } catch (e) { say(e.message); } }
async function saveDoc() { try { await api('/docs', { method:'POST', body:JSON.stringify({ title:$('#doc-title').value, type:$('#doc-type').value }) }); say('资料已保存'); refresh(); } catch (e) { say(e.message); } }
async function saveSettings() { try { await api('/settings', { method:'POST', body:JSON.stringify({ company:$('#setting-company').value, timezone:$('#setting-timezone').value }) }); say('设置已保存'); refresh(); } catch (e) { say(e.message); } }

function openWizard() { step = 1; draft = { trigger:'manual', format:'text',times:['09:00'],days:[1] }; modal.classList.add('show'); wizard(); }
function editFlow(flow) {draft=JSON.parse(JSON.stringify(flow));draft.times=[...(flow.times||[flow.time||'09:00'])];draft.days=[...(flow.days||[Number(flow.day??1)])];step=1;modal.classList.add('show');wizard()}
function saveFields() { if ($('#flow-name')) draft.name = $('#flow-name').value; if ($('#flow-channel')) draft.channelId = $('#flow-channel').value; if ($('#flow-message')) draft.message = $('#flow-message').value; if($('#schedule-config')){draft.frequency=$('#freq').value;draft.times=$$('[data-schedule-time]').map(e=>e.value);draft.time=draft.times[0];draft.days=$$('[data-weekday]:checked').map(e=>Number(e.value));draft.day=String(draft.days[0]??1);} }
function saveMessageOptions(){if($('#greeting-mode'))draft.greeting=$('#greeting-mode').value;if($('#mention-mode'))draft.mentionMode=$('#mention-mode').value;if($('#mention-targets'))draft.mentionTargets=$('#mention-targets').value;if($('#preview-clock'))draft.previewClock=$('#preview-clock').value;}
function mentionDescription(){const mode=draft.mentionMode||'none';return mode==='all'?'@所有群成员':mode==='userid'?'@成员账号：'+(Array.isArray(draft.mentionTargets)?draft.mentionTargets.join('、'):draft.mentionTargets||'未填写'):mode==='mobile'?'@手机号：'+(Array.isArray(draft.mentionTargets)?draft.mentionTargets.join('、'):draft.mentionTargets||'未填写'):'不提醒群成员'}
function updateMessagePreview(){
 if(!$('#preview')||!$('#flow-message'))return;
 saveMessageOptions();draft.message=$('#flow-message').value;
 const tz=state.settings.timezone||'Asia/Shanghai';let now=new Date();
 now=OfficeHubMessage.previewInstant($('#preview-clock')?.value||'now',now,tz);
 try{const rendered=OfficeHubMessage.render(draft,{},now,tz);$('#preview').textContent=rendered.content;$('#preview-mentions').textContent=mentionDescription();$('#preview-meta').textContent='时区：'+tz+' · 测试使用所选时段；正式任务按执行时刻计算。固定问候不随时段改变。';}catch(e){$('#preview').textContent=draft.message;$('#preview-meta').textContent=e.message;$('#preview-mentions').textContent=mentionDescription();}
}
function installMessageEditor(){
 if(!draft.message||draft.message==='早上好，今天的工作提醒已更新。'){draft.message='{{问候语}}，今天的工作提醒已更新。';$('#flow-message').value=draft.message;}
 const panel=document.createElement('section');panel.className='message-personalization';panel.innerHTML=`<h3>时间与问候</h3><div class="variable-buttons">${['当前时间','当前日期','当前时刻','星期','问候语'].map(v=>`<button type="button" class="secondary-button" data-insert-variable="${v}">＋ ${v}</button>`).join('')}</div><label class="field-label">问候方式<select id="greeting-mode"><option value="none">不自动添加</option><option value="auto">按时间自动判断</option><option value="morning">早上好</option><option value="noon">中午好</option><option value="evening">晚上好</option></select></label><p class="message-help">自动模式：00:00–10:59 早上好，11:00–17:59 中午好，18:00–23:59 晚上好。默认加在消息开头；插入 {{问候语}} 后可自行决定位置。</p><label class="field-label">@群成员<select id="mention-mode"><option value="none">不提醒</option><option value="userid">指定成员账号（userID）</option><option value="mobile">指定手机号</option><option value="all">所有群成员</option></select></label><label id="mention-targets-label" class="field-label">成员账号或手机号（多个用逗号分隔）<input id="mention-targets" autocomplete="off" placeholder="例如 zhangsan, lisi 或群成员手机号"></label><p class="message-help">@提醒使用文本格式。请填写成员在企业微信中的账号或手机号，普通昵称不能作为账号；本连接不能获取群成员名单。</p>`;
 root.querySelector('.format-switch').after(panel);$('#greeting-mode').value=draft.greeting||'none';$('#mention-mode').value=draft.mentionMode||'none';$('#mention-targets').value=Array.isArray(draft.mentionTargets)?draft.mentionTargets.join(', '):draft.mentionTargets||'';
 const visibility=()=>{$('#mention-targets-label').hidden=!['userid','mobile'].includes($('#mention-mode').value);};visibility();
 $('#greeting-mode').onchange=updateMessagePreview;
 $('#mention-mode').onchange=()=>{saveFields();saveMessageOptions();if(draft.mentionMode!=='none'&&draft.format!=='text'){draft.format='text';say('@提醒已切换为文本消息');wizard();return}visibility();updateMessagePreview();};
 $('#mention-targets').oninput=updateMessagePreview;
 $$('[data-insert-variable]').forEach(b=>b.onclick=()=>{const input=$('#flow-message');input.focus();input.setRangeText('{{'+b.dataset.insertVariable+'}}',input.selectionStart,input.selectionEnd,'end');updateMessagePreview()});
 const clock=document.createElement('label');clock.className='field-label';clock.innerHTML='预览／测试时段（仅测试使用，不修改正式计划）<select id="preview-clock"><option value="now">当前实际时间</option><option value="09:00">模拟早上 09:00</option><option value="12:00">模拟中午 12:00</option><option value="20:00">模拟晚上 20:00</option></select>';
 root.querySelector('.preview-box').before(clock);$('#preview-clock').value=draft.previewClock||'now';$('#preview-clock').onchange=updateMessagePreview;
 const extra=document.createElement('div');extra.innerHTML='<div id="preview-mentions" class="preview-mention"></div><div id="preview-meta" class="message-help"></div>';root.querySelector('.preview-box').append(extra);updateMessagePreview();
}
function scheduleSummary(flow){const days=flow.frequency==='daily'?'每天':flow.frequency==='weekdays'?'周一至周五':(flow.days||[Number(flow.day??1)]).length===7?'每周每天':(flow.days||[Number(flow.day??1)]).map(d=>'周'+['日','一','二','三','四','五','六'][d]).join('、');return days+' '+(flow.times||[flow.time||'09:00']).join('、')}
function scheduleEditor(){
 const selected=draft.frequency==='daily'?[0,1,2,3,4,5,6]:draft.frequency==='weekdays'?[1,2,3,4,5]:(draft.days||[1]);
 const config=document.createElement('section');config.id='schedule-config';config.innerHTML=`<h3>发送计划</h3><p class="security-note">同一个机器人可以被多个任务共用。本任务也可以添加多个发送时间，各时间发送同一条消息；不同内容请新建独立任务。</p><label class="field-label">重复周期<select id="freq"><option value="daily">每天</option><option value="weekdays">周一至周五</option><option value="weekly">每周自选日期</option></select></label><div class="field-label">每周执行日（可多选）</div><div class="weekday-actions"><button type="button" data-days="all" class="secondary-button">每天／全选</button><button type="button" data-days="work" class="secondary-button">工作日</button></div><div class="weekday-grid">${[1,2,3,4,5,6,0].map(d=>`<label><input type="checkbox" data-weekday value="${d}" ${selected.includes(d)?'checked':''}>周${['日','一','二','三','四','五','六'][d]}</label>`).join('')}</div><div class="field-label">发送时间（服务器本地时间）</div><div class="schedule-times">${(draft.times||[draft.time||'09:00']).map((t,i)=>`<div class="schedule-time-row"><input type="time" data-schedule-time value="${h(t)}" aria-label="发送时间 ${i+1}"><button type="button" class="secondary-button" data-remove-time="${i}">移除</button></div>`).join('')}</div><button type="button" class="secondary-button" id="add-schedule-time">＋ 添加发送时间</button>`;
 return config;
}
function wizard() {
  let content = `<div class="section-kicker">AUTOMATION BUILDER</div><h2>${['','设置触发方式','配置发送动作','确认并创建'][step]}</h2><p>配置自动化 · 企业微信群机器人</p><div class="wizard-steps">${['触发器','发送动作','确认'].map((label, i) => `<div class="wizard-step ${i + 1 === step ? 'current' : i + 1 < step ? 'done' : ''}"><i>${i + 1 < step ? '✓' : i + 1}</i>${label}</div>`).join('')}</div>`;
  if (step === 1) {
    content += `<label class="field-label">流程名称<input id="flow-name" maxlength="80" value="${h(draft.name || '')}" placeholder="例如：每日工作提醒"></label><div class="field-label">选择触发方式</div><div class="trigger-options"><button type="button" class="trigger-choice ${draft.trigger === 'schedule' ? 'selected' : ''}" data-trigger="schedule"><b>◷ 定时触发</b><small>按日程自动执行提醒或通知</small></button><button type="button" class="trigger-choice ${draft.trigger === 'manual' ? 'selected' : ''}" data-trigger="manual"><b>⚡ 手动触发</b><small>需要时一键运行指定流程</small></button><button type="button" class="trigger-choice ${draft.trigger === 'event' ? 'selected' : ''}" data-trigger="event"><b>⌁ 事件触发</b><small>外部系统调用 Webhook 后发送</small></button></div>`;
    if (draft.trigger === 'event') content += `<div class="security-note">保存后会生成唯一事件地址。外部系统向该地址 POST JSON 数据，OfficeHub 会把数据填入消息模板并发送到企业微信群。</div>`;
  }
  if (step === 2) content += `<label class="field-label">发送到<select id="flow-channel">${state.channels.map(channel => `<option value="${channel.id}" ${draft.channelId === channel.id ? 'selected' : ''}>${h(channel.name)}</option>`).join('') || '<option value="">请先添加机器人连接</option>'}</select></label><div class="field-label">消息格式</div><div class="format-switch"><button type="button" data-format="text" class="${draft.format === 'text' ? 'chosen' : ''}">文本</button><button type="button" data-format="markdown" class="${draft.format === 'markdown' ? 'chosen' : ''}">Markdown</button></div><label class="field-label">消息内容<textarea id="flow-message" rows="5" placeholder="可以使用变量，如 {{姓名}}、{{事项}}">${h(draft.message || '早上好，今天的工作提醒已更新。')}</textarea></label><div class="preview-box"><div class="preview-title">发送预览</div><div id="preview">${h(draft.message || '早上好，今天的工作提醒已更新。')}</div></div>`;
  if (step === 3) { const channel = state.channels.find(item => item.id === draft.channelId); content += `<div class="review-card"><div><span>流程名称</span><b>${h(draft.name)}</b></div><div><span>触发方式</span><b>${triggerName(draft.trigger)}</b></div><div><span>机器人</span><b>${h(channel?.name || '未选择')}</b></div><div><span>格式</span><b>${draft.format === 'markdown' ? 'Markdown' : '文本'}</b></div><div class="review-message">${h(draft.message).replace(/\n/g, '<br>')}</div></div>`; }
  content += `<div class="wizard-footer"><button type="button" class="secondary-button" id="back">${step === 1 ? '取消' : '上一步'}</button><div><button type="button" class="primary-button" id="next">${step === 3 ? '创建并启用' : '继续'}</button></div></div>`;
  root.innerHTML = content;
  if(step===2||step===3){
    const box=document.createElement('section');box.className='draft-test-box';box.innerHTML=`<button type="button" class="secondary-button" id="test-draft-message">发送当前消息测试</button><p class="message-help">立即向所选群发送当前内容及 @提醒，时间按实际发送时刻计算；不会启用任务或修改原定计划。</p>${draft.trigger==='event'?'<label class="field-label">测试变量（JSON，可选）<textarea id="test-sample-data" rows="3" placeholder=\'{"姓名":"张三","事项":"日报"}\'></textarea></label>':''}<div id="draft-test-result" role="status" aria-live="polite"></div>`;root.querySelector('.wizard-footer').before(box);
    box.querySelector('p').textContent='立即向所选群发送当前内容及 @提醒；测试使用所选的预览时段，正式任务按实际执行时间计算，固定问候始终使用所选内容。';
    if($('#test-sample-data'))$('#test-sample-data').value=draft.sampleText||'';
    $('#test-draft-message').onclick=async()=>{
      saveFields();saveMessageOptions();const b=$('#test-draft-message'),result=$('#draft-test-result');
      try{
        OfficeHubMessage.options(draft);if(!draft.channelId)throw Error('请先选择机器人连接');if(!draft.message?.trim())throw Error('请填写消息内容');
        let sampleData={};if($('#test-sample-data')){draft.sampleText=$('#test-sample-data').value;if(draft.sampleText.trim())try{sampleData=JSON.parse(draft.sampleText)}catch{throw Error('测试变量不是有效 JSON')}}
        b.disabled=true;b.textContent='正在发送…';result.textContent='正在向企业微信发送，请查看目标群聊…';result.className='message-help';
        const run=await api('/flows/test',{method:'POST',body:JSON.stringify({...draft,sampleData,testClock:draft.previewClock||'now'})});
        result.textContent=run.success?'官方接口已接受测试消息'+(run.testClock?'（计算时刻：'+run.testClock+'）':'')+'，请在目标群确认显示。':(run.status==='unknown'?'测试结果待确认，请先检查群聊：':'测试失败：')+run.error;result.className=run.success?'test-success':'test-error';
      }catch(e){result.textContent=e.message;result.className='test-error'}finally{b.disabled=false;b.textContent='再次发送当前消息测试';}
    };
  }
  if(step===3){
    const row=document.createElement('div');const label=document.createElement('span');label.textContent='群成员提醒';const value=document.createElement('b');value.textContent=mentionDescription();row.append(label,value);root.querySelector('.review-card').prepend(row);
    try{root.querySelector('.review-message').textContent=OfficeHubMessage.render(draft,{},new Date(),state.settings.timezone||'Asia/Shanghai').content}catch{}
  }
  if(draft.id){root.querySelector('h2').textContent='编辑任务 · '+['','触发方式','发送动作','确认修改'][step];if(step===3)$('#next').textContent='保存修改';}
  if(step===3&&draft.trigger==='schedule'){const row=document.createElement('div');const label=document.createElement('span');label.textContent='发送计划';const value=document.createElement('b');value.textContent=scheduleSummary(draft);row.append(label,value);root.querySelector('.review-card').prepend(row);}
  if(step===2){
    installMessageEditor();
    const connect=document.createElement('button');connect.type='button';connect.className='secondary-button';connect.textContent='＋ 连接新机器人';connect.onclick=()=>{saveFields();channelModal.classList.add('show')};root.querySelector('#flow-channel').closest('label').after(connect);
    if(draft.trigger==='schedule'){
      root.querySelector('.wizard-steps').after(scheduleEditor());$('#freq').value=draft.frequency||'daily';
      $('#freq').onchange=()=>{saveFields();if(draft.frequency==='daily')draft.days=[0,1,2,3,4,5,6];if(draft.frequency==='weekdays')draft.days=[1,2,3,4,5];wizard()};
      $$('[data-weekday]').forEach(e=>e.onchange=()=>{$('#freq').value='weekly';saveFields()});
      $$('[data-days]').forEach(b=>b.onclick=()=>{saveFields();draft.frequency='weekly';draft.days=b.dataset.days==='all'?[0,1,2,3,4,5,6]:[1,2,3,4,5];wizard()});
      $('#add-schedule-time').onclick=()=>{saveFields();if(draft.times.length>=24)return say('每个任务最多设置 24 个时间');draft.times.push('');wizard()};
      $$('[data-remove-time]').forEach(b=>b.onclick=()=>{saveFields();if(draft.times.length===1)return say('至少保留一个发送时间');draft.times.splice(Number(b.dataset.removeTime),1);wizard()});
    }
  }
  $$('[data-format]').forEach(button => button.onclick = () => { saveFields();saveMessageOptions();if(button.dataset.format==='markdown'&&draft.mentionMode&&draft.mentionMode!=='none')return say('请先选择“不提醒”，再切换 Markdown');draft.format = button.dataset.format; wizard(); });
  $('#flow-message')?.addEventListener('input', updateMessagePreview);
  $('#back').onclick = () => { if (step === 1) { modal.classList.remove('show'); return; } saveFields();saveMessageOptions();step -= 1; wizard(); };
  $('#next').onclick = async () => {
    saveFields();saveMessageOptions();
    if(step===2){try{OfficeHubMessage.options(draft)}catch(e){return say(e.message)}}
    if (step === 1) { if (!draft.name?.trim()) return say('请填写流程名称');step = 2; wizard(); return; }
    if (step === 2) { if (!draft.channelId) return say('请先添加机器人连接'); if (!draft.message?.trim()) return say('请填写消息内容');if(draft.trigger==='schedule'&&(!draft.times?.length||draft.times.some(t=>!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))||!draft.days?.length))return say('请填写每个发送时间，并至少选择一个执行日');step = 3; wizard(); return; }
    try { const editing=!!draft.id;const saved=await api(editing?'/flows/'+draft.id:'/flows', { method:editing?'PUT':'POST', body:JSON.stringify(draft) }); modal.classList.remove('show'); await refresh(); say(editing?'修改已保存':draft.trigger==='event'?'事件流程已保存，请配置外部请求':draft.trigger==='manual'?'手动任务已保存，点击运行时发送':'日程已启用，等待计划时间');if(saved.trigger==='event'&&typeof showEventGuide==='function')await showEventGuide(saved); } catch (e) { say(e.message); }
  };
}

root.addEventListener('click', event => {
  const button = event.target.closest('[data-trigger]');
  if (!button || !root.contains(button)) return;
  saveFields();
  draft.trigger = button.dataset.trigger;
  if (!draft.name?.trim()) draft.name = button.dataset.trigger === 'schedule' ? '定时群消息' : button.dataset.trigger === 'event' ? '事件触发群消息' : '手动群消息';
  if (draft.trigger === 'schedule') { draft.frequency ||= 'daily'; draft.time ||= '09:00'; draft.day ||= '1'; }
  step = 2;
  wizard();
});

$$('.nav-item').forEach(a => a.onclick = event => { event.preventDefault(); setNav(a.dataset.page); });
$$('[data-nav]').forEach(button => button.onclick = () => setNav(button.dataset.nav));
$$('[data-open-create]').forEach(button => button.onclick = openWizard);
$$('[data-close]').forEach(button => button.onclick = () => modal.classList.remove('show'));
$$('[data-close-channel]').forEach(button => button.onclick = () => channelModal.classList.remove('show'));
modal.onclick = event => { if (event.target === modal) modal.classList.remove('show'); };
channelModal.onclick = event => { if (event.target === channelModal) channelModal.classList.remove('show'); };
$('#channel-form').onsubmit = async event => { event.preventDefault(); const element=event.currentTarget; const form = new FormData(element); if(!channelTicket)return say('请先点击发送测试消息，验证成功后再保存');try { const c=await api(window.editChannelId?'/channels/'+window.editChannelId:'/channels', { method:window.editChannelId?'PUT':'POST', body:JSON.stringify({ name:form.get('name'), webhook:form.get('webhook'),ticket:channelTicket,sign:form.get('sign')||'' }) });element.reset();window.editChannelId=null;channelTicket=null; channelModal.classList.remove('show'); await refresh();if(modal.classList.contains('show')){draft.channelId=c.id;wizard()}say('机器人已验证并保存'); } catch (error) { say(error.message); } };
$('#channel-form input[name="webhook"]').addEventListener('input',()=>{channelTicket=null;$('#channel-test-result').textContent='地址已更改，请重新发送测试消息。';$('#channel-test-result').classList.remove('success','error');});
$('#test-channel').onclick = async () => {
  const form = new FormData($('#channel-form'));
  const webhook = String(form.get('webhook') || '').trim();
  const result = $('#channel-test-result');
  if (!webhook) { result.textContent = '请先粘贴企业微信群机器人的 Webhook 地址。'; result.classList.add('error'); return; }
  const button = $('#test-channel'); button.disabled = true; button.textContent = '正在测试…';
  channelTicket=null;
  result.textContent = '正在向企业微信发送一条测试消息，请查看目标群聊。'; result.classList.remove('error','success');
  try {
    const response = await api('/channels/test', { method:'POST', body:JSON.stringify({ webhook,sign:form.get('sign')||'' }) });
    if(webhook!==String(new FormData($('#channel-form')).get('webhook')||'').trim())throw Error('测试期间地址发生变化，请重新测试');
    channelTicket=response.ticket;
    result.textContent = `连接成功：${response.message}`; result.classList.add('success');
  } catch (error) { result.textContent = `测试失败：${error.message}`; result.classList.add('error'); }
  finally { button.disabled = false; button.textContent = '重新测试'; }
};
$('#retry-connection').onclick = refresh;
document.addEventListener('keydown', event => { if (event.key === 'Escape') { modal.classList.remove('show'); channelModal.classList.remove('show'); } });
refresh();
setInterval(refresh, 15000);
// OfficeHub frontend.
