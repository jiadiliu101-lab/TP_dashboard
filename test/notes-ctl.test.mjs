import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync, readFileSync, mkdtempSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {totpAt} from '../lib/totp.mjs';

// functions/*.js 是 ESM 但包是 CommonJS：复制到临时 .mjs 并改相对路径
const root = process.cwd();
const dir = mkdtempSync(join(tmpdir(), 'nctl-'));
mkdirSync(join(dir, 'functions/api'), {recursive: true});
const fix = (f) => readFileSync(join(root, f), 'utf8').replace(/'\.\.\/\.\.\/lib\//g, `'${pathToFileURL(join(root, 'lib')).href}/`);
for (const f of ['notes', 'notes-ctl']) writeFileSync(join(dir, `functions/api/${f}.mjs`), fix(`functions/api/${f}.js`));
const notes = await import(pathToFileURL(join(dir, 'functions/api/notes.mjs')));
const ctlApi = await import(pathToFileURL(join(dir, 'functions/api/notes-ctl.mjs')));
const {sessionCookie} = await import('../lib/notes-auth.mjs');

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const mkEnv = (extra = {}) => { const m = new Map(); return {NOTES_EDIT_TOKEN: 'botTok123', NOTES_SESSION_SECRET: 'sess', TOTP_SECRET: SECRET, NOTES: {get: async (k, o) => { const v = m.get(k); return v === undefined ? null : (o && o.type === 'json' ? JSON.parse(v) : v); }, put: async (k, v) => { m.set(k, v); }}, ...extra}; };
const A = '0x' + 'a'.repeat(40);
const put = (env, hdr = {}) => notes.onRequestPut({env, request: new Request('https://x.test/api/notes', {method: 'PUT', headers: {'content-type': 'application/json', ...hdr}, body: JSON.stringify({address: A, note: 'n'})})});
const page = {'Sec-Fetch-Site': 'same-origin'};
async function ctl(env, body, hdr = {}) {
  const c = (await sessionCookie(env)).split(';')[0];
  return ctlApi.onRequestPost({env, request: new Request('https://x.test/api/notes-ctl', {method: 'POST', headers: {'content-type': 'application/json', cookie: c, ...page, ...hdr}, body: JSON.stringify(body)})});
}
const code = (off = 0) => totpAt(SECRET, Math.floor(Date.now() / 30000) + off);

test('默认不锁：机器人令牌可写', async () => {
  assert.equal((await put(mkEnv(), {'X-Edit-Token': 'botTok123'})).status, 200);
});
test('锁定后机器人令牌也写不了（423），不需要验证码', async () => {
  const env = mkEnv();
  assert.equal((await ctl(env, {action: 'lock'})).status, 200);
  assert.equal((await put(env, {'X-Edit-Token': 'botTok123'})).status, 423);
});
test('没有会话不能操作锁', async () => {
  const env = mkEnv();
  const r = await ctlApi.onRequestPost({env, request: new Request('https://x.test/api/notes-ctl', {method: 'POST', headers: {...page}, body: '{"action":"lock"}'})});
  assert.equal(r.status, 401);
});
test('解锁要验证码：错码拒绝、对码放开、重放被拒', async () => {
  const env = mkEnv(); await ctl(env, {action: 'lock'});
  assert.equal((await ctl(env, {action: 'unlock', code: '000000'})).status, 401);
  const c = await code();
  const r = await ctl(env, {action: 'unlock', code: c});
  assert.equal(r.status, 200); assert.equal((await r.json()).locked, false);
  assert.equal((await put(env, {'X-Edit-Token': 'botTok123'})).status, 200);
  assert.equal((await ctl(env, {action: 'unlock', code: c})).status, 401); // 同一步不能重放
});
test('解锁过期后自动锁回去', async () => {
  const env = mkEnv(); await ctl(env, {action: 'lock'});
  await env.NOTES.put('notes:ctl', JSON.stringify({guard: true, until: Date.now() - 1000}));
  assert.equal((await put(env, {'X-Edit-Token': 'botTok123'})).status, 423);
});
test('页面密码：设置后页面请求只认新密码，机器人令牌仍可用于非页面请求', async () => {
  const env = mkEnv();
  const r = await ctl(env, {action: 'setpw', pw: 'newPass-12345', code: await code()});
  assert.equal(r.status, 200);
  assert.equal((await put(env, {...page, 'X-Edit-Token': 'botTok123'})).status, 401);
  assert.equal((await put(env, {...page, 'X-Edit-Token': 'newPass-12345'})).status, 200);
  assert.equal((await put(env, {'X-Edit-Token': 'botTok123'})).status, 200);
});
test('新密码太短被拒；没配 TOTP 时 fail-closed，编辑令牌也不能兜底解锁', async () => {
  const env = mkEnv();
  assert.equal((await ctl(env, {action: 'setpw', pw: 'short', code: await code()})).status, 400);
  const e2 = mkEnv({TOTP_SECRET: ''});
  assert.equal((await ctl(e2, {action: 'unlock'}, {'X-Edit-Token': 'botTok123'})).status, 503);
  assert.equal((await ctl(e2, {action: 'setpw', pw: 'newPass-12345'}, {'X-Edit-Token': 'botTok123'})).status, 503);
});
test('与 /api/session 共用 totp:last，防止跨接口重放', async () => {
  const env = mkEnv();
  const c = await code();
  await env.NOTES.put('totp:last', JSON.stringify({step: Math.floor(Date.now() / 30000)}));
  assert.equal((await ctl(env, {action: 'unlock', code: c})).status, 401);
});
