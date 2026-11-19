const {spawn} = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const children = [];
let stopping = false;
function stop(code=0){if(stopping)return;stopping=true;process.exitCode=code;for(const child of children)child.kill('SIGTERM');}
for(const entry of ['backend/server.js','frontend/dev-server.js']){
  const child=spawn(process.execPath,[entry],{cwd:root,stdio:'inherit',windowsHide:true,env:{...process.env,NODE_ENV:'development',OFFICEHUB_SERVE_FRONTEND:'false'}});
  children.push(child);
  child.on('error',error=>{console.error(error.message);stop(1);});
  child.on('exit',code=>{if(!stopping)stop(code || 0);});
}
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>stop());
