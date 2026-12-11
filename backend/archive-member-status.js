// Preserve official strings; never infer a Chinese name from an ID or romanized name.
const han=value=>/\p{Script=Han}/u.test(String(value||''));
function displayName(member,open){
 const fields=[['official',open(member.nameEncrypted)],['alias',open(member.aliasEncrypted)],['external',open(member.externalNameEncrypted)],['manual',open(member.manualNameEncrypted)]];
 const id=member.userId||member.id,usable=fields.filter(([source,value])=>value&&(source==='manual'||value.toLowerCase()!==String(id||'').toLowerCase()));
 const selected=usable.find(([,value])=>han(value))||usable[0]||['none',''];
 const [nameSource,name]=selected;
 return {displayName:name,nameSource,nameScript:name?han(name)?'chinese':/[A-Za-z]/.test(name)?'latin':'other':'none',nameMatchesId:!name&&fields.some(([source,value])=>source!=='manual'&&value&&value.toLowerCase()===String(id||'').toLowerCase()),officialName:fields[0][1],alias:fields[1][1],externalDisplayName:fields[2][1],manualName:fields[3][1]};
}
// Name identification and archive authorization are independent facts.
function describe(member,config,state,open,source='wecom'){
 const presentation=displayName(member,open),name=!!presentation.displayName&&presentation.nameSource!=='manual',manual=presentation.nameSource==='manual';
 const identityStatus=name?'official':manual?'manual':presentation.nameMatchesId?'missing_name':source==='local'?'imported':member.profileState==='failed'?'failed':member.profileState==='missing_name'?'missing_name':'unresolved';
 const identityLabels={official:presentation.nameScript==='latin'?'官方返回字母名称，中文未获取':presentation.nameSource==='alias'?'官方中文别名':presentation.nameSource==='external'?'官方中文对外名称':'官方姓名已识别',manual:'管理员人工映射',imported:'本地导入名称',failed:'姓名获取失败',missing_name:presentation.nameMatchesId?'姓名字段与原始ID相同':'接口未返回姓名',unresolved:'姓名尚未识别'};
 const authoritative=!!state.permitSnapshot?.complete&&state.permitSnapshot.corpId===config.corpId;
 const authorizationStatus=source==='local'?'local':member.enabled===true&&member.permitSyncedAt?'authorized':authoritative&&!(state.permitSnapshot.ids||[]).includes(member.userId||member.id)?'not_authorized':'unknown';
 const authorizationLabels={authorized:'官方已确认存档授权',not_authorized:'未在最新完整授权名单中',unknown:'存档授权尚未核实',local:'本地导入，未验证官方授权'};
 let identityReason=member.lastError||(!config.appSecretEncrypted?'未配置有通讯录权限的自建应用 Secret':member.profileState==='missing_name'?'官方接口没有返回 name 或 alias；请检查应用可见范围及姓名字段权限':'尚未成功获取该 ID 的官方成员资料');
 if(identityStatus==='official')identityReason=member.lastError?'保留最近成功取得的官方姓名；本次同步未完成，请查看失败原因':'姓名来自最近一次成功的企业微信通讯录响应';
 if(identityStatus==='manual')identityReason='管理员人工确认的显示名称；可展开查看官方返回的原始姓名字段';
 if(identityStatus==='imported')identityReason='显示名称来自本地导入文件';
 if(member.lastErrorCode!==48009&&(presentation.nameScript==='latin'||presentation.nameMatchesId))identityReason+='；接口尚未提供可用的中文姓名。可信IP只控制接口访问，还需检查该自建应用的通讯录可见范围和姓名字段权限。不会按拼音猜测中文';
 return {...presentation,identitySource:member.identitySource||null,identityStatus,identityLabel:identityLabels[identityStatus],identityReason,identityError:member.lastError?{message:member.lastError,code:member.lastErrorCode??null,endpoint:member.lastErrorEndpoint||'/cgi-bin/user/get',credentialType:member.lastErrorCredentialType,credentialSource:member.lastErrorCredentialSource,location:member.lastErrorLocation||'企业微信管理后台 → 应用管理 → 自建应用 → 可见范围 / API权限 / 企业可信IP'}:null,authorizationStatus,authorizationLabel:authorizationLabels[authorizationStatus],authorizationReason:authorizationStatus==='authorized'?'该 ID 在官方最近成功返回的授权名单中':authorizationStatus==='not_authorized'?'仅保留已有历史对话；不能据此声明该员工当前可新增存档':authorizationStatus==='local'?'本地导入记录不代表官方授权':'尚无可用于核实此 ID 的最新完整授权名单',authorizationCheckedAt:authorizationStatus==='authorized'?member.permitSyncedAt:authoritative?state.permitSnapshot.at:null,profileCheckedAt:member.profileCheckedAt||null,lastProfileSyncAt:member.syncedAt||null};
}
const rank={authorized:0,not_authorized:1,unknown:2,local:3};
const compare=(a,b)=>(rank[a.authorizationStatus]??4)-(rank[b.authorizationStatus]??4)||Number(b.observed)-Number(a.observed)||(b.lastMessageAt||'').localeCompare(a.lastMessageAt||'')||String(a.name||'').localeCompare(b.name||'','zh-CN');
module.exports={describe,displayName,compare,han};
