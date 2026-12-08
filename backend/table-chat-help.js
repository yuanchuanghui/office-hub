const tableRules=require('./table-query');
const HELP=new Set(['帮助','使用说明','说明','规则','查看规则','怎么用','如何使用','介绍','介绍一下','自我介绍','你好','菜单','help','/help','?','？']);
function isHelp(text){return !text||HELP.has(text.trim().toLowerCase().replace(/[!！。]+$/gu,''));}
function stripMention(text){return text.replace(/^(?:(?:<@[^>]+>|@[^\s<>]+)(?:\s+|$))+/u,'').trim();}
function describe(bot,body,db,allowed){
 const name=String(bot.name||'表格助手').slice(0,80);
 if(!allowed)return {text:`你好，我是${name}。\n我可以查询已接入的表格记录，也可以按授权规则发起回填。\n当前账号或群还没有查询权限，请联系管理员配置允许访问的成员或群。\n获得权限后，@我或发送“帮助”查看可用指令。`,matched:0};
 const rules=(db.tableChatRules||[]).filter(r=>r.botId===bot.id&&r.enabled&&db.tables.some(t=>t.id===r.tableId));
 const lines=[`你好，我是${name}，可以帮你查询表格记录。`,`\n【当前可用规则】`];let writable=false,shown=0;
 for(const rule of rules){
  const write=rule.writeEnabled&&((rule.writeUsers||[]).includes('*')||(rule.writeUsers||[]).includes(String(body.from?.userid||'')));
  const fields=rule.matchFields?.length?rule.matchFields:[rule.lookupField],sample=fields.map(f=>`${f}=内容`).join('；');
  const block=[`\n${String(rule.name).slice(0,100)}`,`查询示例：${rule.prefix} ${sample}`,`所有填写条件需同时匹配；${rule.operator==='eq'?'完全相同':'支持包含匹配'}，最多返回${rule.maxRows||5}条。`,`匹配字段：${fields.join('、')}`,`返回列：${rule.columns.join('、')}`];
  if(fields.length===1)block.push(`也可发送：${rule.prefix} T001（把 T001 换成${fields[0]}的内容）`);
  block.push(`时间查询：${rule.prefix} 本周 / ${rule.prefix} 上月 / ${rule.prefix} 日期=3月到5月。支持跨年区间，如12月到2月；省略年份时按当前年份起算。可只填写一个条件；多个条件用分号隔开。表格里的时分秒会自动忽略。`);
  if(rule.dateField)block.push(`输入“日期=...”时，会按“${rule.dateField}”列查询。`);
  const listing=fields.find(f=>rule.columns.includes(f)&&f!==rule.dateField);
  if(listing)block.push(`快捷列表：${rule.prefix} ${listing}（列出今天的不同值和记录数）`,`今天按：${rule.dateField||'自动识别唯一日期列，多日期列需管理员指定'}`);
  if(rule.filters?.conditions?.length){const visible=rule.filters.conditions.filter(c=>rule.columns.includes(c.field)||c.field===rule.lookupField);const conditions=visible.map(c=>`${c.field} ${tableRules.operators[c.operator]||'符合条件'} ${tableRules.valueless.has(c.operator)?'':String(c.value||'').slice(0,100)}${c.valueTo?' 至 '+String(c.valueTo).slice(0,100):''}`);block.push('筛选范围：'+(conditions.length?conditions.join(rule.filters.mode==='or'?'；或 ':'；且 '):'按管理员设定的数据范围')+(visible.length<rule.filters.conditions.length?'；并遵守其他范围限制':'')+'。');}
  if(write){writable=true;const key=rule.writeKeyField||rule.lookupField;block.push(`可修改列：${rule.writeColumns.join('、')}`,`修改示例：回填 ${rule.prefix} ${key}=完整编号；${rule.writeColumns[0]}=新内容`,`先查询并复制实际编号；请把“完整编号”和“新内容”换成真实值。`);}else block.push(rule.writeEnabled?'你对此规则仅可查询；请管理员授权后才能修改。':'此规则目前仅可查询，尚未开启修改；需要修改请联系管理员。');
  if(Buffer.byteLength(lines.concat(block).join('\n'))>14000){lines.push('\n其余规则较多，请在网站查看完整配置。');break;}lines.push(...block);shown++;
 }
 if(!shown&&!rules.length)lines.push('暂时没有启用的查询规则，请管理员先在网站配置表格与查询指令。');
 if(writable)lines.push('\n【修改只需两步】','1. 按示例发送回填指令，机器人会展示原值和新值，先不写入。','2. 核对后由你本人在同一个群里、5分钟内回复“确认”；不修改就回复“取消”。','同时有多条待确认时，复制预览里的带码指令。','编号必须唯一；记录被别人改过会停止写入。','本地文件只更新OfficeHub副本；云表回填还需要平台写权限。');
 lines.push('\n只@我，或发送“帮助 / 怎么用 / 查看规则”，可以再次查看说明。','说明和查询不会修改表格；这里查询的是接入的表格记录。');
 return {text:lines.join('\n'),matched:0};
}
module.exports={isHelp,stripMention,describe};
