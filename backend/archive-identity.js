// Official identity cache and derived conversation index. Never rewrites message bodies.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const memberPresentation=require('./archive-member-status');
const stamp = () => new Date().toISOString();
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = (message, statusCode = 400) => Object.assign(Error(message), {statusCode});
const external = value => /^w[mo]/.test(value || '');
const collections = ['wecomArchiveRelations','wecomArchiveGroups','wecomArchiveIdentityTasks','wecomArchiveNameHistory','wecomArchiveMessageIndex','wecomArchiveGroupMembers'];

function create({db, config, save, encrypt, decrypt, request, dataDir, workspace, memberAllowed, checkpoint=async()=>{}, report=async()=>{}}) {
  const rows = key => db[key] || [];
  const corp = () => config().corpId || '';
  const scoped = key => rows(key).filter(x => x.corpId === corp());
  const text = value => String(value ?? '').slice(0, 500);
  const open = value => {try { return value ? decrypt(value) : ''; } catch { return ''; }};
  const list = value => {try { return JSON.parse(open(value) || '[]'); } catch { return []; }};
  function upsert(key, identity, fields) {
    db[key] ||= [];
    let item = db[key].find(x => x.id === identity && x.corpId === corp());
    if (!item) { item = {id: identity, corpId: corp()}; db[key].push(item); }
    Object.assign(item, fields); return item;
  }
  function name(item, field, value, kind) {
    if (value === undefined || value === null) return;
    const next = text(value), previous = open(item[field]);
    if (previous && previous !== next) upsert('wecomArchiveNameHistory', crypto.randomUUID(), {identityId: item.id, kind, field, valueEncrypted: encrypt(previous), changedAt: stamp()});
    item[field] = encrypt(next);
  }
  function member(userId) { return rows('wecomArchiveMembers').find(x => x.id === userId && (!x.corpId || x.corpId === corp())); }
  function contact(externalId) { return rows('wecomArchiveContacts').find(x => x.id === externalId && (!x.corpId || x.corpId === corp())); }
  const relation = (userId, externalId) => scoped('wecomArchiveRelations').find(x => x.userId === userId && x.externalId === externalId);
  const groupMembership = (userId,roomId) => scoped('wecomArchiveGroupMembers').find(x=>x.userId===userId&&(!roomId||x.roomId===roomId));
  const isCustomer = userId => external(userId)||!!contact(userId)||scoped('wecomArchiveGroupMembers').some(x=>x.userId===userId&&Number(x.type)===2);
  function identity(userId, ownerId, roomId) {
    const customerIdentity = isCustomer(userId), item = customerIdentity ? contact(userId) : member(userId), rel = customerIdentity ? relation(ownerId, userId) : null;
    const groupMember=roomId?groupMembership(userId,roomId):null;
    const groupName=open(groupMember?.displayNameEncrypted),displayName=customerIdentity?open(rel?.remarkEncrypted)||open(item?.nameEncrypted)||open(item?.manualNameEncrypted)||groupName||'待识别客户 · '+String(userId):memberPresentation.displayName(item||{id:userId},open).displayName||groupName||'待识别员工';
    return {id:userId,kind:customerIdentity?'customer':'employee',profileState:item?.profileState||'unresolved',identityError:item?.lastError?{message:item.lastError,code:item.lastErrorCode??null,endpoint:item.lastErrorEndpoint,credentialType:item.lastErrorCredentialType,credentialSource:item.lastErrorCredentialSource}:null,name:displayName,avatar:item?.avatar||'',nickname:open(item?.nameEncrypted),remark:open(rel?.remarkEncrypted),departmentNames:item?.departmentNames||[],alias:open(item?.aliasEncrypted),nameSource:!item&&groupName?'official_group':undefined};
  }
  function originalFields(message){
    let raw;try{raw=message.rawEncrypted?JSON.parse(decrypt(message.rawEncrypted)):null;}catch{}
    if(!raw)return message;
    const milliseconds=Number(raw.msgtime),sentAt=raw.msgtime&&Number.isFinite(milliseconds)&&Math.abs(milliseconds)<8640000000000000?new Date(milliseconds).toISOString():message.sentAt;
    return {...message,from:typeof raw.from==='string'?raw.from:message.from,to:Array.isArray(raw.tolist)?raw.tolist:message.to,roomId:typeof raw.roomid==='string'?raw.roomid:message.roomId,sentAt,action:raw.action||message.action,type:raw.msgtype||message.type};
  }
  function describe(message) {
    const corpId = message.corpId || corp(), participants = [...new Set([message.from, ...(message.to || [])].filter(Boolean))].sort();
    const customers = participants.filter(isCustomer);
    const employees = participants.filter(x => !customers.includes(x));
    let kind = message.roomId ? 'group' : customers.length === 1 && employees.length === 1 ? 'customer' : customers.length === 0 && employees.length === 2 ? 'internal' : 'unresolved';
    const key = kind === 'group' ? [corpId,'group',message.roomId] : [corpId,kind,...participants];
    // Missing recipients cannot safely identify a conversation; isolate the message.
    if (kind === 'unresolved') key.push(message.msgId || message.id);
    return {id: 'conv-' + hash(key).slice(0,48), corpId, kind, roomId: message.roomId || '', participants, memberId: kind === 'customer' ? employees[0] : null, customerId: kind === 'customer' ? customers[0] : null, employeeIds: employees};
  }
  function queue(kind, targetId,force=false) {
    if(!targetId)return;
    const existing=scoped('wecomArchiveIdentityTasks').find(x=>x.kind===kind&&x.targetId===targetId&&!['done','exhausted'].includes(x.status));
    if(existing){if(force&&existing.status!=='running'){existing.status='pending';existing.nextAt=stamp();existing.attempts=0;}return;}
    const item = kind === 'employee' ? member(targetId) : kind === 'customer' ? contact(targetId) : scoped('wecomArchiveGroups').find(x => x.roomId === targetId);
    if (!force && item?.syncedAt && Date.now() - Date.parse(item.syncedAt) < 86400000) return;
    upsert('wecomArchiveIdentityTasks', hash([corp(),kind,targetId]), {kind,targetId,status:'pending',attempts:0,nextAt:stamp(),createdAt:stamp()});
  }
  function index(message, target = rows('wecomArchiveConversations')) {
    message=originalFields(message);const desc = describe(message);
    let conversation = target.find(x => x.id === desc.id);
    if (!conversation) {conversation = {...desc}; target.push(conversation);}
    else {conversation.participants=[...new Set([...(conversation.participants||[]),...desc.participants])].sort();conversation.employeeIds=[...new Set([...(conversation.employeeIds||[]),...desc.employeeIds])].sort();}
    if (!conversation.lastMessageAt || message.sentAt >= conversation.lastMessageAt) { conversation.lastMessageAt = message.sentAt; conversation.lastSummaryEncrypted = message.summaryEncrypted; }
    upsert('wecomArchiveMessageIndex', hash([desc.corpId,message.id]), {messageId:message.id,conversationId:desc.id,memberId:desc.memberId,corpId:desc.corpId,from:message.from,to:message.to,roomId:message.roomId,sentAt:message.sentAt,action:message.action,type:message.type});
    for (const participant of desc.participants) {
      const customer = isCustomer(participant);
      if (customer && !contact(participant)) upsert('wecomArchiveContacts', participant, {externalId:participant,memberIds:[],firstSeenAt:message.sentAt,source:'wecom-archive'});
      if (!customer && !member(participant)) upsert('wecomArchiveMembers', participant, {userId:participant,enabled:false,source:'archive-observed'});
      queue(customer ? 'customer' : 'employee', participant);
    }
    if (desc.customerId) {
      const customer = contact(desc.customerId); customer.memberIds = [...new Set([...(customer.memberIds || []), desc.memberId])];
      if (!customer.lastSeenAt || message.sentAt > customer.lastSeenAt) customer.lastSeenAt = message.sentAt;
    }
    if (desc.roomId) queue('group',desc.roomId);
    return desc;
  }
  // Yield between batches so the HTTP control can also pause CPU-bound history scans.
  async function* historyRows(phase,{allCorpMessages=false}={}){
    const messages=rows('wecomArchiveMessages'),total=messages.length;
    for(let i=0;i<total;i++){
      if(i%100===0){
        await new Promise(resolve=>setImmediate(resolve));
        await report({phase,processed:i,total});
      }
      const message=messages[i];
      if(!message)continue;
      if(allCorpMessages){
        if(message.corpId===corp())yield message;
      }else if(message.status==='ready'&&(!message.corpId||message.corpId===corp()))yield message;
    }
    await report({phase,processed:total,total});
  }
  async function repairHistoricalPairs(){
    const indexes=new Map(scoped('wecomArchiveMessageIndex').map(row=>[row.messageId,row]));
    const conversations=new Map(rows('wecomArchiveConversations').filter(row=>!row.corpId||row.corpId===corp()).map(row=>[row.id,row]));
    const destinations=new Map();
    let repaired=0;
    for await(const message of historyRows('historicalPairs')){
      if(message.source==='local')continue;
      const original=originalFields(message),pair=describe(original);
      if(pair.kind!=='customer')continue;
      const previous=indexes.get(message.id);
      const oldId=previous?.conversationId||message.conversationId;
      if(oldId&&oldId!==pair.id){
        const targets=destinations.get(oldId)||new Set();
        targets.add(pair.id);destinations.set(oldId,targets);
      }
      const stored=conversations.get(pair.id);
      if((previous?.conversationId||message.conversationId)===pair.id&&stored?.memberId===pair.memberId&&stored.customerId===pair.customerId&&
        (previous?.memberId||message.memberId)===pair.memberId)continue;
      if(!stored){db.wecomArchiveConversations||=[];db.wecomArchiveConversations.push(pair);conversations.set(pair.id,pair);}
      else Object.assign(stored,pair);
      const entry={corpId:corp(),messageId:message.id,conversationId:pair.id,memberId:pair.memberId,from:original.from,to:original.to,roomId:original.roomId,sentAt:original.sentAt,action:original.action,type:original.type};
      if(previous)Object.assign(previous,entry);
      else {db.wecomArchiveMessageIndex||=[];db.wecomArchiveMessageIndex.push({...entry,id:hash([corp(),message.id])});}
      repaired++;
    }
    for(const [oldId,targets] of destinations){
      if(targets.size!==1)continue;
      const old=conversations.get(oldId),next=conversations.get([...targets][0]);
      for(const field of ['noteEncrypted','flag','favorite','groupId'])if(old?.[field]!==undefined&&next[field]===undefined)next[field]=old[field];
    }
    if(repaired)db.wecomArchiveMessageIndex=[...rows('wecomArchiveMessageIndex')];
    return {repaired};
  }
  function project(message) {
    if (message.source === 'local') return message;
    const entry = scoped('wecomArchiveMessageIndex').find(x => x.messageId === message.id);
    if(!entry)return message;const result={...message,conversationId:entry.conversationId,memberId:entry.memberId};for(const field of ['from','to','roomId','sentAt','action','type'])if(entry[field]!==undefined)result[field]=entry[field];return result;
  }
  function projectAll(messages){const indexes=new Map(scoped('wecomArchiveMessageIndex').map(x=>[x.messageId,x]));return messages.map(message=>{const entry=indexes.get(message.id);if(!entry)return message;const result={...message,conversationId:entry.conversationId,memberId:entry.memberId};for(const field of ['from','to','roomId','sentAt','action','type'])if(entry[field]!==undefined)result[field]=entry[field];return result;});}
  function departmentSnapshot(){const value=db.details?.wecomArchiveDepartments;return value?.corpId===corp()?value.items||[]:[];}
  async function syncDepartments(){
    const result=await request('department/list',{},'appSecretEncrypted'),items=result.department;if(!Array.isArray(items))throw fail('department/list 返回的部门格式无效，保留已有部门映射',502);
    db.details||={};db.details.wecomArchiveDepartments={corpId:corp(),items:items.map(x=>({id:String(x.id),name:String(x.name||''),parentId:String(x.parentid??'')})),syncedAt:stamp()};
    const names=new Map(items.map(x=>[String(x.id),x.name]));let enriched=0;for(const item of scoped('wecomArchiveMembers')){item.departmentNames=(item.departmentIds||[]).map(id=>names.get(String(id))||'部门 '+id);enriched++;}
    await report({phase:'departments',total:items.length,processed:items.length,enriched:items.length,failed:0});await save();return {count:items.length,enriched,failed:0,items:departmentSnapshot(),syncedAt:db.details.wecomArchiveDepartments.syncedAt};
  }
  function resolvedTask(kind,targetId){for(const task of scoped('wecomArchiveIdentityTasks').filter(x=>x.kind===kind&&x.targetId===targetId)){task.status='done';task.error=null;task.finishedAt=stamp();}}
  function applyEmployee(profile,userId,departments){
    departments=departments?.length?departments:departmentSnapshot();
    const item=member(userId)||upsert('wecomArchiveMembers',userId,{userId,enabled:false});
    const oldNames=new Map((item.departmentIds||[]).map((id,i)=>[String(id),item.departmentNames?.[i]]));
    item.corpId=corp();item.profileCheckedAt=stamp();
    name(item,'nameEncrypted',profile.name?.trim()?profile.name:undefined,'employee');name(item,'aliasEncrypted',profile.alias?.trim()?profile.alias:undefined,'employee');name(item,'externalNameEncrypted',profile.external_profile?.external_name||profile.external_name,'employee');
    const hasName=[profile.name,profile.alias,profile.external_profile?.external_name,profile.external_name].some(value=>typeof value==='string'&&value.trim()&&value.toLowerCase()!==String(userId).toLowerCase());Object.assign(item,{avatar:profile.avatar||profile.thumb_avatar||item.avatar||'',departmentIds:Array.isArray(profile.department)?profile.department.map(String):item.departmentIds||[],status:profile.status??item.status,profileState:hasName?'resolved':'missing_name',lastError:hasName?null:'/cgi-bin/user/get 成功，但未返回姓名或别名；请核对自建应用可见范围和姓名字段权限',lastErrorCode:hasName?null:'missing_name',lastErrorEndpoint:hasName?null:'/cgi-bin/user/get'});
    if(hasName){item.syncedAt=stamp();resolvedTask('employee',userId);}item.departmentNames=item.departmentIds.map(id=>departments.find(d=>String(d.id)===id)?.name||oldNames.get(id)||'部门 '+id);return item;
  }
  async function employee(userId,departments,snapshot){
    try{
      const profile=await request('user/get',{userid:userId},'appSecretEncrypted');
      if(profile.userid!==userId)throw fail('user/get 返回的 userid 与请求不匹配，已保留原身份',502);
      const item=applyEmployee({...snapshot,...profile},userId,departments);
      item.identitySource='wecom:user/get';
      if(item.profileState==='resolved')for(const field of ['lastErrorCredentialType','lastErrorCredentialSource','lastErrorLocation'])delete item[field];
      return item;
    }
    catch(error){if(error.category==='configuration_changed')throw error;const item=member(userId)||upsert('wecomArchiveMembers',userId,{userId,enabled:false});Object.assign(item,{corpId:corp(),profileCheckedAt:stamp(),profileState:item.syncedAt&&item.profileState==='resolved'?'resolved':'failed',lastError:String(error.message).slice(0,800),lastErrorCode:error.errcode??error.statusCode??null,lastErrorEndpoint:error.endpoint||'/cgi-bin/user/get',lastErrorCredentialType:error.credentialType,lastErrorCredentialSource:error.credentialSource,lastErrorLocation:error.location||'企业微信管理后台 → 应用管理 → 自建应用 → 可见范围 / API权限 / 企业可信IP'});throw error;}
  }
  async function discoverEmployees(){
    const ids=new Set();
    for await(const message of historyRows('discoverEmployees')){const original=originalFields(message);for(const id of [original.from,...(original.to||[])])if(id&&!isCustomer(id))ids.add(id);}
    for(const item of scoped('wecomArchiveGroups')){if(item.ownerId&&!external(item.ownerId))ids.add(item.ownerId);}
    for(const item of scoped('wecomArchiveGroupMembers'))if(item.userId&&!external(item.userId)&&!contact(item.userId)&&item.type!==2)ids.add(item.userId);
    let discovered=0;for(const userId of ids)if(!member(userId)){upsert('wecomArchiveMembers',userId,{userId,enabled:false,source:'archive-observed',observedAt:stamp()});discovered++;}
    return discovered;
  }
  async function directory(options={}){
    const discovered=await discoverEmployees();let departments=[],errors=[],warnings=[],enriched=0,failed=0,missingName=0;
    const targets=rows('wecomArchiveMembers').filter(x=>(!x.corpId||x.corpId===corp())&&(!options.memberScope||options.memberScope==='all'||memberPresentation.describe(x,config(),db.details?.wecomArchiveState||{},open).authorizationStatus===options.memberScope)).sort((a,b)=>Number(b.enabled)-Number(a.enabled));
    if(!targets.length){await save();return {discovered,targetCount:0,enriched:0,failed:0,missingName:0,warnings:['所选范围没有员工；可先同步官方存档授权名单'],errors:[]};}
    if(options.useSavedDepartments)departments=departmentSnapshot();
    else try{departments=(await syncDepartments()).items;}catch(error){errors.push(String(error.message).slice(0,800));}
    // A directory snapshot can supply names for member IDs whose individual profile response omits fields.
    const profiles=new Map();if(departments.length&&targets.length){try{const snapshot=await request('user/list',{department_id:1,fetch_child:1},'appSecretEncrypted');for(const profile of snapshot.userlist||[])if(profile.userid)profiles.set(profile.userid,profile);}catch(error){warnings.push(String(error.message).slice(0,800));}}
    await report({phase:'directory',total:targets.length,processed:0,enriched:0,failed:0});
    for(const target of targets){
      try{const item=await employee(target.id,departments,profiles.get(target.id));if(item.profileState==='resolved')enriched++;else{missingName++;failed++;errors.push(item.lastError);}}
      catch(error){failed++;errors.push(String(error.message).slice(0,800));}
      await report({phase:'directory',total:targets.length,processed:enriched+failed,enriched,failed});
    }
    await save();return {discovered,targetCount:targets.length,enriched,failed,missingName,warnings:[...new Set(warnings)],errors:[...new Set(errors)]};
  }
  function customerProfile(detail,partial=false) {
    const profile = detail.external_contact;
    if (!profile?.external_userid) throw fail('externalcontact/get 缺少 external_userid',502);
    const item = contact(profile.external_userid) || upsert('wecomArchiveContacts',profile.external_userid,{externalId:profile.external_userid,memberIds:[]}); item.corpId = corp();
    name(item,'nameEncrypted',profile.name?.trim()?profile.name:undefined,'customer');
    const hasName=typeof profile.name==='string'&&!!profile.name.trim();
    Object.assign(item,{avatar:profile.avatar || item.avatar || '',customerType:profile.type,status:'active',profileCheckedAt:stamp(),profileState:hasName?'resolved':'missing_name',syncedAt:hasName?stamp():item.syncedAt,lastError:hasName?null:'官方客户接口未返回昵称，保留原始ID和历史备注'});
    if(hasName)for(const field of ['lastErrorCode','lastErrorEndpoint','lastErrorCredentialType','lastErrorCredentialSource'])item[field]=null;
    for(const previous of scoped('wecomArchiveRelations').filter(r=>r.externalId===item.id))if(!partial&&Array.isArray(detail.follow_user)&&!detail.follow_user.some(f=>f.userid===previous.userId))previous.status='deleted';
    for (const follow of detail.follow_user || []) {
      const rel = upsert('wecomArchiveRelations',hash([corp(),follow.userid,item.id]),{userId:follow.userid,externalId:item.id,createdAt:follow.createtime ? new Date(follow.createtime*1000).toISOString() : null,tagsEncrypted:encrypt(JSON.stringify((follow.tags || (follow.tag_id||[]).map(tag_id=>({tag_id}))).map(t => t.tag_name || t.tag_id).filter(Boolean))),status:'active',syncedAt:stamp()});
      name(rel,'remarkEncrypted',follow.remark,'relation'); item.memberIds = [...new Set([...(item.memberIds || []),follow.userid])];
    }
    if(item.profileState==='resolved')resolvedTask('customer',item.id);return item;
  }
  async function customer(externalId) {
    try {
      const seen=new Set(),followers=new Map();
      let cursor='',first;
      do {
        const page=await request('externalcontact/get',{external_userid:externalId,...(cursor?{cursor}:{})},'customerSecretEncrypted');
        if(page.external_contact?.external_userid!==externalId)throw fail('客户接口返回的 external_userid 与请求不匹配',502);
        first||=page;
        for(const follow of page.follow_user||[])if(follow.userid)followers.set(follow.userid,follow);
        cursor=page.next_cursor||'';
        if(cursor&&seen.has(cursor))throw fail('客户跟进关系分页游标重复，已保留原关系',502);
        seen.add(cursor);
      }while(cursor);
      return customerProfile({...first,...(Array.isArray(first.follow_user)||followers.size?{follow_user:[...followers.values()]}:{})});
    }
    catch(e) { if(e.category==='configuration_changed')throw e;const item=contact(externalId)||upsert('wecomArchiveContacts',externalId,{externalId,memberIds:[],source:'wecom-archive'});item.lastError=text(e.message);item.lastErrorCode=e.errcode??e.statusCode;item.lastErrorEndpoint=e.endpoint;item.lastErrorCredentialType=e.credentialType;item.lastErrorCredentialSource=e.credentialSource;item.profileState='failed';item.profileCheckedAt=stamp();if([84061,40096].includes(e.errcode))item.status='unavailable';throw e; }
  }
  async function customers() {
    if(!config().customerSecretEncrypted&&!config().appSecretEncrypted&&!config().selfAppSecretEncrypted&&!config().memberSecretEncrypted)throw fail('请先配置已授权客户联系的自建应用 Secret',409);
    for await(const message of historyRows('discoverCustomers',{allCorpMessages:true})){const raw=originalFields(message);for(const who of [raw.from,...(raw.to||[])])if(external(who)&&!contact(who))upsert('wecomArchiveContacts',who,{externalId:who,memberIds:[...new Set([raw.from,...(raw.to||[])].filter(id=>id&&!external(id)))],status:'unresolved',profileState:'unresolved'});}
    await report({phase:'customerList',processed:0,total:0});
    const ids = new Set(rows('wecomArchiveContacts').filter(x=>!x.corpId||x.corpId===corp()).map(x=>x.id)), errors = [];let follow={follow_user:[]};try{follow=await request('externalcontact/get_follow_user_list',{},'customerSecretEncrypted');}catch(e){errors.push(text(e.message));}
    for (const userId of follow.follow_user || []) {
      try {
        try{const result=await request('externalcontact/list',{userid:userId},'customerSecretEncrypted');for(const externalId of result.external_userid||[])ids.add(externalId);}catch(error){errors.push(text(error.message));}
        let cursor='', seen=new Set();
        do {
          const page = await request('externalcontact/batch/get_by_user',{userid_list:[userId],cursor,limit:100},'customerSecretEncrypted',true);
          for (const entry of page.external_contact_list || []) {
            if(entry.external_contact?.external_userid) {
              ids.add(entry.external_contact.external_userid);
              const f=entry.follow_info; customerProfile({external_contact:entry.external_contact,follow_user:f?[{...f,userid:f.userid||userId}]:[]},true);
            }
          }
          cursor=page.next_cursor||'';if(cursor&&seen.has(cursor))throw fail('客户分页游标重复',502);seen.add(cursor);
        } while(cursor);
      } catch(e) { errors.push(text(e.message)); }
    }
    let enriched=0,failed=0;
    for (const externalId of ids) { try { const item=await customer(externalId);if(item.profileState!=='resolved')throw fail(item.lastError,409);enriched++; } catch(e) { failed++;errors.push(text(e.message)); }await report({phase:'customers',total:ids.size,processed:enriched+failed,enriched,failed}); }
    await save();return {count:ids.size,enriched,failed,errors:[...new Set(errors)]};
  }
  async function group(roomId) {
    let profile;
    try { profile=(await request('externalcontact/groupchat/get',{chat_id:roomId,need_name:1},'customerSecretEncrypted',true)).group_chat; }
    catch { profile=await request('msgaudit/groupchat/get',{roomid:roomId},'secretEncrypted',true); }
    if(!profile)throw fail('群资料接口未返回资料',502);
    const item=upsert('wecomArchiveGroups',hash([corp(),roomId]),{roomId,ownerId:profile.owner || profile.creator || '',members:(profile.member_list || profile.members || []).map(m=>({userId:m.userid||m.memberid,type:m.type,joinTime:m.join_time})),syncedAt:stamp()});
    name(item,'nameEncrypted',profile.name || profile.roomname,'group');
    const members=profile.member_list||profile.members||[];
    for(const previous of scoped('wecomArchiveGroupMembers').filter(x=>x.roomId===roomId))if(!members.some(m=>(m.userid||m.memberid)===previous.userId)){previous.status='left';previous.leftAt=stamp();}
    for(const entry of members){const userId=entry.userid||entry.memberid;if(!userId)continue;const membership=upsert('wecomArchiveGroupMembers',hash([corp(),roomId,userId]),{roomId,userId,type:entry.type,joinedAt:entry.join_time?new Date(entry.join_time*1000).toISOString():null,status:'active',syncedAt:stamp()});name(membership,'displayNameEncrypted',entry.name||entry.group_nickname,'group-member');if(isCustomer(userId)){if(!contact(userId))upsert('wecomArchiveContacts',userId,{externalId:userId,memberIds:[],source:'wecom-group',profileState:'unresolved'});queue('customer',userId);}else if(Number(entry.type)===1){if(!member(userId))upsert('wecomArchiveMembers',userId,{userId,enabled:false,source:'group-observed'});queue('employee',userId);}}
    return item;
  }
  async function groups() {
    const roomIds=new Set(scoped('wecomArchiveConversations').map(x=>x.roomId).filter(Boolean));
    for await(const message of historyRows('discoverGroups',{allCorpMessages:true})){const room=originalFields(message).roomId;if(room)roomIds.add(room);}
    const errors=[];let enriched=0;
    await report({phase:'groupList',processed:0,total:0});
    // Customer-group enumeration is permission dependent; known archive groups still get resolved.
    try {
      let cursor='',seen=new Set();do {const page=await request('externalcontact/groupchat/list',{cursor,limit:100,status_filter:0},'customerSecretEncrypted',true);for(const entry of page.group_chat_list || [])roomIds.add(entry.chat_id);cursor=page.next_cursor||'';if(cursor&&seen.has(cursor))throw fail('群分页游标重复',502);seen.add(cursor);}while(cursor);
    } catch(e) { errors.push(text(e.message)); }
    let processed=0;
    for(const roomId of roomIds){
      try{await group(roomId);enriched++;}catch(e){errors.push(text(e.message));}
      await report({phase:'groups',total:roomIds.size,processed:++processed,enriched,failed:processed-enriched});
    }
    await save();return {count:roomIds.size,enriched,failed:roomIds.size-enriched,errors:[...new Set(errors)]};
  }
  async function scan({force=false}={}) {if(force)for(const task of scoped('wecomArchiveIdentityTasks')){const item=task.kind==='employee'?member(task.targetId):task.kind==='customer'?contact(task.targetId):null;if(task.status!=='done'||!item?.syncedAt){task.status='pending';task.attempts=0;task.nextAt=stamp();}} for await(const message of historyRows('discoverRepair')){const d=describe(originalFields(message));for(const who of d.participants)queue(isCustomer(who)?'customer':'employee',who);if(d.roomId)queue('group',d.roomId);} }
  async function processQueue() {
    let count=0;
    for(const task of scoped('wecomArchiveIdentityTasks').filter(x=>x.status!=='done'&&x.status!=='exhausted'&&Date.parse(x.nextAt)<=Date.now()&&(x.kind==='group'?config().conversationSync?.group!==false&&config().dailyConversationSync?.group!==false:x.kind==='customer'?config().conversationSync?.customer!==false&&config().dailyConversationSync?.customer!==false:true)).slice(0,10)){
      await checkpoint();
      try{task.lastAttemptAt=stamp();task.attempts++;if(task.kind==='employee'){const result=await employee(task.targetId);if(result.profileState!=='resolved')throw fail(result.lastError||'通讯录未返回姓名，身份仍未识别',409);}else if(task.kind==='customer'){const result=await customer(task.targetId);if(result.profileState!=='resolved')throw fail(result.lastError||'客户接口未返回昵称，身份仍未识别',409);}else await group(task.targetId);task.status='done';task.finishedAt=stamp();task.error=null;}
      catch(e){task.error=text(e.message);task.status=task.attempts>=5?'exhausted':'retry';task.nextAt=new Date(Date.now()+Math.min(86400000,60000*2**task.attempts)).toISOString();}count++;
    }
    if(count)await save();return count;
  }
  async function repairMissing(){
    await scan({force:true});const eligible=scoped('wecomArchiveIdentityTasks').filter(x=>!['done','exhausted'].includes(x.status)&&Date.parse(x.nextAt)<=Date.now()),total=eligible.length;let processed=0;
    await report({phase:'repair',total,processed:0,enriched:0,failed:0});
    while(processed<total){const count=await processQueue();if(!count)break;processed+=count;await report({phase:'repair',total,processed,enriched:eligible.filter(x=>x.status==='done').length,failed:eligible.filter(x=>x.status==='retry'||x.status==='exhausted').length});}
    return {count:total,enriched:eligible.filter(x=>x.status==='done').length,failed:eligible.filter(x=>x.status!=='done').length,errors:[...new Set(eligible.map(x=>x.error).filter(Boolean))]};
  }
  const indexKeys=['wecomArchiveConversations','wecomArchiveMessageIndex'];
  const archiveMessages=()=>rows('wecomArchiveMessages').filter(x=>x.status==='ready'&&(!x.corpId||x.corpId===corp()));
  const messageFingerprint=()=>hash(archiveMessages().map(x=>[x.id,hash(JSON.stringify(x))]).sort((a,b)=>a[0].localeCompare(b[0])));
  const backupRoot=()=>path.join(dataDir,'archive-index-backups',hash(workspace()).slice(0,24));
  function writeBackup(data,reason){
    fs.mkdirSync(backupRoot(),{recursive:true,mode:0o700});const backup=crypto.randomUUID()+'.enc';
    const snapshot={format:2,corpId:corp(),workspace:workspace(),createdAt:stamp(),reason,messageFingerprint:messageFingerprint(),data};
    fs.writeFileSync(path.join(backupRoot(),backup),encrypt(JSON.stringify(snapshot)),{mode:0o600,flag:'wx'});return backup;
  }
  function readBackup(backup){
    if(!/^[0-9a-f-]{36}\.enc$/.test(backup||''))throw fail('索引备份编号无效');
    let snapshot;try{snapshot=JSON.parse(decrypt(fs.readFileSync(path.join(backupRoot(),backup),'utf8')));}catch{throw fail('索引备份不存在或无法解密',404);}
    if(snapshot.format!==2||snapshot.corpId!==corp()||snapshot.workspace!==workspace()||!indexKeys.every(key=>Array.isArray(snapshot.data?.[key])))throw fail('备份不支持安全恢复或不属于当前企业和工作空间',409);
    return snapshot;
  }
  function backups(){
    if(!fs.existsSync(backupRoot()))return [];
    return fs.readdirSync(backupRoot()).filter(file=>file.endsWith('.enc')).flatMap(backup=>{try{const s=readBackup(backup);return [{backup,createdAt:s.createdAt,reason:s.reason,conversations:s.data.wecomArchiveConversations.filter(x=>!x.corpId||x.corpId===corp()).length}];}catch{return [];}}).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  }
  function restorePreview(backup){
    const snapshot=readBackup(backup);if(snapshot.messageFingerprint!==messageFingerprint())throw fail('原始消息已新增或发生变化，不能恢复旧索引；请重新预览并重建索引',409);
    return {backup,createdAt:snapshot.createdAt,conversations:snapshot.data.wecomArchiveConversations.filter(x=>!x.corpId||x.corpId===corp()).length,fingerprint:hash([backup,snapshot,preview().fingerprint])};
  }
  async function restore(backup,expected,actorId='system'){
    const plan=restorePreview(backup);if(expected!==plan.fingerprint)throw fail('索引或会话备注已变化，请重新预览恢复',409);
    const snapshot=readBackup(backup),keys=[...indexKeys,'wecomArchiveAuditLogs'],before=Object.fromEntries(keys.map(key=>[key,structuredClone(rows(key))]));
    const undoBackup=writeBackup(Object.fromEntries(indexKeys.map(key=>[key,before[key]])),'before-restore');
    try{for(const key of indexKeys)db[key]=[...rows(key).filter(x=>x.corpId&&x.corpId!==corp()),...structuredClone(snapshot.data[key].filter(x=>!x.corpId||x.corpId===corp()))];upsert('wecomArchiveAuditLogs',crypto.randomUUID(),{userId:actorId,action:'index.restore',target:backup,undoBackup,at:stamp()});await save();return {...plan,undoBackup};}
    catch(error){for(const key of keys)db[key]=before[key];throw error;}
  }
  function preview() {
    const messages=rows('wecomArchiveMessages').filter(x=>x.status==='ready'&&(!x.corpId||x.corpId===corp())), ids=new Set(messages.map(x=>describe(originalFields(x)).id));
    const fingerprint=hash([corp(),messageFingerprint(),messages.map(x=>describe(originalFields(x)).id),...indexKeys.map(key=>rows(key).filter(x=>!x.corpId||x.corpId===corp()))]);
    return {messages:messages.length,conversations:ids.size,unresolved:messages.filter(x=>describe(originalFields(x)).kind==='unresolved').length,fingerprint};
  }
  async function rebuild(expected,actorId='system') {
    const plan=preview();if(expected!==plan.fingerprint)throw fail('数据已变化，请重新预览',409);
    const keys=['wecomArchiveConversations',...collections,'wecomArchiveMembers','wecomArchiveContacts','wecomArchiveAuditLogs'];const before=Object.fromEntries(keys.map(k=>[k,structuredClone(rows(k))]));
    const backup=writeBackup(before,'before-rebuild');
    try {
      const destinations=new Map();for(const message of rows('wecomArchiveMessages').filter(x=>x.status==='ready'&&(!x.corpId||x.corpId===corp()))){const set=destinations.get(message.conversationId)||new Set();set.add(describe(originalFields(message)).id);destinations.set(message.conversationId,set);}
      const next=rows('wecomArchiveConversations').filter(x=>x.corpId&&x.corpId!==corp());
      db.wecomArchiveMessageIndex=rows('wecomArchiveMessageIndex').filter(x=>x.corpId!==corp());
      for(const message of rows('wecomArchiveMessages').filter(x=>x.status==='ready'&&(!x.corpId||x.corpId===corp()))) {
        const d=index(message,next),old=before.wecomArchiveConversations.find(x=>x.id===d.id)||(destinations.get(message.conversationId)?.size===1?before.wecomArchiveConversations.find(x=>x.id===message.conversationId):null);
        const dest=next.find(x=>x.id===d.id);if(old)for(const field of ['noteEncrypted','flag','favorite','groupId'])if(old[field]!==undefined&&dest[field]===undefined)dest[field]=old[field];
      }
      db.wecomArchiveConversations=next;upsert('wecomArchiveAuditLogs',crypto.randomUUID(),{userId:actorId,action:'index.rebuild',target:backup,at:stamp()});await save();return {...plan,backup};
    } catch(e) {for(const key of keys)db[key]=before[key];throw e;}
  }
  async function manual(kind,targetId,displayName,actorId='system') {
    if(!targetId||!String(displayName||'').trim())throw fail('请填写原始 ID 和显示姓名');
    const item=kind==='employee'?member(targetId):contact(targetId);if(!item)throw fail('身份不存在',404);
    name(item,'manualNameEncrypted',displayName,kind);item.corpId=corp();item.manualAt=stamp();upsert('wecomArchiveAuditLogs',crypto.randomUUID(),{userId:actorId,action:'identity.mapping',target:kind+':'+targetId,at:stamp()});await save();
  }
  function customerView(externalId,account,ownerId) {
    const item=contact(externalId);if(!item)return null;
    const relations=scoped('wecomArchiveRelations').filter(x=>x.externalId===externalId&&memberAllowed(account,x.userId));
    return {...identity(externalId,ownerId),externalId,customerType:item.customerType,lastSeenAt:item.lastSeenAt,status:item.status || 'known',linkedCustomerId:item.linkedCustomerId || '',relations:relations.map(x=>({userId:x.userId,employee:identity(x.userId).name,remark:open(x.remarkEncrypted),createdAt:x.createdAt,tags:list(x.tagsEncrypted),status:x.status})),syncedAt:item.syncedAt};
  }
  async function migrate(){if(!corp())return;db.details||={};if(db.details.wecomArchiveIdentityVersion===1)return;config().archiveVersion='all';for(const key of ['wecomArchiveMembers','wecomArchiveContacts','wecomArchiveConversations',...collections])for(const item of rows(key))if(!item.corpId)item.corpId=corp();db.details.wecomArchiveIdentityVersion=1;await save();}
  return {migrate,employee,customer,repairHistoricalPairs,discoverEmployees,originalFields,identity,isCustomer,describe,index,project,projectAll,queue,scan,processQueue,repairMissing,applyEmployee,departments:syncDepartments,directory,customers,groups,preview,rebuild,backups,restorePreview,restore,manual,customerView,relation,open,list,member,contact,scoped,upsert,collections};
}
module.exports={create,external,collections};
