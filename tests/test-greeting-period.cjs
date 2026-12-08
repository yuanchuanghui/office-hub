const assert=require('node:assert/strict');
const m=require('../shared/message');
const instant=clock=>new Date('2026-11-24T'+clock+'+08:00');
const cases=[
 ['00:00:00','凌晨'],['04:59:59','凌晨'],['05:00:00','早上'],['07:59:59','早上'],
 ['08:00:00','上午'],['10:59:59','上午'],['11:00:00','中午'],['12:59:59','中午'],
 ['13:00:00','下午'],['16:59:59','下午'],['17:00:00','傍晚'],['18:59:59','傍晚'],
 ['19:00:00','晚上'],['23:59:59','晚上'],
];
for(const [clock,label] of cases){
 const now=instant(clock),ctx=m.context(now,'Asia/Shanghai');
 for(const key of ['时间段','时段','period'])assert.equal(ctx[key],label,clock+' '+key);
 assert.equal(ctx['问候语'],label+'好');
 const flow={message:'{{时间段}}/{{问候语}}/{{当前时刻}}',greeting:'auto'};
 assert.equal(m.render(flow,{},now,'Asia/Shanghai').content,`${label}/${label}好/${clock}`);
 assert.equal(m.render({message:'通知',greeting:'auto'},{},now,'Asia/Shanghai').content,label+'好！\n通知');
}
// Every minute belongs to exactly one of the specified ranges, with no overlaps or gaps.
const boundaries=[300,480,660,780,1020,1140,1440],names=['凌晨','早上','上午','中午','下午','傍晚','晚上'];
for(let min=0;min<1440;min++){
 const clock=String(Math.floor(min/60)).padStart(2,'0')+':'+String(min%60).padStart(2,'0')+':00';
 assert.equal(m.context(instant(clock))['时间段'],names[boundaries.findIndex(end=>min<end)],clock);
}
for(const p of m.periods){
 const now=m.previewInstant(p.sample,new Date('2026-11-24T00:00:00Z'),'Asia/Shanghai');
 assert.equal(m.context(now)['时间段'],p.label);
 assert.equal(m.render({message:'{{问候语}}',greeting:p.key},{},instant('21:00:00')).content,p.greeting);
}
const midnight=new Date('2026-11-24T16:00:00Z');assert.equal(m.context(midnight)['时间段'],'凌晨');assert.equal(m.context(midnight)['当前日期'],'2026-11-25');
const sameInstant=new Date('2026-11-24T06:00:00Z');assert.equal(m.context(sameInstant,'Asia/Shanghai')['时间段'],'下午');assert.equal(m.context(sameInstant,'UTC')['时间段'],'早上');
for(const tz of ['Asia/Shanghai','UTC','America/New_York'])for(const p of m.periods){const at=m.previewInstant(p.sample,new Date('2026-11-24T00:00:00Z'),tz);assert.equal(m.context(at,tz)['时间段'],p.label);}
assert.equal(m.render({message:'{{时间段}} {{问候语}}',greeting:'morning'},{},instant('21:00:00')).content,'晚上 早上好');
assert.equal(m.render({message:'{{时间段}} {{问候语}}',greeting:'none'},{时间段:'伪造',问候语:'伪造'},instant('15:00:00')).content,'下午 下午好');
assert.throws(()=>m.options({greeting:'invalid'}));
console.log('PASS: all seven periods, exact boundaries, all 1440 minutes, midnight, workspace timezones, preview clocks, fixed greeting compatibility and protected built-in variables.');
