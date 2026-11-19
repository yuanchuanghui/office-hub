const crypto = require('node:crypto');
const windows = new Map();

function normalizeWebhook(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw Error('请输入完整的企业微信机器人 Webhook 地址'); }
  if (url.protocol !== 'https:' || url.hostname !== 'qyapi.weixin.qq.com' || url.port || url.username || url.password || url.pathname !== '/cgi-bin/webhook/send' || !url.searchParams.get('key') || url.hash) throw Error('仅支持 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…');
  return `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${encodeURIComponent(url.searchParams.get('key'))}`;
}
function buildMessage(format, content, mentions={}) {
  if (!['text', 'markdown'].includes(format)) throw Error('仅支持文本和 Markdown 消息');
  if (!String(content).trim()) throw Error('消息内容不能为空');
  const limit = format === 'text' ? 2048 : 4096;
  if (Buffer.byteLength(content, 'utf8') > limit) throw Error(`消息过长：${format} 最多 ${limit} 字节（中文通常每字 3 字节）`);
  const {mentionMode,mentionTargets}=require('../shared/message').options(mentions);
  if(format!=='text'&&mentionMode!=='none')throw Error('本应用的 @成员提醒需使用文本格式，请切换到文本');
  const body={content};
  if(mentionMode==='all')body.mentioned_list=['@all'];
  if(mentionMode==='userid')body.mentioned_list=mentionTargets;
  if(mentionMode==='mobile')body.mentioned_mobile_list=mentionTargets;
  return { msgtype: format, [format]: body };
}
async function send(webhook, message, transport = fetch) {
  const url = normalizeWebhook(webhook);
  buildMessage(message.msgtype, message[message.msgtype]?.content || '');
  const identity = crypto.createHash('sha256').update(url).digest('hex');
  const recent = (windows.get(identity) || []).filter(t => Date.now() - t < 60000);
  if (recent.length >= 20) throw Error('该机器人一分钟内已发起 20 次发送，请稍后再试');
  recent.push(Date.now()); windows.set(identity, recent);
  let response;
  try { response = await transport(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify(message), signal: AbortSignal.timeout(12000) }); }
  catch { throw Object.assign(Error('无法确认企业微信是否接收：网络连接失败或请求超时。请先查看群聊，避免重复发送'),{deliveryUnknown:true}); }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(Error(`企业微信 HTTP ${response.status}，请核对群聊后确认结果`),{deliveryUnknown:true});
  if (!data || typeof data.errcode !== 'number') throw Object.assign(Error('企业微信响应格式异常，未能确认发送结果'),{deliveryUnknown:true});
  if (data.errcode !== 0) {
    const raw = String(data.errmsg || '').replace(/key=[^\s&]+/gi, 'key=••••').slice(0,180);
    throw Error(`企业微信拒绝请求（${data.errcode}）：${raw}。请检查机器人是否已删除或停用、地址是否正确`);
  }
  return { errcode: 0, message: '企业微信接口已接受消息，请到目标群确认显示' };
}
module.exports = { normalizeWebhook, buildMessage, send };
// OfficeHub backend.
