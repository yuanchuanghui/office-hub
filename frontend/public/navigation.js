// Navigation owns grouping; feature pages keep their existing API and interactions.
const workspaceGroups=[
 {id:'overview',label:'工作台',icon:'◫',pages:[['overview','工作概览']]},
 {id:'automation',label:'自动化',icon:'⌘',pages:[['automations','任务管理'],['runs','运行记录']]},
 {id:'messaging',label:'消息与连接',icon:'◉',pages:[['channels','内部群与飞书机器人'],['customers','客户群群发']]},
 {id:'office',label:'办公资料',icon:'▤',pages:[['meetings','会议与待办'],['knowledge','知识与文件'],['tables','表格与工具']]},
 {id:'system',label:'设置',icon:'⚙',pages:[['settings','工作空间设置'],['administration','成员与权限']]}
];
const groupLastPage=new Map();
function groupForPage(name){return workspaceGroups.find(g=>g.pages.some(([p])=>p===name))||workspaceGroups[0];}
function visibleGroupPages(group){return group.pages.filter(([p])=>!['customers','administration'].includes(p)||opsAdmin());}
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
 const descriptions={automation:'管理任务、查看执行结果与恢复异常任务。',messaging:'连接官方消息渠道，管理内部通知与客户群群发。',office:'会议、知识文档和办公表格集中管理。',system:'统一管理工作空间、成员权限与运行维护。'};
 bar.innerHTML='<div class="workspace-module-intro"><span>'+h(group.label)+'</span><p>'+h(descriptions[group.id])+'</p></div><nav class="workspace-module-tabs" aria-label="'+h(group.label)+'子页面">'+entries.map(([p,l])=>'<button type="button" data-module-page="'+p+'" '+(p===currentPage?'aria-current="page"':'')+'>'+h(l)+'</button>').join('')+'</nav>';
 bar.querySelectorAll('[data-module-page]').forEach(b=>b.onclick=()=>setNav(b.dataset.modulePage));
 page.prepend(bar);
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
 const requested=workspaceGroups.find(g=>g.id===name);
 if(requested)name=groupLastPage.get(requested.id)||visibleGroupPages(requested)[0][0];
 if(!workspaceGroups.some(g=>g.pages.some(([p])=>p===name)))name='overview';
 if(['customers','administration'].includes(name)&&currentUser&&!opsAdmin())name=name==='customers'?'channels':'settings';
 const group=groupForPage(name);groupLastPage.set(group.id,name);
 setNavBeforeGrouping(name);syncWorkspaceNavigation();
 if(location.hash!=='#'+name)history.replaceState(null,'','#'+name);
};
const sidebarLists=[...document.querySelectorAll('.sidebar .nav-list')],mainList=sidebarLists[0];
mainList.innerHTML=workspaceGroups.map(g=>'<a class="nav-item" href="#'+g.pages[0][0]+'" data-workspace-group="'+g.id+'"><span class="nav-icon">'+g.icon+'</span>'+g.label+'</a>').join('');
mainList.setAttribute('aria-label','主导航');
mainList.querySelectorAll('a').forEach(a=>a.onclick=e=>{e.preventDefault();setNav(a.dataset.workspaceGroup);});
sidebarLists.slice(1).forEach(el=>el.remove());
document.querySelectorAll('.sidebar .nav-label').forEach((el,i)=>{if(i===0)el.textContent='工作空间';else el.remove();});
const usersBeforeGrouping=usersPanel;usersPanel=function(){groupLastPage.set('system','administration');const result=usersBeforeGrouping();syncWorkspaceNavigation();return result;};
function applyWorkspaceHash(){const name=location.hash.slice(1);if(workspaceGroups.some(g=>g.pages.some(([p])=>p===name)))setNav(name);}
window.addEventListener('hashchange',applyWorkspaceHash);
syncWorkspaceNavigation();
if(location.hash)applyWorkspaceHash();else if(currentPage!=='overview')mountWorkspaceTabs();
// OfficeHub frontend.
