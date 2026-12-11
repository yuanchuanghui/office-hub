// Navigation owns grouping; feature pages keep their existing API and interactions.
const workspaceGroups=[
 {id:'overview',label:'工作台',icon:'◫',pages:[['overview','工作概览']]},
 {id:'automation',label:'自动化',icon:'⌘',pages:[['automations','任务管理'],['inspections','表格巡检'],['runs','运行记录']]},
 {id:'messaging',label:'消息与连接',icon:'◉',pages:[['channels','内部群与飞书机器人'],['customers','客户群群发']]},
 {id:'office',label:'办公资料',icon:'▤',pages:[['meetings','会议与待办'],['knowledge','知识与文件'],['tables','表格与工具']]},
 {id:'archive',label:'会话存档',icon:'▧',pages:[['archive-overview','会话总览'],['archive-customers','客户会话'],['archive-internal','内部会话'],['archive-groups','群聊会话'],['archive-search','全局搜索'],['archive-followup','收藏与售后'],['archive-alerts','未回复预警'],['archive-members','成员与客户同步'],['archive-storage','存储位置与占用'],['archive-health','同步健康总览'],['archive-stats','数据统计'],['archive-logs','同步日志'],['archive-config','同步与设置'],['archive-permissions','权限与审计']]},
 {id:'system',label:'设置',icon:'⚙',pages:[['settings','工作空间设置'],['administration','成员与权限']]}
];
const groupLastPage=new Map();
let archiveAccess=null,archiveAccessResolved=false,archiveNavigationTicket=0;
function groupForPage(name){return workspaceGroups.find(g=>g.pages.some(([p])=>p===name))||workspaceGroups[0];}
function visibleGroupPages(group){return group.pages.filter(([p])=>group.id==='archive'?(currentUser?.role==='superadmin'||(p==='archive-permissions'?!!(archiveAccess?.isSuperadmin||archiveAccess?.scopes?.audit):!!archiveAccess?.scopes?.[p==='archive-config'||p==='archive-logs'||p==='archive-storage'?'config':p==='archive-stats'||p==='archive-overview'||p==='archive-health'?'stats':'view'])):p==='customers'?opsAdmin():p==='administration'?['superadmin','admin'].includes(currentUser?.role):true);}
function syncWorkspaceNavigation(){
 const group=groupForPage(currentPage);
 document.querySelectorAll('[data-workspace-group]').forEach(a=>{const selected=a.dataset.workspaceGroup===group.id;a.classList.toggle('active',selected);if(selected)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
 const label=group.pages.find(([p])=>p===currentPage)?.[1]||'工作概览';
 $('#crumb').textContent=group.id==='overview'?group.label:group.label+' / '+label;
}
function mountWorkspaceTabs(){
 syncWorkspaceNavigation();
 page.querySelectorAll('.workspace-module-bar').forEach(el=>el.remove());
 const group=groupForPage(currentPage),entries=visibleGroupPages(group);
 if(group.id==='overview')return;
 const bar=document.createElement('section');bar.className='workspace-module-bar';bar.setAttribute('aria-label',group.label+'模块');
 const descriptions={automation:'管理任务、查看执行结果与恢复异常任务。',messaging:'连接官方消息渠道，管理内部通知与客户群群发。',office:'会议、知识文档和办公表格集中管理。',archive:'查询授权会话、检查同步结果与管理存档权限。',system:'统一管理工作空间、成员权限与运行维护。'};
 bar.innerHTML='<div class="workspace-module-intro"><span>'+h(group.label)+'</span><p>'+h(descriptions[group.id])+'</p></div><nav class="workspace-module-tabs" aria-label="'+h(group.label)+'子页面">'+entries.map(([p,l])=>'<button type="button" data-module-page="'+p+'" '+(p===currentPage?'aria-current="page"':'')+'>'+h(l)+'</button>').join('')+'</nav>';
 if(group.id==='archive'){
  const sections=[{label:'浏览对话',pages:['archive-overview','archive-customers','archive-internal','archive-groups','archive-search','archive-followup','archive-alerts']},{label:'同步管理',pages:['archive-config','archive-members','archive-health','archive-logs']},{label:'数据管理',pages:['archive-storage','archive-stats','archive-permissions']}];
  const selected=sections.find(section=>section.pages.includes(currentPage));
  bar.classList.add('archive-module-bar');
  bar.innerHTML='<nav class="archive-section-tabs" aria-label="存档功能分组">'+sections.filter(section=>entries.some(([p])=>section.pages.includes(p))).map(section=>'<button type="button" data-archive-section="'+section.pages[0]+'" '+(section===selected?'aria-current="true"':'')+'>'+h(section.label)+'</button>').join('')+'</nav><nav class="workspace-module-tabs" aria-label="当前分组页面">'+selected.pages.map(p=>entries.find(([entry])=>entry===p)).filter(Boolean).map(([p,label])=>'<button type="button" data-module-page="'+p+'" '+(p===currentPage?'aria-current="page"':'')+'>'+h(label)+'</button>').join('')+'</nav>';
  bar.querySelectorAll('[data-archive-section]').forEach(button=>button.onclick=()=>{const section=sections.find(x=>x.pages[0]===button.dataset.archiveSection);setNav(section.pages.find(p=>entries.some(([entry])=>entry===p)));});
 }
 bar.querySelectorAll('[data-module-page]').forEach(b=>{b.onclick=()=>setNav(b.dataset.modulePage);let warm;b.onpointerenter=()=>{warm=setTimeout(()=>window.archiveWarmPage?.(b.dataset.modulePage),100);};b.onpointerleave=()=>clearTimeout(warm);b.onfocus=()=>window.archiveWarmPage?.(b.dataset.modulePage);});
 page.prepend(bar);
 window.archivePaintReplyCounts?.();
 // All recovery and audit actions stay in their existing pages, alongside settings.
}
function groupedRenderer(original,name){
 return function(...args){
  const result=original.apply(this,args);
  if(currentPage===name)mountWorkspaceTabs();
  if(result&&typeof result.then==='function')return result.then(value=>{if(currentPage===name)mountWorkspaceTabs();return value;});
  return result;
 };
}
renderAutomations=groupedRenderer(renderAutomations,'automations');
renderRecycleBin=groupedRenderer(renderRecycleBin,'automations');
renderInspections=groupedRenderer(renderInspections,'inspections');
renderRuns=groupedRenderer(renderRuns,'runs');
renderChannels=groupedRenderer(renderChannels,'channels');
renderCustomers=groupedRenderer(renderCustomers,'customers');
renderMeetings=groupedRenderer(renderMeetings,'meetings');
renderKnowledge=groupedRenderer(renderKnowledge,'knowledge');
renderTables=groupedRenderer(renderTables,'tables');
renderSettings=groupedRenderer(renderSettings,'settings');
renderAdmin=groupedRenderer(renderAdmin,'administration');
renderHome=groupedRenderer(renderHome,'overview');
const setNavBeforeGrouping=setNav;
setNav=function(name){
 const ticket=++archiveNavigationTicket;
 const requested=workspaceGroups.find(g=>g.id===name);
 if((requested?.id==='archive'||groupForPage(name).id==='archive')&&!archiveAccessResolved&&currentUser?.role!=='superadmin'){
  const entry=document.querySelector('[data-workspace-group="archive"]');entry?.setAttribute('aria-busy','true');
  void (async()=>{
   if(!currentUser){const result=await api('/auth/me');if(ticket!==archiveNavigationTicket)return;currentUser=result.user;if(!currentUser){loginScreen();return;}}
   await loadArchiveAccess();if(ticket!==archiveNavigationTicket)return;
   if(!archiveAccessResolved){say('暂时无法确认会话存档权限，请稍后点击重试');return;}
   const entries=visibleGroupPages(workspaceGroups.find(g=>g.id==='archive')),target=entries.find(([p])=>p===name)?.[0]||entries[0]?.[0];
   if(target)setNav(target);else say('当前账号没有会话存档权限');
  })().catch(error=>{if(ticket===archiveNavigationTicket)say(error.message);}).finally(()=>entry?.removeAttribute('aria-busy'));
  return;
 }
 if(requested)name=groupLastPage.get(requested.id)||visibleGroupPages(requested)[0]?.[0]||'overview';
 if(!workspaceGroups.some(g=>g.pages.some(([p])=>p===name)))name='overview';
 if(name==='customers'&&currentUser&&!opsAdmin())name='channels';
 if(name==='administration'&&currentUser&&!['superadmin','admin'].includes(currentUser.role))name='settings';
 if(groupForPage(name).id==='archive'&&!visibleGroupPages(groupForPage(name)).some(([p])=>p===name))name='overview';
 const group=groupForPage(name);groupLastPage.set(group.id,name);
 window.archiveRememberPage?.();setNavBeforeGrouping(name);syncWorkspaceNavigation();
 if(location.hash!=='#'+name)history.replaceState(null,'','#'+name);
};
const sidebarLists=[...document.querySelectorAll('.sidebar .nav-list')],mainList=sidebarLists[0];
function rebuildWorkspaceNav(){
 const groups=workspaceGroups.filter(g=>g.id!=='archive'||!archiveAccessResolved||visibleGroupPages(g).length),keep=new Set();
 for(const group of groups){let entry=mainList.querySelector('[data-workspace-group="'+group.id+'"]');if(!entry){entry=document.createElement('a');entry.className='nav-item';entry.dataset.workspaceGroup=group.id;entry.innerHTML='<span class="nav-icon">'+group.icon+'</span>'+h(group.label);}keep.add(entry);entry.href='#'+(visibleGroupPages(group)[0]?.[0]||group.pages[0][0]);entry.onclick=e=>{e.preventDefault();setNav(group.id);};mainList.append(entry);}
 for(const entry of [...mainList.children])if(!keep.has(entry))entry.remove();
 syncWorkspaceNavigation();window.archivePaintReplyCounts?.();
}
rebuildWorkspaceNav();
mainList.setAttribute('aria-label','主导航');
mainList.querySelectorAll('a').forEach(a=>a.onclick=e=>{e.preventDefault();setNav(a.dataset.workspaceGroup);});
window.setArchiveAccess=(value,{resolved=value!==null}={})=>{const changed=JSON.stringify(archiveAccess)!==JSON.stringify(value)||archiveAccessResolved!==resolved;archiveAccess=value;archiveAccessResolved=resolved;rebuildWorkspaceNav();if(changed&&currentPage.startsWith('archive-'))mountWorkspaceTabs();};
sidebarLists.slice(1).forEach(el=>el.remove());
document.querySelectorAll('.sidebar .nav-label').forEach((el,i)=>{if(i===0)el.textContent='工作空间';else el.remove();});
const usersBeforeGrouping=usersPanel;usersPanel=function(){groupLastPage.set('system','administration');const result=usersBeforeGrouping();syncWorkspaceNavigation();return result;};
async function applyWorkspaceHash(){const name=location.hash.slice(1);if(!workspaceGroups.some(g=>g.pages.some(([p])=>p===name)))return;if(groupForPage(name).id==='archive'&&!archiveAccess){if(!currentUser){try{currentUser=(await api('/auth/me')).user;}catch{}}if(currentUser)await loadArchiveAccess();}if(location.hash.slice(1)===name)setNav(name);}
window.addEventListener('hashchange',applyWorkspaceHash);
syncWorkspaceNavigation();
if(location.hash)window.addEventListener('DOMContentLoaded',applyWorkspaceHash,{once:true});else if(currentPage!=='overview')mountWorkspaceTabs();
// OfficeHub frontend.
