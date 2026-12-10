// Build a code-only release for Baota. Never reads or packages local data/secrets.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const entries=['backend','shared','scripts','frontend/dist','frontend/public','frontend/dev-server.js','tests','deploy','package.json','package-lock.json','README.md','BAOTA.md','DEPLOY-BAOTA.md','CUSTOMER-GROUPS.md','server.js','start-local.cmd','start-local.ps1','backup.ps1','Dockerfile','docker-compose.yml','Caddyfile.example','.env.example','.dockerignore','.gitignore'];
function files(dir,prefix=''){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(item=>{if(item.name==='__pycache__'||item.name.endsWith('.pyc'))return [];const rel=path.posix.join(prefix,item.name);return item.isDirectory()?files(path.join(dir,item.name),rel):[rel];});}
function prepare(){
 execFileSync(process.execPath,[path.join(root,'scripts/build-frontend.js')],{stdio:'ignore'});
 const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');const out=path.join(root,'releases','OfficeHub-wecom-archive-code-'+stamp);fs.mkdirSync(out,{recursive:true});
 for(const entry of entries){const src=path.join(root,entry),dst=path.join(out,entry);fs.mkdirSync(path.dirname(dst),{recursive:true});if(fs.statSync(src).isDirectory())fs.cpSync(src,dst,{recursive:true,filter:p=>path.basename(p)!=='__pycache__'&&!p.endsWith('.pyc')});else fs.copyFileSync(src,dst);}
 const hashes=Object.fromEntries(files(out).map(rel=>[rel,crypto.createHash('sha256').update(fs.readFileSync(path.join(out,rel))).digest('hex')]));
 fs.writeFileSync(path.join(out,'archive-release-manifest.json'),JSON.stringify({format:1,kind:'officehub-code-only',createdAt:new Date().toISOString(),hashes},null,2));
 return {directory:out,files:Object.keys(hashes).length,containsData:false};
}
if(require.main===module){try{console.log(JSON.stringify(prepare()));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={prepare};
