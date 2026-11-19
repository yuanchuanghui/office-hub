module.exports=async(req,res,url,db,save,body,reply)=>{
 const p=url.pathname.split('/');if(!['docs','meetings'].includes(p[2])||!p[3])return false;
 const item=db[p[2]].find(x=>x.id===p[3]);if(!item){reply(res,404,{error:'记录不存在'});return true;}
 db.details||={};if(req.method==='GET'){reply(res,200,{...item,...db.details[item.id]});return true;}
 if(req.method!=='PUT')return false;const d=await body(req);if(!String(d.title||'').trim())throw Error('标题必填');item.title=String(d.title).slice(0,100);
 if(p[2]==='meetings'){if(!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||!/^\d{2}:\d{2}$/.test(d.time))throw Error('日期和时间格式无效');Object.assign(item,{date:d.date,time:d.time,owner:String(d.owner||'').slice(0,60),status:d.status==='已完成'?'已完成':'待开始'});}
 db.details[item.id]={content:String(d.content||'').slice(0,50000)};await save();reply(res,200,{...item,...db.details[item.id]});return true;
};
// OfficeHub backend.
