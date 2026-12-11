const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');

const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const hash=value=>crypto.createHash('sha256').update(String(value)).digest('hex');
const text=(value,max=2000)=>String(value??'').trim().slice(0,max);
const safeName=value=>text(value,180).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')||'attachment';

function parseCsv(source){
 const sourceText=String(source||'').replace(/^\uFEFF/,'');
 const rows=[];let row=[],field='',quoted=false;
 for(let i=0;i<sourceText.length;i++){
  const c=sourceText[i];
  if(quoted){if(c==='"'&&sourceText[i+1]==='"'){field+='"';i++;}else if(c==='"')quoted=false;else field+=c;}
  else if(c==='"'&&field==='')quoted=true;
  else if(c===','){row.push(field);field='';}
  else if(c==='\n'||c==='\r'){if(c==='\r'&&sourceText[i+1]==='\n')i++;row.push(field);field='';if(row.some(x=>x!==''))rows.push(row);row=[];}
  else field+=c;
 }
 if(quoted)throw fail('CSV 引号未闭合');
 row.push(field);if(row.some(x=>x!==''))rows.push(row);
 if(!rows.length)return [];
 const headers=rows.shift().map(x=>x.trim());
 if(!headers.some(Boolean))throw fail('CSV 缺少表头');
 return rows.map(values=>Object.fromEntries(headers.map((key,index)=>[key||'column_'+(index+1),values[index]||''])));
}

function create({dataDir,encrypt,decrypt,workspace}){
 const openDbs=new Map();
 function scope(){
  const current=workspace(),key=hash(current).slice(0,24);
  if(openDbs.has(key))return openDbs.get(key);
  const root=path.join(dataDir,'archive-local');fs.mkdirSync(root,{recursive:true,mode:0o700});
  const file=path.join(root,key+'.sqlite'),db=new DatabaseSync(file);
  if(process.platform!=='win32')try{fs.chmodSync(file,0o600);}catch{}
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, external_id TEXT UNIQUE, content_hash TEXT UNIQUE, conversation_id TEXT NOT NULL, sent_at TEXT NOT NULL, type TEXT NOT NULL, from_id TEXT NOT NULL, payload TEXT NOT NULL); CREATE INDEX IF NOT EXISTS idx_local_conversation_time ON messages(conversation_id,sent_at); CREATE INDEX IF NOT EXISTS idx_local_time ON messages(sent_at); CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL); CREATE INDEX IF NOT EXISTS idx_local_media_message ON media(message_id);');
  const result={db,file,root:path.join(root,key+'-media'),revision:0};openDbs.set(key,result);return result;
 }
 const unpack=row=>JSON.parse(decrypt(row.payload));
 const pack=value=>encrypt(JSON.stringify(value));
 function messages(){return scope().db.prepare('SELECT payload FROM messages ORDER BY sent_at').all().map(unpack);}
 function conversations(){return scope().db.prepare('SELECT payload FROM conversations').all().map(unpack);}
 function contacts(){return scope().db.prepare('SELECT payload FROM contacts').all().map(unpack);}
 function media(){return scope().db.prepare('SELECT id,message_id AS messageId,filename,mime,size,sha256,created_at AS createdAt FROM media').all().map(x=>({...x,kind:x.mime.startsWith('image/')?'image':x.mime.startsWith('video/')?'video':x.mime.startsWith('audio/')?'voice':'file',status:'ready'}));}
 function mediaForMessage(messageId){return scope().db.prepare('SELECT id,filename,mime,size FROM media WHERE message_id=?').all(messageId);}
 function normalize(input){
  const o=input&&typeof input==='object'?input:{};
  const raw=o.raw&&typeof o.raw==='object'?o.raw:o;
  const externalId=text(o.msgId||o.msgid||o.messageId||o.message_id||raw.msgid,160);
  const from=text(o.from||o.sender||o.senderId||o['发送人']||o['发送者']||o['发送方']||raw.from,160)||'未知发送人';
  const contactId=text(o.contactId||o.customerId||o.customer||o.contact||o['联系人']||o['客户']||o['客户ID'],160);
  const contactName=text(o.contactName||o.customerName||o['联系人名称']||o['客户名称']||contactId,160);
  const receivers=Array.isArray(o.to)?o.to:Array.isArray(o.tolist)?o.tolist:Array.isArray(raw.tolist)?raw.tolist:null;
  const to=receivers?receivers.map(x=>text(x,160)).filter(Boolean):text(o.to||o.receiver||o['接收人'],500).split(/[;,，；]/).map(x=>x.trim()).filter(Boolean);
  const suppliedTime=o.sentAt||o.time||o.timestamp||o['发送时间']||o['消息时间']||o['时间']||o['日期']||raw.msgtime;
  let stamp=suppliedTime||new Date().toISOString();
  if(/^\d{10,13}$/.test(String(stamp)))stamp=Number(stamp)*(String(stamp).length===10?1000:1);
  const date=new Date(stamp);if(!Number.isFinite(date.getTime()))throw fail('消息时间格式无效');
  const typeName=text(o.type||o.msgtype||o['类型']||raw.msgtype||'text',40).toLowerCase(),type=({'文字':'text','文本':'text','图片':'image','语音':'voice','音频':'voice','视频':'video','文件':'file'})[typeName]||typeName;
  const content=text(o.content??o.message??o['内容']??o['消息内容']??o['文本']??raw.text?.content??'',100000);
  const conversationName=text(o.conversationName||o.conversation||o['会话名称']||o['群聊名称']||o['会话']||o.roomId||o.roomid||raw.roomid||contactName,160);
  const conversationKey=text(o.conversationId||o.conversation||o.roomId||o.roomid||o['会话']||o['群聊名称']||raw.roomid,160)||[from,...to,contactId].sort().join('|');
  const conversationId='local-conv-'+hash(conversationKey).slice(0,40);
  const kindName=text(o.kind||o.chatType||o['会话类型']||'').toLowerCase(),kind=({'群聊':'group','群聊会话':'group','客户':'customer','客户会话':'customer','内部':'internal','内部会话':'internal'})[kindName]||kindName;
  const id='local-'+hash(externalId||[conversationId,from,to.join(','),date.toISOString(),type,content].join('|')).slice(0,48);
  const body={msgid:externalId||id,msgtype:type,from,tolist:to,msgtime:date.getTime(),text:{content},source:'local'};
  return {id,externalId,conversationId,conversationName,kind,from,to,contactId,contactName,type,content,sentAt:date.toISOString(),hasTime:!!suppliedTime,body};
 }
 function importRecords(format,data,options={}){
  const records=format==='csv'?parseCsv(data):typeof data==='string'?JSON.parse(data.replace(/^\uFEFF/,'')):data;
  const items=Array.isArray(records)?records:records?.messages;
  if(!Array.isArray(items))throw fail('JSON 需要消息数组，或包含 messages 数组');
  if(items.length>10000)throw fail('单次最多导入 10000 条消息，请分批导入',413);
  const {db}=scope();let imported=0,duplicates=0,errors=[];
  const addMessage=db.prepare('INSERT OR IGNORE INTO messages(id,external_id,content_hash,conversation_id,sent_at,type,from_id,payload) VALUES(?,?,?,?,?,?,?,?)');
  const addConversation=db.prepare('INSERT OR IGNORE INTO conversations(id,payload) VALUES(?,?)');
  const addContact=db.prepare('INSERT OR IGNORE INTO contacts(id,payload) VALUES(?,?)');
  const sample=[],pendingAttachments=[];
  db.exec('BEGIN IMMEDIATE');
  try{
   for(let index=0;index<items.length;index++){
    try{
     const x=normalize(items[index]),fingerprint=hash([x.conversationId,x.from,x.to.join(','),x.hasTime?x.sentAt:'unknown-time',x.type,x.content].join('|'));
     const attachments=Array.isArray(items[index]?.attachments)?items[index].attachments:items[index]?.attachmentBase64?[{data:items[index].attachmentBase64,filename:items[index].attachmentFilename,mime:items[index].attachmentMime}]:[];
     if(attachments.length&&options.allowAttachments===false)throw fail('仅查看文字模式下不能导入附件',403);
     const message={id:x.id,seq:null,msgId:x.externalId||x.id,type:x.type,from:x.from,to:x.to,roomId:x.kind==='group'?x.conversationId:'',conversationId:x.conversationId,sentAt:x.sentAt,summaryEncrypted:encrypt(x.content||'['+x.type+']'),rawEncrypted:encrypt(JSON.stringify(x.body)),mediaIds:[],status:'ready',source:'local'};
     const result=addMessage.run(x.id,x.externalId||null,fingerprint,x.conversationId,x.sentAt,x.type,x.from,pack(message));
     if(result.changes){imported++;if(sample.length<100)sample.push({id:x.id,conversationId:x.conversationId});}
     else duplicates++;
     for(const attachment of attachments)pendingAttachments.push({messageId:x.id,attachment,row:index+1});
     addConversation.run(x.conversationId,pack({id:x.conversationId,roomId:message.roomId,kind:x.kind==='group'?'group':x.contactId?'customer':'internal',participants:[x.from,...x.to],customerId:x.contactId||null,nameEncrypted:encrypt(x.conversationName||x.contactName||x.conversationId),source:'local'}));
     if(x.contactId)addContact.run(x.contactId,pack({id:x.contactId,externalId:x.contactId,nameEncrypted:encrypt(x.contactName),memberIds:[x.from],source:'local'}));
    }catch(error){errors.push({row:index+1,error:text(error.message,160)});if(errors.length>=20)break;}
   }
   if(format==='json'&&!Array.isArray(records)){
    for(const item of Array.isArray(records.contacts)?records.contacts:[]){const id=text(item.id||item.contactId||item.externalId,160);if(!id)continue;db.prepare('INSERT OR REPLACE INTO contacts(id,payload) VALUES(?,?)').run(id,pack({id,externalId:id,nameEncrypted:encrypt(text(item.name||item.contactName||id,160)),memberIds:Array.isArray(item.memberIds)?item.memberIds.map(x=>text(x,160)):[],source:'local'}));}
    for(const item of Array.isArray(records.conversations)?records.conversations:[]){const externalId=text(item.id||item.conversationId,160);if(!externalId)continue;const id='local-conv-'+hash(externalId).slice(0,40);db.prepare('INSERT OR REPLACE INTO conversations(id,payload) VALUES(?,?)').run(id,pack({id,roomId:item.kind==='group'?id:'',kind:['group','customer','internal'].includes(item.kind)?item.kind:'internal',participants:Array.isArray(item.participants)?item.participants.map(x=>text(x,160)):[],customerId:text(item.customerId,160)||null,nameEncrypted:encrypt(text(item.name||externalId,160)),source:'local'}));}
   }
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  let attachments=0;
  for(const item of pendingAttachments){try{const value=String(item.attachment.data||item.attachment.base64||'').replace(/^data:[^,]*;base64,/,'');if(!/^[A-Za-z0-9+/=]+$/.test(value))throw fail('附件必须为 base64 内容');addAttachment(item.messageId,item.attachment.filename||'attachment',item.attachment.mime||'application/octet-stream',Buffer.from(value,'base64'));attachments++;}catch(error){errors.push({row:item.row,error:'附件：'+text(error.message,160)});}}
  scope().revision++;return {imported,duplicates,attachments,errors,sample,source:'local'};
 }
 function addAttachment(messageId,filename,mime,buffer){
  if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>100*1024*1024)throw fail('附件大小须为 1 字节至 100 MB',413);
  const s=scope(),row=s.db.prepare('SELECT payload FROM messages WHERE id=?').get(messageId);
  if(!row)throw fail('本地消息不存在',404);
  const message=unpack(row),digest=crypto.createHash('sha256').update(buffer).digest('hex'),mediaId='local-media-'+hash(messageId+':'+digest).slice(0,48),name=safeName(filename),mediaFile=path.join(s.root,mediaId+'.enc');
  if(!s.db.prepare('SELECT id FROM media WHERE id=?').get(mediaId)){
   fs.mkdirSync(s.root,{recursive:true,mode:0o700});const temp=mediaFile+'.tmp-'+crypto.randomUUID();
   fs.writeFileSync(temp,encrypt(buffer.toString('base64')),{mode:0o600,flag:'wx'});fs.renameSync(temp,mediaFile);
   try{s.db.prepare('INSERT INTO media(id,message_id,filename,mime,size,sha256,created_at) VALUES(?,?,?,?,?,?,?)').run(mediaId,messageId,name,text(mime,100)||'application/octet-stream',buffer.length,digest,new Date().toISOString());}
   catch(error){fs.rmSync(mediaFile,{force:true});throw error;}
  }
  if(!message.mediaIds.includes(mediaId)){message.mediaIds.push(mediaId);s.db.prepare('UPDATE messages SET payload=? WHERE id=?').run(pack(message),messageId);}
  s.revision++;return {id:mediaId,messageId,filename:name,mime:text(mime,100),size:buffer.length};
 }
 function getAttachment(mediaId){const s=scope(),row=s.db.prepare('SELECT * FROM media WHERE id=?').get(mediaId);if(!row)return null;const buffer=Buffer.from(decrypt(fs.readFileSync(path.join(s.root,mediaId+'.enc'),'utf8')),'base64');if(crypto.createHash('sha256').update(buffer).digest('hex')!==row.sha256)throw fail('附件校验失败',500);return {buffer,messageId:row.message_id,filename:row.filename,mime:row.mime};}
 function updateConversation(id,changes){const s=scope(),row=s.db.prepare('SELECT payload FROM conversations WHERE id=?').get(id);if(!row)return false;const value=unpack(row),metadataChanged=['kind','participants','customerId','roomId'].some(key=>key in changes&&JSON.stringify(value[key])!==JSON.stringify(changes[key]));Object.assign(value,changes);s.db.prepare('UPDATE conversations SET payload=? WHERE id=?').run(pack(value),id);if(metadataChanged)s.revision++;return true;}
 function removeMessages(ids,{removeFiles=true}={}){const s=scope(),chosen=new Set(ids),medias=media().filter(m=>chosen.has(m.messageId));s.db.exec('BEGIN IMMEDIATE');try{for(const id of chosen)s.db.prepare('DELETE FROM messages WHERE id=?').run(id);for(const m of medias)s.db.prepare('DELETE FROM media WHERE id=?').run(m.id);s.db.exec('COMMIT');s.revision++;}catch(e){s.db.exec('ROLLBACK');throw e;}if(removeFiles)for(const m of medias)try{fs.rmSync(path.join(s.root,m.id+'.enc'),{force:true});}catch{}return medias.length;}
 function snapshotMessages(ids){const s=scope(),chosen=new Set(ids);return {messages:[...chosen].map(id=>s.db.prepare('SELECT * FROM messages WHERE id=?').get(id)).filter(Boolean),media:s.db.prepare('SELECT * FROM media').all().filter(row=>chosen.has(row.message_id))};}
 function restoreMessages(snapshot){const s=scope();s.db.exec('BEGIN IMMEDIATE');try{for(const row of snapshot.messages)s.db.prepare('INSERT OR REPLACE INTO messages(id,external_id,content_hash,conversation_id,sent_at,type,from_id,payload) VALUES(?,?,?,?,?,?,?,?)').run(row.id,row.external_id,row.content_hash,row.conversation_id,row.sent_at,row.type,row.from_id,row.payload);for(const row of snapshot.media)s.db.prepare('INSERT OR REPLACE INTO media(id,message_id,filename,mime,size,sha256,created_at) VALUES(?,?,?,?,?,?,?)').run(row.id,row.message_id,row.filename,row.mime,row.size,row.sha256,row.created_at);s.db.exec('COMMIT');s.revision++;}catch(error){s.db.exec('ROLLBACK');throw error;}}
 function removeMedia(ids){const s=scope();s.revision++;const chosen=new Set(ids),medias=media().filter(m=>chosen.has(m.id));s.db.exec('BEGIN IMMEDIATE');try{for(const m of medias){const row=s.db.prepare('SELECT payload FROM messages WHERE id=?').get(m.messageId);if(row){const message=unpack(row);message.mediaIds=message.mediaIds.filter(x=>x!==m.id);s.db.prepare('UPDATE messages SET payload=? WHERE id=?').run(pack(message),message.id);}s.db.prepare('DELETE FROM media WHERE id=?').run(m.id);}s.db.exec('COMMIT');}catch(e){s.db.exec('ROLLBACK');throw e;}for(const m of medias)try{fs.rmSync(path.join(s.root,m.id+'.enc'),{force:true});}catch{}return medias.length;}
 function close(){for(const item of openDbs.values())item.db.close();openDbs.clear();}
 return {revision:()=>scope().revision,snapshotMessages,restoreMessages,storageInfo:()=>({databaseFile:scope().file,mediaDirectory:scope().root}),parseCsv,importRecords,messages,conversations,contacts,media,mediaForMessage,addAttachment,getAttachment,updateConversation,removeMessages,removeMedia,close,ready:()=>{scope();return true;}};
}
module.exports={create,parseCsv};
