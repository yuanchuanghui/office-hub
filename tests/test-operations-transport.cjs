// Test-only preloader. All outgoing messages are intercepted, never delivered.
const fs=require('node:fs'),path=require('node:path');
const {Storage}=require('../backend/storage');
const dir=process.env.DATA_DIR,flag=path.join(dir,'inject-write-failure');
const original=Storage.prototype.save;
Storage.prototype.save=async function(value){
 if(fs.existsSync(flag)){this.lastError=Object.assign(Error('injected write failure'),{statusCode:503});throw this.lastError;}
 return original.call(this,value);
};
global.fetch=async(url,options)=>{
 const payload=JSON.stringify(JSON.parse(options.body));
 fs.appendFileSync(path.join(dir,'outgoing-test-only.log'),payload+'\n');
 if(payload.includes('HANG'))return new Promise(()=>{});
 if(payload.includes('TIMEOUT'))throw Error('mock timeout');
 if(payload.includes('SAVEFAIL'))fs.writeFileSync(flag,'test');
 return {ok:true,json:async()=>({errcode:payload.includes('REJECT')?400:0,errmsg:'mock response'})};
};
// OfficeHub tests.
