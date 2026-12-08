const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const server=require('../shared/table-rules'),context={Intl,Date};vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(__dirname,'../shared/table-rules.js'),'utf8'),context);const browser=context.OfficeHubTableRules;
const now=new Date('2026-11-26T12:00:00+08:00');
const raw=[['编号','文字','数字','截止日期'],['A1','客户-待确认','10.0','2026-11-26'],['A2','合同已完成','0','2026-11-25'],['A3','客户-已完成','25','2026-11-27'],['A4','','','无日期'],['A5','发票','40','2026-11-20 10:00']];
const run=(engine,operator,value='',valueTo='',field='截止日期',type)=>engine.query(raw,{filters:{conditions:[{field,operator,value,valueTo,type}]},now:now.toISOString()}).all.map(r=>r.fields.编号);
const cases=[['gt','20','','数字',undefined,['A3','A5']],['between','10','25','数字',undefined,['A1','A3']],['eq','10','','数字','number',['A1']],['not_contains','完成','','文字',undefined,['A1','A4','A5']],['starts_with','客户','','文字',undefined,['A1','A3']],['ends_with','完成','','文字',undefined,['A2','A3']],['in','发票,合同已完成','','文字',undefined,['A2','A5']],['not_in','发票,合同已完成','','文字',undefined,['A1','A3','A4']],['empty','','','数字',undefined,['A4']],['overdue','','','截止日期',undefined,['A2','A5']],['older_hours','24','','截止日期',undefined,['A5']],['overdue_days','3','','截止日期',undefined,['A5']],['within_days','1','','截止日期',undefined,['A1','A3']],['on_date','{{今天}}','','截止日期',undefined,['A1']],['not_on_date','{{今天}}','','截止日期',undefined,['A2','A3','A5']],['date_between','2026-11-25','2026-11-27','截止日期',undefined,['A1','A2','A3']]];
for(const [op,value,to,field,type,expected] of cases){for(const engine of [server,browser])assert.deepEqual(Array.from(run(engine,op,value,to,field,type)),expected,op+' must match in server and browser');}
assert.equal(server.query([['截止日期'],['2026-11-26']],{filters:{conditions:[{field:'截止日期',operator:'overdue'}]},now:'2026-11-26T23:59:59+08:00'}).matched,0);
assert.equal(server.query([['截止日期'],['2026-11-26']],{filters:{conditions:[{field:'截止日期',operator:'overdue'}]},now:'2026-11-27T00:00:00+08:00'}).matched,1);
for(const value of ['2026-02-30','2026-02-30T12:00:00+08:00','不合法日期','12'])assert.ok(Number.isNaN(server.date(value)),value);
assert.equal(server.date('2026-11-26 09:30'),Date.parse('2026-11-26T09:30:00+08:00'));
assert.equal(server.date('1795651200000'),1795651200000);
const serial=(Date.parse('2026-11-26T00:00:00Z')-Date.UTC(1899,11,30))/86400000;assert.equal(server.date(serial),Date.parse('2026-11-26T00:00:00+08:00'));
assert.equal(server.metadata([['到期时间'],['1795651200000']])[0].type,'date');
assert.equal(server.metadata([['数量'],['12345']])[0].type,'number');
for(const c of [{field:'x',operator:'between',value:'10',valueTo:'1'},{field:'x',operator:'date_between',value:'2026-12-01',valueTo:'2026-11-01'},{field:'x',operator:'eq',type:'number',value:'abc'},{field:'x',operator:'contains',value:''},{field:'x',operator:'overdue_days',value:'-1'}])assert.throws(()=>server.normalizeFilter({conditions:[c]}));
const many=[['字段'],...Array.from({length:83},(_,i)=>[String(i+1)])];assert.equal(server.query(many,{page:3,pageSize:30}).rows.length,23);assert.equal(server.query(many,{page:3,pageSize:30}).rows.at(-1).rowNumber,83);
console.log('PASS: browser/server rule parity; number/text/date/range/set operators, midnight deadlines, relative days/hours, invalid dates, Excel/Unix dates and all-row pagination.');
