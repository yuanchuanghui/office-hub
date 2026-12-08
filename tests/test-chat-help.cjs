const assert=require('node:assert/strict'),chat=require('../backend/table-chat'),help=require('../backend/table-chat-help');
const bot={id:'bot',botId:'official',name:'办公表格助手',enabled:true,access:'members',allowedUsers:['reader','writer'],allowedChats:[]};
const rule={id:'rule',botId:'bot',tableId:'table',enabled:true,name:'项目任务查询',prefix:'查任务',lookupField:'编号',columns:['编号','状态'],maxRows:5,operator:'eq',filters:{mode:'and',conditions:[{field:'状态',operator:'ne',value:'已完成'},{field:'隐藏字段',operator:'eq',value:'秘密条件'}]},writeEnabled:true,writeUsers:['writer'],writeColumns:['状态']};
const db={tables:[{id:'table',rows:[['编号','状态'],['T001','私密实际数据']]}],tableChatRules:[rule,{...rule,id:'paused',name:'暂停规则名称',enabled:false},{...rule,id:'gone',tableId:'deleted',name:'已删除来源'}],tableChatJobs:[]};
(async()=>{
 const original=JSON.stringify(db.tables),replies=[];let id=0;
 const client={replyStream:async(_,stream,text)=>replies.push(text)},rt={active:0};
 async function send(text,userid='reader',msgid=String(++id)){await chat.handleMessage(bot,{headers:{req_id:msgid},body:{aibotid:'official',msgid,msgtype:'text',from:{userid},chattype:'group',chatid:'group',text:{content:text}}},db,async()=>{},{},client,rt);return replies.at(-1);}
 for(const input of ['', '@机器人', '<@official>', '@机器人 帮助','帮助','怎么用','查看规则','help','你好','@机器人 随便问一句']){const reply=await send(input);assert.match(reply,/办公表格助手/);assert.match(reply,/查任务 T001/);assert.match(reply,/状态 不等于 已完成/);assert.match(reply,/仅可查询/);assert.doesNotMatch(reply,/回填示例|秘密条件|隐藏字段|私密实际数据|暂停规则名称|已删除来源/);}
 let text=await send('@机器人 查看规则','writer');assert.match(text,/回填 查任务 编号=完整编号；状态=新内容/);assert.match(text,/回复“确认”/);assert.match(text,/5分钟/);assert.match(text,/回复“取消”/);
 text=await send('@机器人','stranger');assert.match(text,/还没有查询权限/);assert.doesNotMatch(text,/项目任务查询|查任务 T001|返回列|状态/);
 rt.limits.clear();const before=replies.length;await send('帮助','reader','duplicate');await send('帮助','reader','duplicate');assert.equal(replies.length,before+1,'重复回调仅回复一次');
 const empty=help.describe(bot,{from:{userid:'writer'}},{tables:[],tableChatRules:[]},true);assert.match(empty.text,/暂时没有启用/);
 const many=help.describe(bot,{from:{userid:'writer'}},{tables:db.tables,tableChatRules:Array.from({length:100},(_,i)=>({...rule,name:'项目'.repeat(40)+i,prefix:'查任务'+i}))},true);assert.ok(Buffer.byteLength(many.text)<18000);
 assert.equal(JSON.stringify(db.tables),original);assert.ok(db.tableChatJobs.every(j=>!j.kind),'介绍规则不会创建回填申请');
 console.log('PASS: mention-only and help aliases, current rule/filter descriptions, read/write permission scoping, private configuration isolation, no cloud/table mutation and reply deduplication.');
})().catch(error=>{console.error(error);process.exitCode=1;});
