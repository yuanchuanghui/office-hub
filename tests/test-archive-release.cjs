const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {apply}=require('../scripts/apply-baota-archive.cjs');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-release-'));
try{
 const source=path.join(temp,'source'),target=path.join(temp,'target'),backup=path.join(temp,'backups');fs.mkdirSync(source,{recursive:true});fs.mkdirSync(target,{recursive:true});
 const entries=['backend','shared','scripts','frontend/dist','frontend/public','frontend/dev-server.js','deploy/migrations','tests','README.md','package.json','package-lock.json'];
 const hashes={};for(const entry of entries){const relative=entry.includes('.')?entry:entry+'/fixture.js',file=path.join(source,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'new-code');hashes[relative]=crypto.createHash('sha256').update('new-code').digest('hex');}
 fs.writeFileSync(path.join(source,'archive-release-manifest.json'),JSON.stringify({format:1,kind:'officehub-code-only',hashes}));
 for(const entry of ['data/officehub.json','data/.encryption-key','.env','deploy/baota-runtime.json']){const file=path.join(target,entry);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'must-preserve');}
 fs.mkdirSync(path.join(target,'backend'));fs.writeFileSync(path.join(target,'backend/old.js'),'old-code');
 assert.equal(apply(['--source',source,'--target',target]).dryRun,true);assert(!fs.existsSync(backup));
 const result=apply(['--source',source,'--target',target,'--backup-root',backup,'--apply']);assert.equal(result.applied,true);assert.equal(fs.readFileSync(path.join(result.backup,'backend/old.js'),'utf8'),'old-code');
 for(const entry of ['data/officehub.json','data/.encryption-key','.env','deploy/baota-runtime.json'])assert.equal(fs.readFileSync(path.join(target,entry),'utf8'),'must-preserve');
 fs.writeFileSync(path.join(source,'backend/fixture.js'),'tampered');assert.throws(()=>apply(['--source',source,'--target',target]),/校验失败/);
 assert.throws(()=>apply(['--source',target,'--target',target]),/不能重叠/);
 console.log('PASS: release dry run/integrity/overlap validation; code backup; additive migration copy; existing data/encryption key/runtime config untouched');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
