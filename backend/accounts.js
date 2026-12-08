const crypto = require('node:crypto');
const {promisify} = require('node:util');
const scrypt = promisify(crypto.scrypt);
const attempts = new Map();
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const {clientIp}=require('./request-safety');
const workspaces=require('./workspaces');
const publicUser = u => ({id:u.id,email:u.email,name:u.name,role:u.role,status:u.status,mustChangePassword:!!u.mustChangePassword});
const fail = (message,statusCode=400) => Object.assign(Error(message),{statusCode});
async function hash(password,salt=crypto.randomBytes(16).toString('hex')) { return salt+':'+(await scrypt(password,salt,64)).toString('hex'); }
const tokenOf=req=>/(?:^|;\s*)officehub_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
const digest=t=>crypto.createHash('sha256').update(t||'').digest('hex');
function session(req,db){return (db.sessions||[]).find(s=>s.tokenHash===digest(tokenOf(req))&&s.until>Date.now());}
function user(req,db){const s=session(req,db),found=s?(db.accounts||[]).find(u=>u.id===s.userId&&u.status==='active'):null;return found&&req._workspaceRole?{...found,role:req._workspaceRole==='owner'?'superadmin':req._workspaceRole}:found;}
function revoke(db,id){db.sessions=(db.sessions||[]).filter(s=>s.userId!==id);}
function audit(db,req,actor,action,target,details={}){db.audit||=[];db.audit.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),actorId:actor?.id||null,actor:actor?.email||'系统',action,target,details,ip:req?clientIp(req):'system'});}
async function matches(p,encoded){const a=Buffer.from(await hash(String(p||''),encoded?.split(':')[0]||'dummy-salt')),b=Buffer.from(encoded||'');return a.length===b.length&&crypto.timingSafeEqual(a,b);}
function validPassword(p){if(typeof p!=='string'||p.length<6||p.length>128)throw fail('密码长度为6—128位');}
function manageableAccounts(db,actor){if(actor.role==='superadmin')return db.accounts;const spaces=(db.workspaces||[]).filter(w=>w.members.some(m=>m.userId===actor.id&&['owner','admin'].includes(m.role)));const ids=new Set(spaces.flatMap(w=>w.members.map(m=>m.userId)));return db.accounts.filter(u=>ids.has(u.id)&&!(db.workspaces||[]).some(w=>w.ownerId===u.id&&!spaces.includes(w)));}
function cookie(res,token,req) {
  const origin=req?.headers?.origin;
  const allowed=String(process.env.OFFICEHUB_ALLOWED_ORIGINS||'').split(',').map(s=>s.trim());
  // Temporary IP/HTTP access requires both explicit opt-in and an exact allowed origin.
  const httpAllowed=process.env.OFFICEHUB_ALLOW_HTTP_LOGIN==='true'&&typeof origin==='string'&&origin.startsWith('http://')&&allowed.includes(origin);
  const secure=process.env.NODE_ENV==='production'&&!httpAllowed;
  res.setHeader('Set-Cookie',`officehub_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token?SESSION_SECONDS:0}${secure?'; Secure':''}`);
}
function upgradeOwner(db){if(!(db.accounts||[]).length||db.accounts.some(u=>u.role==='superadmin'))return false;const owner=db.accounts.find(u=>u.role==='admin');if(!owner)return false;owner.role='superadmin';return true;}
async function route(req,res,url,db,save,body,reply) {
  db.accounts ||= [];db.sessions ||= []; const p=url.pathname; const method=req.method;
  if(p==='/api/auth/me') { reply(res,200,{user:user(req,db)?publicUser(user(req,db)):null,setup:!db.accounts.length});return true; }
  if(['/api/auth/register','/api/auth/login'].includes(p)&&method==='POST') {
    const ip=clientIp(req);for(const [key,value] of attempts)if(value.every(t=>Date.now()-t>=900000))attempts.delete(key);const times=(attempts.get(ip)||[]).filter(t=>Date.now()-t<900000);if(times.length>=20)throw fail('尝试过多，请15分钟后重试',429);times.push(Date.now());attempts.set(ip,times);
    const d=await body(req),email=String(d.email||'').trim().toLowerCase(),password=String(d.password||'');
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||password.length<6||password.length>128)throw fail('请输入有效邮箱，密码长度为6—128位');
    let u=db.accounts.find(a=>a.email===email);
    if(p.endsWith('register')) {
      const first=!db.accounts.length;
      if(first&&!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip))throw fail('首次管理员注册请在服务器本机完成',403);
      if(u)throw fail('该邮箱已注册');
      const passwordHash=await hash(password);
      if(db.accounts.some(a=>a.email===email))throw fail('该邮箱已注册');
      u={id:crypto.randomUUID(),email,name:String(d.name||email.split('@')[0]).slice(0,60),passwordHash,role:first?'superadmin':'viewer',status:'active'};
      db.accounts.push(u);
      if(first){workspaces.ensure(db);const main=db.workspaces.find(w=>w.id==='default');main.ownerId=u.id;main.members=[{userId:u.id,role:'owner'}];}
      else workspaces.create(db,u,(u.name||'我的')+'的工作空间');
      audit(db,req,u,'account.register',u.id);await save();
    } else {
      if(!await matches(password,u?.passwordHash))throw fail('邮箱或密码错误',401);
    }
    if(u.status!=='active'){reply(res,200,{pending:true,message:u.status==='disabled'?'账户已禁用，请联系管理员。':'注册已完成，等待管理员开通工作空间权限。无需邮箱验证码。'});return true;}
    const token=crypto.randomBytes(32).toString('hex'),now=Date.now();
    db.sessions=db.sessions.filter(s=>s.until>now);
    const own=db.sessions.filter(s=>s.userId===u.id).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
    if(own.length>=10)db.sessions=db.sessions.filter(s=>!own.slice(0,own.length-9).some(o=>o.id===s.id));
    db.sessions.push({id:crypto.randomUUID(),userId:u.id,tokenHash:digest(token),until:now+SESSION_SECONDS*1000,createdAt:new Date(now).toISOString(),agent:String(req.headers['user-agent']||'未知设备').slice(0,300),ip:clientIp(req)});
    audit(db,req,u,'account.login',u.id);await save();cookie(res,token,req);reply(res,200,{user:publicUser(u)});return true;
  }
  if(p==='/api/auth/logout'&&method==='POST'){const actor=user(req,db),current=session(req,db);db.sessions=db.sessions.filter(s=>s.id!==current?.id);if(actor)audit(db,req,actor,'account.logout',actor.id);await save();cookie(res,'',req);reply(res,200,{ok:true});return true;}
  if(p==='/api/auth/profile'&&method==='PUT'){
    const actor=user(req,db);if(!actor)throw fail('请先登录',401);
    const account=db.accounts.find(u=>u.id===actor.id),d=await body(req);
    const name=String(d.name??'').trim(),email=String(d.email??'').trim().toLowerCase();
    if(!name||name.length>60||/[\u0000-\u001f\u007f]/u.test(name))throw fail('显示名称须为1—60个字符，不能含控制字符');
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)||email.length>254)throw fail('请输入有效邮箱地址');
    const emailChanged=email!==account.email;
    if(emailChanged){
      if(db.accounts.some(u=>u.id!==account.id&&u.email===email))throw fail('该邮箱已被使用',409);
      if(!await matches(d.password,account.passwordHash))throw fail('修改登录邮箱需要输入当前密码',403);
    }
    const before={name:account.name,email:account.email};account.name=name;account.email=email;
    if(emailChanged){const current=session(req,db);db.sessions=db.sessions.filter(s=>s.userId!==account.id||s.id===current?.id);}
    audit(db,req,account,'account.profile',account.id,{before,after:{name,email}});await save();
    reply(res,200,{user:publicUser(user(req,db))});return true;
  }
  if(p==='/api/auth/sessions'&&method==='GET'){
    const actor=user(req,db);if(!actor)throw fail('请先登录',401);const current=session(req,db);
    reply(res,200,db.sessions.filter(s=>s.userId===actor.id&&s.until>Date.now()).map(({id,createdAt,until,agent,ip})=>({id,createdAt,until,agent,ip,current:id===current.id})));return true;
  }
  if(p.startsWith('/api/auth/sessions/')&&method==='DELETE'){
    const actor=user(req,db);if(!actor)throw fail('请先登录',401);const id=p.split('/')[4],current=session(req,db),all=id==='others';
    const target=db.sessions.find(s=>s.id===id&&s.userId===actor.id);if(!all&&!target)throw fail('登录设备不存在',404);
    db.sessions=db.sessions.filter(s=>s.userId!==actor.id||(all?s.id===current.id:s.id!==id));
    audit(db,req,actor,'session.revoke',all?'其他设备':id);await save();if(target?.id===current.id)cookie(res,'',req);reply(res,200,{ok:true});return true;
  }
  if(p==='/api/audit'&&method==='GET'){
    if(user(req,db)?.role!=='superadmin')throw fail('仅超级管理员可以查看全局操作记录',403);
    const offset=Math.max(0,parseInt(url.searchParams.get('offset'))||0);reply(res,200,{total:(db.audit||[]).length,items:(db.audit||[]).slice(offset,offset+50)});return true;
  }
  if(p==='/api/users'||p.startsWith('/api/users/')) {
    const actor=user(req,db);
    if(!['superadmin','admin'].includes(actor?.role))throw fail('仅管理员可以管理用户',403);
    if(actor.mustChangePassword)throw fail('请先修改临时密码',403);
    const visible=manageableAccounts(db,actor);
    if(p==='/api/users'&&method==='GET'){
      if(!url.searchParams.has('page')){reply(res,200,visible.map(publicUser));return true;}
      const q=(url.searchParams.get('q')||'').toLowerCase().slice(0,254),role=url.searchParams.get('role'),status=url.searchParams.get('status');
      const rows=visible.filter(u=>(!q||(u.name+' '+u.email).toLowerCase().includes(q))&&(!role||u.role===role)&&(!status||u.status===status));
      const page=Math.max(1,Math.min(Math.ceil(rows.length/20)||1,parseInt(url.searchParams.get('page'))||1));
      reply(res,200,{page,total:rows.length,items:rows.slice((page-1)*20,page*20).map(u=>({...publicUser(u),devices:db.sessions.filter(s=>s.userId===u.id&&s.until>Date.now()).length})),summary:{total:visible.length,pending:visible.filter(u=>u.status==='pending').length,active:visible.filter(u=>u.status==='active').length,admins:visible.filter(u=>['superadmin','admin'].includes(u.role)).length}});return true;
    }
    const u=visible.find(a=>a.id===p.split('/')[3]);if(!u)throw fail('用户不存在或无权管理',404);
    if(p.endsWith('/reset-password')||p.endsWith('/revoke-sessions')){
      if(method!=='POST')throw fail('不支持的操作',405);
      if(u.id===actor.id||u.role==='superadmin'||(actor.role!=='superadmin'&&u.role==='admin'))throw fail('不能管理此账户，请在我的账户中管理本人密码',403);
      if(p.endsWith('/reset-password')){
        const d=await body(req);validPassword(d.password);
        if(!await matches(d.adminPassword,actor.passwordHash))throw fail('管理员本人密码不正确',403);
        u.passwordHash=await hash(d.password);u.mustChangePassword=true;audit(db,req,actor,'password.reset',u.id);
      }else audit(db,req,actor,'session.revoke-all',u.id);
      revoke(db,u.id);await save();reply(res,200,{ok:true});return true;
    }
    if(method!=='PUT'||p.split('/').length!==4)throw fail('不支持的操作',405);
    const d=await body(req);if(!['admin','editor','viewer'].includes(d.role)||!['active','disabled','pending'].includes(d.status))throw fail('角色或状态无效');
    if(d.expected&&(d.expected.role!==u.role||d.expected.status!==u.status))throw fail('成员权限已被其他操作更新，请刷新后重试',409);
    if(u.role==='superadmin')throw fail('不能修改超级管理员的角色和状态',403);
    if(actor.role!=='superadmin'&&(u.role==='admin'||d.role==='admin'))throw fail('仅超级管理员可以任命或调整管理员',403);
    if(u.id===actor.id)throw fail('不能修改自己的角色和状态');const before={role:u.role,status:u.status};u.role=d.role;u.status=d.status;revoke(db,u.id);audit(db,req,actor,'account.permissions',u.id,{before,after:{role:u.role,status:u.status}});await save();reply(res,200,publicUser(u));return true;
  }
  if(p==='/api/auth/password'&&method==='POST') {
    const u=user(req,db);if(!u)throw fail('请登录',401);const d=await body(req);
    if(!await matches(d.oldPassword,u.passwordHash))throw fail('原密码不正确');
    if(typeof d.password!=='string'||d.password.length<6||d.password.length>128)throw fail('新密码长度为6—128位');u.passwordHash=await hash(d.password);u.mustChangePassword=false;revoke(db,u.id);audit(db,req,u,'password.change',u.id);await save();cookie(res,'',req);reply(res,200,{ok:true});return true;
  }
  return false;
}
// Account mutations are serialized across hashing, bootstrap, login and role edits.
let queue=Promise.resolve();
module.exports={user,publicUser,upgradeOwner,audit,route(req,...args){
  if(req.method==='GET')return route(req,...args);
  const task=queue.then(()=>route(req,...args));queue=task.catch(()=>{});return task;
}};
// OfficeHub backend.
