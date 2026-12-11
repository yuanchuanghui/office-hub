const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('frontend/public/archive-ui.js','utf8').split('function archiveCard')[0];
let selected='a',handler,requests=0;const displayed=[];
const context=vm.createContext({currentUser:{id:'one',role:'viewer'},state:{workspaceId:'a'},localStorage:{getItem:()=>selected},window:{setArchiveAccess:value=>displayed.push(value)},refresh:async()=>{},api:async()=>{requests++;return handler();},setInterval:()=>0,Date});
vm.runInContext(source,context);
const run=code=>vm.runInContext(code,context);
const access={scopes:{view:true}};
(async()=>{
 handler=async()=>access;await run('loadArchiveAccess()');assert.equal(run('archiveCache.access.scopes.view'),true);
 handler=async()=>{throw Object.assign(Error('temporary'),{statusCode:503});};await run('loadArchiveAccess()');assert.equal(run('archiveCache.access.scopes.view'),true);
 handler=async()=>({scopes:{view:false}});await run('loadArchiveAccess()');assert.equal(run('archiveCache.access.scopes.view'),false);
 let resolve;handler=()=>new Promise(r=>resolve=r);const old=run('loadArchiveAccess()');const count=requests;const duplicate=run('loadArchiveAccess()');assert.equal(requests,count);
 run("archivePageViews.set('old-scope',{nodes:[]});archiveConversationWrites.set('old-scope',{})");selected='b';handler=async()=>({scopes:{view:false}});await run('loadArchiveAccess()');assert.equal(run('archivePageViews.size'),0);assert.equal(run('archiveConversationWrites.size'),0);resolve(access);await Promise.all([old,duplicate]);assert.equal(run('archiveCache.access.scopes.view'),false);
 handler=async()=>{throw Object.assign(Error('denied'),{statusCode:403});};await run('loadArchiveAccess()');assert.equal(run('archiveCache.access'),null);
 context.currentUser=null;run('resetArchiveAccessIdentity()');assert.equal(run('archiveCache.access'),null);
 console.log('PASS: 暂时故障保留权限、真实撤权、并发合并、跨空间旧响应丢弃与退出清理');
})().catch(error=>{console.error(error);process.exitCode=1;});
