let adminQuery='',adminRole='',adminStatus='',adminPage=1,adminGeneration=0;
const adminStateLabels={active:'正常',pending:'待开通',disabled:'已禁用'};
usersPanel=function(){currentPage='administration';$('#crumb').textContent='管理后台';return renderAdmin();};
const renderBeforeAdmin=render;
render=function(){if(currentPage==='administration')return renderAdmin();return renderBeforeAdmin();};
async function renderAdmin(){
 if(!['superadmin','admin'].includes(currentUser?.role)){page.innerHTML='<section class="module-card"><h2>无全局账号管理权限</h2><p>当前空间成员请通过左上角的工作空间菜单管理。</p></section>';return;}
 const generation=++adminGeneration;
 page.innerHTML=pageHeader('WORKSPACE ADMINISTRATION',currentUser.role==='superadmin'?'超级管理员后台':'成员管理','管理成员访问权限，所有变更均记录审计。','<button class="secondary-button" data-back>返回设置</button>'+(currentUser.role==='superadmin'?'<button class="secondary-button" data-audit>操作记录</button>':''))+
 '<div class="admin-metrics" data-metrics></div><section class="module-card admin-members"><div class="admin-toolbar"><form data-search><input aria-label="搜索成员" placeholder="搜索姓名或邮箱" maxlength="254" value="'+h(adminQuery)+'"><button class="primary-button">搜索</button></form><select data-role-filter aria-label="按角色筛选"><option value="">全部角色</option>'+Object.entries(roles).map(([v,l])=>'<option value="'+v+'" '+(adminRole===v?'selected':'')+'>'+l+'</option>').join('')+'</select><select data-status-filter aria-label="按状态筛选"><option value="">全部状态</option>'+Object.entries(adminStateLabels).map(([v,l])=>'<option value="'+v+'" '+(adminStatus===v?'selected':'')+'>'+l+'</option>').join('')+'</select><button class="secondary-button" data-reload>刷新</button></div><p class="ops-muted">新注册成员会获得自己的独立空间。要访问当前空间，请在左上角的工作空间菜单中添加其邮箱。账户状态修改后需要重新登录。</p><div data-admin-results aria-live="polite">正在加载成员…</div></section><details class="module-card admin-permissions"><summary>查看角色权限说明</summary><p>超级管理员管理全局账号；空间所有者和空间管理员在工作空间菜单中管理本空间成员。编辑者可操作本空间业务，只读成员只能查看。</p><p>空间成员不会自动看到其他空间的机器人或表格。本人密码和设备请在账户面板管理。</p></details>';
 page.querySelector('[data-back]').onclick=()=>setNav('settings');if(currentUser.role==='superadmin')page.querySelector('[data-audit]').onclick=auditPanel;
 page.querySelector('[data-search]').onsubmit=e=>{e.preventDefault();adminQuery=e.target.querySelector('input').value.trim();adminPage=1;renderAdmin();};
 page.querySelector('[data-role-filter]').onchange=e=>{adminRole=e.target.value;adminPage=1;renderAdmin();};
 page.querySelector('[data-status-filter]').onchange=e=>{adminStatus=e.target.value;adminPage=1;renderAdmin();};
 page.querySelector('[data-reload]').onclick=()=>renderAdmin();
 try{
 const data=await api('/users?'+new URLSearchParams({page:adminPage,q:adminQuery,role:adminRole,status:adminStatus}));
 if(generation!==adminGeneration||currentPage!=='administration')return;
 adminPage=data.page;
 page.querySelector('[data-metrics]').innerHTML=[['工作空间成员',data.summary.total],['等待开通',data.summary.pending],['正常使用',data.summary.active],['管理人员',data.summary.admins]].map(([l,n])=>'<article><span>'+l+'</span><strong>'+n+'</strong></article>').join('');
 page.querySelector('[data-admin-results]').innerHTML='<div class="admin-scroll"><table class="admin-table"><thead><tr><th>成员</th><th>角色</th><th>状态</th><th>有效登录设备</th><th>管理操作</th></tr></thead><tbody>'+data.items.map(u=>{
 const locked=u.id===currentUser.id||u.role==='superadmin'||(currentUser.role!=='superadmin'&&u.role==='admin');
 return '<tr><td><b>'+h(u.name||u.email)+'</b><small>'+h(u.email)+'</small>'+(u.mustChangePassword?'<small class="admin-warning">下次登录须修改密码</small>':'')+'</td><td>'+h(roles[u.role])+'</td><td><span class="admin-badge '+h(u.status)+'">'+h(adminStateLabels[u.status])+'</span></td><td>'+u.devices+'</td><td>'+(locked?'<span class="ops-muted">'+(u.id===currentUser.id?'当前账户':'受保护账户')+'</span>':'<div class="admin-actions"><button data-edit="'+h(u.id)+'">'+(u.status==='pending'?'审核开通':'权限设置')+'</button><button data-reset="'+h(u.id)+'">重置密码</button><button data-kick="'+h(u.id)+'">强制下线</button></div>')+'</td></tr>';
 }).join('')+'</tbody></table></div>'+(!data.items.length?'<div class="module-empty">没有符合条件的成员，请调整搜索或筛选条件。</div>':'')+'<div class="admin-pagination"><span>共 '+data.total+' 位 · 第 '+data.page+' 页</span><button class="secondary-button" data-prev '+(data.page<=1?'disabled':'')+'>上一页</button><button class="secondary-button" data-next '+(data.page*20>=data.total?'disabled':'')+'>下一页</button></div>';
 page.querySelector('[data-prev]').onclick=()=>{adminPage--;renderAdmin();};page.querySelector('[data-next]').onclick=()=>{adminPage++;renderAdmin();};
 page.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>adminEdit(data.items.find(u=>u.id===b.dataset.edit)));
 page.querySelectorAll('[data-reset]').forEach(b=>b.onclick=()=>adminReset(data.items.find(u=>u.id===b.dataset.reset)));
 page.querySelectorAll('[data-kick]').forEach(b=>b.onclick=()=>opsConfirm('强制下线','将退出 '+data.items.find(u=>u.id===b.dataset.kick).email+' 的所有登录设备。账户仍可重新登录。',async()=>{await api('/users/'+b.dataset.kick+'/revoke-sessions',{method:'POST',body:'{}'});await renderAdmin();say('所有登录设备已退出');}));
 }catch(e){if(generation===adminGeneration&&currentPage==='administration')page.querySelector('[data-admin-results]').textContent=e.message+'；可点击刷新重试。';}
}
function adminEdit(u){
 const d=dialog(u.status==='pending'?'审核成员':'调整成员权限','<p>'+h(u.email)+'</p><form><label class="field-label">角色<select name="role">'+Object.entries(roles).filter(([v])=>v!=='superadmin'&&(currentUser.role==='superadmin'||v!=='admin')).map(([v,l])=>'<option value="'+v+'" '+(u.role===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label><label class="field-label">账户状态<select name="status">'+Object.entries(adminStateLabels).map(([v,l])=>'<option value="'+v+'" '+((u.status==='pending'?'active':u.status)===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label><p class="ops-notice">保存后该成员所有登录设备将退出。禁用会阻止后续登录。</p><p data-error role="alert"></p><button class="primary-button">确认保存</button></form>');
 d.querySelector('form').onsubmit=e=>{e.preventDefault();const f=e.target;opsAction(f.querySelector('button'),async()=>{try{await api('/users/'+u.id,{method:'PUT',body:JSON.stringify({role:f.elements.role.value,status:f.elements.status.value,expected:{role:u.role,status:u.status}})});d.close();await renderAdmin();say('成员权限已保存');}catch(err){f.querySelector('[data-error]').textContent=err.message;}});};
}
function adminReset(u){
 const d=dialog('重置成员密码','<p>'+h(u.email)+'</p><p>重置后退出所有设备，成员下次登录必须修改临时密码。</p><form><label class="field-label">管理员本人密码<input name="adminPassword" type="password" autocomplete="current-password" maxlength="128" required></label><label class="field-label">临时密码<input name="password" type="password" autocomplete="new-password" minlength="6" maxlength="128" required></label><label class="field-label">确认临时密码<input name="confirm" type="password" autocomplete="new-password" minlength="6" maxlength="128" required></label><p data-error role="alert"></p><button class="primary-button">确认重置</button></form>');
 d.querySelector('form').onsubmit=e=>{e.preventDefault();const f=e.target;if(f.elements.password.value!==f.elements.confirm.value){f.querySelector('[data-error]').textContent='两次输入的密码不一致';return;}opsAction(f.querySelector('button'),async()=>{try{await api('/users/'+u.id+'/reset-password',{method:'POST',body:JSON.stringify({adminPassword:f.elements.adminPassword.value,password:f.elements.password.value})});d.close();await renderAdmin();say('密码已重置，请自行告知成员临时密码');}catch(err){f.querySelector('[data-error]').textContent=err.message;}});};
}
// OfficeHub frontend.
