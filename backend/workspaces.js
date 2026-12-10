const crypto=require('node:crypto');
const {AsyncLocalStorage}=require('node:async_hooks');
const {defaults}=require('./storage');
const context=new AsyncLocalStorage();
const scoped=new Set(['channels','channelGroups','flowGroups','flows','runs','meetings','docs','tables','inspections','inspectionRuns','reminderDeliveries','tableBots','tableChatRules','tableChatJobs','wpsAuthorizations','wpsOAuthStates','settings','jobs','alerts','customerConnections','customerPlans','customerRuns','wecomArchiveMembers','wecomArchiveContacts','wecomArchiveConversations','wecomArchiveMessages','wecomArchiveMedia','wecomArchiveSyncLogs','wecomArchiveAuditLogs','wecomArchivePermissions','wecomArchiveRelations','wecomArchiveGroups','wecomArchiveIdentityTasks','wecomArchiveNameHistory','wecomArchiveMessageIndex','wecomArchiveGroupMembers','details']);
const fail=(message,statusCode=403)=>Object.assign(Error(message),{statusCode});
function emptyData(){const base=defaults();return Object.fromEntries([...scoped].map(key=>[key,key==='details'?{}:base[key]]));}
function ensure(root){
 root.workspaces||=[];
 if(!root.workspaces.length){
  const owner=root.accounts?.find(a=>a.role==='superadmin')||root.accounts?.[0];
  root.workspaces.push({id:'default',name:root.settings?.company||'原工作空间',ownerId:owner?.id||null,members:(root.accounts||[]).filter(a=>a.status==='active').map(a=>({userId:a.id,role:a.id===owner?.id?'owner':a.role==='viewer'?'viewer':a.role==='admin'?'admin':'editor'})),createdAt:new Date().toISOString()});
 }
 const empty=emptyData();for(const w of root.workspaces)if(w.id!=='default'){w.data||={};for(const key of scoped)if(w.data[key]===undefined&&empty[key]!==undefined)w.data[key]=JSON.parse(JSON.stringify(empty[key]));}
}
function create(root,actor,name){
 const title=String(name||'').trim().slice(0,60);
 if(!title)throw fail('请填写工作空间名称',400);
 if((root.workspaces||[]).filter(w=>w.ownerId===actor.id).length>=10)throw fail('每个账号最多创建10个工作空间',409);
 const workspace={id:crypto.randomUUID(),name:title,ownerId:actor.id,members:[{userId:actor.id,role:'owner'}],data:emptyData(),createdAt:new Date().toISOString()};
 workspace.data.settings={...workspace.data.settings,company:title};root.workspaces.push(workspace);return workspace;
}
function permissions(member){return ['owner','admin'].includes(member?.role)?{create:true,edit:true}:member?.role==='editor'?{create:member.permissions?.create!==false,edit:member.permissions?.edit!==false}:{create:false,edit:false};}
const createPaths=new Set(['/api/channel-groups','/api/flow-groups','/api/channels','/api/flows','/api/meetings','/api/docs','/api/tables','/api/inspections']);
const createPreviewPaths=new Set(['/api/channels/test','/api/flows/test','/api/tables/import-preview','/api/tables/preview','/api/tables/discover','/api/tables/resolve-link','/api/inspections/preview']);
function requiredPermission(method,path){if(method==='GET'||method==='HEAD'||method==='POST'&&/^\/api\/tables\/[^/]+\/query$/u.test(path))return null;if(method==='POST'&&createPreviewPaths.has(path))return 'write';return method==='POST'&&createPaths.has(path)?'create':'edit';}
function membership(root,actor,id){const w=(root.workspaces||[]).find(w=>w.id===id);if(!w)throw fail('工作空间不存在',404);const member=w.members.find(m=>m.userId===actor.id);if(!member)throw fail('无权访问此工作空间');return {workspace:w,role:member.role,permissions:permissions(member)};}
function select(root,actor,requested){const id=requested||root.workspaces.find(w=>w.members.some(m=>m.userId===actor.id))?.id;if(!id)throw fail('还没有可访问的工作空间，请新建一个',403);return membership(root,actor,id);}
function view(holder){return new Proxy({}, {
 get(_target,key){const root=holder.value,id=context.getStore();if(id&&id!=='default'&&scoped.has(key)){const workspace=root.workspaces?.find(w=>w.id===id);if(!workspace)throw fail('工作空间不存在',404);return workspace.data[key];}return root[key];},
 set(_target,key,value){const root=holder.value,id=context.getStore();if(id&&id!=='default'&&scoped.has(key)){const workspace=root.workspaces?.find(w=>w.id===id);if(!workspace)throw fail('工作空间不存在',404);workspace.data[key]=value;}else root[key]=value;return true;},
 has(_target,key){return key in holder.value;},
 ownKeys(){return Reflect.ownKeys(holder.value);},
 getOwnPropertyDescriptor(_target,key){const desc=Object.getOwnPropertyDescriptor(holder.value,key);return desc&&{...desc,configurable:true};}
});}
function summary(root,actor,w){const member=w.members.find(m=>m.userId===actor.id),role=member?.role||null;return {id:w.id,name:w.name,ownerId:w.ownerId,role,permissions:permissions(member),memberCount:w.members.length,members:['owner','admin'].includes(role)?w.members.map(m=>({userId:m.userId,role:m.role,permissions:permissions(m),name:root.accounts.find(a=>a.id===m.userId)?.name||'',email:root.accounts.find(a=>a.id===m.userId)?.email||'已删除账号'})):[]};}
async function route(req,res,url,root,actor,body,reply,save,audit){
 const parts=url.pathname.split('/').filter(Boolean);if(parts[1]!=='workspaces')return false;
 if(!actor)throw fail('请先登录',401);
 const method=req.method;
 if(parts.length===2&&method==='GET'){reply(res,200,root.workspaces.filter(w=>w.members.some(m=>m.userId===actor.id)).map(w=>summary(root,actor,w)));return true;}
 if(parts.length===2&&method==='POST'){const d=await body(req),w=create(root,actor,d.name);audit(root,req,actor,'workspace.create',w.id);await save();reply(res,201,summary(root,actor,w));return true;}
 const {workspace:w,role}=membership(root,actor,parts[2]);
 if(parts.length===3&&method==='GET'){reply(res,200,summary(root,actor,w));return true;}
 if(parts[3]==='members'&&['PUT','DELETE'].includes(method)){
  if(!['owner','admin'].includes(role))throw fail('仅工作空间管理员可管理成员');
  const d=await body(req),target=root.accounts.find(a=>a.email===String(d.email||'').trim().toLowerCase());
  if(!target||target.status!=='active')throw fail('找不到已启用的成员账号',404);
  if(target.id===w.ownerId)throw fail('不能修改工作空间所有者',403);
  if(method==='DELETE'){if(role!=='owner'&&w.members.find(m=>m.userId===target.id)?.role==='admin')throw fail('仅所有者可移除工作空间管理员');w.members=w.members.filter(m=>m.userId!==target.id);}
  else{if(!['admin','editor','viewer'].includes(d.role))throw fail('成员角色无效',400);if(role!=='owner'&&d.role==='admin')throw fail('只有所有者可任命工作空间管理员');const previous=w.members.find(m=>m.userId===target.id);if(previous&&role!=='owner'&&previous.role==='admin')throw fail('仅所有者可调整工作空间管理员');let nextPermissions;if(d.role==='editor'){if(d.permissions!==undefined){if(!d.permissions||typeof d.permissions!=='object'||typeof d.permissions.create!=='boolean'||typeof d.permissions.edit!=='boolean'||(!d.permissions.create&&!d.permissions.edit))throw fail('请至少允许新增或编辑，并明确选择权限',400);nextPermissions={create:d.permissions.create,edit:d.permissions.edit};}else nextPermissions=previous?.role==='editor'?permissions(previous):{create:true,edit:true};}if(previous){previous.role=d.role;if(nextPermissions)previous.permissions=nextPermissions;else delete previous.permissions;}else w.members.push({userId:target.id,role:d.role,...(nextPermissions?{permissions:nextPermissions}:{})});}
  audit(root,req,actor,'workspace.members',w.id,{userId:target.id,action:method});await save();reply(res,200,summary(root,actor,w));return true;
 }
 throw fail('工作空间操作不存在',404);
}
module.exports={context,scoped,ensure,create,select,membership,permissions,requiredPermission,view,route};
