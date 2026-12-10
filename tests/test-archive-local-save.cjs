const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

(async()=>{
  const files=new Map(),requests=[];
  const makeFolder=(prefix='')=>({
    async getDirectoryHandle(name){return makeFolder(prefix+name+'/');},
    async getFileHandle(name,options={}){const key=prefix+name;if(!options.create&&!files.has(key))throw Object.assign(Error('not found'),{name:'NotFoundError'});return {
      async getFile(){return {async text(){return files.get(key).toString();}};},
      async createWritable(){const chunks=[],stream=new WritableStream({async write(chunk){chunks.push(Buffer.from(chunk instanceof Blob?await chunk.arrayBuffer():chunk));},close(){files.set(key,Buffer.concat(chunks));}});stream.write=async chunk=>{const writer=stream.getWriter();try{await writer.write(chunk);}finally{writer.releaseLock();}};stream.close=async()=>{const writer=stream.getWriter();try{await writer.close();}finally{writer.releaseLock();}};return stream;}
    };}
  });
  const folder=makeFolder();
  const context=vm.createContext({
    document:{addEventListener(){}},refresh:async()=>{},setInterval:()=>0,currentUser:null,state:{workspaceId:'default'},
    window:{showDirectoryPicker:async()=>folder},URLSearchParams,Date,Response,Buffer,WritableStream,
    fetch:async url=>{requests.push(url);return url.includes('/media/')||url.includes('/local-media?')?new Response(Buffer.from('attachment'),{status:200,headers:{'content-type':'image/png'}}):new Response('chat csv',{status:200,headers:{'content-type':'text/csv'}});},
    api:async url=>url.includes('/local-pull')?{items:[{seq:'1',status:'ready',raw:{text:{content:'new'}} ,mediaFileIds:['media-1']}],nextCursor:'2',hasMore:false}:{total:1,items:[{mediaIds:['abcd1234']}]},
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../frontend/public/archive-ui.js'),'utf8'),context);
  const status={textContent:''};
  await vm.runInContext('archiveSaveToComputer',context)('conversation-1',true,status);
  assert([...files.keys()].some(name=>name.endsWith('.csv')));
  assert.equal(files.get('officehub-附件-abcd1234.png').toString(),'attachment');
  assert(requests.some(url=>url.includes('conversation=conversation-1')));
  assert.match(status.textContent,/1 个附件/);
  files.clear();requests.length=0;
  await vm.runInContext('archiveSaveToComputer',context)('',false,status);
  assert(requests[0].includes('scope=all'));
  assert.equal(files.size,1);
  vm.runInContext('archiveCache.config={corpId:"ww-demo"}',context);
  await vm.runInContext('archivePullToComputer',context)(true,status);
  assert.equal(JSON.parse(files.get('officehub-wecom-local-state.json').toString()).cursor,'2');
  assert.equal(JSON.parse(files.get('officehub-聊天-1-1.jsonl').toString().trim()).raw.text.content,'new');
  assert.equal(files.get('officehub-附件/seq-1-0.png').toString(),'attachment');
  console.log('PASS: 本机文件夹导出、直接同步、附件保存与游标写入');
})().catch(e=>{console.error(e);process.exitCode=1;});
