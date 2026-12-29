// 写权限：只读令牌（X-Notes-Key = NOTES_READ_TOKEN）只能读，写结算/空投一律 403；
// 写操作（结算 pay/relock/start、空投 confirm/undo）只认编辑令牌（X-Edit-Token），会话 cookie 也不能写。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {authorized, writeGate, sessionCookie} from '../lib/notes-auth.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wauth-'));
const href = (p) => JSON.stringify(new URL(p, import.meta.url).href);
const load = async (src, name, libs) => {
  let s = fs.readFileSync(new URL(src, import.meta.url), 'utf8');
  for (const lib of libs) s = s.replaceAll(`'../../lib/${lib}'`, href(`../lib/${lib}`));
  fs.writeFileSync(path.join(dir, name), s);
  return import(path.join(dir, name));
};
const settle = await load('../functions/api/settle.js', 'settle.mjs',
  ['settle-calc.mjs', 'kv-store.mjs', 'notes-auth.mjs', 'settle-relock.mjs']);
const airdrop = await load('../functions/api/airdrop.js', 'airdrop.mjs', ['notes-auth.mjs']);

const ADDR = '0x' + '1'.repeat(40);
const kv = () => { const m = new Map(); return {m, get: async (k, o) => { const v = m.get(k); return v == null ? null : (o && o.type === 'json' ? JSON.parse(v) : v); }, put: async (k, v) => { m.set(k, v); }}; };
const mkEnv = () => ({
  NOTES_EDIT_TOKEN: 'editTok', NOTES_READ_TOKEN: 'readTok',
  RPC_PIPELINE_TOKEN: 'pipeTok',
  TOTP_SECRET: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  NOTES: kv(),
  ASSETS: {fetch: async () => new Response('not found', {status: 404})},
});
const post = (api, url, body, headers = {}) => api.onRequestPost({
  request: new Request(url, {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body)}),
  env: mkEnv(),
});
const READ = {'X-Notes-Key': 'readTok'};
const EDIT = {'X-Edit-Token': 'editTok'};

test('只读令牌写结算（pay/relock/start）一律 403，且不落账', async () => {
  const env = mkEnv();
  const call = (body) => settle.onRequestPost({
    request: new Request('https://x.test/api/settle', {method: 'POST', headers: {'content-type': 'application/json', ...READ}, body: JSON.stringify(body)}), env});
  assert.equal((await call({op: 'pay', date: '2026-12-19', address: ADDR, status: '已发'})).status, 403);
  assert.equal((await call({op: 'relock', date: '2026-12-19', confirm: 'relock:2026-12-19'})).status, 403);
  assert.equal((await call({op: 'start', address: ADDR, date: '2026-12-19'})).status, 403);
  assert.equal(env.NOTES.m.size, 0); // 一条都没写进 KV
});

test('只读令牌写空投（confirm/undo）一律 403', async () => {
  assert.equal((await post(airdrop, 'https://x.test/api/airdrop', {date: '2026-12-19', action: 'confirm'}, READ)).status, 403);
  assert.equal((await post(airdrop, 'https://x.test/api/airdrop', {date: '2026-12-19', action: 'undo'}, READ)).status, 403);
});

test('无令牌 / 错令牌写结算、空投 401；只读令牌放错头也 401', async () => {
  assert.equal((await post(settle, 'https://x.test/api/settle', {op: 'pay', date: '2026-12-19', address: ADDR, status: '已发'})).status, 401);
  assert.equal((await post(settle, 'https://x.test/api/settle', {op: 'pay', date: '2026-12-19', address: ADDR, status: '已发'}, {'X-Edit-Token': 'wrong'})).status, 401);
  assert.equal((await post(airdrop, 'https://x.test/api/airdrop', {date: '2026-12-19', action: 'undo'}, {'X-Edit-Token': 'readTok'})).status, 401);
});

test('编辑令牌能写：结算 pay/start、空投 undo 放行', async () => {
  assert.equal((await post(settle, 'https://x.test/api/settle', {op: 'pay', date: '2026-12-19', address: ADDR, status: '已发'}, EDIT)).status, 200);
  assert.equal((await post(settle, 'https://x.test/api/settle', {op: 'start', address: ADDR, date: '2026-12-19'}, EDIT)).status, 200);
  assert.equal((await post(airdrop, 'https://x.test/api/airdrop', {date: '2026-12-19', action: 'undo'}, EDIT)).status, 200);
});

test('只读令牌仍能读；会话 cookie 能读但不能写结算', async () => {
  const env = mkEnv();
  assert.equal(await authorized(new Request('https://x.test/api/notes', {headers: READ}), env), true);
  const g = await airdrop.onRequestGet({request: new Request('https://x.test/api/airdrop', {headers: READ}), env});
  assert.equal(g.status, 200);
  const cookie = (await sessionCookie(env)).split(';')[0];
  const page = {'Sec-Fetch-Site': 'same-origin', Referer: 'https://x.test/', cookie};
  assert.equal(await authorized(new Request('https://x.test/api/notes', {headers: page}), env), true);
  const w = await settle.onRequestPost({
    request: new Request('https://x.test/api/settle', {method: 'POST', headers: {'content-type': 'application/json', ...page}, body: JSON.stringify({op: 'pay', date: '2026-12-19', address: ADDR, status: '已发'})}), env});
  assert.equal(w.status, 401);
});

test('writeGate：编辑放行、只读 403、无令牌 401', () => {
  const env = mkEnv();
  const req = (headers) => new Request('https://x.test/api/settle', {method: 'POST', headers});
  assert.equal(writeGate(req(EDIT), env), null);
  assert.equal(writeGate(req(READ), env).status, 403);
  assert.equal(writeGate(req({}), env).status, 401);
});

test('settle op=tick 需要 X-Pipeline-Token（无令牌/错令牌 401，正确 200）', async () => {
  const env = {...mkEnv(), RPC_PIPELINE_TOKEN: 'pipeTok'};
  const tick = (headers = {}) => settle.onRequestPost({
    request: new Request('https://x.test/api/settle', {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify({op: 'tick'})}),
    env,
  });
  assert.equal((await tick()).status, 401);
  assert.equal((await tick({'X-Pipeline-Token': 'wrong'})).status, 401);
  assert.equal((await tick({'X-Pipeline-Token': 'pipeTok'})).status, 200);
});

test('空投截图已发标记：刷新令牌能写、只读 403、无令牌 401，且刷新令牌不能确认空投', async () => {
  const body = {date: '2026-12-19', action: 'shot-sent'};
  assert.equal((await post(airdrop, 'https://x.test/api/airdrop', body, {'X-Pipeline-Token': 'pipeTok'})).status, 200);
  assert.equal((await post(airdrop, 'https://x.test/api/airdrop', body, READ)).status, 403);
  assert.equal((await post(airdrop, 'https://x.test/api/airdrop', body)).status, 401);
  assert.equal((await post(airdrop, 'https://x.test/api/airdrop', {date: '2026-12-19', action: 'confirm'}, {'X-Pipeline-Token': 'pipeTok'})).status, 401);
});
