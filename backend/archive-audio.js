// Audio stays on the OfficeHub host. Only a user playback request converts it.
const {spawn}=require('node:child_process');
const MAX=128*1024*1024;
function mime(buffer,type='file'){
  const head=buffer.subarray(0,16),ascii=head.toString('ascii');
  if(head.subarray(0,3).toString('hex')==='ffd8ff')return 'image/jpeg';
  if(head.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'image/png';
  if(ascii.startsWith('GIF8'))return 'image/gif';
  if(ascii.startsWith('RIFF')&&ascii.slice(8,12)==='WEBP')return 'image/webp';
  if(ascii.startsWith('RIFF')&&ascii.slice(8,12)==='WAVE')return 'audio/wav';
  if(ascii.startsWith('OggS'))return 'audio/ogg';
  if(ascii.startsWith('ID3')||head[0]===255&&(head[1]&0xe0)===0xe0)return 'audio/mpeg';
  if(ascii.startsWith('#!AMR'))return 'audio/amr';
  if(buffer.subarray(0,10).toString().includes('#!SILK'))return 'audio/silk';
  if(ascii.slice(4,8)==='ftyp')return type==='voice'?'audio/mp4':'video/mp4';
  if(head.subarray(0,4).toString('hex')==='1a45dfa3')return type==='voice'?'audio/webm':'video/webm';
  if(ascii.startsWith('fLaC'))return 'audio/flac';
  return 'application/octet-stream';
}
function wav(pcm,rate=24000){
  const header=Buffer.alloc(44);header.write('RIFF');header.writeUInt32LE(pcm.length+36,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(pcm.length,40);return Buffer.concat([header,pcm]);
}
let converting=0;
async function playable(buffer,type='voice'){
  const detected=mime(buffer,type);
  if(type!=='voice'||['audio/wav','audio/mpeg','audio/ogg','audio/mp4','audio/webm','audio/flac'].includes(detected))return {buffer,mime:detected};
  if(converting>=2)throw Object.assign(Error('正在准备其他语音，请稍后重试'),{statusCode:503});
  converting++;
  try{
    let command,args;
    if(detected==='audio/silk'){command=process.execPath;args=[__filename,'decode-silk'];}
    else{
      command=process.env.OFFICEHUB_FFMPEG||require('ffmpeg-static');
      if(!command)throw Error('服务器未安装语音转换组件，请安装项目依赖或配置 OFFICEHUB_FFMPEG');
      args=['-hide_banner','-loglevel','error','-protocol_whitelist','pipe','-i','pipe:0','-vn','-t','1800','-ac','1','-ar','24000','-f','wav','pipe:1'];
    }
    const output=await new Promise((resolve,reject)=>{
      const child=spawn(command,args,{windowsHide:true,stdio:['pipe','pipe','pipe']}),chunks=[];let size=0,settled=false;
      const done=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);};
      const timer=setTimeout(()=>{child.kill();done(Error('语音转换超时，请稍后重试或下载原文件'));},45000);
      child.stdout.on('data',chunk=>{size+=chunk.length;if(size>MAX){child.kill();done(Error('语音超过在线播放大小限制，请下载原文件'));}else chunks.push(chunk);});
      child.stderr.resume();child.stdin.on('error',()=>{});
      child.on('error',()=>done(Error('无法启动语音转换组件，请检查服务器依赖')));
      child.on('close',code=>done(code||!size?Error('无法识别此语音格式，请下载原文件或检查来源文件'):null,Buffer.concat(chunks)));
      child.stdin.end(buffer);
    });
    return {buffer:output,mime:'audio/wav'};
  }finally{converting--;}
}
function send(req,res,buffer,contentType,filename,inline=false){
  const headers={'content-type':contentType,'content-disposition':`${inline?'inline':'attachment'}; filename="${String(filename).replace(/[^a-zA-Z0-9._-]/g,'_')}"`,'cache-control':'no-store','x-content-type-options':'nosniff','accept-ranges':'bytes'};
  const range=req.headers?.range;
  if(range){
    const match=/^bytes=(\d*)-(\d*)$/.exec(range);let start,end;
    if(match&&(match[1]||match[2])){start=match[1]?Number(match[1]):Math.max(0,buffer.length-Number(match[2]));end=match[1]&&match[2]?Math.min(Number(match[2]),buffer.length-1):buffer.length-1;}
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=buffer.length||end<start){res.writeHead(416,{...headers,'content-range':'bytes */'+buffer.length});res.end();return;}
    res.writeHead(206,{...headers,'content-range':`bytes ${start}-${end}/${buffer.length}`,'content-length':end-start+1});res.end(buffer.subarray(start,end+1));return;
  }
  res.writeHead(200,{...headers,'content-length':buffer.length});res.end(buffer);
}
module.exports={mime,playable,send,wav};
if(require.main===module&&process.argv[2]==='decode-silk'){
  const chunks=[];let bytes=0;
  process.stdin.on('data',chunk=>{bytes+=chunk.length;if(bytes>MAX)process.exit(1);chunks.push(chunk);});
  process.stdin.on('end',async()=>{try{const result=await require('silk-wasm').decode(Buffer.concat(chunks),24000);if(result.data.length>MAX)throw Error();process.stdout.write(wav(Buffer.from(result.data)));}catch{process.exitCode=1;}});
}
