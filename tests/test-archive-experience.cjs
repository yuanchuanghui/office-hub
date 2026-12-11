const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {defaults}=require('../backend/storage'),{create}=require('../backend/wecom-archive'),audio=require('../backend/archive-audio');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'officehub-experience-')),admin={id:'admin',role:'superadmin'},db={...defaults(),accounts:[admin],details:{wecomArchive:{corpId:'test-corp',storageMode:'wecom',identityAutoSync:false}}};
 const seal=s=>Buffer.from(s).toString('base64'),open=s=>Buffer.from(s,'base64').toString();let source=[],requests=[],failOnce=new Set(),mediaCalls=0,saves=0,statusChecks=0;
 const keys=crypto.generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
 db.details.wecomArchive.keys=[{version:'1',privateEncrypted:seal(keys.privateKey),publicKey:keys.publicKey}];db.details.wecomArchive.secretEncrypted=seal('fixture');
 const encryptedKey=crypto.publicEncrypt({key:keys.publicKey,padding:crypto.constants.RSA_PKCS1_PADDING},Buffer.from('fixture')).toString('base64');
 const raw=(n,kind='customer')=>({msgid:'message-'+n,msgtype:'text',msgtime:Date.parse('2026-12-10T00:00:00Z')+n,from:'employee-a',tolist:[kind==='internal'?'employee-b':'wm-customer'],roomid:kind==='group'?'room-one':'',text:{content:'fixture '+n}});
 function envelope(n,kind){return {seq:String(n),publickey_ver:'1',encrypt_random_key:encryptedKey,encrypt_chat_msg:JSON.stringify(raw(n,kind))};}
 const service=create({db,save:async()=>{saves++;},encrypt:seal,decrypt:open,dataDir:dir,context:{getStore:()=> 'default'},sdkCall:async(op,args)=>{
  if(op==='status'){statusChecks++;return {installed:true,loaded:true};}
  if(op==='chat'){requests.push(args.seq);return {errcode:0,chatdata:source.filter(row=>BigInt(row.seq)>BigInt(args.seq)).slice(0,args.limit)};}
  if(op==='decrypt'){const item=JSON.parse(args.encryptChatMsg);if(failOnce.delete(item.msgid))throw Error('temporary fixture failure');return item;}
  if(op==='media'){mediaCalls++;return {data:audio.wav(Buffer.alloc(4800)).toString('base64')};}
  return {};
 }});
 async function call(part,method='GET',data={},headers={}){let value;const res={writeHead(status,head){this.status=status;this.headers=head;},end(body){this.body=body;}};await service.route({method,headers:{host:'localhost',...headers}},res,new URL('http://localhost/api/wecom-archive/'+part),admin,async()=>data,(_res,status,result)=>value=result);return value??res;}
 try{
  assert.equal((await call('config')).sdk.deferred,true);assert.equal(statusChecks,0,'settings reads do not wait for a Python SDK probe');assert.equal((await call('config?sdk=1')).sdk.loaded,true);assert.equal(statusChecks,1);
  source=Array.from({length:205},(_,i)=>envelope(i+1));
  await service.sync(true);assert.equal(db.wecomArchiveMessages.length,205);assert(saves<12,'sync commits pages instead of rewriting the entire archive per message');assert.deepEqual(requests,['0','100','200'],'exclusive SDK boundary never skips 101 or 201');
  source.push(envelope(206));await service.sync(true);assert(db.wecomArchiveMessages.some(m=>m.seq==='206'),'next poll includes the next adjacent sequence');
  const pull=await call('local-pull','POST',{cursor:'101'});assert.equal(pull.items[0].seq,'101','existing folder checkpoint uses the same boundary conversion');
  // Migrate old checkpoints by bounded re-reading of the official available window.
  db.wecomArchiveMessages=db.wecomArchiveMessages.filter(m=>m.seq!=='101');delete db.details.wecomArchiveState.cursorProtocol;
  await service.sync(true);assert(db.wecomArchiveMessages.some(m=>m.seq==='101'));assert.equal(db.details.wecomArchiveState.cursor,'207');assert.equal(db.details.wecomArchiveState.reconcilePending,false);
  source.push(envelope(207));failOnce.add('message-207');await service.sync(true);const failed=db.wecomArchiveMessages.find(m=>m.seq==='207');assert.equal(failed.status,'failed');failed.receivedAt=new Date(Date.now()-120000).toISOString();
  await service.sync(true);assert.equal(failed.status,'ready','a transient decrypt failure recovers automatically');
  const before=db.wecomArchiveMessages.length;
  await call('config','PUT',{conversationSync:{group:false,internal:false,customer:true},dailyConversationSync:{group:false,customer:false}});
  source.push(envelope(208,'group'),envelope(209,'internal'),envelope(210,'customer'));await service.sync(true);
  assert.equal(db.wecomArchiveMessages.length,before+1);assert(db.wecomArchiveMessages.some(m=>m.seq==='210'));assert(!db.wecomArchiveMessages.some(m=>['208','209'].includes(m.seq)));
  const daily=await call('identity-daily');assert(!daily.sections.includes('groups'));assert(!daily.sections.includes('customers'));
  await call('config','PUT',{conversationSync:{group:true,internal:true},dailyConversationSync:{customer:true,group:true}});await call('sync/reconcile','POST');assert(db.wecomArchiveMessages.some(m=>m.seq==='208'));assert(db.wecomArchiveMessages.some(m=>m.seq==='209'));
  const voice=raw(211);voice.msgtype='voice';voice.voice={sdkfileid:'fixture-voice'};source.push({...envelope(211),encrypt_chat_msg:JSON.stringify(voice)});await service.sync(true);
  const mediaId=db.wecomArchiveMessages.find(m=>m.seq==='211').mediaIds[0];assert.equal(mediaCalls,0,'message sync does not download audio');
  const [first,second]=await Promise.all([call('media/'+mediaId+'?play=1'),call('media/'+mediaId+'?play=1')]);assert.equal(mediaCalls,1,'concurrent playback requests share one upstream retrieval');assert.equal(first.headers['content-type'],'audio/wav');assert(first.body.equals(second.body));
  assert.equal((await call('media/'+mediaId+'?play=1', 'GET',{}, {range:'bytes=0-43'})).status,206);
  await call('config','PUT',{mediaEnabled:{voice:false}});await assert.rejects(()=>call('media/'+mediaId+'?play=1'),{statusCode:403});assert.equal((await call('messages?conversation='+db.wecomArchiveMessages.find(m=>m.seq==='211').conversationId)).items.find(m=>m.seq==='211').mediaDisabled,true);
  const saved=await call('config');assert.equal(saved.mediaEnabled.voice,false);assert.equal(saved.conversationSync.group,true);
  const pcm=Buffer.alloc(24000*2/2);for(let i=0;i<pcm.length/2;i++)pcm.writeInt16LE(Math.round(7000*Math.sin(2*Math.PI*440*i/24000)),i*2);
  const silk=await require('silk-wasm').encode(audio.wav(pcm),0),converted=await audio.playable(Buffer.from(silk.data),'voice');assert.equal(converted.mime,'audio/wav');assert(converted.buffer.subarray(44).some(x=>x!==0),'SILK playback contains audible decoded samples');
  const amr=Buffer.concat([Buffer.from('#!AMR\n'),Buffer.from([0x3c,...Array(31).fill(0)])]);assert.equal((await audio.playable(amr)).mime,'audio/wav','AMR is converted for browser playback');
  console.log('PASS: exclusive sequence boundaries, 205-message pagination, old checkpoint recovery, automatic decrypt retry, per-kind sync/daily selection and resume, on-demand audio dedup/cache, ranges, disabled-type authorization, real SILK/AMR conversion');
 }finally{service.close();if(!path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unexpected cleanup path');fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
