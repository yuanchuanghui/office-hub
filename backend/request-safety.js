const net=require('node:net');
function normalize(ip){return String(ip||'').replace(/^::ffff:/,'');}
function clientIp(req,configured=process.env.OFFICEHUB_TRUSTED_PROXIES||''){
  const peer=normalize(req.socket.remoteAddress),trusted=new Set(configured.split(',').map(s=>normalize(s.trim())).filter(s=>net.isIP(s)));
  if(!trusted.has(peer))return peer;
  const raw=req.headers['x-forwarded-for'];if(typeof raw!=='string'||raw.length>2048)return peer;
  const chain=raw.split(',').map(s=>normalize(s.trim()));if(!chain.length||chain.some(s=>!net.isIP(s)))return peer;
  let current=peer;for(let i=chain.length-1;i>=0&&trusted.has(current);i--)current=chain[i];return current;
}
module.exports={clientIp};
// OfficeHub backend.
