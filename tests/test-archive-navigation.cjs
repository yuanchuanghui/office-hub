const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {create}=require('../backend/wecom-archive'),{defaults}=require('../backend/storage');
(async()=>{
 const html=fs.readFileSync(path.join(__dirname,'../frontend/public/index.html'),'utf8'),sidebar=html.split('<nav class="nav-list"')[1].split('</nav>')[0];
 assert.deepEqual([...sidebar.matchAll(/data-workspace-group="([^"]+)"/g)].map(x=>x[1]),['overview','automation','messaging','office','archive','system'],'all six main modules exist before JavaScript or API requests');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-nav-')),owner={id:'owner',role:'superadmin'},viewer={id:'viewer',role:'viewer'},db={...defaults(),details:{wecomArchive:{corpId:'navigation-fixture'}},wecomArchivePermissions:[{userId:'viewer',view:true,accessMode:'members',memberIds:['alice']}]};
 const service=create({db,dataDir:dir,save:async()=>{throw Error('permission discovery must not save or migrate');},encrypt:s=>s,decrypt:s=>s,context:{getStore:()=> 'default'}});
 service.identities.migrate=async()=>{throw Error('permission discovery must not await identity migration');};
 async function access(account){let result;await service.route({method:'GET',headers:{host:'localhost'}},{},new URL('http://localhost/api/wecom-archive/access'),account,async()=>({}),(_r,_s,data)=>result=data);return result;}
 try{assert((await access(owner)).scopes.config);const limited=await access(viewer);assert(limited.scopes.view);assert.deepEqual(limited.scopes.memberIds,['alice']);assert.equal((await access({id:'denied',role:'viewer'})).scopes.view,undefined);console.log('PASS: all six sidebar entries in initial HTML; permission bootstrap bypasses identity migration/storage saves and retains scoped grants');}
 finally{service.close();assert(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
