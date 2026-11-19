const crypto=require('node:crypto');
module.exports=async function(req,res,url,db,save,body,reply){
 if(!url.pathname.startsWith('/api/tables'))return false;
 db.tables ||= [];const id=url.pathname.split('/')[3],item=db.tables.find(t=>t.id===id);
 if(req.method==='GET'&&url.pathname.endsWith('/export')){if(!item){reply(res,404,{error:'表格不存在'});return true;}const Excel=require('exceljs');const w=new Excel.Workbook();w.addWorksheet('数据').addRows(item.rows);const output=await w.xlsx.writeBuffer();res.writeHead(200,{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':"attachment; filename=officehub.xlsx",'cache-control':'no-store'});res.end(Buffer.from(output));return true;}
 if(req.method==='GET'){reply(res,200,id?item||{}:db.tables);return true;}
 if(req.method==='DELETE'){db.tables=db.tables.filter(t=>t.id!==id);await save();reply(res,200,{ok:true});return true;}
 const d=await body(req);let rows=d.rows||[];
 if(d.file){
  const Excel=require('exceljs');const workbook=new Excel.Workbook();const buffer=Buffer.from(d.file,'base64');if(buffer.length>2000000)throw Error('文件最大2MB');
  if(d.filename?.toLowerCase().endsWith('.csv')){const {Readable}=require('node:stream');await workbook.csv.read(Readable.from([buffer]));}else {if(!d.filename?.toLowerCase().endsWith('.xlsx'))throw Error('仅支持 .xlsx 和 .csv');const zip=await require('jszip').loadAsync(buffer);let expanded=0;for(const entry of Object.values(zip.files)){expanded+=entry._data?.uncompressedSize||0;if(expanded>10000000)throw Error('表格展开后过大，请拆分文件');}await workbook.xlsx.load(buffer);}
  rows=[];workbook.worksheets[0]?.eachRow((r,n)=>{if(n>1000)throw Error('最多导入1000行');rows.push(r.values.slice(1).map(v=>v==null?'':typeof v==='object'?String(v.result??v.text??v.richText?.map(x=>x.text).join('')??''):String(v)));});
 }
 if(!Array.isArray(rows)||rows.length>1000||rows.some(r=>!Array.isArray(r)||r.length>100||r.some(c=>typeof c!=='string'||c.length>10000)))throw Error('表格最多1000行100列，每格10000字符');
 let link='';if(d.url){const u=new URL(d.url);if(u.protocol!=='https:'||u.username||u.password)throw Error('文档链接必须为 HTTPS');link=u.href;}
 if(!String(d.name||'').trim())throw Error('请输入表格名称');
 const t={id:item?.id||crypto.randomUUID(),name:String(d.name).slice(0,100),provider:String(d.provider||'Excel').slice(0,30),url:link,rows,updatedAt:new Date().toISOString()};
 if(item)db.tables[db.tables.indexOf(item)]=t;else db.tables.unshift(t);await save();reply(res,200,t);return true;
};
// OfficeHub backend.
