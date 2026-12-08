const crypto=require('node:crypto');
const tables=require('./tables');
const oauth=require('./wps-oauth');
const {classify}=require('./wps-errors');
const STEPS=[['config','应用配置'],['authorization','账号授权'],['file','文件访问'],['fields','字段读取'],['records','记录读取']];

async function diagnose(input,db,save,cryptoApi,actor,req={headers:{}}){
 const report={id:crypto.randomUUID(),checkedAt:new Date().toISOString(),status:'needs_target',summary:'请选择表格后验证读取能力',steps:STEPS.map(([id,title])=>({id,title,status:'skipped',message:'等待前置检查'})),target:null,issue:null,readOnly:true};
 const step=id=>report.steps.find(item=>item.id===id);
 let secrets=[],credentials,target;
 const failAt=(id,error)=>{if(credentials&&(String(error?.wpsCode)==='401000001'||error?.httpStatus===401))Object.assign(step('authorization'),{status:'failed',message:'WPS 在实际读取请求中拒绝当前令牌，请重新授权'});const issue=classify(error,secrets);Object.assign(step(id),{status:'failed',message:issue.title,issue});report.issue=issue;report.status='failed';report.summary=`${step(id).title}未通过：${issue.title}`;for(const item of report.steps)if(item.status==='skipped')item.message='前置检查未通过，未发起此项请求';return report;};
 try{
  if(input.tableId){target=(db.tables||[]).find(item=>item.id===input.tableId);if(!target)return failAt('file',Error('表格连接不存在'));target={...target};}
  else target={provider:input.provider||'wps-dbsheet',fileId:String(input.fileId||'').trim().slice(0,160),sheetId:String(input.sheetId||'').trim().slice(0,160),url:String(input.url||'').trim().slice(0,2000),range:input.range||'A1:CV1000'};
  if(!['wps-sheet','wps-dbsheet'].includes(target.provider))return failAt('file',Error('当前文件类型不支持 WPS 诊断，请选择普通表格或多维表格'));
  const stored=target.credentials?tables.decodeCredentials(target,cryptoApi.decrypt):null;
  const accountId=stored?.authMode==='oauth'?stored.oauthAccountId:actor.id;
  const auth=(db.wpsAuthorizations||[]).find(item=>item.accountId===accountId);
  const manual=stored&&stored.authMode!=='oauth';
  secrets=[stored?.accessToken,stored?.appKey];
  if(auth)for(const key of ['encryptedAccessToken','encryptedRefreshToken','encryptedAppKey'])if(auth[key])secrets.push(cryptoApi.decrypt(auth[key]));
  if(manual){
   if(!stored.accessToken)return failAt('config',Error('尚未配置访问令牌'));
   credentials=stored;Object.assign(step('config'),{status:'success',message:'已配置手动访问令牌；本步骤仅检查配置是否存在'});
  }else{
   if(!auth?.appId||!auth.encryptedAppKey)return failAt('config',Error('请在授权管理中配置 AppID 和应用密钥'));
   Object.assign(step('config'),{status:'success',message:'AppID 和加密应用密钥已配置；不代表接口服务权益已开通'});
   try{credentials=await oauth.validToken(db,accountId,save,cryptoApi);}catch(error){return failAt('authorization',error);}
  }
  secrets.push(credentials.accessToken,credentials.appKey);
  report.appId=credentials.appId||null;report.signatureEnabled=credentials.signatureEnabled!==false&&Boolean(credentials.appId&&credentials.appKey);
  Object.assign(step('authorization'),{status:'ready',message:'已取得访问令牌，等待实际文件请求验证；授权成功不等于文件可读取'});
  report.authorizationSource=manual?'此表格保存的手动令牌':input.tableId?'此表格保存的 WPS 账号授权':'当前登录账号的 WPS 授权';
  if(!target.fileId&&!target.url){
   for(const id of ['file','fields','records'])step(id).message='尚未选择目标表格，未检查';
   return report;
  }
  if(!target.fileId){try{target.fileId=(await tables.resolveWpsFile(target.provider,target.url,credentials.accessToken,credentials)).fileId;}catch(error){return failAt('file',error);}}
  report.target={tableId:input.tableId||null,provider:target.provider,fileId:target.fileId,sheetId:target.sheetId||null};
  let sheets;
  try{sheets=await tables.discoverCloud(target.provider,target.fileId,credentials.accessToken,credentials);}catch(error){if(String(error.wpsCode)==='401000001'||error.httpStatus===401){step('authorization').status='failed';step('authorization').message='WPS 拒绝当前访问令牌，请重新授权';}return failAt('file',error);}
  Object.assign(step('file'),{status:'success',message:`文件结构访问成功，发现 ${sheets.length} 个可用工作表 / 数据表`});
  Object.assign(step('authorization'),{status:'success',message:'WPS 已接受当前令牌并返回文件结构'});
  if(!sheets.length){Object.assign(step('fields'),{status:'warning',message:'文件访问成功，但没有可读取的工作表 / 数据表'});step('records').message='没有可用数据表，未读取记录';report.status='warning';report.summary='文件可访问，但没有可用数据表';return report;}
  const sheet=target.sheetId?sheets.find(item=>String(item.id)===String(target.sheetId)):sheets[0];
  if(!sheet)return failAt('fields',Error('指定工作表不存在，请重新选择工作表'));
  target.sheetId=sheet.id;report.target.sheetId=sheet.id;report.target.sheetName=sheet.name;
  let fieldNames=[];
  if(target.provider==='wps-dbsheet'){
   fieldNames=(sheet.fields||[]).map(field=>String(field.name||'')).filter(Boolean);
   Object.assign(step('fields'),{status:fieldNames.length?'success':'warning',message:fieldNames.length?`字段读取成功，共 ${fieldNames.length} 个字段`:'Schema 已读取，但此数据表没有可用字段',count:fieldNames.length,fields:fieldNames.slice(0,100)});
   try{
    const url=tables.cloudUrl(target),body=JSON.stringify({page_size:1,fields:[],prefer_id:false});
    const response=await fetch(url,{method:'POST',headers:tables.credentialHeaders(target,credentials.accessToken,{method:'POST',url,body,credentials}),body,signal:AbortSignal.timeout(15000),redirect:'error'}),data=await tables.readJson(response);
    if(!Array.isArray(data.data?.records))throw Error('WPS 返回缺少 records，无法确认读取成功');
    const count=data.data.records.length;Object.assign(step('records'),{status:'success',message:count?'记录接口读取成功，抽查 1 条记录（不是全表行数）':'记录接口读取成功，当前表为空；空表不视为连接失败',sampleCount:count});
   }catch(error){return failAt('records',error);}
  }else{
   let range;
   try{range=tables.wpsRange(target.range);range.colTo=Math.min(range.colTo,range.colFrom+99);if(Number(sheet.maxCol)>0)range.colTo=Math.min(range.colTo,Number(sheet.maxCol)-1);if(range.colFrom>range.colTo||Number(sheet.maxRow)>0&&range.rowFrom>=Number(sheet.maxRow))throw Error('读取范围超出工作表大小，请调整范围');}catch(error){return failAt('fields',error);}
   const readRow=async row=>{
    const url=tables.cloudUrl(target)+'?'+new URLSearchParams({row_from:row,row_to:row,col_from:range.colFrom,col_to:range.colTo});
    const response=await fetch(url,{headers:tables.credentialHeaders(target,credentials.accessToken,{url,credentials}),signal:AbortSignal.timeout(15000),redirect:'error'}),data=await tables.readJson(response);
    if(!Array.isArray(data.data?.range_data))throw Error('WPS 返回缺少单元格数据，无法确认读取成功');return data.data.range_data;
   };
   try{const cells=await readRow(range.rowFrom);fieldNames=cells.map(cell=>String(cell.cell_text??cell.original_cell_value??'').trim()).filter(Boolean);Object.assign(step('fields'),{status:fieldNames.length?'success':'warning',message:fieldNames.length?`表头读取成功，共 ${fieldNames.length} 个非空列名`:'表头请求成功但没有列名，请在所选范围第一行设置表头',count:fieldNames.length,fields:fieldNames.slice(0,100)});}catch(error){return failAt('fields',error);}
   const dataRow=range.rowFrom+1;
   if(dataRow>range.rowTo||Number(sheet.maxRow)>0&&dataRow>=Number(sheet.maxRow)){Object.assign(step('records'),{status:'skipped',message:'所选范围只有表头，未验证数据行访问'});report.status='warning';report.summary='文件和表头检查完成，尚未验证数据行';return report;}
   try{const cells=await readRow(dataRow),count=cells.filter(cell=>String(cell.cell_text??cell.original_cell_value??'')!=='').length;Object.assign(step('records'),{status:'success',message:count?'数据行读取成功，抽查表头后第 1 行（不是全表行数）':'数据行请求成功，抽查行为空；不代表整张表没有数据',sampleCount:count?1:0});}catch(error){return failAt('records',error);}
  }
  report.status=report.steps.some(item=>item.status==='warning')?'warning':'success';
  report.summary=report.status==='success'?'目标表格的文件、字段和记录读取检查均已通过':'读取接口可用，但表格字段需要检查';
  return report;
 }catch(error){return failAt(credentials?'file':'config',error);}
}

async function route(req,res,url,db,save,body,reply,cryptoApi,actor){
 if(url.pathname!=='/api/wps/oauth/diagnose'||req.method!=='POST')return false;
 if(!actor)throw Object.assign(Error('请先登录'),{statusCode:401});
 const input=await body(req);if(!input||typeof input!=='object'||Array.isArray(input))throw Object.assign(Error('诊断参数必须为对象'),{statusCode:400});
 const report=await diagnose(input,db,save,cryptoApi,actor,req);
 // Serialize only explicit diagnostics, never credentials, cell values or request headers.
 reply(res,200,report);return true;
}
module.exports={diagnose,route};
