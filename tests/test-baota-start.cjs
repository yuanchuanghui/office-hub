const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const dir=path.resolve(__dirname,'../backend');
const text=fs.readFileSync(path.join(dir,'baota-start.cjs'),'utf8');
function run(config){const env={PORT:'8787',HOST:'0.0.0.0',DB_DRIVER:'mysql'};let starts=0;
 vm.runInNewContext(text,{__dirname:dir,process:{env},console:{log(){}},URL,require(name){if(name==='node:path')return path;if(name==='../deploy/baota-runtime.json')return config;if(name==='./server'){starts++;return {};}throw Error(name);}});
 return {env,starts};
}
const current=require('../deploy/baota-runtime.json'),r=run(current);
assert.equal(r.starts,1);assert.equal(r.env.PORT,'8788');assert.equal(r.env.HOST,'127.0.0.1');assert.equal(r.env.DB_DRIVER,'json');assert.equal(r.env.DATA_DIR,path.resolve(__dirname,'../data'));assert.equal(r.env.OFFICEHUB_ALLOW_HTTP_LOGIN,'true');
const https=run({...current,origin:'https://office.test',allowHttpLogin:false});assert.equal(https.env.OFFICEHUB_ALLOW_HTTP_LOGIN,'false');
assert.throws(()=>run({...current,port:0}));assert.throws(()=>run({...current,origin:'http://office.test/path'}));
console.log('PASS: Baota entry fixes stale port/host/driver, uses existing data directory, starts backend once, validates config and supports HTTPS. No server or messages started.');
