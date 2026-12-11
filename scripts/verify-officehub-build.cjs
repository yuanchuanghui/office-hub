const {revision}=require('../backend/archive-release');
async function verify(base){
  const origin=new URL(base);
  async function get(path){
    const url=new URL(path,origin);
    url.searchParams.set('officehub_check',String(Date.now()));
    const res=await fetch(url,{cache:'no-store',headers:{'cache-control':'no-cache'},signal:AbortSignal.timeout(12000)});
    if(!res.ok)throw Error(url.pathname+' HTTP '+res.status);
    return res;
  }
  const health=await (await get('/api/health')).json();
  if(!health.ready||health.archiveBuild?.revision!==revision)throw Error('后端版本 '+health.archiveBuild?.revision+'，预期 '+revision);
  const html=await (await get('/')).text();
  for(const asset of ['archive-ui.js','archive-reply-ui.js','archive-reply.css','archive-operations-ui.js','app.js','navigation.js','archive.css']){
    if(!html.includes(asset+'?v='+revision))throw Error('首页仍引用旧版 '+asset+'，请核对 Nginx 静态目录或站点缓存');
  }
  const js=await (await get('/archive-ui.js?v='+revision)).text();
  const reply=await (await get('/archive-reply-ui.js?v='+revision)).text();
  if(!reply.includes('async function archiveReplyAlertsPage'))throw Error('预警页面脚本未正确更新');
  await get('/archive-reply.css?v='+revision);
  if(!js.includes("ARCHIVE_PROTOCOL_REVISION='"+revision+"'")||!js.includes('/wecom-archive/credentials/test'))throw Error('实际下发的 archive-ui.js 仍是旧版');
  console.log(JSON.stringify({origin:origin.origin,revision,storage:health.storage,frontend:true,backend:true}));
}
if(require.main===module)verify(process.argv[2]||'https://suochuangxing.cn').catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={verify};
