const crypto=require('node:crypto');
const wecom=require('./wecom');
function normalizeWebhook(value){try {const u=new URL(value);if(u.protocol==='https:'&&u.hostname==='open.feishu.cn'&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/open-apis\/bot\/v2\/hook\/[\w-]+$/.test(u.pathname))return u.href;}catch{}return wecom.normalizeWebhook(value);}
async function send(url,message,sign){if(!url.startsWith('https://open.feishu.cn/'))return wecom.send(url,message);
  const content=message[message.msgtype];if(content.mentioned_list?.length||content.mentioned_mobile_list?.length)throw Error('飞书连接暂不支持企业微信成员账号，请选择不提醒成员');
  const payload=message.msgtype==='markdown'?{msg_type:'interactive',card:{elements:[{tag:'markdown',content:content.content}]}}:{msg_type:'text',content:{text:content.content}};
  if(sign){payload.timestamp=String(Math.floor(Date.now()/1000));payload.sign=crypto.createHmac('sha256',payload.timestamp+'\n'+sign).update('').digest('base64');}
  let r,data;
  try{r=await fetch(normalizeWebhook(url),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000),redirect:'error'});data=await r.json();}
  catch{throw Object.assign(Error('无法确认飞书是否接收，请核对群聊后处理'),{deliveryUnknown:true});}
  if(!r.ok||typeof(data.code??data.StatusCode)!=='number')throw Object.assign(Error('飞书响应异常，请核对群聊后确认结果'),{deliveryUnknown:true});
  if((data.code??data.StatusCode)!==0)throw Error('飞书拒绝消息，请检查机器人关键词、IP白名单与安全设置');
  return {message:'飞书已接受消息，请到群内确认'};
}
module.exports={normalizeWebhook,send};
// OfficeHub backend.
