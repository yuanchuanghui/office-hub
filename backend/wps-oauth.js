const crypto = require('node:crypto');

const AUTH_URL = 'https://openapi.wps.cn/oauth2/auth';
const TOKEN_URL = 'https://openapi.wps.cn/oauth2/token';
const DEFAULT_SCOPES = ['kso.dbsheet.read'];
const STATE_TTL = 10 * 60 * 1000;

const fail = (message, statusCode = 400) => Object.assign(Error(message), { statusCode });
const clean = (value, max = 500) => String(value ?? '').trim().slice(0, max);

function forwardedOrigin(req) {
  const proto = clean(req.headers['x-forwarded-proto'] || (req.socket?.encrypted ? 'https' : 'http'), 20).split(',')[0].trim();
  const host = clean(req.headers['x-forwarded-host'] || req.headers.host, 240).split(',')[0].trim();
  if (!host || !/^(https?)$/i.test(proto)) return null;
  return `${proto}://${host}`;
}

function redirectUri(req) {
  return clean(process.env.OFFICEHUB_WPS_REDIRECT_URI || `${forwardedOrigin(req) || 'http://localhost:5173'}/api/wps/oauth/callback`, 500);
}

function frontendOrigin(req) {
  return clean(process.env.OFFICEHUB_FRONTEND_URL || forwardedOrigin(req) || 'http://localhost:5173', 500).replace(/\/$/u, '');
}

function scopes(auth) {
  if(Array.isArray(auth?.requestedScopes)&&auth.requestedScopes.length)return auth.requestedScopes;
  const configured = String(process.env.OFFICEHUB_WPS_SCOPES || '').split(',').map(s => s.trim()).filter(Boolean);
  return [...new Set(configured.length ? configured : DEFAULT_SCOPES)].slice(0, 20);
}

function findAuth(db, accountId) {
  return (db.wpsAuthorizations || []).find(item => item.accountId === accountId) || null;
}

function errorText(data, fallback) {
  const detail=clean(data?.debug?.desc||data?.error_description||data?.message||data?.msg||data?.error||fallback,300);
  const kind=String(data?.error||data?.msg||'');
  if(kind==='invalid_scope')return '申请的权限未获 WPS 应用批准，请在授权管理中只勾选已开通的权限，并确认应用版本已审核发布。'+detail;
  if(kind==='invalid_request'&&/redirect_uri/i.test(detail))return '回调地址不匹配，请复制授权管理中的完整回调地址到 WPS 开发者后台「安全设置 → 用户授权回调配置」。';
  if(kind==='invalid_grant')return 'WPS 授权已失效或授权码已使用，请重新开始授权';
  return detail;
}

async function parseResponse(response) {
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { throw fail(`WPS OAuth 返回了非 JSON 响应（HTTP ${response.status}）`, 502); }
  if (!response.ok) throw fail(errorText(data, `WPS OAuth 请求失败（HTTP ${response.status}）`), 502);
  if (data.code!==undefined&&String(data.code)!=='0')throw fail(errorText(data, 'WPS OAuth 请求失败')+'：请检查应用配置、权限和授权状态',502);
  if (data.data?.access_token)return data.data;
  if (data.error || data.error_code) throw fail(errorText(data, 'WPS OAuth 请求失败'), 502);
  return data;
}

async function tokenRequest(params) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  return parseResponse(response);
}

function upsertAuth(db, accountId) {
  db.wpsAuthorizations ||= [];
  let auth = findAuth(db, accountId);
  if (!auth) {
    auth = { id: crypto.randomUUID(), accountId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    db.wpsAuthorizations.unshift(auth);
  }
  return auth;
}

function safe(auth, req) {
  const requested=scopes(auth),granted=String(auth?.scope||'').split(/[ ,]+/).filter(Boolean),missing=auth?.scope?requested.filter(scope=>!granted.includes(scope)&&!(scope.endsWith('.read')&&granted.includes(scope.replace(/\.read$/,'\.readwrite')))):[];
  const connected=Boolean(auth?.encryptedRefreshToken||(auth?.encryptedAccessToken&&Date.parse(auth.expiresAt||0)>Date.now()));
  return {
    status:auth?.lastError?'error':connected?(missing.length?'permissions_changed':'connected'):auth?.encryptedAccessToken?'expired':auth?.appId?'configured':'unconfigured',
    grantedScopes:granted,missingScopes:missing,
    configured: Boolean(auth?.appId && auth?.encryptedAppKey),
    connected,
    signatureEnabled:Boolean(auth?.signatureEnabled),
    appId: auth?.appId || '',
    accountId: auth?.accountId || null,
    wpsUserId: auth?.wpsUserId || null,
    wpsUserName: auth?.wpsUserName || null,
    scope: auth?.scope || '',
    expiresAt: auth?.expiresAt || null,
    lastError: auth?.lastError || null,
    redirectUri: redirectUri(req),
    scopes: requested,
  };
}

function cleanupStates(db) {
  const now = Date.now();
  db.wpsOAuthStates = (db.wpsOAuthStates || []).filter(item => Date.parse(item.expiresAt || 0) > now);
}

function saveToken(auth, token, cryptoApi) {
  if (!token?.access_token) throw fail('WPS 没有返回 access_token，请检查应用权限和授权结果', 502);
  const now = Date.now();
  auth.encryptedAccessToken = cryptoApi.encrypt(String(token.access_token));
  if (token.refresh_token) auth.encryptedRefreshToken = cryptoApi.encrypt(String(token.refresh_token));
  auth.expiresAt = new Date(now + Math.max(60, Number(token.expires_in || 7200) - 60) * 1000).toISOString();
  auth.scope = clean(token.scope || auth.scope || scopes(auth).join(','), 1000);
  auth.wpsUserId = clean(token.user_id || token.userid || token.open_id || auth.wpsUserId, 160) || null;
  auth.wpsUserName = clean(token.user_name || token.username || auth.wpsUserName, 160) || null;
  auth.lastError = null;
  auth.updatedAt = new Date().toISOString();
}

function requireActor(actor) {
  if (!actor) throw fail('请先登录', 401);
  return actor;
}

function requireAdmin(actor) {
  if (!['superadmin', 'admin'].includes(actor?.role)) throw fail('只有管理员可以配置 WPS 应用', 403);
}

const refreshing=new Map();
async function validToken(db,accountId,save,cryptoApi){
 if(refreshing.has(accountId))return refreshing.get(accountId);
 const pending=validTokenInternal(db,accountId,save,cryptoApi);refreshing.set(accountId,pending);try{return await pending;}finally{if(refreshing.get(accountId)===pending)refreshing.delete(accountId);}
}
async function validTokenInternal(db, accountId, save, cryptoApi) {
  const auth = findAuth(db, accountId);
  if (!auth?.appId || !auth.encryptedAppKey) throw fail('当前账号还没有配置 WPS AppID 和 AppKey', 400);
  const now = Date.now();
  if (auth.encryptedAccessToken && Date.parse(auth.expiresAt || 0) > now + 30_000) {
    return { accessToken: cryptoApi.decrypt(auth.encryptedAccessToken), appId: auth.appId, appKey: cryptoApi.decrypt(auth.encryptedAppKey), authMode: 'oauth', oauthAccountId: accountId,signatureEnabled:Boolean(auth.signatureEnabled) };
  }
  if (!auth.encryptedRefreshToken) throw fail('WPS 授权已过期，请重新点击“授权个人 WPS”', 401);
  try {
    const refreshToken=auth.encryptedRefreshToken;
    const token = await tokenRequest({ grant_type: 'refresh_token', client_id: auth.appId, client_secret: cryptoApi.decrypt(auth.encryptedAppKey), refresh_token: cryptoApi.decrypt(auth.encryptedRefreshToken) });
    if(findAuth(db,accountId)!==auth||auth.encryptedRefreshToken!==refreshToken)throw fail('WPS 授权配置已更改，请重新连接',409);
    saveToken(auth, token, cryptoApi);
    await save();
    return { accessToken: cryptoApi.decrypt(auth.encryptedAccessToken), appId: auth.appId, appKey: cryptoApi.decrypt(auth.encryptedAppKey), authMode: 'oauth', oauthAccountId: accountId,signatureEnabled:Boolean(auth.signatureEnabled) };
  } catch (error) {
    auth.lastError = error.message;
    await save().catch(() => {});
    throw error;
  }
}

async function route(req, res, url, db, save, body, reply, cryptoApi, actor) {
  const path = url.pathname;
  if (path === '/api/wps/oauth/callback' && req.method === 'GET') {
    cleanupStates(db);
    const state = clean(url.searchParams.get('state'), 200);
    const entry = (db.wpsOAuthStates || []).find(item => item.state === state);
    db.wpsOAuthStates = (db.wpsOAuthStates || []).filter(item => item.state !== state);
    const result = new URL(frontendOrigin(req) + '/');
    result.searchParams.set('wps_oauth', 'error');
    if (!entry || Date.parse(entry.expiresAt || 0) <= Date.now()) { result.searchParams.set('message', '授权状态已过期，请重新开始授权'); res.writeHead(302, { Location: result.toString(), 'cache-control': 'no-store' }); res.end(); return true; }
    if (url.searchParams.get('error')) { result.searchParams.set('message', clean(url.searchParams.get('error_description') || url.searchParams.get('error'), 240)); res.writeHead(302, { Location: result.toString(), 'cache-control': 'no-store' }); res.end(); await save(); return true; }
    const code = clean(url.searchParams.get('code'), 200);
    if (!code) { result.searchParams.set('message', 'WPS 没有返回授权 code'); res.writeHead(302, { Location: result.toString(), 'cache-control': 'no-store' }); res.end(); await save(); return true; }
    try {
      const auth = upsertAuth(db, entry.accountId);
      if(auth.appId!==entry.appId)throw fail('应用已更换，请重新开始授权',409);
      const appKey = cryptoApi.decrypt(auth.encryptedAppKey);
      const token = await tokenRequest({ grant_type: 'authorization_code', client_id: auth.appId, client_secret: appKey, code, redirect_uri: entry.redirectUri });
      saveToken(auth,{...token,scope:token.scope||entry.scopes?.join(',')||scopes(auth).join(',')},cryptoApi);
      await save();
      result.searchParams.delete('message'); result.searchParams.set('wps_oauth', 'success');
    } catch (error) {
      const auth = findAuth(db, entry.accountId); if (auth) { auth.lastError = error.message; await save().catch(() => {}); }
      result.searchParams.set('message', clean(error.message, 240));
    }
    res.writeHead(302, { Location: result.toString(), 'cache-control': 'no-store' }); res.end(); return true;
  }
  if (!path.startsWith('/api/wps/oauth/')) return false;
  const current = requireActor(actor);
  if(path==='/api/wps/oauth/files'&&req.method==='GET'){
    const credentials=await validToken(db,current.id,save,cryptoApi);
    const tables=require('./tables');const query=new URLSearchParams({type:'file_name',page_size:'100',keyword:clean(url.searchParams.get('keyword'),160),with_link:'true'});
    const pageToken=clean(url.searchParams.get('pageToken'),2000);if(pageToken)query.set('page_token',pageToken);
    const endpoint='https://openapi.wps.cn/v7/files/search?'+query;const response=await fetch(endpoint,{headers:tables.credentialHeaders({provider:'wps-sheet'},credentials.accessToken,{url:endpoint,credentials}),signal:AbortSignal.timeout(15000),redirect:'error'});
    const data=await tables.readJson(response);if(!Array.isArray(data.data?.items))throw fail('WPS 没有返回文件列表，请检查搜索文件权限',502);
    const items=data.data.items.map(entry=>{const file=entry.file||entry;const name=String(file.name||'未命名文件');return {id:String(file.id),name,type:/\.dbt$/i.test(name)?'db':/\.(xlsx|xls|et)$/i.test(name)?'et':file.type,driveId:file.drive_id||null,url:file.link_url||''};});
    reply(res,200,{kind:'files',items,nextPageToken:data.data.next_page_token||'',message:'仅列出当前 WPS 授权和 API 权限可访问的文件；缺少共享文件时可尝试粘贴分享链接。'});return true;
  }
  if (path === '/api/wps/oauth/status' && req.method === 'GET') { reply(res, 200, safe(findAuth(db, current.id), req)); return true; }
  if (path === '/api/wps/oauth/config' && req.method === 'POST') {
    requireAdmin(current); const d = await body(req); const appId = clean(d.appId, 160); const appKey = clean(d.appKey, 500);
    const existing=findAuth(db,current.id);
    if (!appId || (!appKey&&!existing?.encryptedAppKey)) throw fail('首次配置请填写 WPS AppID 和 AppKey');
    if(existing?.appId!==appId&&!appKey)throw fail('更换 AppID 时请同时填写对应密钥');
    const auth = upsertAuth(db, current.id); const changed = auth.appId !== appId||Boolean(appKey&&auth.encryptedAppKey&&cryptoApi.decrypt(auth.encryptedAppKey)!==appKey);
    if(d.scopes!==undefined){const requested=Array.isArray(d.scopes)?d.scopes:String(d.scopes).split(/[ ,]+/);if(!requested.length||requested.length>20||requested.some(scope=>!/^kso\.[a-z0-9_.]+$/.test(scope)))throw fail('请选择有效的 WPS 权限');auth.requestedScopes=[...new Set(requested)];}
    if(d.signatureEnabled!==undefined)auth.signatureEnabled=d.signatureEnabled===true;
    auth.appId = appId; if(appKey)auth.encryptedAppKey = cryptoApi.encrypt(appKey); auth.updatedAt = new Date().toISOString();
    if(changed)db.wpsOAuthStates=(db.wpsOAuthStates||[]).filter(entry=>entry.accountId!==current.id);
    if (changed) { auth.scope=''; delete auth.encryptedAccessToken; delete auth.encryptedRefreshToken; auth.expiresAt = null; auth.wpsUserId = null; auth.wpsUserName = null; }
    auth.lastError = null; await save(); reply(res, 200, safe(auth, req)); return true;
  }
  if (path === '/api/wps/oauth/start' && req.method === 'GET') {
    const auth = findAuth(db, current.id); if (!auth?.appId || !auth.encryptedAppKey) throw fail('请先保存 WPS AppID 和 AppKey');
    cleanupStates(db); const state = crypto.randomBytes(32).toString('hex'); const callback = redirectUri(req);
    db.wpsOAuthStates.push({ id: crypto.randomUUID(), state, accountId: current.id, appId: auth.appId, scopes:scopes(auth), redirectUri: callback, expiresAt: new Date(Date.now() + STATE_TTL).toISOString(), createdAt: new Date().toISOString() });
    await save();
    const target = new URL(AUTH_URL); target.searchParams.set('response_type', 'code'); target.searchParams.set('client_id', auth.appId); target.searchParams.set('redirect_uri', callback); target.searchParams.set('scope', scopes(auth).join(',')); target.searchParams.set('state', state);
    res.writeHead(302, { Location: target.toString(), 'cache-control': 'no-store' }); res.end(); return true;
  }
  if (path === '/api/wps/oauth/refresh' && req.method === 'POST') { const token = await validToken(db, current.id, save, cryptoApi); reply(res, 200, { ok: true, expiresAt: findAuth(db, current.id)?.expiresAt || null, accountId: current.id }); return true; }
  if (path === '/api/wps/oauth/disconnect' && req.method === 'POST') { requireAdmin(current); const auth = findAuth(db, current.id); if (auth) { db.wpsOAuthStates=(db.wpsOAuthStates||[]).filter(entry=>entry.accountId!==current.id);delete auth.encryptedAccessToken; delete auth.encryptedRefreshToken; auth.expiresAt = null; auth.wpsUserId = null; auth.wpsUserName = null; auth.lastError = null; auth.updatedAt = new Date().toISOString(); await save(); } reply(res, 200, { ok: true }); return true; }
  return false;
}

module.exports = { route, validToken, safe, redirectUri, DEFAULT_SCOPES };
