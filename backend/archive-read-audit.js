// Durable encrypted read audit avoids rewriting every archived message on a read.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function create({dataDir,workspace,corp,encrypt,decrypt}){
 function file(){return path.join(dataDir,'archive-read-audit',crypto.createHash('sha256').update(JSON.stringify([workspace(),corp()])).digest('hex').slice(0,32)+'.jsonl.enc');}
 function append(entry){const target=file();fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});const fd=fs.openSync(target,'a',0o600);try{const data=Buffer.from(encrypt(JSON.stringify(entry))+'\n');let offset=0;while(offset<data.length)offset+=fs.writeSync(fd,data,offset,data.length-offset);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}return entry;}
 function recent(limit=200){
  const target=file();if(!fs.existsSync(target))return [];const fd=fs.openSync(target,'r');let text;
  try{const size=fs.fstatSync(fd).size,length=Math.min(size,1024*1024),buffer=Buffer.alloc(length);fs.readSync(fd,buffer,0,length,size-length);text=buffer.toString('utf8');if(length<size)text=text.slice(text.indexOf('\n')+1);}finally{fs.closeSync(fd);}
  return text.trim().split('\n').filter(Boolean).slice(-limit).reverse().map(line=>{try{return JSON.parse(decrypt(line));}catch{throw Object.assign(Error('存档读取审计日志无法校验，请保留文件并检查原数据密钥'),{statusCode:503});}});
 }
 return {append,recent,file};
}
module.exports={create};
