const assert=require('node:assert/strict');
const tables=require('../backend/tables');
const originalFetch=global.fetch;
let seen=[];
global.fetch=async(url,options={})=>{seen.push({url,options});const text=String(url),data=text.includes('/links/')?{file_id:'file001'}:text.includes('/worksheets')?{sheets:[{sheet_id:1,name:'任务表',resource_type:'et',empty:false}]}:{records:[{id:'rec001',fields:'{"任务":"补合同","状态":"待处理","负责人":"张三"}'}],page_token:''};return new Response(JSON.stringify({code:0,msg:'success',data}),{status:200,headers:{'content-type':'application/json'}});};
(async()=>{
 const item={provider:'wps-dbsheet',fileId:'file001',sheetId:'3'};
 const result=await tables.pullCloudDetailed(item,'token001',{appId:'AK001',appKey:'SK001'});
 assert.deepEqual(result.rows,[['任务','状态','负责人'],['补合同','待处理','张三']]);
 assert.equal(seen.length,1);
 assert.equal(seen[0].options.method,'POST');
 assert.match(seen[0].options.headers['X-Kso-Date'],/GMT$/);
 assert.match(seen[0].options.headers['X-Kso-Authorization'],/^KSO-1 AK001:[a-f0-9]{64}$/);
 const sheets=await tables.discoverCloud('wps-sheet','file001','token001',{appId:'AK001',appKey:'SK001'});
 assert.deepEqual(sheets,[{id:'1',name:'任务表',type:'et',empty:false,maxRow:undefined,maxCol:undefined}]);
 const resolved=await tables.resolveWpsLink('wps-sheet','https://www.kdocs.cn/l/link001','token001',{appId:'AK001',appKey:'SK001'});
 assert.equal(resolved.fileId,'file001');assert.equal(resolved.items[0].id,'1');
 console.log('PASS: WPS 多维表 JSON 字段解析、分页请求、KSO-1 动态签名、链接解析和结构读取。');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{global.fetch=originalFetch;});
