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
let state = { channels: [], channelGroups: [], flowGroups: [], flows: [], trash: [], runs: [], meetings: [], docs: [], tables: [], inspections: [], inspectionRuns: [], settings: {}, alerts: [], ops: {} };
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
  try { const workspaceId=localStorage.getItem('officehubWorkspaceId'); if(workspaceId)headers['x-officehub-workspace']=workspaceId; } catch {}
  try { const token = sessionStorage.getItem('officehubApiToken'); if (token) headers['x-officehub-key'] = token; } catch {}
  const response = await fetch(API_BASE + url, { ...options, headers, mode: location.protocol === 'file:' ? 'cors' : 'same-origin', cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw Object.assign(Error(data.error || '请求失败'),{statusCode:response.status});
  return data;
}
function connectionError(message) { $('#connection-banner').hidden = false; $('#connection-message').textContent = message; }
function connectionOk() { $('#connection-banner').hidden = true; }
async function refresh() { try { state = await api('/state'); if(typeof currentUser!=='undefined'&&currentUser)currentUser.workspaceRole=state.workspaceRole;document.body.dataset.workspaceCreate=String(state.workspacePermissions?.create!==false);document.body.dataset.workspaceEdit=String(state.workspacePermissions?.edit!==false);connectionOk(); } catch (error) { connectionError(`无法连接后端：${error.message}`); return; } if(currentPage.startsWith('archive-')&&page.querySelector('#archive-body')){if(typeof refreshArchivePage==='function')await refreshArchivePage();return;} if(!modal.classList.contains('show')&&!channelModal.classList.contains('show')&&!page.querySelector('input:focus,textarea:focus,select:focus')&&!page.querySelector('.form-card:not([hidden])')) { try { render(); } catch(e) { console.error('页面渲染失败',e); say('页面渲染异常：'+e.message); } } }
function setText(selector, value) { const element = $(selector); if (element) element.innerHTML = value; }
function setNav(name) { currentPage = name; const labels = { overview:'工作台', automations:'自动化中心', inspections:'表格巡检', channels:'沟通渠道', runs:'运行记录', meetings:'会议与待办', knowledge:'知识与文件', settings:'设置' }; $('#crumb').textContent = labels[name] || '工作台'; $$('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.page === name)); render(); }
function render() { if (currentPage.startsWith('archive-')) renderArchivePage(); else if (currentPage === 'overview') renderHome(); else if (currentPage === 'automations') renderAutomations(); else if (currentPage === 'inspections') renderInspections(); else if (currentPage === 'channels') renderChannels(); else if (currentPage === 'runs') renderRuns(); else if (currentPage === 'meetings') renderMeetings(); else if (currentPage === 'knowledge') renderKnowledge(); else renderSettings(); }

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
function flowSections() {
  const groups = state.flowGroups || [];
  const known = new Set(groups.map(group => group.id));
  const sortFlows = flows => flows.slice().sort((a, b) => {
    const ao = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : Number.MAX_SAFE_INTEGER;
    const bo = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : Number.MAX_SAFE_INTEGER;
    return ao - bo || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });
  return [...groups.map(group => ({ group, flows: sortFlows(state.flows.filter(flow => flow.groupId === group.id)) })), { group: { id: 'ungrouped', name: '未分组', color: '#98a5b9' }, flows: sortFlows(state.flows.filter(flow => !flow.groupId || !known.has(flow.groupId))) }].filter(section => section.flows.length || section.group.id === 'ungrouped');
}
function renderAutomations() {
  hideMessagePopover();
  if(flowFilter==='trash'){renderRecycleBin();return;}
  const sections = flowSections();
  const groupOptions = (state.flowGroups || []).map(group => `<option value="${h(group.id)}">${h(group.name)}</option>`).join('');
  page.innerHTML = pageHeader('AUTOMATION CENTER', '自动化中心', '按分组管理自动化任务；拖动任务卡片即可调整组内顺序，也可以拖到其他分组。', '<div class="header-actions"><button class="secondary-button" id="manage-flow-groups">＋ 管理分组</button><button class="primary-button" data-open-create>＋ 创建自动化</button></div>') + `<div class="module-toolbar"><span class="filter-pill active">全部 ${state.flows.length}</span><span class="filter-pill">已启用 ${state.flows.filter(f => f.enabled).length}</span><span class="filter-pill">定时 ${state.flows.filter(f => f.trigger === 'schedule').length}</span><span class="filter-pill">事件 ${state.flows.filter(f => f.trigger === 'event').length}</span><label class="flow-group-filter">分组<select id="flow-group-filter"><option value="all">全部分组</option>${groupOptions}<option value="ungrouped">未分组</option></select></label></div><div class="automation-group-sections">${sections.map(section => `<section class="automation-group-section" data-flow-group-section="${h(section.group.id)}"><div class="automation-group-heading"><span class="group-dot" style="background:${h(section.group.color)}"></span><h3>${h(section.group.name)}</h3><small>${section.flows.length} 个任务 · 可拖动排序</small></div><section class="module-card"><div class="table-head"><span>流程</span><span>触发方式</span><span>发送渠道</span><span>状态</span><span>操作</span></div>${section.flows.map(flow => `<div class="table-row automation-sortable" draggable="true" data-flow-id="${h(flow.id)}"><div class="flow-row-title"><span class="drag-handle" title="拖动调整顺序" aria-label="拖动调整顺序">⠿</span><div><b>${h(flow.name)}</b><small>${h(renderedFlowMessage(flow,flow.trigger === 'schedule' && flow.nextRunAt ? new Date(flow.nextRunAt) : new Date()))}</small></div></div><span>${h(flow.triggerLabel)}</span><span>${h(flow.channelName)}</span><span class="status-text ${flow.enabled ? 'good' : ''}">${flow.enabled ? '运行中' : '已暂停'}</span><div class="row-actions"><button type="button" data-move-flow="${h(flow.id)}">分组</button>${flow.trigger === 'manual' ? `<button data-run="${flow.id}">运行</button>` : flow.trigger === 'event' ? `<button class="event-copy" data-event="${flow.id}">复制地址</button>` : ''}<button data-toggle="${flow.id}">${flow.enabled ? '暂停' : '启用'}</button><button data-delete-flow="${flow.id}">删除</button></div></div>`).join('') || '<div class="module-empty">这个分组还没有任务，可将任务拖到这里。</div>'}</section></section>`).join('')}</div>`;
  page.querySelectorAll('.table-row[data-flow-id]').forEach(row=>{
    const f=state.flows.find(flow=>flow.id===row.dataset.flowId);
    if(!f)return;
    attachMessagePreview(row.querySelector('small'),f);
    row.hidden=flowFilter==='enabled'?!f.enabled:flowFilter==='schedule'?f.trigger!=='schedule':flowFilter==='event'?f.trigger!=='event':false;
    const controls=row.querySelector('.row-actions');
    const edit=document.createElement('button');edit.textContent='编辑';edit.onclick=()=>editFlow(f);controls.prepend(edit);
    if(f.trigger==='schedule'){const summary=document.createElement('small');summary.className='flow-schedule-summary';summary.textContent=scheduleSummary(f)+(f.enabled&&f.nextRunAt?' · 下次 '+formatFlowDate(f.nextRunAt):'');row.querySelector('.flow-row-title>div').append(summary);}
    if(f.trigger!=='manual'){const run=document.createElement('button');run.textContent='立即运行';run.dataset.run=f.id;controls.append(run);}
  });
  let draggedFlowId=null;
  const clearDragState=()=>{page.querySelectorAll('.drag-over,.dragging').forEach(element=>element.classList.remove('drag-over','dragging'));draggedFlowId=null;};
  const persistDrop=async(targetGroupId,beforeId=null)=>{if(!draggedFlowId)return;const source=draggedFlowId;clearDragState();try{await api(`/flows/${source}/order`,{method:'POST',body:JSON.stringify({groupId:targetGroupId,beforeId})});await refresh();say('自动化顺序已保存');}catch(error){say(error.message);}};
  page.querySelectorAll('.automation-sortable').forEach(row=>{
    row.addEventListener('dragstart',event=>{draggedFlowId=row.dataset.flowId;row.classList.add('dragging');event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',row.dataset.flowId);});
    row.addEventListener('dragend',clearDragState);
    row.addEventListener('dragover',event=>{event.preventDefault();if(row.dataset.flowId!==draggedFlowId)row.classList.add('drag-over');});
    row.addEventListener('dragleave',()=>row.classList.remove('drag-over'));
    row.addEventListener('drop',event=>{event.preventDefault();event.stopPropagation();if(row.dataset.flowId===draggedFlowId)return clearDragState();persistDrop(row.closest('[data-flow-group-section]').dataset.flowGroupSection==='ungrouped'?null:row.closest('[data-flow-group-section]').dataset.flowGroupSection,row.dataset.flowId);});
  });
  page.querySelectorAll('[data-flow-group-section]').forEach(section=>{
    section.addEventListener('dragover',event=>{if(event.target.closest('.automation-sortable'))return;event.preventDefault();section.classList.add('drag-over');});
    section.addEventListener('dragleave',event=>{if(!section.contains(event.relatedTarget))section.classList.remove('drag-over');});
    section.addEventListener('drop',event=>{if(event.target.closest('.automation-sortable'))return;event.preventDefault();event.stopPropagation();persistDrop(section.dataset.flowGroupSection==='ungrouped'?null:section.dataset.flowGroupSection);});
  });
  page.querySelectorAll('.filter-pill').forEach((pill,i)=>{const filter=['all','enabled','schedule','event'][i];pill.classList.toggle('active',filter===flowFilter);pill.tabIndex=0;pill.setAttribute('role','button');pill.onclick=()=>{flowFilter=filter;renderAutomations()};pill.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pill.click()}};});
  const bin=document.createElement('button');bin.type='button';bin.className='filter-pill recycle-tab';bin.textContent='回收站 '+(state.trash||[]).length;bin.onclick=()=>{flowFilter='trash';renderAutomations()};page.querySelector('.module-toolbar').append(bin);
  $('#flow-group-filter').onchange=e=>page.querySelectorAll('[data-flow-group-section]').forEach(section=>{section.hidden=e.target.value!=='all'&&section.dataset.flowGroupSection!==e.target.value;});
  $('#manage-flow-groups').onclick=flowGroupManager;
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
function formatFlowDate(value){const date=new Date(value);return Number.isNaN(date.getTime())?'待计算':new Intl.DateTimeFormat('zh-CN',{timeZone:state.settings?.timezone||'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date);}
function renderedFlowMessage(flow,instant=new Date()){
  try{
    const tz=state.settings?.timezone||'Asia/Shanghai',known=OfficeHubMessage.context(instant,tz),sample=Object.create(null);
    for(const match of String(flow.message||'').matchAll(/\{\{\s*([^{}]+?)\s*\}\}/gu)){
      const key=match[1];if(Object.hasOwn(known,key)||key==='数字'||key==='counter')continue;
      const parts=key.split('.');if(parts.some(part=>!part||['__proto__','prototype','constructor'].includes(part)))continue;
      let target=sample;for(const part of parts.slice(0,-1)){if(!Object.hasOwn(target,part))target[part]=Object.create(null);target=target[part];}
      target[parts.at(-1)]='〔'+key+'：等待数据〕';
    }
    return OfficeHubMessage.render(flow,sample,instant,tz).content;
  }
  catch{return flow.message||'（未填写消息）';}
}
function attachMessagePreview(element,flow){
  if(!element)return;element.classList.add('message-snippet');element.tabIndex=0;element.setAttribute('role','button');element.setAttribute('aria-label','查看完整消息：'+flow.name);element.setAttribute('aria-expanded','false');
  const show=()=>{
    clearTimeout(popoverTimer);
    if(!messagePopover){messagePopover=document.createElement('aside');messagePopover.id='full-message-popover';messagePopover.className='full-message-popover';messagePopover.setAttribute('role','tooltip');messagePopover.hidden=true;document.body.append(messagePopover);messagePopover.onmouseenter=()=>clearTimeout(popoverTimer);messagePopover.onmouseleave=()=>{popoverTimer=setTimeout(hideMessagePopover,160)};}
    if(messageAnchor&&messageAnchor!==element)messageAnchor.setAttribute('aria-expanded','false');
    messageAnchor=element;element.setAttribute('aria-expanded','true');element.setAttribute('aria-describedby',messagePopover.id);
    messagePopover.replaceChildren();const title=document.createElement('strong');title.textContent=flow.name;const plan=document.createElement('div');plan.className='full-message-plan';plan.textContent=flow.trigger==='schedule'?'发送计划：'+scheduleSummary(flow)+(flow.enabled&&flow.nextRunAt?'\n下次执行：'+formatFlowDate(flow.nextRunAt):'\n当前已暂停'):flow.trigger==='event'?'事件触发：收到外部请求后发送':'手动触发：点击运行时发送';const label=document.createElement('small');label.className='full-message-label';label.textContent='消息预览 · 时间变量按预览时刻计算';const content=document.createElement('div');content.className='full-message-content';content.textContent=renderedFlowMessage(flow,flow.trigger==='schedule'&&flow.nextRunAt?new Date(flow.nextRunAt):new Date());const hint=document.createElement('small');hint.textContent=flow.trigger==='event'?'外部事件字段会在实际请求到达后填入；上方显示当前可预览的内容。':'实际发送时会按执行时间更新日期、时段和问候语。';messagePopover.append(title,plan,label,content,hint);messagePopover.hidden=false;
    const rect=element.getBoundingClientRect(),width=Math.min(520,window.innerWidth-32);messagePopover.style.width=width+'px';messagePopover.style.left=Math.max(16,Math.min(rect.left,window.innerWidth-width-16))+'px';const height=messagePopover.getBoundingClientRect().height;messagePopover.style.top=Math.max(12,rect.bottom+height+12<window.innerHeight?rect.bottom+8:rect.top-height-8)+'px';
  };
  element.onmouseenter=show;element.onmouseleave=()=>{popoverTimer=setTimeout(hideMessagePopover,160)};element.onfocus=show;element.onblur=hideMessagePopover;element.onclick=show;element.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();show()}if(e.key==='Escape')hideMessagePopover()};
}
document.addEventListener('keydown',e=>{if(e.key==='Escape')hideMessagePopover()});
window.addEventListener('resize',hideMessagePopover);
document.addEventListener('scroll',e=>{if(!messagePopover?.contains(e.target))hideMessagePopover()},true);
document.addEventListener('click',e=>{if(messageAnchor&&!messageAnchor.contains(e.target)&&!messagePopover.contains(e.target))hideMessagePopover()});
function renderChannels() {
  const groups=state.channelGroups||[], groupIds=new Set(groups.map(g=>g.id));
  const sections=[...groups.map(g=>({group:g,items:state.channels.filter(c=>c.groupId===g.id)})),{group:{id:'ungrouped',name:'未分组',color:'#98a5b9'},items:state.channels.filter(c=>!c.groupId||!groupIds.has(c.groupId))}].filter(section=>section.items.length||section.group.id==='ungrouped');
  const cards=section=>section.items.map(channel => `<article class="module-card connection-card" data-channel-id="${h(channel.id)}"><div class="connection-title"><div class="channel-logo wecom-logo"><span>●</span><i>●</i></div><div><h3>${h(channel.name)}</h3><span class="status-text good">● 已连接</span></div></div><div class="masked-webhook">${h(channel.webhookMask)}</div><p>${channel.provider==='feishu'?'飞书群机器人':'企业微信群机器人'} · 官方 Webhook · 密钥已加密保存</p><div class="card-actions"><button data-remove="${channel.id}">移除连接</button><button class="outline-action" data-copy="${channel.webhookMask}">复制掩码</button></div></article>`).join('');
  page.innerHTML = pageHeader('OFFICIAL CONNECTIONS', '沟通渠道', '按分组管理企业微信、飞书等官方机器人连接；同一个机器人可以被多个自动化任务复用。', '<button class="secondary-button" id="add-channel-group">＋ 管理分组</button><button class="primary-button" id="add-channel">＋ 添加机器人</button>') + `<div class="channel-group-toolbar"><label>当前分组<select id="channel-group-filter"><option value="all">全部分组</option>${groups.map(g=>`<option value="${h(g.id)}">${h(g.name)}</option>`).join('')}<option value="ungrouped">未分组</option></select></label><span>${state.channels.length} 个机器人 · ${groups.length} 个分组</span></div><div class="channel-group-sections">${sections.map(section=>`<section class="channel-group-section" data-group-section="${h(section.group.id)}"><div class="channel-group-heading"><span class="group-dot" style="background:${h(section.group.color)}"></span><h3>${h(section.group.name)}</h3><small>${section.items.length} 个连接</small></div><div class="channel-manage-grid">${cards(section)}</div></section>`).join('')||'<div class="module-empty">还没有连接渠道，请添加一个企业微信或飞书机器人。</div>'}</div><section class="module-card channel-guide"><div class="section-kicker">HOW TO CONNECT</div><h3>官方机器人连接</h3><div class="guide-steps"><span><i>1</i>在官方群中添加机器人</span><span><i>2</i>复制 Webhook 地址</span><span><i>3</i>测试成功后保存并归入分组</span></div></section>`;
  page.querySelectorAll('.connection-card').forEach(card=>{
    const c=state.channels.find(item=>item.id===card.dataset.channelId);const badge=card.querySelector('.status-text');badge.textContent=c.status==='verified'?'● 已验证':c.status==='error'?'● 复测失败':'● 待验证';badge.classList.toggle('good',c.status==='verified');
    const info=document.createElement('p');info.textContent=c.verifiedAt?'最近验证：'+new Date(c.verifiedAt).toLocaleString('zh-CN'):'尚无验证记录';card.append(info);
    const btn=document.createElement('button');btn.textContent='发送测试消息';btn.onclick=async()=>{btn.disabled=true;try{const r=await api('/channels/'+c.id+'/test',{method:'POST',body:'{}'});say(r.message)}catch(e){say(e.message)}finally{btn.disabled=false;await refresh()}};card.querySelector('.card-actions').append(btn);
  });
  $('#channel-group-filter').onchange=e=>page.querySelectorAll('[data-group-section]').forEach(section=>{section.hidden=e.target.value!=='all'&&section.dataset.groupSection!==e.target.value;});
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
  $$('[data-order-flow]').forEach(button => button.onclick = async () => { if(button.disabled)return; button.disabled=true; try { await api(`/flows/${button.dataset.orderFlow}/order`, { method:'POST', body:JSON.stringify({direction:button.dataset.orderDirection}) }); await refresh(); say('自动化顺序已更新'); } catch (e) { say(e.message); button.disabled=false; } });
  $$('[data-move-flow]').forEach(button => button.onclick = () => { const flow=state.flows.find(item=>item.id===button.dataset.moveFlow); if(flow&&typeof moveFlowToGroup==='function')moveFlowToGroup(flow); });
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

function openWizard() { step = 1; draft = { trigger:'manual', format:'text', groupId:null,times:['09:00'],days:[1] }; modal.classList.add('show'); wizard(); }
function editFlow(flow) {draft=JSON.parse(JSON.stringify(flow));draft.times=[...(flow.times||[flow.time||'09:00'])];draft.days=[...(flow.days||[Number(flow.day??1)])];step=2;modal.classList.add('show');wizard()}
function saveFields() { if ($('#flow-name')) draft.name = $('#flow-name').value; if ($('#flow-group')) draft.groupId = $('#flow-group').value || null; if ($('#flow-channel')) draft.channelId = $('#flow-channel').value; if ($('#flow-message')) draft.message = $('#flow-message').value; if($('#schedule-config')){draft.frequency=$('#freq').value;draft.times=$$('[data-schedule-time]').map(e=>e.value);draft.time=draft.times[0];draft.days=$$('[data-weekday]:checked').map(e=>Number(e.value));draft.day=String(draft.days[0]??1);} }
function saveMessageOptions(){if($('#greeting-mode'))draft.greeting=$('#greeting-mode').value;if($('#mention-mode'))draft.mentionMode=$('#mention-mode').value;if($('#mention-targets'))draft.mentionTargets=$('#mention-targets').value;if($('#preview-clock'))draft.previewClock=$('#preview-clock').value;}
function mentionDescription(){const mode=draft.mentionMode||'none';return mode==='all'?'@所有群成员':mode==='userid'?'@成员账号：'+(Array.isArray(draft.mentionTargets)?draft.mentionTargets.join('、'):draft.mentionTargets||'未填写'):mode==='mobile'?'@手机号：'+(Array.isArray(draft.mentionTargets)?draft.mentionTargets.join('、'):draft.mentionTargets||'未填写'):'不提醒群成员'}
function updateMessagePreview(){
 if(!$('#preview')||!$('#flow-message'))return;
 saveMessageOptions();draft.message=$('#flow-message').value;
 const tz=state.settings.timezone||'Asia/Shanghai';let now=new Date();
 now=OfficeHubMessage.previewInstant($('#preview-clock')?.value||'now',now,tz);
 try{const rendered=OfficeHubMessage.render(draft,{},now,tz);$('#preview').textContent=rendered.content;$('#preview-mentions').textContent=mentionDescription();$('#preview-meta').textContent='时区：'+tz+' · 时间段：'+rendered.variables['时间段']+' · 测试使用所选时段；正式任务按执行时刻计算。固定问候不随时段改变。';}catch(e){$('#preview').textContent=draft.message;$('#preview-meta').textContent=e.message;$('#preview-mentions').textContent=mentionDescription();}
}
function installMessageEditor(){
 if(!draft.id&&(!draft.message||draft.message==='早上好，今天的工作提醒已更新。')){draft.message='{{问候语}}，今天的工作提醒已更新。';$('#flow-message').value=draft.message;}
 const panel=document.createElement('section');panel.className='message-personalization';panel.innerHTML=`<h3>时间与问候</h3><div class="variable-buttons">${['当前时间','当前日期','当前时刻','星期','时间段','问候语'].map(v=>`<button type="button" class="secondary-button" data-insert-variable="${v}">＋ ${v}</button>`).join('')}</div><label class="field-label">问候方式<select id="greeting-mode"><option value="none">不自动添加</option><option value="auto">按时间自动判断</option>${OfficeHubMessage.periods.map(p=>`<option value="${p.key}">固定${p.greeting}</option>`).join('')}</select></label><p class="message-help">自动模式：凌晨00:00–05:00、早上05:00–08:00、上午08:00–11:00、中午11:00–13:00、下午13:00–17:00、傍晚17:00–19:00、晚上19:00至次日00:00。整点归入后一时段，按工作空间时区判断。{{时间段}}输出“下午”等名称，{{问候语}}输出“下午好”等问候；固定问候保持所选内容。</p><label class="field-label">@群成员<select id="mention-mode"><option value="none">不提醒</option><option value="userid">指定成员账号（userID）</option><option value="mobile">指定手机号</option><option value="all">所有群成员</option></select></label><label id="mention-targets-label" class="field-label">成员账号或手机号（多个用逗号分隔）<input id="mention-targets" autocomplete="off" placeholder="例如 zhangsan, lisi 或群成员手机号"></label><p class="message-help">@提醒使用文本格式。请填写成员在企业微信中的账号或手机号，普通昵称不能作为账号；本连接不能获取群成员名单。</p>`;
 root.querySelector('.format-switch').after(panel);$('#greeting-mode').value=draft.greeting||'none';$('#mention-mode').value=draft.mentionMode||'none';$('#mention-targets').value=Array.isArray(draft.mentionTargets)?draft.mentionTargets.join(', '):draft.mentionTargets||'';
 const visibility=()=>{$('#mention-targets-label').hidden=!['userid','mobile'].includes($('#mention-mode').value);};visibility();
 $('#greeting-mode').onchange=updateMessagePreview;
 $('#mention-mode').onchange=()=>{saveFields();saveMessageOptions();if(draft.mentionMode!=='none'&&draft.format!=='text'){draft.format='text';say('@提醒已切换为文本消息');wizard();return}visibility();updateMessagePreview();};
 $('#mention-targets').oninput=updateMessagePreview;
 $$('[data-insert-variable]').forEach(b=>b.onclick=()=>{const input=$('#flow-message');input.focus();input.setRangeText('{{'+b.dataset.insertVariable+'}}',input.selectionStart,input.selectionEnd,'end');updateMessagePreview()});
 const clock=document.createElement('label');clock.className='field-label';clock.innerHTML=`预览／测试时段（仅测试使用，不修改正式计划）<select id="preview-clock"><option value="now">当前实际时间</option>${OfficeHubMessage.periods.map(p=>`<option value="${p.sample}">模拟${p.label} ${p.sample}</option>`).join('')}</select>`;
 root.querySelector('.preview-box').before(clock);$('#preview-clock').value=draft.previewClock||'now';$('#preview-clock').onchange=updateMessagePreview;
 const extra=document.createElement('div');extra.innerHTML='<div id="preview-mentions" class="preview-mention"></div><div id="preview-meta" class="message-help"></div>';root.querySelector('.preview-box').append(extra);updateMessagePreview();
}
function scheduleSummary(flow){const days=flow.frequency==='daily'?'每天':flow.frequency==='weekdays'?'周一至周五':(flow.days||[Number(flow.day??1)]).length===7?'每周每天':(flow.days||[Number(flow.day??1)]).map(d=>'周'+['日','一','二','三','四','五','六'][d]).join('、');return days+' '+(flow.times||[flow.time||'09:00']).join('、')}
function scheduleEditor(){
 const selected=draft.frequency==='daily'?[0,1,2,3,4,5,6]:draft.frequency==='weekdays'?[1,2,3,4,5]:(draft.days||[1]);
 const config=document.createElement('section');config.id='schedule-config';config.innerHTML=`<h3>发送计划</h3><p class="security-note">同一个机器人可以被多个任务共用。本任务也可以添加多个发送时间，各时间发送同一条消息；不同内容请新建独立任务。</p><label class="field-label">重复周期<select id="freq"><option value="daily">每天</option><option value="weekdays">周一至周五</option><option value="weekly">每周自选日期</option></select></label><div class="field-label">每周执行日（可多选）</div><div class="weekday-actions"><button type="button" data-days="all" class="secondary-button">每天／全选</button><button type="button" data-days="work" class="secondary-button">工作日</button></div><div class="weekday-grid">${[1,2,3,4,5,6,0].map(d=>`<label><input type="checkbox" data-weekday value="${d}" ${selected.includes(d)?'checked':''}>周${['日','一','二','三','四','五','六'][d]}</label>`).join('')}</div><div class="field-label">发送时间（服务器本地时间）</div><div class="schedule-times">${(draft.times||[draft.time||'09:00']).map((t,i)=>`<div class="schedule-time-row"><input type="time" data-schedule-time value="${h(t)}" aria-label="发送时间 ${i+1}"><button type="button" class="secondary-button" data-remove-time="${i}">移除</button></div>`).join('')}</div><button type="button" class="secondary-button" id="add-schedule-time">＋ 添加发送时间</button>`;
 return config;
}
function validateFlowDraft(){
  if(!draft.name?.trim())throw Error('请填写流程名称');
  OfficeHubMessage.options(draft);
  if(!draft.channelId)throw Error('请先添加机器人连接');
  if(!draft.message?.trim())throw Error('请填写消息内容');
  if(draft.trigger==='schedule'&&(!draft.times?.length||draft.times.some(t=>!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))||!draft.days?.length))throw Error('请填写每个发送时间，并至少选择一个执行日');
}
async function submitFlowDraft(){
  saveFields();saveMessageOptions();
  try{
    validateFlowDraft();
    const editing=!!draft.id;
    const saved=await api(editing?'/flows/'+draft.id:'/flows',{method:editing?'PUT':'POST',body:JSON.stringify(draft)});
    modal.classList.remove('show');await refresh();
    say(editing?'修改已保存':draft.trigger==='event'?'事件流程已保存，请配置外部请求':draft.trigger==='manual'?'手动任务已保存，点击运行时发送':'日程已启用，等待计划时间');
    if(saved.trigger==='event'&&typeof showEventGuide==='function')await showEventGuide(saved);
  }catch(error){say(error.message);}
}
function wizard() {
  let content = `<div class="section-kicker">AUTOMATION BUILDER</div><h2>${['','设置触发方式','配置发送动作','确认并创建'][step]}</h2><p>配置自动化 · 企业微信群机器人</p><div class="wizard-steps">${['触发器','发送动作','确认'].map((label, i) => `<div class="wizard-step ${i + 1 === step ? 'current' : i + 1 < step ? 'done' : ''}"><i>${i + 1 < step ? '✓' : i + 1}</i>${label}</div>`).join('')}</div>`;
  if (step === 1) {
    content += `<label class="field-label">流程名称<input id="flow-name" maxlength="80" value="${h(draft.name || '')}" placeholder="例如：每日工作提醒"></label><label class="field-label">自动化分组<select id="flow-group"><option value="">未分组</option>${(state.flowGroups||[]).map(group=>`<option value="${h(group.id)}" ${draft.groupId===group.id?'selected':''}>${h(group.name)}</option>`).join('')}</select></label><div class="field-label">选择触发方式</div><div class="trigger-options"><button type="button" class="trigger-choice ${draft.trigger === 'schedule' ? 'selected' : ''}" data-trigger="schedule"><b>◷ 定时触发</b><small>按日程自动执行提醒或通知</small></button><button type="button" class="trigger-choice ${draft.trigger === 'manual' ? 'selected' : ''}" data-trigger="manual"><b>⚡ 手动触发</b><small>需要时一键运行指定流程</small></button><button type="button" class="trigger-choice ${draft.trigger === 'event' ? 'selected' : ''}" data-trigger="event"><b>⌁ 事件触发</b><small>外部系统调用 Webhook 后发送</small></button></div>`;
    if (draft.trigger === 'event') content += `<div class="security-note">保存后会生成唯一事件地址。外部系统向该地址 POST JSON 数据，OfficeHub 会把数据填入消息模板并发送到企业微信群。</div>`;
  }
  if (step === 2) content += `<label class="field-label">发送到<select id="flow-channel">${state.channels.map(channel => `<option value="${channel.id}" ${draft.channelId === channel.id ? 'selected' : ''}>${h(channel.name)}</option>`).join('') || '<option value="">请先添加机器人连接</option>'}</select></label><div class="field-label">消息格式</div><div class="format-switch"><button type="button" data-format="text" class="${draft.format === 'text' ? 'chosen' : ''}">文本</button><button type="button" data-format="markdown" class="${draft.format === 'markdown' ? 'chosen' : ''}">Markdown</button></div><label class="field-label">消息内容<textarea id="flow-message" rows="5" placeholder="可以使用变量，如 {{姓名}}、{{事项}}">${h(draft.message || '早上好，今天的工作提醒已更新。')}</textarea></label><div class="preview-box"><div class="preview-title">发送预览</div><div id="preview">${h(draft.message || '早上好，今天的工作提醒已更新。')}</div></div>`;
  if (step === 3) { const channel = state.channels.find(item => item.id === draft.channelId); content += `<div class="review-card"><div><span>流程名称</span><b>${h(draft.name)}</b></div><div><span>触发方式</span><b>${triggerName(draft.trigger)}</b></div><div><span>机器人</span><b>${h(channel?.name || '未选择')}</b></div><div><span>格式</span><b>${draft.format === 'markdown' ? 'Markdown' : '文本'}</b></div><div class="review-message">${h(draft.message).replace(/\n/g, '<br>')}</div></div>`; }
  content += `<div class="wizard-footer"><button type="button" class="secondary-button" id="back">${step === 1 || draft.id&&step===2 ? '关闭' : '上一步'}</button><div>${draft.id&&step===2?'<button type="button" class="secondary-button" id="edit-basics">修改名称与触发方式</button>':''}${draft.id&&step===1?'<button type="button" class="secondary-button" id="save-edit">直接保存</button>':''}${!draft.id&&step===2?'<button type="button" class="secondary-button" id="save-direct">直接创建</button>':''}<button type="button" class="primary-button" id="next">${draft.id&&step===2?'保存修改':step===3?'创建并启用':step===2?'检查配置':'继续'}</button></div></div>`;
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
  if(draft.id){root.querySelector('h2').textContent='编辑任务 · '+['','名称与触发方式','日程与消息','确认修改'][step];if(step===3)$('#next').textContent='保存修改';}
  if(step===3&&draft.trigger==='schedule'){const row=document.createElement('div');const label=document.createElement('span');label.textContent='发送计划';const value=document.createElement('b');value.textContent=scheduleSummary(draft);row.append(label,value);root.querySelector('.review-card').prepend(row);}
  if(step===2){
    installMessageEditor();
    const connect=document.createElement('button');connect.type='button';connect.className='secondary-button';connect.textContent='＋ 连接新机器人';connect.onclick=()=>{saveFields();window.editChannelId=null;channelTicket=null;$('#channel-form').reset();$('#channel-form [name=webhook]').required=true;$('#channel-form [name=webhook]').placeholder='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…';$('#test-channel').textContent='发送测试消息';$('#channel-test-result').textContent='填写新机器人地址，测试成功后保存。';channelModal.classList.add('show')};root.querySelector('#flow-channel').closest('label').after(connect);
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
  $('#edit-basics')?.addEventListener('click',()=>{saveFields();saveMessageOptions();step=1;wizard()});
  $('#save-edit')?.addEventListener('click',submitFlowDraft);
  $('#save-direct')?.addEventListener('click',submitFlowDraft);
  $('#back').onclick = () => { if (step === 1 || draft.id&&step===2) { modal.classList.remove('show'); return; } saveFields();saveMessageOptions();step -= 1; wizard(); };
  $('#next').onclick = async () => {
    saveFields();saveMessageOptions();
    if(draft.id&&step===2)return submitFlowDraft();
    if (step === 1) { if (!draft.name?.trim()) return say('请填写流程名称');step = 2; wizard(); return; }
    if (step === 2) { try{validateFlowDraft()}catch(e){return say(e.message)}step = 3; wizard(); return; }
    await submitFlowDraft();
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
$('#channel-form').onsubmit = async event => { event.preventDefault(); const element=event.currentTarget; const form = new FormData(element); const webhook=String(form.get('webhook')||'').trim();const editing=!!window.editChannelId;if((!editing||webhook)&&!channelTicket)return say('更换或新建机器人地址前，请先发送测试消息并验证成功');try { const payload={name:form.get('name'),groupId:form.get('groupId')||null};if(webhook)Object.assign(payload,{webhook,ticket:channelTicket,sign:form.get('sign')||''});const c=await api(editing?'/channels/'+window.editChannelId:'/channels', { method:editing?'PUT':'POST', body:JSON.stringify(payload) });element.reset();window.editChannelId=null;channelTicket=null; channelModal.classList.remove('show'); await refresh();if(modal.classList.contains('show')){draft.channelId=c.id;wizard()}say(editing?'机器人连接已更新':'机器人已验证并保存'); } catch (error) { say(error.message); } };
$('#channel-form input[name="webhook"]').addEventListener('input',()=>{channelTicket=null;$('#channel-test-result').textContent='地址已更改，请重新发送测试消息。';$('#channel-test-result').classList.remove('success','error');});
$('#test-channel').onclick = async () => {
  const form = new FormData($('#channel-form'));
  const webhook = String(form.get('webhook') || '').trim();
  const result = $('#channel-test-result');
  if (!webhook&&window.editChannelId) { const button=$('#test-channel');button.disabled=true;try{const response=await api('/channels/'+window.editChannelId+'/test',{method:'POST',body:'{}'});result.textContent='原连接可用：'+response.message;result.classList.remove('error');result.classList.add('success');}catch(error){result.textContent='复测失败：'+error.message;result.classList.add('error');}finally{button.disabled=false}return; }
  if (!webhook) { result.textContent = '请先粘贴群机器人的 Webhook 地址。'; result.classList.add('error'); return; }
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
