// Operational controls share the existing API, role checks and modal styling.
const opsStatus={preparing:'准备发送',running:'发送中',success:'已送达',failed:'失败',unknown:'待确认'};
const opsTime=value=>value?new Date(value).toLocaleString('zh-CN',{timeZone:state.settings.timezone||'Asia/Shanghai'}):'—';
const opsAdmin=()=>['superadmin','admin'].includes(currentUser?.role)||['owner','admin'].includes(currentUser?.workspaceRole);
async function opsAction(button,action){button.disabled=true;try{await action();}catch(e){say(e.message);}finally{button.disabled=false;}}
function opsConfirm(title,text,action){
 const d=dialog(title,`<p>${h(text)}</p><p data-error role="alert"></p><div class="tool-actions"><button class="primary-button" data-confirm>确认操作</button><button class="secondary-button" data-cancel>取消</button></div>`);
 d.querySelector('[data-cancel]').onclick=()=>d.close();
 d.querySelector('[data-confirm]').onclick=e=>opsAction(e.currentTarget,async()=>{try{await action();d.close();}catch(err){d.querySelector('[data-error]').textContent=err.message;}});
 return d;
}
accountPanel=async function(){
 if(document.querySelector('[data-account-dialog]'))return;
 const forced=currentUser?.mustChangePassword;
 const d=dialog(forced?'设置你的新密码':'账户与登录设备',`<div data-account-dialog><p>${h(currentUser?.email)} · ${h(roles[currentUser?.role])}</p>
 ${forced?'<p class="ops-notice">管理员已重置密码。请用临时密码完成修改后继续使用。</p>':''}
 ${forced?'':`<section class="ops-section"><h3>个人资料</h3><form data-profile-form><label class="field-label">显示名称<input name="name" maxlength="60" value="${h(currentUser?.name||'')}" autocomplete="nickname" required></label><label class="field-label">登录邮箱<input name="email" type="email" maxlength="254" value="${h(currentUser?.email||'')}" autocomplete="email" required></label><label class="field-label" data-email-password hidden>当前密码（更改登录邮箱时需要）<input name="password" type="password" autocomplete="current-password" maxlength="128"></label><p class="ops-muted">名称会显示在工作空间中。更改登录邮箱后，其他设备会退出。</p><p data-error role="alert"></p><button class="primary-button" type="submit">保存个人资料</button></form></section>`}
 <details class="ops-section" ${forced?'open':''}><summary>修改密码</summary><form>
 <label class="field-label">${forced?'临时密码':'原密码'}<input name="oldPassword" type="password" autocomplete="current-password" maxlength="128" required></label>
 <label class="field-label">新密码<input name="password" type="password" autocomplete="new-password" minlength="6" maxlength="128" required></label>
 <label class="field-label">确认新密码<input name="confirm" type="password" autocomplete="new-password" minlength="6" maxlength="128" required></label>
 <p data-error role="alert"></p><button class="primary-button">修改并重新登录</button></form></details>
 ${forced?'':'<section class="ops-section"><h3>登录设备</h3><p class="ops-muted">登录有效期为30天；服务重启后保留有效登录。最多保留10个设备。</p><div data-devices>正在加载…</div><button class="secondary-button" data-revoke-others>退出其他设备</button></section>'}
 <button class="secondary-button" data-logout>退出当前账户</button></div>`);
 if(!forced){const profile=d.querySelector('[data-profile-form]'),emailInput=profile.elements.email,passwordLabel=profile.querySelector('[data-email-password]');const syncEmailPassword=()=>{const changed=emailInput.value.trim().toLowerCase()!==currentUser.email;passwordLabel.hidden=!changed;profile.elements.password.required=changed;};emailInput.addEventListener('input',syncEmailPassword);profile.onsubmit=async e=>{e.preventDefault();const button=profile.querySelector('[type=submit]'),error=profile.querySelector('[data-error]');error.textContent='';await opsAction(button,async()=>{try{const result=await api('/auth/profile',{method:'PUT',body:JSON.stringify({name:profile.elements.name.value,email:emailInput.value,password:profile.elements.password.value})});currentUser=result.user;updateAccount();d.querySelector('[data-account-dialog]>p').textContent=currentUser.email+' · '+(roles[currentUser.role]||'成员');profile.elements.password.value='';syncEmailPassword();const welcome=page.querySelector('.welcome-row h1');if(welcome)welcome.textContent=OfficeHubMessage.context(new Date(),state.settings.timezone||'Asia/Shanghai')['问候语']+'，'+currentUser.name;say('个人资料已保存');}catch(err){error.textContent=err.message;}});};}
 d.querySelector('details.ops-section form').onsubmit=async e=>{
  e.preventDefault();const form=e.target,error=form.querySelector('[data-error]');
  if(form.elements.password.value!==form.elements.confirm.value){error.textContent='两次输入的新密码不一致';return;}
  await opsAction(form.querySelector('button'),async()=>{try{await api('/auth/password',{method:'POST',body:JSON.stringify({oldPassword:form.elements.oldPassword.value,password:form.elements.password.value})});location.reload();}catch(err){error.textContent=err.message;}});
 };
 d.querySelector('[data-logout]').onclick=e=>opsAction(e.currentTarget,async()=>{await api('/auth/logout',{method:'POST',body:'{}'});location.reload();});
 if(forced)return;
 async function devices(){
  try{const items=await api('/auth/sessions');if(!d.isConnected)return;
   d.querySelector('[data-devices]').innerHTML=items.map(s=>`<article class="ops-item"><div><b>${s.current?'当前设备':'其他登录设备'}</b><p>${h(s.agent)}</p><small>${h(s.ip)} · 登录 ${h(opsTime(s.createdAt))} · 到期 ${h(opsTime(s.until))}</small></div>${s.current?'<span class="status-text good">使用中</span>':`<button class="secondary-button" data-revoke="${h(s.id)}">退出</button>`}</article>`).join('');
   d.querySelectorAll('[data-revoke]').forEach(b=>b.onclick=()=>opsAction(b,async()=>{await api('/auth/sessions/'+b.dataset.revoke,{method:'DELETE'});await devices();}));
  }catch(e){d.querySelector('[data-devices]').textContent=e.message;}
 }
 d.querySelector('[data-revoke-others]').onclick=e=>opsAction(e.currentTarget,async()=>{await api('/auth/sessions/others',{method:'DELETE'});await devices();say('其他设备已退出');});
 await devices();
};
const usersBeforeOperations=usersPanel;
usersPanel=async function(){
 await usersBeforeOperations();
 const d=[...document.querySelectorAll('dialog')].find(x=>x.querySelector('.member-row[data-id]'));if(!d)return;
 const note=document.createElement('p');note.className='ops-muted';note.textContent='权限变更会让该成员重新登录。邮箱不收验证码，忘记密码由管理员协助重置。';d.querySelector('h2').after(note);
 d.querySelectorAll('.member-row').forEach(row=>{
  if(!row.querySelector('[data-role]'))return;
  const actions=document.createElement('div');actions.className='ops-member-actions';
  actions.innerHTML='<button class="secondary-button" data-reset>重置密码</button><button class="secondary-button" data-kick>强制下线</button>';row.append(actions);
  actions.querySelector('[data-kick]').onclick=()=>opsConfirm('强制下线','退出此成员所有设备；账户仍可重新登录。',async()=>{await api('/users/'+row.dataset.id+'/revoke-sessions',{method:'POST',body:'{}'});say('该成员已下线');});
  actions.querySelector('[data-reset]').onclick=()=>{
   const reset=dialog('重置成员密码',`<p>重置后所有设备退出，成员下次登录必须修改临时密码。</p><form>
   <label class="field-label">管理员本人密码<input name="adminPassword" type="password" autocomplete="current-password" maxlength="128" required></label>
   <label class="field-label">成员临时密码<input name="password" type="password" autocomplete="new-password" minlength="6" maxlength="128" required></label>
   <label class="field-label">确认临时密码<input name="confirm" type="password" autocomplete="new-password" minlength="6" maxlength="128" required></label>
   <p data-error role="alert"></p><button class="primary-button">确认重置</button></form>`);
   reset.querySelector('form').onsubmit=async e=>{e.preventDefault();const form=e.target,error=form.querySelector('[data-error]');
    if(form.elements.password.value!==form.elements.confirm.value){error.textContent='两次输入的密码不一致';return;}
    await opsAction(form.querySelector('button'),async()=>{try{await api('/users/'+row.dataset.id+'/reset-password',{method:'POST',body:JSON.stringify({password:form.elements.password.value,adminPassword:form.elements.adminPassword.value})});reset.close();say('密码已重置，请自行告知该成员临时密码');}catch(err){error.textContent=err.message;}});
   };
  };
 });
};
async function recoveryPanel(){
 const d=dialog('任务恢复',`<p class="ops-notice">停机期间错过的定时执行会合并补发一次。发送结果不明时暂停该任务后续发送，请先检查群聊；系统不会自动重发待确认消息。</p><div data-recovery>正在加载…</div>`);
 let offset=0;
 async function load(){
  try{
   const data=await api('/recovery?offset='+offset);if(!d.isConnected)return;
   d.querySelector('[data-recovery]').innerHTML=`<h3>结果待确认 · ${data.unknown.length}</h3>${data.unknown.map(r=>`<article class="ops-item ops-recovery"><div><b>${h(r.name)}</b><p>${h(r.error)}</p><small>${h(opsTime(r.startedAt))} · ${h(r.channel||'')}</small></div><div class="ops-member-actions"><button class="secondary-button" data-sent="${h(r.id)}">已在群里收到</button><button class="secondary-button" data-unsent="${h(r.id)}">确认未送达</button></div></article>`).join('')||'<p class="ops-muted">没有需要确认的消息。</p>'}
   <h3>失败的定时任务 · ${data.failedTotal}</h3><p class="ops-muted">补发使用当前任务配置和当前时间；启用动态数字时，仅发送成功后变化。</p>
   ${data.failed.map(j=>`<article class="ops-item"><div><b>${h(j.name)}</b><p>${h(j.lastError||'执行未成功')}</p><small>原计划 ${h(opsTime(j.scheduledAt))} · 已尝试 ${j.attempts} 次</small></div><button class="secondary-button" data-retry="${h(j.id)}">补发一次</button></article>`).join('')||'<p class="ops-muted">没有失败的定时任务。</p>'}
   <div class="tool-actions"><button class="secondary-button" data-prev ${offset===0?'disabled':''}>上一页</button><button class="secondary-button" data-next ${offset+30>=data.failedTotal?'disabled':''}>下一页</button><button class="secondary-button" data-reload>刷新</button></div>`;
   for(const [attr,outcome] of [['sent','sent'],['unsent','not-sent']]){
    d.querySelectorAll('[data-'+attr+']').forEach(b=>b.onclick=()=>opsConfirm('确认发送结果',outcome==='sent'?'确认已在目标群收到？动态数字将按该次发送更新一次。':'确认目标群未收到？本操作只解除待确认状态，不会立即发送。',async()=>{await api('/recovery/'+b.dataset[attr]+'/resolve',{method:'POST',body:JSON.stringify({outcome})});await load();await refresh();}));
   }
   d.querySelectorAll('[data-retry]').forEach(b=>b.onclick=()=>opsConfirm('补发定时消息','将按任务当前配置向群聊发送一条消息。确认继续？',async()=>{const result=await api('/recovery/'+b.dataset.retry+'/retry',{method:'POST',body:'{}'});say(opsStatus[result.status]||result.status);await load();await refresh();}));
   d.querySelector('[data-prev]').onclick=()=>{offset=Math.max(0,offset-30);load();};
   d.querySelector('[data-next]').onclick=()=>{offset+=30;load();};
   d.querySelector('[data-reload]').onclick=load;
  }catch(e){d.querySelector('[data-recovery]').textContent=e.message;}
 }
 await load();
}
const auditLabels={'account.register':'注册账户','account.login':'登录','account.logout':'退出','account.permissions':'调整权限','password.change':'修改密码','password.reset':'重置密码','session.revoke':'退出设备','session.revoke-all':'强制下线','run.resolve':'确认发送结果','job.retry':'补发任务'};
async function auditPanel(){
 const d=dialog('操作记录','<div data-audit>正在加载…</div>');let offset=0;
 async function load(){try{const data=await api('/audit?offset='+offset);if(!d.isConnected)return;
  d.querySelector('[data-audit]').innerHTML=data.items.map(a=>`<article class="ops-item"><div><b>${h(auditLabels[a.action]||a.action)}</b><p>${h(a.actor)} · ${h(opsTime(a.at))}</p><small>对象：${h(a.target)} · ${h(a.ip)}</small>${a.details?.outcome?`<p>确认结果：${a.details.outcome==='sent'?'已送达':'未送达'}</p>`:''}</div></article>`).join('')+`<div class="tool-actions"><button class="secondary-button" data-prev ${offset===0?'disabled':''}>上一页</button><span>共 ${data.total} 条</span><button class="secondary-button" data-next ${offset+50>=data.total?'disabled':''}>下一页</button></div>`;
  d.querySelector('[data-prev]').onclick=()=>{offset-=50;load();};d.querySelector('[data-next]').onclick=()=>{offset+=50;load();};
 }catch(e){d.querySelector('[data-audit]').textContent=e.message;}}
 await load();
}
let runsOffset=0,runsStatus='',runsGeneration=0;
renderRuns=async function(){
 const generation=++runsGeneration;
 page.innerHTML=pageHeader('EXECUTION LOG','运行记录','区分发送成功、失败和结果待确认。历史记录按页查看。',`<button class="secondary-button" data-refresh-runs>刷新</button>${opsAdmin()?'<button class="primary-button" data-recovery-open>任务恢复</button>':''}`)+`<div class="tool-actions"><label>结果 <select data-run-status><option value="">全部</option>${Object.entries(opsStatus).map(([v,l])=>`<option value="${v}" ${v===runsStatus?'selected':''}>${l}</option>`).join('')}</select></label></div><section class="module-card" data-run-results>正在加载…</section>`;
 page.querySelector('[data-refresh-runs]').onclick=()=>renderRuns();
 if(opsAdmin())page.querySelector('[data-recovery-open]').onclick=recoveryPanel;
 page.querySelector('[data-run-status]').onchange=e=>{runsStatus=e.target.value;runsOffset=0;renderRuns();};
 try{
  const data=await api('/runs?offset='+runsOffset+'&status='+runsStatus);if(generation!==runsGeneration||currentPage!=='runs')return;
  page.querySelector('[data-run-results]').innerHTML=data.items.map(r=>`<article class="ops-item"><div><b>${h(r.name)}</b><p>${h(r.result||r.error||'')}</p><small>${h(r.channel)} · ${h(triggerName(r.trigger))} · ${h(opsTime(r.startedAt))}</small></div><span class="ops-status ${h(r.status)}">${h(opsStatus[r.status]||r.status)}</span></article>`).join('')+`<div class="tool-actions"><button class="secondary-button" data-prev ${runsOffset===0?'disabled':''}>上一页</button><span>共 ${data.total} 条</span><button class="secondary-button" data-next ${runsOffset+50>=data.total?'disabled':''}>下一页</button></div>`;
  if(!data.items.length)page.querySelector('[data-run-results]').insertAdjacentHTML('afterbegin','<p class="ops-muted">没有符合条件的记录。</p>');
  page.querySelector('[data-prev]').onclick=()=>{runsOffset=Math.max(0,runsOffset-50);renderRuns();};page.querySelector('[data-next]').onclick=()=>{runsOffset+=50;renderRuns();};
 }catch(e){if(generation===runsGeneration&&page.querySelector('[data-run-results]'))page.querySelector('[data-run-results]').textContent=e.message;}
};
const settingsBeforeOperations=renderSettings;
renderSettings=function(){
 settingsBeforeOperations();if(!opsAdmin())return;
 const section=document.createElement('section');section.className='module-card ops-dashboard';
 section.innerHTML=`<div><div class="section-kicker">RELIABILITY & ACCESS</div><h2>运行与账户管理</h2><p>存储：${h(state.ops.storage==='mysql'?'MySQL 事务存储':'本地 JSON 存储')} · 时区：${h(state.settings.timezone||'Asia/Shanghai')}</p><p>${state.ops.unknownJobs||0} 条发送结果待确认 · ${state.ops.pendingJobs||0} 条任务待执行</p></div><div class="tool-actions"><button class="primary-button" data-recovery-open>任务恢复</button><button class="secondary-button" data-audit-open>操作记录</button></div>`;
 page.prepend(section);section.querySelector('[data-recovery-open]').onclick=recoveryPanel;section.querySelector('[data-audit-open]').onclick=auditPanel;
};
const apiBeforeOperations=api;
api=async function(url,options){
 try{const result=await apiBeforeOperations(url,options);if(result?.user?.mustChangePassword){currentUser=result.user;setTimeout(()=>accountPanel(),0);}return result;}
 catch(e){if(e.message==='请先修改临时密码'){if(currentUser)currentUser.mustChangePassword=true;setTimeout(()=>accountPanel(),0);}throw e;}
};
document.querySelectorAll('.user-profile,.user-bar,.user-avatar,.top-avatar,.profile').forEach(e=>e.onclick=accountPanel);
// OfficeHub frontend.
