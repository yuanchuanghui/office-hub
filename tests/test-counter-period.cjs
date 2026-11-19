const assert=require('node:assert/strict');const m=require('../shared/message');
const config={enabled:true,start:10,step:1,direction:'up',resetRule:'daily',resetTime:'08:00'};
let c=m.effectiveCounter(m.counter(config),new Date('2026-11-16T00:00:00Z'),'Asia/Shanghai');
c=m.advanceCounter(c);assert.equal(c.current,11);
assert.equal(m.effectiveCounter(c,new Date('2026-11-16T23:59:59Z'),'Asia/Shanghai').current,11);
assert.equal(m.effectiveCounter(c,new Date('2026-11-17T00:00:00Z'),'Asia/Shanghai').current,10);
const rendered=m.render({format:'text',message:'数字{{数字}}',counter:c},{},new Date('2026-11-17T00:00:00Z'),'Asia/Shanghai');assert.equal(rendered.content,'数字10');assert.equal(c.current,11);assert.equal(m.advanceCounter(rendered.counter).current,11);
let month=m.effectiveCounter(m.counter({...config,resetRule:'monthly',monthDay:5}),new Date('2026-12-05T00:00:00Z'),'Asia/Shanghai');month=m.advanceCounter(month);
assert.equal(m.effectiveCounter(month,new Date('2027-01-04T23:59:59Z'),'Asia/Shanghai').current,11);assert.equal(m.effectiveCounter(month,new Date('2027-01-05T00:00:00Z'),'Asia/Shanghai').current,10);
let leap=m.effectiveCounter(m.counter({...config,resetRule:'monthly',monthDay:28,resetTime:'00:00'}),new Date('2028-02-28T00:00:00Z'),'UTC');leap=m.advanceCounter(leap);assert.equal(m.effectiveCounter(leap,new Date('2028-02-29T12:00:00Z'),'UTC').current,11);assert.equal(m.effectiveCounter(leap,new Date('2028-03-28T00:00:00Z'),'UTC').current,10);
let interval=m.effectiveCounter(m.counter({...config,resetRule:'interval',intervalDays:3,anchorDate:'2026-11-16'}),new Date('2026-11-16T00:00:00Z'),'Asia/Shanghai');interval=m.advanceCounter(interval);assert.equal(m.effectiveCounter(interval,new Date('2026-11-18T23:59:59Z'),'Asia/Shanghai').current,11);assert.equal(m.effectiveCounter(interval,new Date('2026-11-19T00:00:00Z'),'Asia/Shanghai').current,10);
const reload=JSON.parse(JSON.stringify(interval));assert.equal(m.effectiveCounter(reload,new Date('2026-12-19T00:00:00Z'),'Asia/Shanghai').current,10);
assert.equal(m.counter({...interval,step:2},interval).current,11);assert.equal(m.counter({...interval,resetRule:'daily'},interval).current,10);
assert.throws(()=>m.counter({...config,resetRule:'interval',intervalDays:0}));assert.throws(()=>m.counter({...config,resetRule:'monthly',monthDay:31}));assert.throws(()=>m.counter({...config,anchorDate:'2026-02-30'}));
console.log('PASS: 每日精确边界、跨月跨年、闰日、N天周期、跨周期预览不改变状态、重启序列化、规则修改及无效规则。');
// OfficeHub tests.
