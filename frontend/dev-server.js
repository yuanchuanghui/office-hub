// Development frontend server; proxies /api to the independent backend.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const publicDir = path.join(__dirname, 'public');
const backend = new URL(process.env.OFFICEHUB_API_PROXY || 'http://127.0.0.1:8787');
if (backend.protocol !== 'http:') throw Error('Development proxy requires an http backend');
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};
const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400); return res.end('Invalid URL'); }
  if (pathname.startsWith('/api/')) {
    const headers = {...req.headers, host:backend.host, 'x-forwarded-host':req.headers.host, 'x-forwarded-proto':'http'};
    // Same-origin browser requests are forwarded to the matching backend origin.
    if(headers.origin === `http://${req.headers.host}`) headers.origin = backend.origin;
    const upstream = http.request({hostname:backend.hostname, port:backend.port || 80, path:req.url, method:req.method, headers}, response => {
      res.writeHead(response.statusCode, response.headers); response.pipe(res);
    });
    upstream.on('error', () => { if(!res.headersSent){res.writeHead(502, {'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'后端未启动，请在项目根目录运行 npm run dev'}));}else res.destroy(); });
    upstream.setTimeout(60000, () => upstream.destroy());
    req.on('aborted', () => upstream.destroy());
    req.pipe(upstream); return;
  }
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);return res.end();}
  const file = ['/message.js','/table-rules.js'].includes(pathname) ? path.resolve(__dirname,'../shared/'+pathname.slice(1)) : path.resolve(publicDir, '.'+(pathname==='/'?'/index.html':pathname));
  if(!['/message.js','/table-rules.js'].includes(pathname)&&!file.startsWith(publicDir+path.sep)){res.writeHead(403);return res.end();}
  fs.readFile(file,(err, data) => {
    if(res.destroyed)return;
    if(err){res.writeHead(404);return res.end('Not found');}
    res.writeHead(200, {'content-type':types[path.extname(file)] || 'application/octet-stream','cache-control':'no-store','x-content-type-options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:data);
  });
});
server.listen(Number(process.env.FRONTEND_PORT || 5173), process.env.FRONTEND_HOST || '127.0.0.1', () => console.log('OfficeHub frontend: http://localhost:'+(process.env.FRONTEND_PORT || 5173)));
server.on('error', error => {console.error(error.message); process.exitCode=1;});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close());
