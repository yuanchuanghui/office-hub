// Explicit configuration for the existing Baota deployment. No scheduler is duplicated here.
const path=require('node:path');
const config=require('../deploy/baota-runtime.json');
const root=path.resolve(__dirname,'..');
if(!Number.isInteger(config.port)||config.port<1||config.port>65535)throw Error('Invalid Baota port');
const origin=new URL(config.origin);
if(!['http:','https:'].includes(origin.protocol)||origin.origin!==config.origin)throw Error('Baota origin must contain only scheme, host and optional port');
if(!['json','mysql'].includes(config.storage))throw Error('Invalid Baota storage driver');
Object.assign(process.env,{
  NODE_ENV:'production',
  PORT:String(config.port),
  HOST:'127.0.0.1',
  DATA_DIR:path.join(root,'data'),
  DB_DRIVER:config.storage,
  OFFICEHUB_ALLOWED_ORIGINS:config.origin,
  OFFICEHUB_ALLOW_HTTP_LOGIN:config.allowHttpLogin===true?'true':'false',
  OFFICEHUB_SERVE_FRONTEND:'false',
});
console.log(JSON.stringify({event:'baota.config',port:config.port,storage:config.storage}));
require('./server');
