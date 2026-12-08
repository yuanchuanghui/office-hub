const assert = require('node:assert/strict');
const oauth = require('../backend/wps-oauth');
const { defaults } = require('../backend/storage');

const cryptoApi = { encrypt: value => Buffer.from(String(value), 'utf8').toString('base64'), decrypt: value => Buffer.from(String(value), 'base64').toString('utf8') };
const db = defaults();
const actor = { id: 'account-1', email: 'owner@example.test', role: 'superadmin' };
let saves = 0;
const save = async () => { saves++; };
const reply = (res, status, data) => { res.status = status; res.data = data; };
const body = async () => ({ appId: 'APP-001', appKey: 'APP-SECRET-001' });
function req(method, pathname, headers = {}) { return { method, headers: { host: '127.0.0.1:8787', ...headers } }; }
function response() { return { writeHead(status, headers) { this.status = status; this.headers = headers; }, end() {} }; }

const originalFetch = global.fetch;
(async () => {
  let startResponse = response();
  await oauth.route(req('POST', '/api/wps/oauth/config', { origin: 'http://127.0.0.1:5173' }), startResponse, new URL('http://127.0.0.1:8787/api/wps/oauth/config'), db, save, body, reply, cryptoApi, actor);
  assert.equal(startResponse.status, 200);
  assert.equal(db.wpsAuthorizations.length, 1);
  assert.equal(db.wpsAuthorizations[0].encryptedAppKey, cryptoApi.encrypt('APP-SECRET-001'));

  startResponse = response();
  await oauth.route(req('GET', '/api/wps/oauth/start', { 'x-forwarded-host': 'localhost:5173', 'x-forwarded-proto': 'http' }), startResponse, new URL('http://127.0.0.1:8787/api/wps/oauth/start'), db, save, body, reply, cryptoApi, actor);
  assert.equal(startResponse.status, 302);
  const authUrl = new URL(startResponse.headers.Location);
  assert.equal(authUrl.origin, 'https://openapi.wps.cn');
  assert.equal(authUrl.pathname, '/oauth2/auth');
  assert.equal(authUrl.searchParams.get('client_id'), 'APP-001');
  assert.equal(authUrl.searchParams.get('redirect_uri'), 'http://localhost:5173/api/wps/oauth/callback');
  assert.equal(authUrl.searchParams.get('scope'), 'kso.dbsheet.read');
  const state = authUrl.searchParams.get('state');
  assert.equal(db.wpsOAuthStates.length, 1);

  global.fetch = async (url, options) => {
    assert.equal(url, 'https://openapi.wps.cn/oauth2/token');
    const form = new URLSearchParams(options.body);
    assert.equal(form.get('grant_type'), 'authorization_code');
    assert.equal(form.get('code'), 'CODE-001');
    assert.equal(form.get('redirect_uri'), 'http://localhost:5173/api/wps/oauth/callback');
    return new Response(JSON.stringify({ access_token: 'ACCESS-001', refresh_token: 'REFRESH-001', expires_in: 7200, scope: 'kso.user_base.read,kso.sheets.readwrite' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const callback = response();
  const callbackUrl = new URL(`http://127.0.0.1:8787/api/wps/oauth/callback?code=CODE-001&state=${encodeURIComponent(state)}`);
  await oauth.route(req('GET', callbackUrl.pathname, { 'x-forwarded-host': 'localhost:5173', 'x-forwarded-proto': 'http' }), callback, callbackUrl, db, save, body, reply, cryptoApi, null);
  assert.equal(callback.status, 302);
  assert.match(callback.headers.Location, /wps_oauth=success/);
  assert.equal(db.wpsOAuthStates.length, 0);
  const auth = db.wpsAuthorizations[0];
  assert.equal(cryptoApi.decrypt(auth.encryptedAccessToken), 'ACCESS-001');
  assert.equal(cryptoApi.decrypt(auth.encryptedRefreshToken), 'REFRESH-001');
  const token = await oauth.validToken(db, actor.id, save, cryptoApi);
  assert.equal(token.accessToken, 'ACCESS-001');
  assert.equal(token.oauthAccountId, actor.id);
  console.log('PASS: WPS OAuth 配置、官方授权跳转、state 防伪、回调换 token、加密保存和表格可用 token。');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { global.fetch = originalFetch; });
