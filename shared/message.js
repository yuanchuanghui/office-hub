(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.OfficeHubMessage=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const periods=Object.freeze([
    {key:'dawn',label:'凌晨',start:0,end:5,greeting:'凌晨好',sample:'02:00'},
    {key:'morning',label:'早上',start:5,end:8,greeting:'早上好',sample:'07:00'},
    {key:'forenoon',label:'上午',start:8,end:11,greeting:'上午好',sample:'09:00'},
    {key:'noon',label:'中午',start:11,end:13,greeting:'中午好',sample:'12:00'},
    {key:'afternoon',label:'下午',start:13,end:17,greeting:'下午好',sample:'15:00'},
    {key:'dusk',label:'傍晚',start:17,end:19,greeting:'傍晚好',sample:'18:00'},
    {key:'evening',label:'晚上',start:19,end:24,greeting:'晚上好',sample:'20:00'},
  ].map(Object.freeze));
  function counter(input,previous){
    if(!input?.enabled)return {enabled:false};
    const number=(value,label)=>{if(value===''||value==null||typeof value==='boolean')throw Error(label+'不能为空');const n=Number(value);if(!Number.isFinite(n)||Math.abs(n)>1e9||Math.abs(n*10000-Math.round(n*10000))>0.001)throw Error(label+'须在正负10亿以内，最多4位小数');return n;};
    const start=number(input.start,'起始数字'),step=number(input.step,'变化量');if(step<=0)throw Error('变化量必须大于0');
    if(!['up','down'].includes(input.direction))throw Error('请选择递增或递减');
    const floorZero=input.floorZero!==false;if(input.direction==='down'&&floorZero&&start<0)throw Error('启用最低为0时，起始数字不能小于0');
    const resetRule=input.resetRule||'none',resetTime=input.resetTime||'00:00';
    if(!['none','daily','monthly','interval'].includes(resetRule))throw Error('数字重置规则无效');
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(resetTime))throw Error('请选择有效重置时间');
    const intervalDays=Number(input.intervalDays??1),monthDay=Number(input.monthDay??1);
    if(!Number.isInteger(intervalDays)||intervalDays<1||intervalDays>3650)throw Error('间隔天数应为1—3650的整数');
    if(!Number.isInteger(monthDay)||monthDay<1||monthDay>28)throw Error('每月重置日应为1—28日');
    const anchorDate=input.anchorDate||'2026-01-01';
    if(!/^\d{4}-\d{2}-\d{2}$/.test(anchorDate)||!Number.isFinite(Date.parse(anchorDate+'T00:00:00Z'))||new Date(anchorDate+'T00:00:00Z').toISOString().slice(0,10)!==anchorDate)throw Error('请选择有效周期起算日期');
    const ruleKey=JSON.stringify([resetRule,resetTime,resetRule==='monthly'?monthDay:null,resetRule==='interval'?[intervalDays,anchorDate]:null]);
    const previousKey=previous?.ruleKey||JSON.stringify(['none','00:00',null,null]);
    const preserve=previous?.enabled&&!input.reset&&previous.start===start&&previousKey===ruleKey;
    let current=preserve?previous.current:start;
    if(previous===undefined&&input.current!=null&&!input.reset)current=number(input.current,'当前数字');
    if(input.direction==='down'&&floorZero)current=Math.max(0,current);
    return {enabled:true,start,step,direction:input.direction,floorZero,current,resetRule,resetTime,intervalDays,monthDay,anchorDate,ruleKey,periodKey:previous===undefined&&!input.reset?input.periodKey:preserve?previous.periodKey:undefined};
  }
  function effectiveCounter(input,now=new Date(),timeZone='Asia/Shanghai'){
    const c=counter(input);if(!c.enabled||c.resetRule==='none')return c;
    const vars=context(now,timeZone),date=vars.date,time=vars.time.slice(0,5);
    let day=Math.floor(Date.parse(date+'T00:00:00Z')/86400000);if(time<c.resetTime)day--;
    let key;
    if(c.resetRule==='daily')key='day:'+day;
    else if(c.resetRule==='interval'){const anchor=Math.floor(Date.parse(c.anchorDate+'T00:00:00Z')/86400000);key='interval:'+Math.floor((day-anchor)/c.intervalDays);}
    else{const d=new Date(day*86400000);if(d.getUTCDate()<c.monthDay)d.setUTCMonth(d.getUTCMonth()-1);key='month:'+d.toISOString().slice(0,7);}
    key=timeZone+':'+key;
    return {...c,current:c.periodKey&&c.periodKey!==key?c.start:c.current,periodKey:key};
  }
  function advanceCounter(c){if(!c?.enabled)return c;let value=Math.round((c.current+(c.direction==='down'?-c.step:c.step))*10000)/10000;if(c.direction==='down'&&c.floorZero)value=Math.max(0,value);return {...c,current:Math.max(-1e9,Math.min(1e9,value))};}
  function options(input={}) {
    const greeting=input.greeting||'none';
    if(!['none','auto',...periods.map(p=>p.key)].includes(greeting))throw Error('请选择有效问候方式');
    const mode=input.mentionMode||'none';
    if(!['none','userid','mobile','all'].includes(mode))throw Error('请选择有效提醒方式');
    const source=input.mentionTargets||[];
    if(!Array.isArray(source)&&typeof source!=='string')throw Error('成员列表格式无效');
    const targets=[...new Set((Array.isArray(source)?source:String(source).split(/[\s,，;；]+/)).map(x=>String(x).trim()).filter(Boolean))];
    if((mode==='userid'||mode==='mobile')&&!targets.length)throw Error('请填写需要提醒的成员账号或手机号');
    if(targets.length>100)throw Error('单个任务最多配置 100 个提醒目标');
    if(mode==='userid'&&targets.some(t=>!/^[-\w.@]{1,128}$/.test(t)||t==='@all'))throw Error('请填写企业微信成员账号 userID；提醒所有人请选择单独选项');
    if(mode==='mobile'&&targets.some(t=>!/^\+?\d{6,20}$/.test(t)))throw Error('手机号格式无效，请用逗号分隔');
    return {greeting,mentionMode:mode,mentionTargets:mode==='userid'||mode==='mobile'?targets:[],counter:counter(input.counter)};
  }
  function context(now=new Date(),timeZone='Asia/Shanghai'){
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
    const date=`${parts.year}-${parts.month}-${parts.day}`,time=`${parts.hour}:${parts.minute}:${parts.second}`;
    const weekday=new Intl.DateTimeFormat('zh-CN',{timeZone,weekday:'long'}).format(now);
    const currentPeriod=periods.find(p=>Number(parts.hour)>=p.start&&Number(parts.hour)<p.end);
    const greeting=currentPeriod.greeting,period=currentPeriod.label;
    return {'当前时间':date+' '+time,'当前日期':date,'当前时刻':time,'星期':weekday,'问候语':greeting,'时间段':period,'时段':period,now:date+' '+time,date,time,greeting,period};
  }
  function render(flow,payload={},now=new Date(),timeZone='Asia/Shanghai'){
    const config=options(flow);const vars=context(now,timeZone);
    config.counter=effectiveCounter(config.counter,now,timeZone);
    if(config.counter.enabled){vars['数字']=config.counter.current;vars.counter=config.counter.current;}
    const greeting=config.greeting==='none'?'':config.greeting==='auto'?vars['问候语']:periods.find(p=>p.key===config.greeting).greeting;
    vars['问候语']=greeting||vars['问候语'];vars.greeting=vars['问候语'];
    const content=String(flow.message||'').replace(/\{\{\s*([^{}]+?)\s*\}\}/gu,(_,key)=>{
      if(Object.hasOwn(vars,key))return vars[key];
      const value=key.split('.').reduce((v,k)=>v!=null&&Object.hasOwn(Object(v),k)?v[k]:undefined,payload);
      if(value===undefined)throw Error('缺少模板变量：'+key);return String(value);
    });
    return {...config,content:greeting&&!/\{\{\s*(问候语|greeting)\s*\}\}/u.test(flow.message||'')?greeting+'！\n'+content:content,variables:vars};
  }
  function previewInstant(clock,now=new Date(),timeZone='Asia/Shanghai'){
    if(!clock||clock==='now')return now;
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock))throw Error('测试时段无效');
    const date=context(now,timeZone)['当前日期'];const target=Date.parse(date+'T'+clock+':00Z');let instant=new Date(target);
    for(let i=0;i<3;i++){const observed=context(instant,timeZone)['当前时间'];const diff=target-Date.parse(observed.replace(' ','T')+'Z');if(!diff)break;instant=new Date(instant.getTime()+diff)}
    return instant;
  }
  return {options,context,render,previewInstant,counter,advanceCounter,effectiveCounter,periods};
});
// OfficeHub shared.
