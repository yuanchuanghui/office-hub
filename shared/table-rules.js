(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.OfficeHubTableRules=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const DAY=86400000;
 const limits=Object.freeze({maxRows:10000,maxColumns:300,maxCells:1000000,maxFileBytes:20*1024*1024,maxDataBytes:30*1024*1024,maxBodyBytes:40*1024*1024,maxCellChars:10000});
 const operators={eq:'等于',ne:'不等于',contains:'包含文字',not_contains:'不包含（不包括）',starts_with:'开头是',ends_with:'结尾是',in:'属于以下任一值',not_in:'不属于以下值',empty:'为空',not_empty:'不为空',gt:'大于',gte:'大于等于',lt:'小于',lte:'小于等于',between:'介于两个数字之间',before:'早于日期',after:'晚于日期',on_date:'日期等于',not_on_date:'日期不等于',date_between:'介于两个日期之间',overdue:'日期已超过当前时间',overdue_days:'日期已超过 N 天',within_days:'日期在未来 N 天内',older_hours:'距今已超过 N 小时'};
 const numeric=new Set(['gt','gte','lt','lte','between','overdue_days','within_days','older_hours']),dates=new Set(['before','after','on_date','not_on_date','date_between']),valueless=new Set(['empty','not_empty','overdue']);
 const cleanCell=value=>text(value).replace(/^[\s\u200B-\u200D\u2060\uFEFF]+|[\s\u200B-\u200D\u2060\uFEFF]+$/gu,'');
 const isEmptyRow=row=>!Array.isArray(row)||row.every(value=>!cleanCell(value));
 const text=value=>value==null?'':typeof value==='object'?JSON.stringify(value):String(value);
 const today=at=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(at);
 function date(value,at=new Date(),end=false){
  let s=text(value).trim();if(s==='{{当前时间}}')return at.getTime();if(s==='{{今天}}')s=today(at);
  if(/^\d{10}$|^\d{13}$/.test(s)){const stamp=Number(s)*(s.length===10?1000:1);return stamp>=Date.UTC(1900,0,1)&&stamp<Date.UTC(2200,0,1)?stamp:NaN;}
  if(/^\d{5}(?:\.\d+)?$/.test(s)&&Number(s)>=20000&&Number(s)<=100000){const stamp=Date.UTC(1899,11,30)+Number(s)*DAY-8*3600000;return end&&Number.isInteger(Number(s))?stamp+DAY-1:stamp;}
  s=s.replace(/年|月|\//g,'-').replace(/日/g,'');const m=/^(\d{4})[-.](\d{1,2})[-.](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if(m){const [y,month,d]=m.slice(1,4).map(Number),check=new Date(Date.UTC(y,month-1,d));if(check.getUTCFullYear()!==y||check.getUTCMonth()!==month-1||check.getUTCDate()!==d)return NaN;
   if(m[4]&&(Number(m[4])>23||Number(m[5])>59||Number(m[6]||0)>59))return NaN;
   const clock=m[4]?`${m[4].padStart(2,'0')}:${m[5]}:${m[6]||'00'}`:end?'23:59:59.999':'00:00:00';s=`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}T${clock}+08:00`;
  }else if(!/^\d{4}-\d{2}-\d{2}T/.test(s)||!Number.isFinite(date(s.slice(0,10),at)))return NaN;
  if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(s))s+='+08:00';return Date.parse(s);
 }
 function normalizeFilter(filter={}){
  const conditions=filter?.conditions||[];if(!Array.isArray(conditions)||conditions.length>20)throw Error('最多设置20个筛选条件');
  return {mode:filter?.mode==='or'?'or':'and',conditions:conditions.map(c=>{
   if(!c||!Object.hasOwn(operators,c.operator)||!String(c.field||'').trim())throw Error('请选择字段和有效的判断方式');
   const value=text(c.value).trim().slice(0,1000),valueTo=text(c.valueTo).trim().slice(0,1000);
   if((numeric.has(c.operator)||(c.type==='number'&&['eq','ne'].includes(c.operator)))&&(!value||!Number.isFinite(Number(value))))throw Error('数字条件需要填写有效数字');
   if(['overdue_days','within_days','older_hours'].includes(c.operator)&&(Number(value)<0||Number(value)>36500))throw Error('相对时间数值需要设置在0至36500之间');
   if(c.operator==='between'&&(!valueTo||!Number.isFinite(Number(valueTo))||Number(valueTo)<Number(value)))throw Error('请填写有效的数字范围，结束值不能小于开始值');
   if(dates.has(c.operator)&&!Number.isFinite(date(value)))throw Error('日期条件需要填写有效日期、{{今天}} 或 {{当前时间}}');
   if(c.operator==='date_between'&&(!Number.isFinite(date(valueTo))||date(valueTo,new Date(),true)<date(value)))throw Error('请填写有效的日期范围');
   if(!valueless.has(c.operator)&&!numeric.has(c.operator)&&!dates.has(c.operator)&&!value)throw Error('请填写比较内容；判断空值请选择“为空”');
   const normalized={field:String(c.field).trim().slice(0,100),operator:c.operator,value};if(['number','date','text'].includes(c.type))normalized.type=c.type;if(['between','date_between'].includes(c.operator))normalized.valueTo=valueTo;return normalized;
  })};
 }
 function check(fields,c,now=new Date()){
  const a=cleanCell(fields[c.field]),b=cleanCell(c.value),al=a.toLocaleLowerCase(),bl=b.toLocaleLowerCase(),n=Number(a),v=Number(b),hasNumber=!!a&&Number.isFinite(n);
  switch(c.operator){
   case 'empty':return !a;case 'not_empty':return !!a;
   case 'eq':return c.type==='number'?hasNumber&&n===v:al===bl;case 'ne':return c.type==='number'?!hasNumber||n!==v:al!==bl;
   case 'contains':return al.includes(bl);case 'not_contains':return !al.includes(bl);case 'starts_with':return al.startsWith(bl);case 'ends_with':return al.endsWith(bl);
   case 'in':case 'not_in':{const found=b.split(/[,，\n]/).map(s=>s.trim().toLocaleLowerCase()).includes(al);return c.operator==='in'?found:!found;}
   case 'gt':case 'gte':case 'lt':case 'lte':case 'between':if(!hasNumber)return false;return {gt:n>v,gte:n>=v,lt:n<v,lte:n<=v,between:n>=v&&n<=Number(c.valueTo)}[c.operator];
   case 'before':case 'after':{const t=date(b,now),value=date(a,now);return Number.isFinite(t)&&Number.isFinite(value)&&(c.operator==='before'?value<t:value>t);}
   case 'on_date':case 'not_on_date':{const value=date(a,now),target=date(b,now);if(!Number.isFinite(value)||!Number.isFinite(target))return false;const same=today(new Date(value))===today(new Date(target));return c.operator==='on_date'?same:!same;}
   case 'date_between':{const value=date(a,now);return Number.isFinite(value)&&value>=date(b,now)&&value<=date(c.valueTo,now,true);}
   case 'overdue':case 'overdue_days':case 'older_hours':{const value=date(a,now,true);return Number.isFinite(value)&&value<now.getTime()-(c.operator==='overdue_days'?v*DAY:c.operator==='older_hours'?v*3600000:0);}
   case 'within_days':{const value=date(a,now),start=date(today(now),now),end=start+(v+1)*DAY-1;return Number.isFinite(value)&&value>=start&&value<=end;}
   default:return false;
  }
 }
 function columnLetter(index){let label='';for(let n=index+1;n>0;n=Math.floor((n-1)/26))label=String.fromCharCode(65+(n-1)%26)+label;return label;}
 function schema(raw){
  const values=Array.isArray(raw)?raw:[],original=Array.isArray(values[0])?values[0]:[];
  const width=values.reduce((max,row)=>Math.max(max,Array.isArray(row)?row.length:0),original.length);
  const names=Array.from({length:width},(_,i)=>cleanCell(original[i])),reserved=new Set(names.filter(Boolean)),used=new Set(),columns=[];
  for(let index=0;index<width;index++){
   const base=names[index]||`列${index+1}`;let name=base,n=2;
   if(!names[index]&&reserved.has(name))while(reserved.has(name)||used.has(name))name=base+`（${n++}）`;
   if(used.has(name))do{name=base+`（${n++}）`;}while(used.has(name)||reserved.has(name));
   used.add(name);columns.push({name,originalName:text(original[index]),columnIndex:index,columnLetter:columnLetter(index),generated:!names[index],renamed:name!==text(original[index])});
  }
  const notices=[];const generated=columns.filter(c=>c.generated).length,renamed=columns.filter(c=>!c.generated&&c.name!==cleanCell(c.originalName)).length;
  if(generated)notices.push(`${generated} 个空表头已自动命名（例如“列2”）`);
  if(renamed)notices.push(`${renamed} 个重复表头已添加编号，各列数据分别保留`);
  if(columns.some(c=>c.originalName&&c.originalName!==cleanCell(c.originalName)))notices.push('表头首尾空白已自动处理');
  return {headers:columns.map(c=>c.name),columns,notices};
 }
 function validateHeaders(headers){return schema([headers]).headers;}
 function validateFields(headers,fields){for(const field of fields.filter(Boolean))if(!headers.includes(field))throw Error('字段不存在：'+field+'。请刷新字段或修改规则');}
 function match(fields,filter,now){const values=filter.conditions.map(c=>check(fields,c,now));return !values.length||(filter.mode==='or'?values.some(Boolean):values.every(Boolean));}
 function metadata(raw,{skipEmptyRows=true}={}){
  const parsed=schema(raw),rows=(raw||[]).slice(1).filter(row=>!skipEmptyRows||!isEmptyRow(row));
  return parsed.columns.map(column=>{const values=rows.map(row=>cleanCell(row?.[column.columnIndex])),filled=values.filter(Boolean),type=filled.length&&/日期|时间|截止|到期|date|time/i.test(column.name)&&filled.every(v=>Number.isFinite(date(v)))?'date':filled.length&&filled.every(v=>Number.isFinite(Number(v)))?'number':filled.length&&filled.every(v=>Number.isFinite(date(v)))?'date':'text';return {...column,type,empty:values.length-filled.length,samples:[...new Set(filled)].slice(0,5)};});
 }
 function query(raw,options={},records){
  const source=Array.isArray(raw)?raw:[],parsed=schema(source),headers=parsed.headers,skipEmptyRows=options.skipEmptyRows!==false,filter=normalizeFilter(options.filters),columns=options.columns?.length?options.columns:headers;
  if(!Array.isArray(columns))throw Error('返回列格式不正确');validateFields(headers,[...columns,...filter.conditions.map(c=>c.field)]);
  const start=Number(options.startRow||1),end=Number(options.endRow||999999);if(!Number.isInteger(start)||start<1||!Number.isInteger(end)||end<start)throw Error('数据行范围不正确，第一条数据从1开始');
  const search=cleanCell(options.search).toLocaleLowerCase(),now=options.now?new Date(options.now):new Date();
  const available=[];for(let index=1;index<source.length;index++){const values=source[index]||[];if(skipEmptyRows&&isEmptyRow(values))continue;const row={rowNumber:index,recordId:records?.[index-1]?.id||null,values};let cached;Object.defineProperty(row,'fields',{enumerable:true,get(){return cached||(cached=Object.fromEntries(headers.map((header,i)=>[header,text(values[i])])));}});available.push(row);}
  const fieldIndexes=new Map(headers.map((h,i)=>[h,i])),searchIndexes=columns.map(c=>fieldIndexes.get(c));
  const rows=available.filter(row=>row.rowNumber>=start&&row.rowNumber<=end&&match(Object.fromEntries(filter.conditions.map(c=>[c.field,text(row.values[fieldIndexes.get(c.field)])])),filter,now)&&(!search||searchIndexes.some(i=>text(row.values[i]).toLocaleLowerCase().includes(search))));
  const pageSize=Number(options.pageSize||30),page=Number(options.page||1);if(!Number.isInteger(page)||page<1||!Number.isInteger(pageSize)||pageSize<1||pageSize>100)throw Error('分页参数不正确');
  const sourceTotal=Math.max(0,source.length-1),skippedEmptyRows=skipEmptyRows?sourceTotal-available.length:0,notices=[...parsed.notices];if(skippedEmptyRows)notices.push(`已跳过 ${skippedEmptyRows} 个整行空白，原始数据行号仍保留`);
  return {headers,columns,total:available.length,sourceTotal,skippedEmptyRows,notices,matched:rows.length,page,pageSize,fields:metadata(source,{skipEmptyRows}),rows:rows.slice((page-1)*pageSize,page*pageSize),all:rows};
 }
 function render(template,fields,extras={}){const values={...fields,...extras};return String(template).replace(/\{\{\s*([^{}]+?)\s*\}\}/gu,(_,key)=>{if(!Object.hasOwn(values,key))throw Error('消息模板引用了不存在的字段：'+key);return text(values[key]);});}
 return {limits,operators,valueless,normalizeFilter,validateFields,validateHeaders,schema,isEmptyRow,cleanCell,query,match,render,metadata,date};
});
