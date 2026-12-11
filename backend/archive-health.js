const {recordPage}=require('./archive-record-page');
function create({db,config,state,workspace,queryFilters,messageQuery,within,memberAllowed,identities,employeeList,busy,identityProgress,retention}){
 const rows=key=>(db[key]||[]).filter(x=>!x.corpId||x.corpId===config().corpId);
 const taskVisible=(account,task)=>task.kind==='employee'?memberAllowed(account,task.targetId):task.kind==='customer'?(identities.contact(task.targetId)?.memberIds||[]).some(id=>memberAllowed(account,id)):rows('wecomArchiveGroupMembers').some(x=>x.roomId===task.targetId&&memberAllowed(account,x.userId))||memberAllowed(account,rows('wecomArchiveGroups').find(x=>x.roomId===task.targetId)?.ownerId);
 function snapshot(account,includeDetails=true,params=new URLSearchParams()){
  const c=config(),s=state(),page=messageQuery.page(queryFilters(account),{limit:1}),failures=rows('wecomArchiveMessages').filter(m=>m.status==='failed'&&(within(account,m)||m.memberId&&memberAllowed(account,m.memberId))),pending=rows('wecomArchiveMessages').filter(m=>m.status==='pending'&&(within(account,m)||m.memberId&&memberAllowed(account,m.memberId)));
  const age=s.lastSyncAt?Math.max(0,Math.floor((Date.now()-Date.parse(s.lastSyncAt))/1000)):null,threshold=Math.max(300,(c.intervalSeconds||60)*3),mode=c.storageMode||(c.autoSync&&c.corpId?'wecom':'local');
  let status='pending',label='尚未成功拉取';
  if(retention.isRunning()){status='maintenance';label='正在执行保留清理';}
  else if(mode==='local'){status='local';label='文件导入模式，未启用官方消息拉取';}
  else if(c.archiveEnabled===false){status='paused';label='新存档已暂停';}
  else if(busy.has(workspace())){status='running';label='正在拉取消息';}
  else if(s.lastError){status='error';label='最近消息拉取失败';}
  else if(!c.autoSync){status='paused';label='自动拉取已关闭';}
  else if(age!==null&&age>threshold){status='delayed';label='消息拉取心跳已延迟';}
  else if(age!==null){status='healthy';label=s.lastFetchCount===0?'最近拉取成功，暂无新消息':'消息拉取正常';}
  const tasks=rows('wecomArchiveIdentityTasks').filter(x=>taskVisible(account,x)),employees=employeeList(account),customers=rows('wecomArchiveContacts').filter(x=>(x.memberIds||[]).some(id=>memberAllowed(account,id)));
  const size=params.has('failurePage')||params.has('taskPage')?10:50;
  const failurePage=recordPage(includeDetails?failures:[],params.get('failurePage'),size,x=>x.sentAt||x.receivedAt);
  const taskDate=x=>x.lastAttemptAt||x.createdAt;
  const taskPage=recordPage(includeDetails?tasks.filter(x=>x.status==='exhausted'):[],params.get('taskPage'),size,taskDate);
  const pageInfo=({page,pages,total})=>({page,pages,total});
  return {intervalSeconds:c.intervalSeconds||60,autoSync:!!c.autoSync,failurePage:pageInfo(failurePage),taskPage:pageInfo(taskPage),at:new Date().toISOString(),status,label,lastSuccessAt:s.lastSyncAt||null,lastAttemptAt:s.lastAttemptAt||null,pullAgeSeconds:age,delayThresholdSeconds:threshold,lastFetchCount:s.lastFetchCount??null,moreAvailable:!!s.moreAvailable,cursor:s.cursor||'0',lastError:s.lastError||null,readyMessages:page.total,latestMessageAt:page.items[0]?.sentAt||null,decryptFailed:failures.length,decryptPending:pending.length,detailsVisible:includeDetails,failures:failurePage.items.map(x=>({id:x.id,seq:x.seq,type:x.type,error:x.error||'解密未完成',sentAt:x.sentAt||x.receivedAt})),unresolvedEmployees:employees.filter(x=>!['official','manual'].includes(x.identityStatus)).length,unresolvedCustomers:customers.filter(x=>!x.syncedAt&&!x.manualNameEncrypted).length,identityTasks:{pending:tasks.filter(x=>x.status==='pending').length,retry:tasks.filter(x=>x.status==='retry').length,exhausted:tasks.filter(x=>x.status==='exhausted').length,done:tasks.filter(x=>x.status==='done').length},exhausted:taskPage.items.map(x=>({kind:x.kind,id:x.targetId,attempts:x.attempts,error:x.error,nextAt:x.nextAt,at:taskDate(x),dateKind:x.lastAttemptAt?'attempt':'created'})),activeIdentityJob:identityProgress.get(workspace())?{id:identityProgress.get(workspace()).id,status:identityProgress.get(workspace()).status,operation:identityProgress.get(workspace()).operation,progress:identityProgress.get(workspace()).progress}:null,notice:'延迟按最近成功拉取时间计算；最近聊天时间较早不代表同步故障。失败及未识别统计遵守当前账号的数据范围。'};
 }
 function retryTasks(account){let count=0;for(const task of rows('wecomArchiveIdentityTasks').filter(x=>x.status==='exhausted'&&taskVisible(account,x))){task.status='pending';task.attempts=0;task.nextAt=new Date().toISOString();task.error=null;count++;}return count;}
 return {snapshot,retryTasks};
}
module.exports={create};
