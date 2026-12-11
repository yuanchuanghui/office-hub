const crypto=require('node:crypto');
const SCOPES=['view','download','export','config','stats','audit'];
const fail=message=>Object.assign(Error(message),{statusCode:400});
function mode(grant={}){
 if(['all','members','departments','custom','none'].includes(grant.accessMode))return grant.accessMode;
 if(grant.memberIds?.length&&grant.departmentIds?.length)return 'custom';
 if(grant.memberIds?.length)return 'members';if(grant.departmentIds?.length)return 'departments';
 return SCOPES.some(key=>grant[key]===true)?'all':'none';
}
function matches(grant,userId,member){
 const selected=mode(grant);if(selected==='all')return true;if(selected==='none')return false;
 return (['members','custom'].includes(selected)&&grant.memberIds?.includes(userId))||(['departments','custom'].includes(selected)&&member?.departmentIds?.some(id=>grant.departmentIds?.includes(String(id))))||false;
}
function normalize(input,previous){
 const ids=(value,label)=>{if(value===undefined)return [];if(!Array.isArray(value)||value.length>5000||value.some(id=>typeof id!=='string'||!id.trim()||id.length>128))throw fail(label+'格式无效');return [...new Set(value.map(id=>id.trim()))];};
 const memberIds=ids(input.memberIds,'员工范围'),departmentIds=ids(input.departmentIds,'部门范围');
 let selected=input.accessMode;
 if(selected===undefined){
  if(memberIds.length||departmentIds.length)selected=mode({memberIds,departmentIds});
  else if(previous&&input.memberIds===undefined&&input.departmentIds===undefined)selected=mode(previous);
  else if(!SCOPES.some(key=>input[key]===true))selected='none';
  else throw fail('请明确选择指定员工、指定部门、全部员工或不允许访问；留空不会自动授予全部范围');
 }
 if(!['all','members','departments','custom','none'].includes(selected))throw fail('访问范围无效');
 if(selected==='all'&&input.confirmAll!==true)throw fail('全部员工包含历史、离职及未获存档授权的员工，请明确确认全部范围');
 if(selected==='members'&&!memberIds.length||selected==='departments'&&!departmentIds.length||selected==='custom'&&!memberIds.length&&!departmentIds.length)throw fail('请选择至少一名员工或一个部门');
 const grant={id:String(input.userId),userId:String(input.userId),accessMode:selected,memberIds:['members','custom'].includes(selected)?memberIds:[],departmentIds:['departments','custom'].includes(selected)?departmentIds:[]};
 for(const key of SCOPES)grant[key]=input[key]===true;
 return grant;
}
function fingerprint(grant,members){return crypto.createHash('sha256').update(JSON.stringify([grant,members.map(x=>[x.id,x.departmentIds||[]]).sort((a,b)=>a[0].localeCompare(b[0]))])).digest('hex');}
function describe(grant){const selected=mode(grant);return {...grant,accessMode:selected,legacyScope:!grant.accessMode,scopeLabel:({all:'全部员工（包含历史和离职员工）',members:'指定员工',departments:'指定部门',custom:'指定员工及部门',none:'不允许访问'})[selected]};}
module.exports={mode,matches,normalize,fingerprint,describe,SCOPES};
