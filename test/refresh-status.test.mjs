import test from 'node:test';
import assert from 'node:assert/strict';
import {handle, nextState, cleanWarn, KEY} from '../lib/refresh-status.mjs';

const kv = () => { const m = new Map(); return {get: async (k, o) => m.has(k) ? JSON.parse(m.get(k)) : null, put: async (k, v) => m.set(k, v), m}; };
const post = (env, body, tok = 'pipe') => handle({env, request: new Request('https://x/api/refresh-status', {method: 'POST', headers: {'X-Pipeline-Token': tok, 'content-type': 'application/json'}, body: JSON.stringify(body)})});

test('refresh status: streak counts failures, success resets', () => {
  let s = nextState(null, 'failure', '', 100);
  s = nextState(s, 'failure', '', 200);
  assert.equal(s.failStreak, 2); assert.equal(s.lastOkAt, 0);
  s = nextState(s, 'cancelled', '', 250);
  assert.equal(s.failStreak, 2);
  s = nextState(s, 'success', 'https://github.com/a/b/actions/runs/1', 300);
  assert.deepEqual([s.failStreak, s.lastOkAt, s.lastUrl], [0, 300, 'https://github.com/a/b/actions/runs/1']);
  assert.equal(nextState(s, 'failure', 'https://evil.example/x', 400).lastUrl, 'https://github.com/a/b/actions/runs/1');
});

test('refresh status: write needs pipeline token, read is public', async () => {
  const env = {NOTES: kv(), RPC_PIPELINE_TOKEN: 'pipe'};
  assert.equal((await post(env, {status: 'failure'}, 'wrong')).status, 401);
  assert.equal((await post(env, {status: 'nope'})).status, 400);
  assert.equal((await post(env, {status: 'failure'})).status, 200);
  const r = await handle({env, request: new Request('https://x/api/refresh-status')});
  assert.equal((await r.json()).failStreak, 1);
  assert.ok(env.NOTES.m.has(KEY));
});

test('refresh status: limit warning is stored when measured, kept when not', async () => {
  let s = nextState(null, 'success', '', 100, 'all/exports/tp_dashboard.xlsx 20.4M');
  assert.equal(s.limitWarn, 'all/exports/tp_dashboard.xlsx 20.4M');
  s = nextState(s, 'success', '', 200, undefined);
  assert.equal(s.limitWarn, 'all/exports/tp_dashboard.xlsx 20.4M', 'no deploy this round -> keep');
  s = nextState(s, 'success', '', 300, '');
  assert.equal(s.limitWarn, '');
  assert.equal(cleanWarn('a <b> https://evil.example/x'), 'a  b');
  assert.equal(cleanWarn(5), undefined);
  const env = {NOTES: kv(), RPC_PIPELINE_TOKEN: 'pipe'};
  await post(env, {status: 'success', warn: '文件数 18500（上限 20000）'});
  const r = await handle({env, request: new Request('https://x/api/refresh-status')});
  assert.equal((await r.json()).limitWarn, '文件数 18500（上限 20000）');
});

test('数据截止时间 cutAt：合法值存下来，不合法 / 太旧 / 在未来的忽略，不传沿用上次', async () => {
  const {nextState, cleanCut} = await import('../lib/refresh-status.mjs');
  const now = 1_800_000_000;
  assert.equal(cleanCut(now - 600, now), now - 600);
  assert.equal(cleanCut('abc', now), undefined);
  assert.equal(cleanCut(now - 40 * 86400, now), undefined);
  assert.equal(cleanCut(now + 3600, now), undefined);
  let s = nextState(null, 'success', '', now, undefined, now - 300);
  assert.equal(s.dataCutAt, now - 300);
  s = nextState(s, 'success', '', now + 600, undefined, undefined);
  assert.equal(s.dataCutAt, now - 300, '没传就沿用');
});
