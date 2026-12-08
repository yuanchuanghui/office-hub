const assert=require('node:assert/strict');
const ws=require('../backend/workspaces');
const {defaults,rowSets}=require('../backend/storage');
async function main(){
 const root=defaults();root.accounts=[{id:'owner',email:'owner@example.com',role:'superadmin',status:'active'},{id:'member',email:'member@example.com',role:'viewer',status:'active'},{id:'new',email:'new@example.com',role:'viewer',status:'active'}];
 root.channels.push({id:'original',name:'原机器人'});ws.ensure(root);
 assert.equal(root.workspaces[0].id,'default');assert.equal(ws.select(root,root.accounts[0]).role,'owner');
 const privateSpace=ws.create(root,root.accounts[1],'成员自己的空间');
 const holder={value:root},db=ws.view(holder);
 await ws.context.run(privateSpace.id,async()=>{assert.equal(db.channels.length,0);db.channels.push({id:'private',name:'成员机器人'});db.settings.company='成员自己的空间';});
 await ws.context.run('default',async()=>{assert.deepEqual(db.channels.map(c=>c.id),['original']);assert.notEqual(db.settings.company,'成员自己的空间');});
 assert.equal(root.channels.length,1);assert.equal(privateSpace.data.channels.length,1);
 assert([...rowSets(root).get('officehub_entities').rows.values()].some(row=>row[0]==='workspaces'&&row[1]===privateSpace.id));
 assert.throws(()=>ws.select(root,root.accounts[2],privateSpace.id),/无权访问/);
 const request={method:'PUT',headers:{},url:'/api/workspaces/'+privateSpace.id+'/members'},response={};let replyData;
 await ws.route(request,response,new URL(request.url,'http://localhost'),db,root.accounts[1],async()=>({email:'new@example.com',role:'viewer'}),(_r,_s,data)=>replyData=data,async()=>{},()=>{});
 assert.equal(replyData.members.find(m=>m.userId==='new').role,'viewer');assert.equal(ws.select(root,root.accounts[2],privateSpace.id).role,'viewer');
 request.method='DELETE';await ws.route(request,response,new URL(request.url,'http://localhost'),db,root.accounts[1],async()=>({email:'new@example.com'}),()=>{},async()=>{},()=>{});
 assert.throws(()=>ws.select(root,root.accounts[2],privateSpace.id),/无权访问/);
 console.log('PASS workspace data, membership, invitation and revocation isolation');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
