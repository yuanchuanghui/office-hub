// Optional manual server acceptance. Reads login password from a mode-600 file, never from CLI arguments.
const fs=require('node:fs');
async function main(){
 const base=new URL(process.env.OFFICEHUB_VERIFY_BASE||'http://127.0.0.1:8788');
 if(!['127.0.0.1','localhost','[::1]'].includes(base.hostname))throw Error('仅允许连接服务器本机回环地址');
 const email=process.env.OFFICEHUB_VERIFY_EMAIL,passwordFile=process.env.OFFICEHUB_VERIFY_PASSWORD_FILE;
 if(!email||!passwordFile)throw Error('请设置 OFFICEHUB_VERIFY_EMAIL 和 OFFICEHUB_VERIFY_PASSWORD_FILE');
 const origin=process.env.OFFICEHUB_VERIFY_ORIGIN||base.origin,workspace=process.env.OFFICEHUB_VERIFY_WORKSPACE||'default';let cookie='';
 async function request(endpoint,method='GET',payload){const response=await fetch(new URL('/api'+endpoint,base),{method,headers:{origin,'content-type':'application/json','x-officehub-workspace':workspace,...(cookie?{cookie}:{})},body:payload===undefined?undefined:JSON.stringify(payload),signal:AbortSignal.timeout(300000)});const data=await response.json();if(!response.ok)throw Error(endpoint+'：'+String(data.error||response.status));const next=response.headers.get('set-cookie');if(next)cookie=next.split(';')[0];return data;}
 try{
  const auth=await request('/auth/login','POST',{email,password:fs.readFileSync(passwordFile,'utf8').replace(/[\r\n]+$/,'')});if(!auth.user)throw Error('登录未完成');
  const result={at:new Date().toISOString(),mode:'server-loopback-manual-acceptance',checks:[]};
  const health=await request('/health');result.build=health.archiveBuild;
  if(result.build?.revision!==require('../backend/archive-release').revision)throw Error('当前端口仍在运行旧版本 '+result.build?.revision);
  const expectations=process.env.OFFICEHUB_EXPECTATION_FILE?JSON.parse(fs.readFileSync(process.env.OFFICEHUB_EXPECTATION_FILE,'utf8')):null;
  if(expectations){
    const probes=[{key:'token'},{key:'departments'},{key:'members'},...expectations.members.map(x=>({key:'directory',userid:x.userid})),{key:'customer'}];
    for(const probe of probes){
      let response;
      const deadline=Date.now()+30*60000;
      for(;;){
        try{response=await request('/wecom-archive/credentials/test','POST',{...probe,fresh:true});break;}
        catch(error){if(!/身份同步或索引操作正在运行/.test(error.message)||Date.now()>=deadline)throw error;await new Promise(resolve=>setTimeout(resolve,3000));}
      }
      const {check,runtime}=response;
      result.checks.push({check:'official-api',...probe,passed:check.status==='success'&&check.wecomCode===0&&check.httpStatus===200&&check.token?.httpStatus===200,...(probe.key==='directory'?{userid:probe.userid}:{}),response:check,runtime});
    }
  }
  if(process.argv.includes('--refresh'))result.credentialRefresh=await request('/wecom-archive/credentials/refresh','POST',{});
  if(process.argv.includes('--sync')){const started=await request('/wecom-archive/identity-sync','POST',{operation:'all',memberScope:'all'});const until=Date.now()+30*60000;let task;do{task=await request('/wecom-archive/identity-sync-status?job='+encodeURIComponent(started.jobId));if(['paused','pausing'].includes(task.status))throw Error('身份同步已请求暂停；在网页继续任务后再进行验收');if(task.status!=='running')break;await new Promise(resolve=>setTimeout(resolve,1200));}while(Date.now()<until);result.identitySync=task;if(task.status==='running')throw Error('后台任务仍在运行；请在网站同步页面查看进度');}
  result.identity=await request('/wecom-archive/identity/status');const list=await request('/wecom-archive/members');
  result.authorizedMembers=list.filter(x=>x.authorizationStatus==='authorized').length;
  if(process.argv.includes('--diagnostics'))result.diagnostics=await request('/wecom-archive/diagnostics','POST',{});
  const expected=process.env.OFFICEHUB_EXPECT_MEMBERS;if(expected!==undefined)result.checks.push({check:'authorized-members',expected:Number(expected),actual:result.authorizedMembers,passed:Number(expected)===result.authorizedMembers});
  result.members=list.filter(x=>x.authorizationStatus==='authorized'||expectations?.members?.some(row=>row.userid===x.id)).map(x=>({id:x.id,name:x.name,officialName:x.officialName,alias:x.alias,departmentIds:x.departmentIds,departmentNames:x.departmentNames,avatarAvailable:!!x.avatar,identityError:x.identityError}));
  if(expectations){for(const row of expectations.members||[]){const member=result.members.find(x=>x.id===row.userid);result.checks.push({check:'official-identity',userid:row.userid,passed:!!member&&member.officialName===row.name&&member.alias===row.alias&&JSON.stringify([...member.departmentIds].sort())===JSON.stringify(row.department.map(String).sort())&&member.departmentNames.length===row.department.length&&member.departmentIds.every((id,i)=>member.departmentNames[i]===(expectations.departments?.[id]||member.departmentNames[i])&&!/^部门 \d+$/.test(member.departmentNames[i]))&&!member.identityError});}}
  const contacts=await request('/wecom-archive/contacts');result.customers={count:contacts.length,avatarAvailable:contacts.filter(x=>x.avatar).length};
  if(process.argv.includes('--conversations')){
   const conversations=await request('/wecom-archive/conversations'),direct=conversations.filter(c=>c.kind==='customer');
   const keys=direct.map(c=>JSON.stringify([c.corpId,c.memberId,c.customerId]));result.checks.push({check:'unique-owner-customer-conversations',passed:new Set(keys).size===keys.length,total:direct.length});
   const maximum=Math.min(100,Math.max(1,Number(process.env.OFFICEHUB_VERIFY_SAMPLE_LIMIT)||20));result.conversationSamples=[];
   for(const conversation of direct.slice(0,maximum)){
    const messages=await request('/wecom-archive/messages?conversation='+encodeURIComponent(conversation.id)+'&limit=100');
    const expected=[conversation.memberId,conversation.customerId].sort();const passed=messages.items.length>0&&messages.items.every(m=>m.conversationId===conversation.id&&m.sender?.id===m.from&&JSON.stringify([...new Set([m.from,...(m.to||[])])].sort())===JSON.stringify(expected));
    result.checks.push({check:'bidirectional-participant-ownership',conversation:conversation.id,sampled:messages.items.length,passed});
    const detail=await request('/wecom-archive/contacts/'+encodeURIComponent(conversation.customerId)+'?member='+encodeURIComponent(conversation.memberId));
    result.conversationSamples.push({conversation:conversation.id,employeeId:conversation.memberId,customerId:conversation.customerId,messageCount:messages.total,officialNicknameAvailable:!!detail.nickname,ownerRemarkAvailable:!!detail.remark,identityError:detail.identityError||null});
   }
   result.customerIdentityNote='officialNicknameAvailable=false 表示真实接口尚未取得昵称；不会将人工备注当作官方昵称验收通过';
  }
  console.log(JSON.stringify(result,null,2));if(result.checks.some(x=>!x.passed))process.exitCode=1;
 }finally{if(cookie)await request('/auth/logout','POST',{}).catch(()=>{});cookie='';}
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
