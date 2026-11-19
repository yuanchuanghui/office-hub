const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),out=path.join(root,'frontend','dist');
fs.mkdirSync(out,{recursive:true});
for(const file of fs.readdirSync(path.join(root,'frontend','public')))fs.copyFileSync(path.join(root,'frontend','public',file),path.join(out,file));
fs.copyFileSync(path.join(root,'shared','message.js'),path.join(out,'message.js'));
console.log('Frontend built: frontend/dist');
