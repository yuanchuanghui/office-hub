const q=require('./table-query');
const fieldsFor=r=>r.matchFields?.length?r.matchFields:[r.lookupField].filter(Boolean);
const day=(value,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
const iso=d=>d.toISOString().slice(0,10);
function dateRange(value,now,zone){
 const s=q.cleanCell(value).replace(/\s+/g,''),today=day(now,zone),base=new Date(today+'T12:00:00Z');
 const shift=n=>iso(new Date(base.getTime()+n*86400000));
 if(['本周','上周'].includes(s)){const monday=(base.getUTCDay()+6)%7,offset=s==='上周'?-7:0;return {from:shift(offset-monday),to:shift(offset-monday+6)};}
 if(['本月','上月'].includes(s)){const y=Number(today.slice(0,4)),m=Number(today.slice(5,7))-(s==='上月'?1:0),first=new Date(Date.UTC(y,m-1,1));return {from:iso(first),to:iso(new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)))};}
 const span=/^(?:(\d{4})[-/.年])?(\d{1,2})月?(?:到|至|~|～)(?:(\d{4})[-/.年])?(\d{1,2})月?$/.exec(s);
 if(span){const y1=Number(span[1]||today.slice(0,4)),m1=Number(span[2]);let y2=Number(span[3]||span[1]||today.slice(0,4));const m2=Number(span[4]);if(m1<1||m1>12||m2<1||m2>12)return null;if(!span[3]&&m2<m1)y2=y1+1;if(y2*12+m2<y1*12+m1)return null;return {from:iso(new Date(Date.UTC(y1,m1-1,1))),to:iso(new Date(Date.UTC(y2,m2,0)))};}
 const one=/^(?:(\d{4})[-/.年])?(\d{1,2})月$/.exec(s);if(one){const y=Number(one[1]||today.slice(0,4)),m=Number(one[2]);if(m<1||m>12)return null;return {from:iso(new Date(Date.UTC(y,m-1,1))),to:iso(new Date(Date.UTC(y,m,0)))};}
 const exact=dateDay(s,now,zone);return exact?{from:exact,to:exact}:null;
}
function dateDay(value,now,zone){
 let s=q.cleanCell(value),today=day(now,zone);
 if(['今天','今日','昨天','明天'].includes(s)){const offset=s==='昨天'?-1:s==='明天'?1:0;return new Date(Date.parse(today+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);}
 if(/^\d{1,2}[-/.月]\d{1,2}日?$/.test(s))s=today.slice(0,4)+'-'+s.replace(/[/.月]/g,'-').replace(/日$/,'');
 // Calendar dates without an offset represent the date written in the sheet.
 const local=/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日|\s|T|$)/.exec(s);
 if(local&&!/(Z|[+-]\d\d:\d\d)$/.test(s)){const [y,m,d]=local.slice(1).map(Number),v=new Date(Date.UTC(y,m-1,d));return v.getUTCFullYear()===y&&v.getUTCMonth()===m-1&&v.getUTCDate()===d?v.toISOString().slice(0,10):null;}
 const stamp=q.date(s,now);return Number.isFinite(stamp)?day(new Date(stamp),zone):null;
}
function search(rule,term,result,{now=new Date(),zone='Asia/Shanghai'}={}){
 const allowed=fieldsFor(rule),dateFields=new Set(result.fields.filter(f=>f.type==='date'||/日期|时间|date|time/i.test(f.name)).map(f=>f.name));
 const dateCandidates=allowed.filter(f=>dateFields.has(f));
 const dateField=rule.dateField||dateCandidates.find(f=>/提交|创建|登记|录入/.test(f))||dateCandidates[0]||(dateFields.size===1?[...dateFields][0]:null);
 if(rule.dateField)dateFields.add(rule.dateField);
 const available=[...new Set([...allowed,...(rule.dateField?[rule.dateField]:[])])];
 const resolveField=name=>{
  const key=name.replace(/\s+/g,'').toLocaleLowerCase();
  const exact=available.find(f=>f.replace(/\s+/g,'').toLocaleLowerCase()===key);if(exact)return exact;
  if(['日期','时间','当天','哪天','哪一天'].includes(key))return dateField;
  const matches=available.filter(f=>f.replace(/\s+/g,'').toLocaleLowerCase().includes(key));return matches.length===1?matches[0]:null;
 };
 let conditions=[],listField=null,scopeText='';
 const period=/^(?:今天|今日|昨天|明天|本周|上周|本月|上月|(?:\d{4}[-/.年])?\d{1,2}月(?:(?:到|至|~|～)(?:\d{4}[-/.年])?\d{1,2}月)?)$/;
 const shortcut=/^(?:(今天|今日|昨天|明天|本周|上周|本月|上月|(?:\d{4}[-/.年])?\d{1,2}月(?:(?:到|至|~|～)(?:\d{4}[-/.年])?\d{1,2}月)?)\s*)?(.+)$/.exec(term);
 if(period.test(term)){
  if(!dateField)return {error:'请管理员在规则中选择“今天按哪一列判断”，然后即可直接查询本周、本月等时间范围。'};
  conditions=[{field:dateField,value:term,date:true}];
 }else if(shortcut&&resolveField(shortcut[2])&&!/[=＝:：]/.test(term)){
  listField=resolveField(shortcut[2]);
  if(!rule.columns.includes(listField))return {error:'此字段未允许在回复中显示，请管理员在“回复中包含哪些列”中勾选：'+listField};
  if(!dateField)return {error:'请管理员在规则中选择“今天按哪一列判断”。表格有多个日期列或未识别到日期列，不能自动决定用哪一列。'};
  const target=shortcut[1]||'今天';conditions=[{field:dateField,value:target,date:true}];scopeText=`${dateField}：${target}（${zone}）`;
 }else if(/[=＝:：]/.test(term)){
  // Accept semicolons, newlines, or spaces before the next named field.
  const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const parts=term.replace(new RegExp('\\s+(?=(?:'+[...available,'日期','时间'].map(escape).join('|')+')\\s*[=＝:：])','g'),'；').split(/[;；\n]/).filter(s=>s.trim());
  for(const part of parts){const m=/^\s*([^=＝:：]+?)\s*[=＝:：]\s*([\s\S]*)$/.exec(part);if(!m||!m[2].trim())return {error:'条件缺少内容。示例：'+rule.prefix+' '+allowed.map(f=>f+'=内容').join('；')};const field=resolveField(m[1].trim());if(!field)return {error:'未找到查询字段“'+m[1].trim()+'”。可用字段：'+available.join('、')+'。日期可写成“日期”，当前会按“'+(dateField||'未指定日期列')+'”查。'};conditions.push({field,value:m[2].trim(),date:dateFields.has(field)});}
 }else{
  if(!term)return {error:'请在指令后输入查询内容。例如：'+rule.prefix+' '+allowed.map(f=>f+'=内容').join('；')};
  if(allowed.length>1)return {error:'请说明查询哪个字段，例如：'+rule.prefix+' '+allowed[0]+'='+term+'。也可发送“'+rule.prefix+' '+(allowed.find(f=>rule.columns.includes(f))||allowed[0])+'”列出今天的该字段。'};
  conditions=[{field:allowed[0],value:term,date:dateFields.has(allowed[0])}];
 }
 for(const c of conditions)if(c.date){c.range=dateRange(c.value,now,zone);if(!c.range)return {error:'无法识别日期范围“'+c.value+'”。可用：今天、本周、上周、本月、上月、3月到5月或完整日期。'};}
 const found=result.all.filter(row=>conditions.every(c=>{if(c.date){const d=dateDay(row.fields[c.field],now,zone);return d&&d>=c.range.from&&d<=c.range.to;}return q.match(row.fields,{mode:'and',conditions:[{field:c.field,operator:rule.operator||'contains',value:c.value}]});}));
 const interpreted=scopeText||conditions.map(c=>c.field+'='+ (c.range?(c.range.from===c.range.to?c.range.from:c.range.from+' 至 '+c.range.to):c.value)).join('；');
 return {found,listField,interpreted};
}
module.exports={fieldsFor,dateDay,dateRange,search};
