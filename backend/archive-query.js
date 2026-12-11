// Rebuildable metadata index. Original message bodies remain in their existing
// encrypted stores. SQL filters run before page bodies are read/decrypted.
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function create({dataDir,workspace,corp,token,messages,append,conversations,isCustomer}){
 const scopes=new Map();
 function scope(){
  const key=crypto.createHash('sha256').update(JSON.stringify([workspace(),corp()])).digest('hex').slice(0,32);
  if(scopes.has(key)){const item=scopes.get(key);scopes.delete(key);scopes.set(key,item);return item;}
  if(scopes.size>=4){const oldest=scopes.keys().next().value;scopes.get(oldest).db.close();scopes.delete(oldest);}
  const root=path.join(dataDir,'archive-query');fs.mkdirSync(root,{recursive:true,mode:0o700});const file=path.join(root,key+'.sqlite');
  const db=new DatabaseSync(file);if(process.platform!=='win32')fs.chmodSync(file,0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA cache_size=-65536; PRAGMA temp_store=MEMORY; PRAGMA synchronous=NORMAL;
   CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,conversation TEXT NOT NULL,sent TEXT NOT NULL,from_id TEXT,type TEXT,source TEXT,room TEXT,kind TEXT);
   CREATE INDEX IF NOT EXISTS query_conversation_time ON messages(conversation,sent,id);
   CREATE INDEX IF NOT EXISTS query_time ON messages(sent,id);
   CREATE INDEX IF NOT EXISTS query_type_time ON messages(type,sent,id);
   CREATE INDEX IF NOT EXISTS query_source_time ON messages(source,sent,id);
   CREATE TABLE IF NOT EXISTS participants(message_id TEXT NOT NULL,user_id TEXT NOT NULL,customer INTEGER NOT NULL,PRIMARY KEY(message_id,user_id));
   CREATE INDEX IF NOT EXISTS query_participant ON participants(user_id,message_id);`);
  const item={db,file,token:null,records:new Map(),builds:0,incrementalBuilds:0,lastPageBodies:0,buildMs:0};scopes.set(key,item);return item;
 }
 function ensure(){
  const s=scope(),next=token();if(s.token&&next.length===s.token.length&&next.every((value,i)=>value===s.token[i]))return s;
  // token fields 0..5: source arrays, their lengths, and local store revision.
  const incremental=!!s.token&&next[0]===s.token[0]&&next[1]===s.token[1]&&next[2]>=s.token[2]&&next[3]>=s.token[3]&&next[4]===s.token[4]&&next[5]===s.token[5]&&next.slice(8).every((value,i)=>value===s.token[i+8]);
  const started=performance.now(),items=incremental?append(Math.max(0,s.token[2]-1)):messages(),conv=new Map(conversations().map(x=>[x.id,x]));
  const insert=s.db.prepare('INSERT OR REPLACE INTO messages(id,conversation,sent,from_id,type,source,room,kind) VALUES(?,?,?,?,?,?,?,?)'),participant=s.db.prepare('INSERT OR REPLACE INTO participants(message_id,user_id,customer) VALUES(?,?,?)'),remove=s.db.prepare('DELETE FROM participants WHERE message_id=?');
  s.db.exec('BEGIN IMMEDIATE');
  try{
   if(!incremental){s.db.exec('DELETE FROM participants; DELETE FROM messages;');s.records.clear();}
   for(const item of items){
    if(incremental){remove.run(item.id);s.db.prepare('DELETE FROM messages WHERE id=?').run(item.id);s.records.delete(item.id);}
    if(item.status!=='ready')continue;
    const c=conv.get(item.conversationId),source=item.source||'wecom',parties=[...new Set([item.from,...(item.to||[])].filter(x=>typeof x==='string'&&x))];
    insert.run(item.id,item.conversationId||'',item.sentAt||'',item.from||'',item.type||'unknown',source,item.roomId||'',c?.kind||'unresolved');
    for(const who of parties)participant.run(item.id,who,Number(who===c?.customerId||isCustomer(who)));
    s.records.set(item.id,item);
   }
   s.db.exec('COMMIT');s.token=next;s.replyCache=new Map();s.builds++;if(incremental)s.incrementalBuilds++;s.buildMs=performance.now()-started;return s;
  }catch(error){s.db.exec('ROLLBACK');s.token=null;s.records.clear();throw error;}
 }
 function where(filters={},alias='m'){
  const clauses=['1=1'],args=[],field=key=>alias+'.'+key;
  const equals=(column,value)=>{if(value){clauses.push(field(column)+'=?');args.push(value);}};
  equals('conversation',filters.conversation);equals('type',filters.type);equals('source',filters.source);equals('kind',filters.kind);
  if(filters.from){clauses.push(field('sent')+'>=?');args.push(filters.from);}
  if(filters.to){clauses.push(field('sent')+'<=?');args.push(filters.to);}
  if(filters.groups)clauses.push(field('room')+"<>''");if(filters.direct)clauses.push(field('room')+"=''");
  for(const ids of [filters.allowedIds,filters.departmentIds,filters.authorizationIds,filters.member?[filters.member]:null]){
   if(ids===null||ids===undefined)continue;
   if(!ids.length){clauses.push('0=1');continue;}
   clauses.push(`EXISTS(SELECT 1 FROM participants p WHERE p.message_id=${field('id')} AND p.user_id IN(SELECT value FROM json_each(?)))`);args.push(JSON.stringify(ids));
  }
  return {sql:clauses.join(' AND '),args};
 }
 function page(filters,{limit=50,offset=0,around,before,oldestFirst=false}={}){
  const s=ensure(),q=where(filters),total=Number(s.db.prepare('SELECT COUNT(*) n FROM messages m WHERE '+q.sql).get(...q.args).n);let start;
  let rows;
  if(around){
   const target=s.db.prepare('SELECT sent,id FROM messages m WHERE '+q.sql+' AND m.id=?').get(...q.args,around);
   if(target){const index=Number(s.db.prepare('SELECT COUNT(*) n FROM messages m WHERE '+q.sql+' AND (m.sent<? OR (m.sent=? AND m.id<?))').get(...q.args,target.sent,target.sent,target.id).n);start=Math.max(0,index-Math.floor(limit/2));rows=s.db.prepare('SELECT id FROM messages m WHERE '+q.sql+' ORDER BY m.sent,m.id LIMIT ? OFFSET ?').all(...q.args,limit,start);}
  }
  if(!rows&&oldestFirst){start=offset;rows=s.db.prepare('SELECT id FROM messages m WHERE '+q.sql+' ORDER BY m.sent,m.id LIMIT ? OFFSET ?').all(...q.args,limit,start);}
  if(!rows){
   let sql=q.sql,args=[...q.args],count=total;
   if(before){sql+=' AND (m.sent<? OR (m.sent=? AND m.id<?))';args.push(before.sentAt,before.sentAt,before.id);count=Number(s.db.prepare('SELECT COUNT(*) n FROM messages m WHERE '+sql).get(...args).n);offset=0;}
   rows=s.db.prepare('SELECT id FROM messages m WHERE '+sql+' ORDER BY m.sent DESC,m.id DESC LIMIT ? OFFSET ?').all(...args,limit,offset).reverse();start=Math.max(0,count-limit-offset);
  }
  const items=rows.map(row=>s.records.get(row.id));s.lastPageBodies=items.length;
  return {total,offset:start,items,before:items.length&&start>0?{sentAt:items[0].sentAt,id:items[0].id}:null,engine:'sqlite-metadata-index'};
 }
 function candidates(filters){const s=ensure(),q=where(filters);return s.db.prepare('SELECT id FROM messages m WHERE '+q.sql+' ORDER BY m.sent,m.id').all(...q.args).map(row=>s.records.get(row.id));}
 function conversationsSummary(filters){
  const s=ensure(),q=where(filters),groups=s.db.prepare(`WITH ranked AS(SELECT m.conversation,m.id,m.sent,ROW_NUMBER() OVER(PARTITION BY m.conversation ORDER BY m.sent DESC,m.id DESC) rn,COUNT(*) OVER(PARTITION BY m.conversation) n FROM messages m WHERE ${q.sql}) SELECT conversation,id,n FROM ranked WHERE rn=1 ORDER BY sent DESC,id DESC`).all(...q.args);
  const participants=s.db.prepare('SELECT DISTINCT m.conversation,p.user_id FROM messages m JOIN participants p ON p.message_id=m.id WHERE '+q.sql).all(...q.args),byConversation=new Map();
  for(const row of participants){const ids=byConversation.get(row.conversation)||[];ids.push(row.user_id);byConversation.set(row.conversation,ids);}
  return groups.map(row=>({id:row.conversation,messageCount:Number(row.n),last:s.records.get(row.id),participants:byConversation.get(row.conversation)||[]}));
 }
 function employeeSummary(filters){
  const s=ensure(),q=where(filters),rows=s.db.prepare(`SELECT p.user_id id,COUNT(*) messageCount,COUNT(DISTINCT m.conversation) conversationCount,MAX(m.sent) lastMessageAt,MAX(m.source='wecom') official FROM messages m JOIN participants p ON p.message_id=m.id AND p.customer=0 WHERE ${q.sql} GROUP BY p.user_id`).all(...q.args);
  const customers=s.db.prepare(`SELECT p.user_id id,COUNT(DISTINCT c.user_id) n FROM messages m JOIN participants p ON p.message_id=m.id AND p.customer=0 JOIN participants c ON c.message_id=m.id AND c.customer=1 WHERE ${q.sql} GROUP BY p.user_id`).all(...q.args),counts=new Map(customers.map(x=>[x.id,Number(x.n)]));
  return rows.map(row=>({...row,messageCount:Number(row.messageCount),conversationCount:Number(row.conversationCount),customerCount:counts.get(row.id)||0,source:row.official?'wecom':'local'}));
 }
 function invalidate(){const s=scope();s.token=null;}
 // Reply detection uses metadata only; system events never count as an answer.
 function replyCycles(filters={}){
  const s=ensure(),scoped={...filters,kind:'customer',direct:true},key=JSON.stringify(scoped);
  s.replyCache||=new Map();if(s.replyCache.has(key))return s.replyCache.get(key);
  const q=where(scoped),cycles=new Map(),events=new Set(['revoke','agree','disagree','switch','system','sys','unknown','todo','vote','collect','redpacket','external_redpacket']);
  const rows=s.db.prepare(`SELECT m.id,m.conversation,m.sent,m.source,m.type,EXISTS(SELECT 1 FROM participants p WHERE p.message_id=m.id AND p.user_id=m.from_id AND p.customer=1) incoming FROM messages m WHERE ${q.sql} AND m.from_id<>'' ORDER BY m.sent,m.id`).all(...q.args);
  for(const row of rows){if(events.has(row.type))continue;if(row.incoming){const list=cycles.get(row.conversation)||[];list.push({id:row.id,sentAt:row.sent,source:row.source});cycles.set(row.conversation,list);}else cycles.delete(row.conversation);}
  if(s.replyCache.size>=8)s.replyCache.delete(s.replyCache.keys().next().value);s.replyCache.set(key,cycles);return cycles;
 }
 function metrics(){const s=ensure();return {rows:s.records.size,builds:s.builds,incrementalBuilds:s.incrementalBuilds,lastPageBodies:s.lastPageBodies,buildMs:s.buildMs};}
 function close(){for(const s of scopes.values())s.db.close();scopes.clear();}
 return {get:id=>ensure().records.get(id),page,candidates,conversationsSummary,employeeSummary,replyCycles,invalidate,metrics,close};
}
module.exports={create};
