const assert=require('node:assert/strict'),Excel=require('exceljs'),rules=require('../shared/table-rules'),tables=require('../backend/tables');
(async()=>{
 const workbook=new Excel.Workbook();const sheet=workbook.addWorksheet('一万条');sheet.addRow(['编号','数量','状态']);for(let i=1;i<=10000;i++)sheet.addRow(['T'+i,i,i%2?'待办':'完成']);const wide=workbook.addWorksheet('三百列');wide.addRows([Array.from({length:300},(_,i)=>'列'+i),Array.from({length:300},(_,i)=>String(i))]);
 const file=Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64');
 const read=await tables.readImport({filename:'capacity.xlsx',file,sheetName:'一万条'});assert.equal(read.rows.length,10001);assert.equal(read.rows.at(-1)[0],'T10000');
 let start=Date.now();const result=rules.query(read.rows,{filters:{conditions:[{field:'数量',operator:'gt',value:'9950'}]},page:2,pageSize:30});assert.equal(result.total,10000);assert.equal(result.matched,50);assert.equal(result.rows.length,20);assert.equal(result.rows.at(-1).fields.编号,'T10000');assert.strictEqual(result.rows[0].fields,result.rows[0].fields);console.log('Capacity filter and page: '+(Date.now()-start)+'ms');
 const wider=await tables.readImport({filename:'capacity.xlsx',file,sheetName:'三百列'});assert.equal(wider.rows[0].length,300);assert.equal(rules.query(wider.rows).rows[0].fields.列299,'299');
 tables.validateRows(Array.from({length:10001},(_,i)=>[String(i)]));const full=[Array.from({length:100},(_,i)=>'C'+i),...Array.from({length:10000},()=>Array(100).fill('1'))];tables.validateRows(full);const bigQuery=rules.query(full,{page:100,pageSize:100,filters:{conditions:[{field:'C99',operator:'eq',value:'1'}]}});assert.equal(bigQuery.rows.length,100);assert.equal(bigQuery.matched,10000);
 assert.throws(()=>tables.validateRows(Array.from({length:10002},()=>['a'])),/10000/);
 assert.throws(()=>tables.validateRows([Array(301).fill('a')]),/300/);
 assert.throws(()=>tables.validateRows(Array.from({length:5002},()=>Array(200).fill('a'))),/100万/);
 assert.throws(()=>tables.validateRows(Array.from({length:3200},()=>['x'.repeat(10000)])),/30MB/);
 const oversized=Buffer.alloc(rules.limits.maxFileBytes+1).toString('base64');await assert.rejects(tables.readImport({filename:'big.xlsx',file:oversized}),/20MB/);
 console.log('PASS: 10000 data rows, 300 columns, full import/filter/pagination and explicit file/cell-count/unpacked-size boundaries.');
})().catch(error=>{console.error(error);process.exitCode=1;});
