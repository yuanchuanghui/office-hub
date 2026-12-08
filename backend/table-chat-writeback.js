const crypto=require('node:crypto'),tables=require('./tables'),rules=require('./table-query');
const {fetchRows}=require('./inspections');
const locks=new WeakMap();
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const scope=(bot,b)=>({botId:bot.id,userid:String(b.from?.userid||''),chatid:b.chattype==='group'?String(b.chatid||''):'single'});
const policy=(rule,table)=>hash({rule,provider:table.provider,fileId:table.fileId,sheetId:table.sheetId,range:table.range});
function select(bot,content,db,body){
 const confirm=/^(确认回填|取消回填|确认|取消)(?:\s+([A-F0-9]{8}))?$/i.exec(content);
 if(confirm){const who=scope(bot,body),mine=(db.tableChatJobs||[]).filter(j=>j.kind==='table-edit'&&Object.keys(who).every(k=>j[k]===who[k]));const pending=confirm[2]?mine.find(j=>j.code===confirm[2].toUpperCase()):mine.filter(j=>j.status==='waiting'&&Date.now()<=Date.parse(j.expiresAt));return {kind:confirm[1].startsWith('确认')?'confirm':'cancel',pending:Array.isArray(pending)?pending.length===1?pending[0]:null:pending,ambiguous:Array.isArray(pending)&&pending.length>1};}
 if(!content.startsWith('回填 '))return null;
 const rest=content.slice(3),rule=(db.tableChatRules||[]).find(r=>r.enabled&&r.botId===bot.id&&rest.startsWith(r.prefix+' '));
 return {kind:'propose',rule,rest:rule?rest.slice(rule.prefix.length).trim():''};
}
function authorize(rule,who){if(!rule)throw Error('未找到可回填的查询规则。请先发送“帮助”查看指令，并按“回填 查询指令 编号=内容；字段=新内容”发送。');if(!rule.enabled||!rule.writeEnabled)throw Error('“'+rule.prefix+'”目前只开通了查询，尚未开启群内修改。请管理员在网站编辑此查询规则，展开第4步，开启回填、选择唯一编号列与可修改列并保存。');const users=rule.writeUsers||[];if(!users.includes('*')&&!users.includes(who.userid))throw Error('你没有此规则的修改权限，请管理员在规则第4步选择“所有可访问机器人的成员”，或把你的企业微信 UserID 加入名单。');}
async function locate(rule,term,db,cryptoApi){
 const table=db.tables.find(t=>t.id===rule.tableId);if(!table)throw Error('表格连接已移除');
 const loaded=await fetchRows(table,cryptoApi),result=rules.query(loaded.rows,{filters:rule.filters,pageSize:100},loaded.records);
 const key=rule.writeKeyField||rule.lookupField;rules.validateFields(result.headers,[key]);
 const found=result.all.filter(row=>rules.cleanCell(row.fields[key])===term);
 if(found.length!==1)throw Error(found.length?'“'+key+'='+term+'”匹配到多行，无法确定修改哪一行。请管理员在第4步选择不重复的编号列。':'没有找到“'+key+'='+term+'”。请先用“'+rule.prefix+' '+key+'='+term+'”查询，复制回复里的完整编号；管理员固定筛选也可能排除了这行。');
 return {table,loaded,row:found[0]};
}
async function execute(command,bot,body,db,save,cryptoApi){
 const who=scope(bot,body);db.tableChatJobs||=[];
 if(command.kind==='propose'){
  const rule=command.rule;authorize(rule,who);
  const key=rule.writeKeyField||rule.lookupField,parts=command.rest.split(/[;；\n]/).map(s=>s.trim()).filter(Boolean);
  let term,field,value;
  if(parts.length===2){const first=/^([^=＝]+)[=＝]([\s\S]+)$/.exec(parts[0]),second=/^([^=＝]+)[=＝]([\s\S]*)$/.exec(parts[1]);if(!first||!second)throw Error('请按两段填写：'+key+'=完整编号；可修改列=新内容。示例：回填 '+rule.prefix+' '+key+'=T001；'+(rule.writeColumns||[])[0]+'=已完成');if(first[1].trim()!==key)throw Error('定位记录请填写“'+key+'=完整编号”，日期或老师姓名通常无法唯一定位一行。');term=first[2].trim();field=second[1].trim();value=second[2].trim();}
  else {const match=/^(\S+)\s+([^=＝]+)[=＝]([\s\S]*)$/.exec(command.rest);if(!match)throw Error('写入需要完整编号和新内容。示例：回填 '+rule.prefix+' '+key+'=T001；'+(rule.writeColumns||[])[0]+'=已完成。可修改列：'+(rule.writeColumns||[]).join('、'));term=match[1];field=match[2].trim();value=match[3].trim();}
  if(!(rule.writeColumns||[]).includes(field)||!rule.columns.includes(field)||field===key)throw Error('未允许修改“'+field+'”。此规则可修改：'+(rule.writeColumns||[]).join('、')+'；定位列“'+key+'”不能修改。');
  if(value.length>500)throw Error('单次回填内容最多500个字符');if(/^[=+@]/.test(value)||(/^-/.test(value)&&!/^-[0-9]+(?:\.[0-9]+)?$/.test(value)))throw Error('回填只接受普通文本或数字，不执行表格公式');
  const {table,row}=await locate(rule,term,db,cryptoApi);rules.validateFields(Object.keys(row.fields),[field]);
  const entry={id:crypto.randomUUID(),kind:'table-edit',code:crypto.randomBytes(4).toString('hex').toUpperCase(),...who,ruleId:rule.id,tableId:table.id,term,field,value,before:row.fields[field],recordId:row.recordId,policy:policy(rule,table),status:'waiting',createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+300000).toISOString()};
  db.tableChatJobs.unshift(entry);await save();
  return {text:`请核对修改 · ${table.name}\n${key}：${term}\n${field}：${String(entry.before).slice(0,200)||'（空值）'} → ${value||'（清空）'}\n\n确认无误，请在5分钟内由你本人在当前群回复：确认\n不修改，请回复：取消\n如果同时有多条待确认，请用：确认回填 ${entry.code}（取消：取消回填 ${entry.code}）`,matched:1};
 }
 if(command.ambiguous)throw Error('你在这个群里有多条待确认修改。请复制对应预览中的“确认回填 八位码”，或先取消多余申请。');
 const entry=command.pending;if(!entry)throw Error('没有找到你在当前群发起且仍有效的修改申请。请先发送回填指令；若超过5分钟，请重新发起。');
 if(entry.status!=='waiting')throw Error(entry.status==='applied'?'此回填已完成，不会重复写入':'此回填已处理或结果待核对，请查看表格');
 if(command.kind==='cancel'){entry.status='cancelled';await save();return {text:'已取消回填，表格未修改。',matched:0};}
 if(Date.now()>Date.parse(entry.expiresAt)){entry.status='expired';await save();throw Error('回填确认已过期，请重新发送回填指令');}
 const rule=db.tableChatRules.find(r=>r.id===entry.ruleId);authorize(rule,who);
 if(!locks.has(db))locks.set(db,new Set());const active=locks.get(db);if(active.has(entry.tableId))throw Error('此表格正在回填，请稍后再确认');
 entry.status='checking';active.add(entry.tableId);
 try{
  const {table,loaded,row}=await locate(rule,entry.term,db,cryptoApi);
  if(!bot.enabled||!db.tableChatRules.includes(rule)||!db.tables.includes(table)||policy(rule,table)!==entry.policy||row.recordId!==entry.recordId||row.fields[entry.field]!==entry.before)throw Error('记录或权限配置已变化，请重新发起回填并核对');
  const column=rules.schema(loaded.rows).columns.find(c=>c.name===entry.field);if(!column)throw Error('回填字段已移除');
  if(!['excel','csv','wps-sheet','wps-dbsheet','feishu-bitable'].includes(table.provider))throw Error('此表格类型暂不支持回填');
  if(['wps-dbsheet','feishu-bitable'].includes(table.provider)&&(!row.recordId||!column.originalName.trim()||rules.schema(loaded.rows).columns.filter(c=>c.originalName===column.originalName).length!==1))throw Error('此字段无法唯一对应远端列，请选择有唯一名称的字段');
  entry.status='writing';await save();
  if(!bot.enabled||!db.tableChatRules.includes(rule)||!db.tables.includes(table))throw Error('配置已改变，停止回填');
  if(['excel','csv'].includes(table.provider)){table.rows[row.rowNumber][column.columnIndex]=entry.value;table.updatedAt=new Date().toISOString();}
  else if(table.provider==='wps-sheet')await tables.updateCloudCell(table,loaded.token,row.rowNumber,column.columnIndex,entry.value,loaded.credentials);
  else await tables.updateCloudRecord(table,loaded.token,row.recordId,column.originalName,entry.value,loaded.credentials);
  entry.status='applied';entry.finishedAt=new Date().toISOString();
  try{await save();}catch(error){entry.status='write_unknown';throw error;}
  return {text:`回填完成 · ${table.name}\n${entry.term}｜${entry.field}：${entry.value||'（已清空）'}${['excel','csv'].includes(table.provider)?'\n已更新OfficeHub中的副本，电脑原文件不变。':'\n已提交到云端表格。'}`,matched:1};
 }catch(error){const uncertain=['writing','write_unknown'].includes(entry.status)&&!error.wpsCode;entry.status=uncertain?'write_unknown':'rejected';entry.error=entry.status==='write_unknown'?'写入结果待核对，不会自动重试':'记录或配置变化，回填未提交';await save().catch(()=>{});if(entry.status==='write_unknown')throw Error('写入结果待核对，请先查看表格，不要重复提交');throw error;}
 finally{active.delete(entry.tableId);}
}
function recover(db){for(const job of db.tableChatJobs||[])if(job.kind==='table-edit'&&['checking','writing'].includes(job.status))job.status=job.status==='writing'?'write_unknown':'rejected';}
module.exports={select,execute,recover};
