const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const tables=require('../backend/tables');
const oauth=require('../backend/wps-oauth');
const originalFetch=global.fetch;
const api={encrypt:value=>value,decrypt:value=>value};
const response=data=>new Response(JSON.stringify(data),{status:200});
async function main(){
 // Official KSO-1 empty-body vector; a hash of the empty string is incorrect.
 const headers=tables.credentialHeaders({provider:'wps-sheet'},'token',{url:'https://openapi.wps.cn/v7/test?key=value',credentials:{appId:'AK123456',appKey:'sk098765'}});
 const expected=crypto.createHmac('sha256','sk098765').update('KSO-1GET/v7/test?key=valueapplication/json'+headers['X-Kso-Date']).digest('hex');
 assert.equal(headers['X-Kso-Authorization'],'KSO-1 AK123456:'+expected);
 await assert.rejects(tables.readJson(response({code:403000001,msg:'denied'})),/权限不足/);
 const item={id:'table1',provider:'wps-dbsheet',fileId:'f',sheetId:'3',rows:[['旧数据']],credentials:JSON.stringify({accessToken:'token'}),syncMode:'pull',autoSync:true,syncIntervalMinutes:1,nextSyncAt:null};
 let reads=0;
 global.fetch=async()=>{reads++;return response({code:0,data:{records:[],fields_schema:[{id:'B',name:'状态',type:'SingleSelect'}]}});};
 await tables.tick({tables:[item]},async()=>{},api);
 assert.deepEqual(item.rows,[['状态']]);assert.equal(item.syncStatus,'success');assert.ok(Date.parse(item.nextSyncAt)>Date.now());
 await tables.tick({tables:[item]},async()=>{},api);assert.equal(reads,1);
 const snapshot=structuredClone(item.rows);
 global.fetch=async()=>response({code:403000001,msg:'denied'});
 await assert.rejects(tables.syncTable(item,async()=>{},api),/权限不足/);
 assert.deepEqual(item.rows,snapshot);assert.equal(item.syncStatus,'error');
 item.syncMode='both';global.fetch=async()=>{throw Error('must not send');};
 await assert.rejects(tables.syncTable(item,async()=>{},api),/重复新增/);
 // OAuth refresh tokens rotate. Concurrent readers must share one refresh.
 const auth={accountId:'a',appId:'app',encryptedAppKey:'key',encryptedRefreshToken:'old',expiresAt:new Date(0).toISOString()};
 const db={wpsAuthorizations:[auth]};let refreshes=0;
 global.fetch=async()=>{refreshes++;await new Promise(resolve=>setTimeout(resolve,5));return response({access_token:'new-access',refresh_token:'new-refresh',expires_in:7200});};
 const results=await Promise.all(Array.from({length:5},()=>oauth.validToken(db,'a',async()=>{},api)));
 assert.equal(refreshes,1);assert.ok(results.every(result=>result.accessToken==='new-access'));assert.equal(auth.encryptedRefreshToken,'new-refresh');
 const req={method:'POST',headers:{host:'localhost:5173'}},res={};const reply=(res,status,data)=>{res.status=status;res.data=data;};
 await oauth.route(req,res,new URL('http://localhost:5173/api/wps/oauth/config'),db,async()=>{},async()=>({appId:'app',appKey:'',scopes:['kso.dbsheet.read']}),reply,api,{id:'a',role:'admin'});
 assert.equal(auth.encryptedAppKey,'key');assert.deepEqual(res.data.scopes,['kso.dbsheet.read']);
 assert.equal(JSON.stringify(res.data).includes('new-access'),false);
 global.fetch=async()=>response({code:0,data:{items:[{file:{id:'f',name:'工作表.dbt',type:'file',link_url:'https://www.kdocs.cn/l/example'}}],next_page_token:'page2'}});
 req.method='GET';await oauth.route(req,res,new URL('http://localhost:5173/api/wps/oauth/files'),db,async()=>{},async()=>({}),reply,api,{id:'a',role:'admin'});
 assert.equal(res.data.items[0].type,'db');assert.equal(res.data.nextPageToken,'page2');
 // Saving a newly connected table must pull data immediately; API failure must not create a fake connection.
 const request={method:'POST'},target=new URL('http://localhost/api/tables');
 const payload={name:'新表',provider:'wps-dbsheet',fileId:'f',sheetId:'3',authMode:'oauth',oauthAccountId:'a',syncOnSave:true,autoSync:true,syncMode:'pull'};
 const deps={...api,actorId:'a',resolveWpsToken:async()=>({accessToken:'token'})};db.tables=[];
 global.fetch=async()=>response({code:403000001,msg:'denied'});
 await assert.rejects(tables(request,res,target,db,async()=>{},async()=>payload,reply,deps),/权限不足/);assert.equal(db.tables.length,0);
 global.fetch=async()=>response({code:0,data:{records:[{id:'r',fields:'{"状态":"未完成"}'}],fields_schema:[{id:'B',name:'状态'}]}});
 await tables(request,res,target,db,async()=>{},async()=>payload,reply,deps);
 assert.deepEqual(res.data.rows,[['状态'],['未完成']]);assert.ok(res.data.nextSyncAt);assert.equal(res.data.credentials,undefined);
 console.log('PASS: WPS 签名、错误识别、空表字段、后台同步、失败保留数据、并发令牌刷新、文件选择和首次连接读取。');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{global.fetch=originalFetch;});
