const Excel=require('exceljs');
const {limits:LIMITS}=require('./table-query');
const crypto=require('node:crypto');

const PROVIDERS=new Set(['excel','csv','wps-sheet','wps-dbsheet','feishu-bitable']);
const CLOUD_PROVIDERS=new Set(['wps-sheet','wps-dbsheet','feishu-bitable']);
const wpsErrors=require('./wps-errors');
const LABELS={excel:'Excel 文件',csv:'CSV 文件','wps-sheet':'WPS 普通表格','wps-dbsheet':'WPS 多维表格','feishu-bitable':'飞书多维表格'};
const limit=(value,max)=>String(value??'').slice(0,max);
function provider(value){const raw=String(value||'excel');return PROVIDERS.has(raw)?raw:'excel';}
function cloudUrl(item){if(item.provider==='feishu-bitable')return `https://open.feishu.cn/open-apis/bitable/v1/apps/${encodeURIComponent(item.fileId)}/tables/${encodeURIComponent(item.sheetId)}/records`;
  if(item.provider==='wps-dbsheet')return `https://openapi.wps.cn/v7/coop/dbsheet/${encodeURIComponent(item.fileId)}/sheets/${encodeURIComponent(item.sheetId)}/records`;
  return `https://openapi.wps.cn/v7/sheets/${encodeURIComponent(item.fileId)}/worksheets/${encodeURIComponent(item.sheetId)}/range_data`;}
function safeTable(item){if(!item)return item;const {credentials,...safe}=item;return {...safe,providerLabel:LABELS[item.provider]||item.provider,connected:Boolean(credentials||item.connected),hasToken:Boolean(credentials),authMode:item.authMode||null,oauthAccountId:item.oauthAccountId||null};}
function asString(value){if(value===null||value===undefined)return '';if(typeof value==='string')return value;if(typeof value==='number'||typeof value==='boolean')return String(value);if(Array.isArray(value))return value.map(asString).join(', ');if(typeof value==='object')return value.text||value.name||value.value||JSON.stringify(value);return String(value);}
function recordFields(record){const raw=record?.fields??record?.data??{};if(typeof raw==='string'){try{const parsed=JSON.parse(raw);return parsed&&typeof parsed==='object'?parsed:{};}catch{return {};}}return raw&&typeof raw==='object'?raw:{};}
function rowsFromRecords(records){const values=Array.isArray(records)?records:[];const headers=[];for(const record of values){const fields=recordFields(record);for(const key of Object.keys(fields))if(!headers.includes(key))headers.push(key);}return headers.length?[headers,...values.map(record=>{const fields=recordFields(record);return headers.map(key=>asString(fields[key]));})]:[];}
function recordsFromRows(rows){const headers=require('./table-query').schema(rows).headers;return rows.slice(1).map(row=>({fields:Object.fromEntries(headers.map((key,index)=>[key,String(row[index]??'')]))}));}
async function readJson(response){
 const text=await response.text();let data;
 try{data=text?JSON.parse(text):{};}catch{throw Object.assign(Error(`云表格返回了非 JSON 响应（HTTP ${response.status}），请检查代理配置`),{httpStatus:response.status});}
 if(!response.ok||(data.code!==undefined&&String(data.code)!=='0')||data.error){
  const error=Object.assign(Error(String(data.msg||data.message||data.error||'WPS 接口请求失败')),{wpsCode:String(data.code||response.status),httpStatus:response.status,wpsRawMessage:String(data.msg||data.message||data.error||''),statusCode:response.status===401?401:502});
  const detail=wpsErrors.classify(error);error.message=`${detail.title}（${error.wpsCode}）：${detail.actions[0]} ${detail.rawMessage}`;throw error;
 }
 return data;
}
function credentialHeaders(item,token,{method='GET',url='',body='',credentials={}}={}){const headers={Authorization:`Bearer ${token}`,'content-type':'application/json'};const needsSignature=['wps-sheet','wps-dbsheet'].includes(item.provider)&&credentials.appId&&credentials.appKey&&credentials.signatureEnabled!==false;if(needsSignature){const parsed=new URL(url);const ksoDate=new Date().toUTCString();const requestUri=parsed.pathname+parsed.search;const bodyHash=body?crypto.createHash('sha256').update(body).digest('hex'):'';const signingText=`KSO-1${method}${requestUri}application/json${ksoDate}${bodyHash}`;const signature=crypto.createHmac('sha256',String(credentials.appKey)).update(signingText).digest('hex');headers['X-Kso-Date']=ksoDate;headers['X-Kso-Authorization']=`KSO-1 ${credentials.appId}:${signature}`;}return headers;}
function columnNumber(text){let n=0;for(const char of String(text).toUpperCase())n=n*26+char.charCodeAt(0)-64;return n-1;}
function wpsRange(value){const match=/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(String(value||'A1:CV1000'));if(!match)throw Error('WPS 普通表格范围格式应为 A1:Z1000');const range={rowFrom:Number(match[2])-1,rowTo:Number(match[4])-1,colFrom:columnNumber(match[1]),colTo:columnNumber(match[3])};if(range.rowFrom<0||range.colFrom<0||range.rowTo<range.rowFrom||range.colTo<range.colFrom||range.rowTo-range.rowFrom>=1000||range.colTo-range.colFrom>=100)throw Error('读取范围最多1000行100列，结束位置必须大于开始位置');return range;}
async function pullCloudDetailed(item,token,credentials={}){if(item.provider==='wps-sheet'){const range=wpsRange(item.range);if(!item.range||item.range==='A1:CV1000'){const sheets=await discoverCloud(item.provider,item.fileId,token,credentials),sheet=sheets.find(sheet=>sheet.id===String(item.sheetId));if(!sheet)throw Error('工作表不存在，请重新选择工作表');if(Number(sheet.maxRow)>0)range.rowTo=Math.min(range.rowTo,Number(sheet.maxRow)-1);if(Number(sheet.maxCol)>0)range.colTo=Math.min(range.colTo,Number(sheet.maxCol)-1);}const query=new URLSearchParams({row_from:String(range.rowFrom),row_to:String(range.rowTo),col_from:String(range.colFrom),col_to:String(range.colTo)}),requestUrl=`${cloudUrl(item)}?${query}`,response=await fetch(requestUrl,{headers:credentialHeaders(item,token,{method:'GET',url:requestUrl,credentials}),signal:AbortSignal.timeout(15000),redirect:'error'});const data=await readJson(response);const cells=data.data?.range_data??data.range_data;if(!Array.isArray(cells))throw Error('WPS 返回缺少单元格数据，请确认文件类型及权限');const rows=Array.from({length:range.rowTo-range.rowFrom+1},()=>Array(range.colTo-range.colFrom+1).fill(''));for(const cell of cells){const row=Number(cell.row_from)-range.rowFrom,col=Number(cell.col_from)-range.colFrom;if(row>=0&&row<rows.length&&col>=0&&col<rows[row].length)rows[row][col]=asString(cell.cell_text??cell.original_cell_value??'');}while(rows.length&&rows.at(-1).every(value=>value===''))rows.pop();for(const row of rows)while(row.length&&row.at(-1)==='')row.pop();return {rows,records:null,range};}
 if(item.provider==='wps-dbsheet'){
  let records=[],pageToken='',schema=[];const visited=new Set();
  for(let page=0;page<50;page++){
   const payload={page_size:100,fields:[],prefer_id:false,show_fields_info:true};if(pageToken)payload.page_token=pageToken;
   const body=JSON.stringify(payload),requestUrl=cloudUrl(item),response=await fetch(requestUrl,{method:'POST',headers:credentialHeaders(item,token,{method:'POST',url:requestUrl,body,credentials}),body,signal:AbortSignal.timeout(15000),redirect:'error'});
   const data=await readJson(response),result=data.data||data,pageRecords=result.records;
   if(!Array.isArray(pageRecords))throw Error('WPS 返回缺少 records，无法确认读取成功');
   records.push(...pageRecords);if(Array.isArray(result.fields_schema))schema=result.fields_schema;
   const next=String(result.page_token||'');if(!next)break;
   if(next===pageToken||visited.has(next))throw Error('WPS 分页游标重复，已停止同步，保留原数据');
   if(page===49)throw Error('表格超过单次读取上限，请缩小数据范围');visited.add(next);pageToken=next;
  }
  if(!schema.length&&!records.length){const sheets=await discoverCloud(item.provider,item.fileId,token,credentials);schema=sheets.find(sheet=>sheet.id===String(item.sheetId))?.fields||[];}
  const headers=schema.map(field=>String(field.name??''));
  const values=rowsFromRecords(records);const rows=headers.length?[headers,...records.map(record=>{const fields=recordFields(record);return schema.map(field=>asString(fields[field.name]??fields[field.id]));})]:values;
  return {rows,records,range:null,fields:schema};
 }
 const requestUrl=cloudUrl(item),response=await fetch(requestUrl,{headers:credentialHeaders(item,token,{method:'GET',url:requestUrl,credentials}),signal:AbortSignal.timeout(15000),redirect:'error'});const data=await readJson(response);const records=data.data?.items||data.data?.records||data.items||[];return {rows:rowsFromRecords(records),records,range:null};}
async function pullCloud(item,token,credentials={}){return (await pullCloudDetailed(item,token,credentials)).rows;}
async function updateCloudCell(item,token,rowIndex,colIndex,value,credentials={}){if(item.provider!=='wps-sheet')throw Error('当前表格不是 WPS 普通表格');const range=wpsRange(item.range),actualRow=range.rowFrom+rowIndex,actualCol=range.colFrom+colIndex,requestUrl=`${cloudUrl(item).replace('/range_data','/range_data/batch_update')}`,body=JSON.stringify({range_data:[{op_type:'cell_operation_type_formula',row_from:actualRow,row_to:actualRow,col_from:actualCol,col_to:actualCol,formula:String(value??'')}]});const response=await fetch(requestUrl,{method:'POST',headers:credentialHeaders(item,token,{method:'POST',url:requestUrl,body,credentials}),body,signal:AbortSignal.timeout(15000),redirect:'error'});return readJson(response);}
async function updateCloudRecord(item,token,recordId,field,value,credentials={}){if(item.provider==='wps-dbsheet'){const requestUrl=`${cloudUrl(item)}/update`,body=JSON.stringify({prefer_id:false,records:[{id:recordId,fields_value:JSON.stringify({[field]:value})}]}),response=await fetch(requestUrl,{method:'POST',headers:credentialHeaders(item,token,{method:'POST',url:requestUrl,body,credentials}),body,signal:AbortSignal.timeout(15000),redirect:'error'});return readJson(response);}if(item.provider==='feishu-bitable'){const requestUrl=`${cloudUrl(item)}/${encodeURIComponent(recordId)}`,body=JSON.stringify({fields:{[field]:value}}),response=await fetch(requestUrl,{method:'PUT',headers:credentialHeaders(item,token,{method:'PUT',url:requestUrl,body,credentials}),body,signal:AbortSignal.timeout(15000),redirect:'error'});return readJson(response);}throw Error('当前表格类型不支持按记录回写');}
async function pushCloud(item,token,rows,credentials={}){if(item.provider==='wps-sheet'){const created=[];for(const row of rows){const requestUrl=`${cloudUrl(item).replace('/range_data','')}/rows`,body=JSON.stringify({range_data:row.map((value,col)=>({op_type:'cell_operation_type_formula',col,formula:String(value??'')}))}),response=await fetch(requestUrl,{method:'POST',headers:credentialHeaders(item,token,{method:'POST',url:requestUrl,body,credentials}),body,signal:AbortSignal.timeout(15000),redirect:'error'});created.push(await readJson(response));}return {created:rows.length,response:created};}const records=recordsFromRows(rows);if(!records.length)return {created:0};const url=item.provider==='feishu-bitable'?cloudUrl(item):`${cloudUrl(item)}/create`,body=JSON.stringify(item.provider==='wps-dbsheet'?{prefer_id:false,records:records.map(record=>({fields_value:JSON.stringify(record.fields)}))}:{records}),response=await fetch(url,{method:'POST',headers:credentialHeaders(item,token,{method:'POST',url,body,credentials}),body,signal:AbortSignal.timeout(15000),redirect:'error'});const data=await readJson(response);if(item.provider==='feishu-bitable'&&data.code&&data.code!==0)throw Error(data.msg||'飞书多维表格拒绝写入');return {created:records.length,response:data};}
async function discoverCloud(provider,fileId,token,credentials={}){const item={provider,fileId,sheetId:''};if(provider==='wps-sheet'){const url=`https://openapi.wps.cn/v7/sheets/${encodeURIComponent(fileId)}/worksheets`,response=await fetch(url,{headers:credentialHeaders(item,token,{method:'GET',url,credentials}),signal:AbortSignal.timeout(15000),redirect:'error'}),data=await readJson(response);if(!Array.isArray(data.data?.sheets))throw Error('WPS 未返回工作表结构，请检查文件类型及权限');return data.data.sheets.map(sheet=>({id:String(sheet.sheet_id),name:String(sheet.name||`工作表 ${sheet.sheet_id}`),type:sheet.resource_type||'et',empty:Boolean(sheet.empty),maxRow:sheet.max_row,maxCol:sheet.max_col}));}
 if(provider==='wps-dbsheet'){const url=`https://openapi.wps.cn/v7/coop/dbsheet/${encodeURIComponent(fileId)}/schema`,response=await fetch(url,{headers:credentialHeaders(item,token,{method:'GET',url,credentials}),signal:AbortSignal.timeout(15000),redirect:'error'}),data=await readJson(response);if(!Array.isArray(data.data?.sheets))throw Error('WPS 未返回多维表结构，请检查文件类型及权限');return data.data.sheets.filter(sheet=>!sheet.sheet_type||String(sheet.sheet_type).includes('DataBase')||String(sheet.sheet_type).includes('Database')).map(sheet=>({id:String(sheet.id||sheet.sheet_id),name:String(sheet.name||sheet.title||`数据表 ${sheet.id||sheet.sheet_id}`),type:sheet.sheet_type||'db',fields:Array.isArray(sheet.fields)?sheet.fields:[]}));}
 throw Error('当前类型暂不支持自动读取结构');}
function wpsLinkId(value){let parsed;try{parsed=new URL(String(value||''));}catch{throw Error('WPS 链接格式不正确');}const match=parsed.pathname.match(/\/l\/([^/]+)/i);if(!/(^|\.)(kdocs\.cn|wps\.cn|wps365\.cn)$/i.test(parsed.hostname)||parsed.protocol!=='https:')throw Error('请使用 WPS / 金山文档的 HTTPS 分享链接');if(!match)throw Error('请在 WPS 表格中点击分享并复制包含 /l/ 的分享链接，或在高级设置输入文件 ID');return decodeURIComponent(match[1]);}
async function resolveWpsFile(provider,link,token,credentials={}){
 if(!['wps-sheet','wps-dbsheet'].includes(provider))throw Error('只有 WPS 普通表格和 WPS 多维表格支持链接解析');
 const linkId=wpsLinkId(link),item={provider},url=`https://openapi.wps.cn/v7/links/${encodeURIComponent(linkId)}/meta`;
 const response=await fetch(url,{headers:credentialHeaders(item,token,{url,credentials}),signal:AbortSignal.timeout(15000),redirect:'error'}),data=await readJson(response),fileId=String(data.data?.file_id||'');
 if(!fileId)throw Error('WPS 分享链接未返回 file_id，请确认应用对该文件有访问权限');return {linkId,fileId};
}
async function resolveWpsLink(provider,link,token,credentials={}){const result=await resolveWpsFile(provider,link,token,credentials);return {...result,items:await discoverCloud(provider,result.fileId,token,credentials)};}

async function cloudFields(item,token,credentials={}){if(item.provider==='wps-dbsheet'){const sheets=await discoverCloud(item.provider,item.fileId,token,credentials);const sheet=sheets.find(sheet=>sheet.id===String(item.sheetId));if(!sheet)throw Error('当前数据表不存在，请重新选择数据表');return require('./table-query').schema([sheet.fields.map(field=>String(field.name??''))]).headers;}const detailed=await pullCloudDetailed(item,token,credentials);return require('./table-query').schema(detailed.rows).headers;}
function decodeCredentials(item,decrypt){if(!item.credentials)return null;try{return JSON.parse(decrypt(item.credentials));}catch{throw Error('表格连接凭据无法解密，请检查数据密钥或重新配置');}}
async function resolveCredentials(item,cryptoApi={},fallback={}){
 const credentials={...(decodeCredentials(item,cryptoApi.decrypt)||{}),...fallback};
 if(credentials.authMode==='oauth'){
  if(typeof cryptoApi.resolveWpsToken!=='function')throw Error('WPS OAuth 服务未就绪，请重启后端');
  const token=await cryptoApi.resolveWpsToken(String(credentials.oauthAccountId||item.oauthAccountId||''));
  return {...credentials,...token};
 }
 return credentials;
}
async function requestCredentials(d,kind,db,cryptoApi={}){
 if(!d.authMode&&!d.accessToken&&!d.appKey&&cryptoApi.actorId&&['wps-sheet','wps-dbsheet'].includes(kind)&&db.wpsAuthorizations?.some(auth=>auth.accountId===cryptoApi.actorId&&(auth.encryptedAccessToken||auth.encryptedRefreshToken)))d={...d,authMode:'oauth',oauthAccountId:cryptoApi.actorId};
 if(d.oauthAccountId&&cryptoApi.actorId&&d.oauthAccountId!==cryptoApi.actorId)throw Object.assign(Error('请选择本人 WPS 授权'),{statusCode:403});
 const stored=cryptoApi.actorId?{}:reuseCredentials(db,kind,cryptoApi.decrypt);
 if(d.authMode==='oauth'||d.oauthAccountId){
  if(typeof cryptoApi.resolveWpsToken!=='function')throw Error('WPS OAuth 服务未就绪，请重启后端');
  const accountId=String(d.oauthAccountId||'');
  if(!accountId)throw Error('未找到 WPS 授权账号，请先点击“授权个人 WPS”');
  return {...stored,...await cryptoApi.resolveWpsToken(accountId),authMode:'oauth',oauthAccountId:accountId};
 }
 return {accessToken:String(d.accessToken||stored.accessToken||'').trim(),appId:String(d.appId||stored.appId||'').trim(),appKey:String(d.appKey||stored.appKey||'').trim()};
}
function reuseCredentials(db,kind,decrypt){const source=(db.tables||[]).find(item=>item.provider===kind&&item.credentials);return source?decodeCredentials(source,decrypt)||{}:{};}
function validateRows(rows){
 if(!Array.isArray(rows)||rows.length>LIMITS.maxRows+1)throw Error('最多导入10000条数据行（另加1行表头）');
 let width=0,bytes=0;for(const row of rows){if(!Array.isArray(row)||row.length>LIMITS.maxColumns)throw Error('每行最多300列');width=Math.max(width,row.length);for(const cell of row){if(typeof cell!=='string'||cell.length>LIMITS.maxCellChars)throw Error('单元格必须为文本，最多10000字符');bytes+=Buffer.byteLength(cell);if(bytes>LIMITS.maxDataBytes)throw Error('解压后的单表数据超过30MB，请拆分工作表');}}
 if(Math.max(0,rows.length-1)*width>LIMITS.maxCells)throw Error('单表最多100万个数据单元格（不含表头），请减少行数或列数');
}

module.exports=async function(req,res,url,db,save,body,reply,cryptoApi={}){
 const sendReply=reply;reply=(...args)=>{sendReply(...args);return true;};
 if(!url.pathname.startsWith('/api/tables'))return false;
 db.tables ||= [];const parts=url.pathname.split('/').filter(Boolean),id=parts[2],item=db.tables.find(t=>t.id===id);
 if(req.method==='POST'&&url.pathname==='/api/tables/import-preview'){const d=await body(req),parsed=await readImport(d);return reply(res,200,{sheets:parsed.sheets,selectedSheet:parsed.sheetName,headers:require('./table-query').schema(parsed.rows).headers,rows:parsed.rows.slice(1,11),data:parsed.rows,fields:require('./table-query').metadata(parsed.rows),count:require('./table-query').query(parsed.rows).total,notices:require('./table-query').query(parsed.rows).notices});}
 if(req.method==='POST'&&parts[3]==='query'){if(!item)return reply(res,404,{error:'表格不存在'});const d=await body(req);let rows=item.rows||[],records;
 if(d.refresh&&CLOUD_PROVIDERS.has(item.provider)){const c=await resolveCredentials(item,cryptoApi);if(!c?.accessToken)throw Error('请先完成云表格授权');const loaded=await pullCloudDetailed(item,c.accessToken,c);rows=loaded.rows;records=loaded.records;}
 const result=require('./table-query').query(rows,d,records);delete result.all;if(d.includeData===true)result.data=rows;return reply(res,200,{...result,source:d.refresh&&CLOUD_PROVIDERS.has(item.provider)?'cloud':'snapshot',lastSyncAt:item.lastSyncAt||null});}
 if(req.method==='POST'&&url.pathname==='/api/tables/preview'){
  const d=await body(req),kind=provider(d.provider),existing=db.tables.find(t=>t.id===d.tableId);
  if(!CLOUD_PROVIDERS.has(kind))throw Error('请选择云表格类型');
  if(!String(d.fileId||existing?.fileId||'').trim()||!String(d.sheetId||existing?.sheetId||'').trim())throw Error('请选择工作表后读取预览');
  const useStored=existing&&existing.provider===kind&&!d.accessToken&&!d.appKey&&!d.authMode;
  const credentials=useStored?await resolveCredentials(existing,cryptoApi):await requestCredentials(d,kind,db,cryptoApi);
  if(!credentials?.accessToken)throw Error('请先连接账号或填写访问令牌');
  const target={...existing,provider:kind,fileId:d.fileId||existing?.fileId,sheetId:d.sheetId||existing?.sheetId,range:d.range||existing?.range||'A1:CV1000'};
  const loaded=await pullCloudDetailed(target,credentials.accessToken,credentials);validateRows(loaded.rows);
  const preview=require('./table-query').query(loaded.rows,{page:1,pageSize:30});delete preview.all;
  return reply(res,200,{...preview,data:loaded.rows,source:'cloud',readAt:new Date().toISOString()});
 }
 if(req.method==='POST'&&url.pathname==='/api/tables/discover'){try{const d=await body(req),kind=provider(d.provider);if(!['wps-sheet','wps-dbsheet'].includes(kind))throw Error('目前仅支持自动读取 WPS 普通表格和 WPS 多维表结构');if(!String(d.fileId||'').trim())throw Error('请先填写 file_id');const credentials=await requestCredentials(d,kind,db,cryptoApi);if(!credentials.accessToken)throw Error('首次连接请先填写 access_token，或先完成个人 WPS 授权');const items=await discoverCloud(kind,String(d.fileId).trim(),credentials.accessToken,credentials);reply(res,200,{ok:true,items});}catch(error){reply(res,502,{error:error.message});}return true;}
 if(req.method==='POST'&&url.pathname==='/api/tables/resolve-link'){try{const d=await body(req),kind=provider(d.provider);if(!String(d.url||'').trim())throw Error('请先粘贴 WPS 分享链接');const credentials=await requestCredentials(d,kind,db,cryptoApi);if(!credentials.accessToken)throw Error('首次连接请填写 access_token，或先完成个人 WPS 授权');const result=await resolveWpsLink(kind,d.url,credentials.accessToken,credentials);reply(res,200,{ok:true,...result});}catch(error){reply(res,502,{error:error.message});}return true;}
 if(req.method==='GET'&&parts[3]==='fields'){if(!item){reply(res,404,{error:'表格不存在'});return true;}try{let fields=[];if(item.provider==='wps-sheet'||item.provider==='wps-dbsheet'){const credential=await resolveCredentials(item,cryptoApi);if(!credential?.accessToken)throw Error('表格尚未配置访问令牌');fields=await cloudFields(item,credential.accessToken,credential);}else fields=require('./table-query').schema(item.rows||[]).headers;reply(res,200,{ok:true,fields:[...new Set(fields)]});}catch(error){reply(res,502,{error:error.message});}return true;}
 if(req.method==='GET'&&parts[3]==='export'){if(!item){reply(res,404,{error:'表格不存在'});return true;}const w=new Excel.Workbook();w.addWorksheet('数据').addRows(item.rows||[]);const output=await w.xlsx.writeBuffer();res.writeHead(200,{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':"attachment; filename=officehub.xlsx",'cache-control':'no-store'});res.end(Buffer.from(output));return true;}
 if(req.method==='GET'&&parts[3]==='sync'){if(!item){reply(res,404,{error:'表格不存在'});return true;}reply(res,200,{...safeTable(item),syncMode:item.syncMode||'manual'});return true;}
 if(req.method==='POST'&&parts[3]==='test'){if(!item){reply(res,404,{error:'表格不存在'});return true;}try{const credential=await resolveCredentials(item,cryptoApi);if(!credential?.accessToken)throw Error('尚未配置云表格访问令牌');const rows=await pullCloud(item,credential.accessToken,credential);reply(res,200,{ok:true,rows:rows.length,columns:rows[0]?.length||0,message:'云表格连接成功，未修改本地副本'});}catch(error){reply(res,502,{error:error.message});}return true;}
 if(req.method==='POST'&&parts[3]==='sync'){if(!item){reply(res,404,{error:'表格不存在'});return true;}try{const result=await syncTable(item,save,cryptoApi);reply(res,200,{ok:true,...result,table:safeTable(item)});}catch(error){reply(res,error.statusCode||502,{error:error.message});}return true;}
 if(req.method==='GET'){reply(res,200,id?safeTable(item)||{}:db.tables.map(safeTable));return true;}
 if(req.method==='DELETE'){db.tables=db.tables.filter(t=>t.id!==id);await save();reply(res,200,{ok:true});return true;}
 if(!['POST','PUT'].includes(req.method))return false;
 const d=await body(req);if(id&&!item)throw Error('表格不存在');if(!d.authMode&&!d.accessToken&&cryptoApi.actorId&&['wps-sheet','wps-dbsheet'].includes(d.provider)&&db.wpsAuthorizations?.some(auth=>auth.accountId===cryptoApi.actorId&&(auth.encryptedAccessToken||auth.encryptedRefreshToken))){d.authMode='oauth';d.oauthAccountId=cryptoApi.actorId;}if(d.oauthAccountId&&cryptoApi.actorId&&d.oauthAccountId!==cryptoApi.actorId)throw Object.assign(Error('请选择本人 WPS 授权'),{statusCode:403});let rows=Array.isArray(d.rows)?d.rows:(item?.rows||[]);const kind=provider(d.provider||item?.provider);if(d.file){const imported=await readImport(d);rows=imported.rows;d.sourceSheet=imported.sheetName;}
 validateRows(rows);if(!String(d.name||item?.name||'').trim())throw Error('请输入表格名称');let link=d.url===undefined?(item?.url||''):'';if(d.url){let u;try{u=new URL(d.url);}catch{throw Error('文档链接格式不正确');}if(u.protocol!=='https:'||u.username||u.password)throw Error('文档链接必须为 HTTPS');link=u.href;}
 if(CLOUD_PROVIDERS.has(kind)&&(!String(d.fileId||item?.fileId||'').trim()||!String(d.sheetId||item?.sheetId||'').trim()))throw Error('云表格需要填写 file_id 和数据表/工作表 ID');
 let credentials=item?.credentials||null;if(CLOUD_PROVIDERS.has(kind)){if(typeof cryptoApi.encrypt!=='function')throw Error('服务端加密模块未就绪');const previous=item?.credentials?decodeCredentials(item,cryptoApi.decrypt)||{}:reuseCredentials(db,kind,cryptoApi.decrypt);if(d.authMode==='oauth'||d.oauthAccountId){if(!['wps-sheet','wps-dbsheet'].includes(kind))throw Error('个人 WPS 授权仅支持 WPS 表格');if(!String(d.oauthAccountId||'').trim())throw Error('请先点击“授权个人 WPS”');credentials=cryptoApi.encrypt(JSON.stringify({authMode:'oauth',oauthAccountId:String(d.oauthAccountId).trim()}));}else if(d.accessToken||d.appId||d.appKey||previous.accessToken)credentials=cryptoApi.encrypt(JSON.stringify({accessToken:String(d.accessToken||previous.accessToken||'').trim(),appId:String(d.appId||previous.appId||'').trim(),appKey:String(d.appKey||previous.appKey||'').trim()}));}
 if(d.autoSync===true&&(!['wps-sheet','wps-dbsheet'].includes(kind)||!['pull','manual',undefined].includes(d.syncMode)))throw Error('自动同步仅支持 WPS 云端读取，不能自动追加写入');
 const t={...item,sourceSheet:d.sourceSheet||item?.sourceSheet||null,headerRow:d.headerRow||item?.headerRow||1,id:item?.id||crypto.randomUUID(),name:limit(d.name||item?.name,100),provider:kind,url:link,fileId:limit(d.fileId||item?.fileId,160),sheetId:limit(d.sheetId||item?.sheetId,160),range:limit(d.range||item?.range||'A1:CV1000',80),rows,syncMode:['pull','push','both','manual'].includes(d.syncMode)?d.syncMode:(item?.syncMode||'manual'),credentials,authMode:d.authMode==='oauth'?'oauth':(item?.authMode||null),oauthAccountId:d.authMode==='oauth'?String(d.oauthAccountId||''):item?.oauthAccountId||null,connected:Boolean(credentials),lastSyncAt:item?.lastSyncAt||null,syncStatus:item?.syncStatus||'never',syncError:item?.syncError||null,autoSync:d.autoSync===undefined?Boolean(item?.autoSync):d.autoSync===true,syncIntervalMinutes:Math.max(1,Math.min(1440,Number(d.syncIntervalMinutes||item?.syncIntervalMinutes)||5)),nextSyncAt:item?.nextSyncAt||null,updatedAt:new Date().toISOString()};
 if(t.autoSync)t.nextSyncAt=new Date(Date.now()+t.syncIntervalMinutes*60000).toISOString();else t.nextSyncAt=null;
 if(d.syncOnSave===true){await syncTable(t,async()=>{},cryptoApi);}
 if(item)db.tables[db.tables.indexOf(item)]=t;else db.tables.unshift(t);await save();reply(res,200,safeTable(t));return true;
};
module.exports.LABELS=LABELS;
module.exports.pullCloud=pullCloud;
module.exports.pullCloudDetailed=pullCloudDetailed;
module.exports.updateCloudCell=updateCloudCell;
module.exports.updateCloudRecord=updateCloudRecord;
module.exports.decodeCredentials=decodeCredentials;
module.exports.discoverCloud=discoverCloud;
module.exports.resolveWpsLink=resolveWpsLink;
module.exports.resolveCredentials=resolveCredentials;

// Per-table lock prevents a manual sync racing the background reader.
const syncing=new Set();
async function syncTable(item,save,cryptoApi,{background=false}={}){
 if(syncing.has(item.id))throw Object.assign(Error('表格正在同步，请稍后查看结果'),{statusCode:409});
 syncing.add(item.id);const started=new Date().toISOString();item.lastSyncAttemptAt=started;
 try{
  const credentials=await resolveCredentials(item,cryptoApi);if(!credentials?.accessToken)throw Error('请先连接 WPS 账号或配置访问令牌');
  const mode=background?'pull':item.syncMode==='manual'?'pull':item.syncMode||'pull';
  if(mode==='both')throw Error('为避免重复新增，已停止先拉取再追加的双向同步，请选择云端读取或手动写入');
  let result={};if(mode==='pull'){const rows=await pullCloud(item,credentials.accessToken,credentials);validateRows(rows);result={rows:rows.length,direction:'pull'};item.rows=rows;}else result={push:await pushCloud(item,credentials.accessToken,item.rows||[],credentials),direction:'push'};
  item.lastSyncAt=started;item.syncStatus='success';item.syncError=null;item.syncFailures=0;
  item.nextSyncAt=item.autoSync?new Date(Date.now()+(item.syncIntervalMinutes||5)*60000).toISOString():null;await save();return result;
 }catch(error){item.syncStatus='error';item.syncError=limit(error.message,500);item.syncFailures=(item.syncFailures||0)+1;item.nextSyncAt=item.autoSync?new Date(Date.now()+Math.max(item.syncIntervalMinutes||5,Math.min(60,2**Math.min(item.syncFailures,6)))*60000).toISOString():null;await save().catch(()=>{});throw error;}finally{syncing.delete(item.id);}
}
async function tick(db,save,cryptoApi){
 for(const item of db.tables||[]){if(!item.autoSync||!['wps-sheet','wps-dbsheet'].includes(item.provider)||syncing.has(item.id))continue;if(item.nextSyncAt&&Date.parse(item.nextSyncAt)>Date.now())continue;try{await syncTable(item,save,cryptoApi,{background:true});}catch{} }
}
module.exports.tick=tick;
module.exports.syncTable=syncTable;
module.exports.credentialHeaders=credentialHeaders;
module.exports.readJson=readJson;

module.exports.resolveWpsFile=resolveWpsFile;
module.exports.wpsRange=wpsRange;
module.exports.cloudUrl=cloudUrl;

async function readImport(d){
 const buffer=Buffer.from(String(d.file||''),'base64');if(!buffer.length||buffer.length>LIMITS.maxFileBytes)throw Error('请选择不超过20MB的Excel或CSV文件');
 const workbook=new Excel.Workbook();if(d.filename?.toLowerCase().endsWith('.csv')){const {Readable}=require('node:stream');await workbook.csv.read(Readable.from([buffer]));}else{if(!d.filename?.toLowerCase().endsWith('.xlsx'))throw Error('仅支持 .xlsx 和 .csv');await workbook.xlsx.load(buffer);}
 const sheet=d.sheetName?workbook.worksheets.find(sheet=>sheet.name===d.sheetName):workbook.worksheets[0];if(!sheet)throw Error('选择的工作表不存在');
 const headerRow=Number(d.headerRow||1);if(!Number.isInteger(headerRow)||headerRow<1||headerRow>sheet.rowCount)throw Error('标题行不正确');
 const last=sheet.rowCount;if(last-headerRow>LIMITS.maxRows||sheet.columnCount>LIMITS.maxColumns)throw Error('最多导入10000条数据行、300列，请拆分工作表');if((last-headerRow)*sheet.columnCount>LIMITS.maxCells)throw Error('单表最多100万个数据单元格（不含表头），请拆分工作表');
 let bytes=0;const rows=[];for(let i=headerRow;i<=last;i++)rows.push(Array.from({length:sheet.columnCount},(_,col)=>{const cell=sheet.getRow(i).getCell(col+1),value=cell.value instanceof Date?cell.value.toISOString():cell.text;if(value.length>LIMITS.maxCellChars)throw Error('单元格最多10000字符');bytes+=Buffer.byteLength(value);if(bytes>LIMITS.maxDataBytes)throw Error('解压后的单表数据超过30MB，请拆分工作表');return value;}));
 while(rows.length>1&&rows.at(-1).every(cell=>!cell))rows.pop();require('./table-query').query(rows,{pageSize:1});
 return {rows,sheetName:sheet.name,sheets:workbook.worksheets.map(sheet=>({name:sheet.name,rows:sheet.rowCount,columns:sheet.columnCount}))};
}
module.exports.readImport=readImport;

module.exports.validateRows=validateRows;
