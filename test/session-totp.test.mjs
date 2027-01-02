// 看板「进入面板」验证码登录（谷歌验证器）。没配 TOTP_SECRET 时 fail-closed：503 拒绝 + 告警，不发 cookie。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {authorized} from '../lib/notes-auth.mjs';
import {totpAt} from '../lib/totp.mjs';
// functions/ 是 Pages 的 ESM 文件，复制成 .mjs 再加载（把相对 import 改成绝对地址）
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sess-'));
const href = (p) => JSON.stringify(new URL(p, import.meta.url).href);
const sessSrc = fs.readFileSync(new URL('../functions/api/session.js', import.meta.url), 'utf8')
  .replace("'../../lib/notes-auth.mjs'", href('../lib/notes-auth.mjs')).replace("'../../lib/totp.mjs'", href('../lib/totp.mjs')).replace("'../../lib/ip-bucket.mjs'", href('../lib/ip-bucket.mjs'));
fs.writeFileSync(path.join(dir, 'session.mjs'), sessSrc);
const {onRequestGet, onRequestPost} = await import(path.join(dir, 'session.mjs'));
const {onRequest: middleware} = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(new URL('../functions/api/_middleware.js', import.meta.url), 'utf8')));

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const kv = () => { const m = new Map(); return {m, get: async (k, o) => { const v = m.get(k); return v == null ? null : (o && o.type === 'json' ? JSON.parse(v) : v); }, put: async (k, v) => { m.set(k, v); }}; };
const H = {'Sec-Fetch-Site': 'same-origin', 'Referer': 'https://x.test/'};
const get = (env, headers = H) => onRequestGet({request: new Request('https://x.test/api/session', {headers}), env});
const post = (env, code, headers = {...H, 'content-type': 'application/json'}) => onRequestPost({request: new Request('https://x.test/api/session', {method: 'POST', headers, body: JSON.stringify({code})}), env});
const step = () => Math.floor(Date.now() / 30000);

test('没配 TOTP_SECRET：fail-closed，GET/POST 都 503 不发 cookie', async () => {
  const env = {NOTES_EDIT_TOKEN: 'editTok', NOTES: kv()};
  const r = await get(env);
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal((await r.json()).need, 'config');
  assert.equal((await post(env, '123456')).status, 503);
});

test('配了 TOTP_SECRET：GET 不发 cookie，返回 401 need=totp', async () => {
  const env = {NOTES_EDIT_TOKEN: 'tok', TOTP_SECRET: SECRET, NOTES: kv()};
  const r = await get(env);
  assert.equal(r.status, 401);
  assert.equal((await r.json()).need, 'totp');
  assert.equal(r.headers.get('set-cookie'), null);
});

test('验证码正确才发 cookie，cookie 能读备注；重放被拒', async () => {
  const env = {NOTES_EDIT_TOKEN: 'tok', TOTP_SECRET: SECRET, NOTES: kv()};
  const code = await totpAt(SECRET, step());
  const r = await post(env, code);
  assert.equal(r.status, 200);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  assert.match(r.headers.get('set-cookie'), /Max-Age=86400/);
  const rd = new Request('https://x.test/api/notes', {headers: {...H, cookie}});
  assert.equal(await authorized(rd, env), true);
  assert.equal(await authorized(new Request('https://x.test/api/notes', {headers: H}), env), false);
  assert.equal((await get(env, {...H, cookie})).status, 200);
  assert.equal((await post(env, code)).status, 401); // 同一个验证码不能再用
});

test('输错 5 次锁定（按 IP），锁定期间该 IP 正确验证码也不行，其他 IP 不受影响', async () => {
  const env = {NOTES_EDIT_TOKEN: 'tok', TOTP_SECRET: SECRET, NOTES: kv()};
  const ipA = {...H, 'content-type': 'application/json', 'CF-Connecting-IP': '1.2.3.4'};
  const ipB = {...H, 'content-type': 'application/json', 'CF-Connecting-IP': '5.6.7.8'};
  for (let i = 0; i < 5; i++) assert.equal((await post(env, '000000', ipA)).status, 401);
  const code = await totpAt(SECRET, step());
  assert.equal((await post(env, code, ipA)).status, 429);
  assert.equal((await post(env, code, ipB)).status, 200);
});

test('不是本站页面发来的请求被拒（curl 等）', async () => {
  const env = {NOTES_EDIT_TOKEN: 'tok', TOTP_SECRET: SECRET, NOTES: kv()};
  assert.equal((await get(env, {})).status, 401);
  assert.equal((await post(env, await totpAt(SECRET, step()), {'content-type': 'application/json'})).status, 401);
  assert.equal((await post(env, await totpAt(SECRET, step()), {'Sec-Fetch-Site': 'cross-site', 'content-type': 'application/json'})).status, 401);
});

test('测试站 / 备用站也能验证码登录（POST /api/session 不被只读拦下），别的写入仍被拦', async () => {
  const mk = (url, method) => ({request: new Request(url, {method}), next: async () => new Response('ok')});
  for (const host of ['test.tp-dashboard-aeg.pages.dev', 'tp-dashboard-383.pages.dev']) {
    assert.equal((await middleware(mk(`https://${host}/api/session`, 'POST'))).status, 200);
    assert.equal((await middleware(mk(`https://${host}/api/notes`, 'PUT'))).status, 403);
  }
});

test('刷新密码（X-Pipeline-Token）换 1 小时 cookie；不带 / 带错仍要验证码；只发给 GET', async () => {
  const env = {NOTES_EDIT_TOKEN: 'tok', TOTP_SECRET: SECRET, RPC_PIPELINE_TOKEN: 'pipe-123', NOTES: kv()};
  const ok = await get(env, {...H, 'X-Pipeline-Token': 'pipe-123'});
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /Max-Age=3600/);
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal(await authorized(new Request('https://x.test/api/notes', {headers: {...H, cookie}}), env), true);
  assert.equal((await get(env, {...H, 'X-Pipeline-Token': 'wrong'})).status, 401);
  assert.equal((await get(env)).status, 401);
  // 没设 RPC_PIPELINE_TOKEN 时，空头不能当密码
  const env2 = {NOTES_EDIT_TOKEN: 'tok', TOTP_SECRET: SECRET, NOTES: kv()};
  assert.equal((await get(env2, {...H, 'X-Pipeline-Token': ''})).status, 401);
  // 必须像页面请求（同源）才行
  assert.equal((await get(env, {'X-Pipeline-Token': 'pipe-123'})).status, 401);
  // POST 不接受刷新密码
  assert.equal((await post(env, '123456', {...H, 'content-type': 'application/json', 'X-Pipeline-Token': 'pipe-123'})).status, 401);
});
