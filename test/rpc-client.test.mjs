import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyRpcMode, collectRunStats, reportRpcRun} from '../lib/rpc-mode-client.mjs';
import * as R from '../lib/rpc-router.mjs';
import {resetRpcStats, getTierStats} from '../lib/rpc-stats.mjs';

const quiet = () => {};
const resp = (status, body) => ({ok: status < 400, status, json: async () => body});

test('no token / API down / 401: run is free-first (免费优先，付费只兜底)', async () => {
  for (const [env, f] of [
    [{}, async () => resp(200, {mode: 'free'})],
    [{RPC_PIPELINE_TOKEN: 'x'}, async () => { throw new Error('down'); }],
    [{RPC_PIPELINE_TOKEN: 'x'}, async () => resp(401, {error: 'unauthorized'})],
  ]) {
    const r = await applyRpcMode({now: Date.UTC(2026, 11, 4, 4, 0), env, fetchFn: f, log: quiet});
    assert.equal(r.effective, 'free'); assert.equal(env.TP_RPC_EFFECTIVE, 'free');
  }
});

test('panel mode free/auto -> free; paid -> paid; force run in auto stays free', async () => {
  const mk = (mode) => async () => resp(200, {mode, hist: []});
  let env = {RPC_PIPELINE_TOKEN: 'x'};
  assert.equal((await applyRpcMode({now: Date.UTC(2026, 11, 4, 4, 0), env, fetchFn: mk('free'), log: quiet})).effective, 'free');
  assert.equal((await applyRpcMode({now: Date.UTC(2026, 11, 4, 4, 0), env: {RPC_PIPELINE_TOKEN: 'x'}, fetchFn: mk('auto'), log: quiet})).effective, 'free');
  assert.equal((await applyRpcMode({now: Date.UTC(2026, 11, 4, 4, 0), env: {RPC_PIPELINE_TOKEN: 'x'}, fetchFn: mk('paid'), log: quiet})).effective, 'paid');
  assert.equal((await applyRpcMode({now: Date.UTC(2026, 11, 4, 4, 0), env: {RPC_PIPELINE_TOKEN: 'x'}, fetchFn: mk('auto'), force: true, log: quiet})).effective, 'free');
});

test('report posts summed stats with the pipeline token', async () => {
  let seen;
  const ok = await reportRpcRun({requested: 'auto', effective: 'free', note: 'n'}, {env: {RPC_PIPELINE_TOKEN: 'tok'}, files: [], log: quiet,
    fetchFn: async (u, o) => { seen = o; return resp(200, {ok: true}); }});
  assert.ok(ok); assert.equal(seen.headers['X-Pipeline-Token'], 'tok');
  assert.equal(JSON.parse(seen.body).report.effective, 'free');
  assert.deepEqual(collectRunStats(['/nonexistent']), {paidCalls: 0, freeCalls: 0, fallbacks: 0, reasons: {}});
});

test('router: eth_call 免费全失败自动切付费保数据，下一轮自动切回免费', async () => {
  process.env.TP_RPC_EFFECTIVE = 'free'; process.env.BSC_RPC_PRIMARY = 'http://paid.invalid';
  const cases = [
    ['429', async () => resp(429, {})],
    ['timeout', async () => { throw new Error('The operation was aborted due to timeout'); }],
    ['null_result', async () => resp(200, {jsonrpc: '2.0', id: 1, result: null})],
  ];
  for (const [reason, fetchFn] of cases) {
    R.resetRouter(); resetRpcStats();
    for (let k = 1; k <= R.ALL_FAIL_FLIP; k++) {
      await assert.rejects(R.freeRpc('eth_call', [], {fetchFn}), R.FreeFail);
      assert.equal(R.freeActive(), k < R.ALL_FAIL_FLIP, `${reason} after ${k}`);
      R.resetCooldown(); // 429 / timeout 会让节点歇 60 秒；测试里清掉，模拟下一笔
    }
    assert.equal(getTierStats().reasons[reason], R.ALL_FAIL_FLIP);
    assert.ok(getTierStats().reasons['retry_' + reason] >= R.CALL_POOL.length);
    assert.equal(await R.routed(async () => 'free', async () => 'paid'), 'paid', '本轮剩余走付费');
    R.resetRouter(); assert.ok(R.freeActive(), '下一轮自动切回免费');
  }
  R.resetRouter(); resetRpcStats();
  const bad = async () => resp(200, [{id: 1, result: '0x1'}]);
  await assert.rejects(R.freeBatch([{method: 'eth_call', params: [], id: 1}, {method: 'eth_call', params: [], id: 2}], {fetchFn: bad}), R.FreeFail);
  assert.equal(getTierStats().fallbacks, 1); assert.ok(R.freeActive());
  delete process.env.TP_RPC_EFFECTIVE;
  R.resetRouter();
  assert.equal(R.freeActive(), false);
});

test('节点池：第一个节点限流就换下一个免费节点，不走付费；限流的节点歇着，下一笔跳过它', async () => {
  process.env.TP_RPC_EFFECTIVE = 'free'; R.resetRouter(); resetRpcStats();
  const seen = [];
  const fetchFn = async (u, o) => { seen.push(u); return u === R.CALL_POOL[0].url ? resp(429, {}) : resp(200, {jsonrpc: '2.0', id: 1, result: '0x5'}); };
  assert.equal(await R.freeRpc('eth_call', [], {fetchFn}), '0x5');
  assert.deepEqual(seen, [R.CALL_POOL[0].url, R.CALL_POOL[1].url]);
  assert.ok(R.freeActive()); assert.equal(getTierStats().fallbacks, 0); assert.equal(getTierStats().reasons.retry_429, 1);
  seen.length = 0;
  for (let k = 0; k < R.CALL_POOL.length; k++) await R.freeRpc('eth_call', [], {fetchFn});
  assert.ok(!seen.includes(R.CALL_POOL[0].url), '限流节点 60 秒内不再用');
  assert.ok(new Set(seen).size > 2, '其余节点轮流分摊');
  delete process.env.TP_RPC_EFFECTIVE; R.resetRouter();
});

test('节点池批量：按节点上限拆小批（dataseed 15 条），id 对不上就换节点', async () => {
  process.env.TP_RPC_EFFECTIVE = 'free'; R.resetRouter(); resetRpcStats();
  const small = R.CALL_POOL.findIndex((n) => n.maxBatch === 15);
  const sizes = [];
  const fetchFn = async (u, o) => {
    const idx = R.CALL_POOL.findIndex((n) => n.url === u);
    if (idx < small) return resp(429, {});
    const body = JSON.parse(o.body); sizes.push(body.length);
    return resp(200, body.map((q) => ({jsonrpc: '2.0', id: q.id, result: '0x' + q.id.toString(16)})));
  };
  const reqs = Array.from({length: 20}, (_, i) => ({jsonrpc: '2.0', id: i + 1, method: 'eth_call', params: []}));
  const out = await R.freeBatch(reqs, {fetchFn});
  assert.equal(out.length, 20); assert.deepEqual(sizes, [15, 5]);
  assert.deepEqual(out.map((x) => x.id), reqs.map((x) => x.id));
  assert.equal(getTierStats().fallbacks, 0); assert.ok(R.freeActive());
  // 返回的 id 和请求不一致：当作失败换下一个节点
  R.resetRouter(); resetRpcStats();
  let n = 0;
  const wrongFirst = async (u, o) => { const body = JSON.parse(o.body); n++; return resp(200, body.map((q) => ({id: n === 1 ? q.id + 100 : q.id, result: '0x1'}))); };
  R.resetCooldown();
  const r2 = await R.freeBatch(reqs.slice(0, 3), {fetchFn: wrongFirst});
  assert.deepEqual(r2.map((x) => x.id), [1, 2, 3]); assert.equal(getTierStats().reasons.retry_error, 1);
  delete process.env.TP_RPC_EFFECTIVE; R.resetRouter();
});

test('classify: pruned history is its own reason', () => {
  assert.equal(R.classify(new Error('{"code":-32000,"message":"missing trie node abc (path )"}')), 'old_state');
  assert.equal(R.classify(new Error('http429')), '429');
  assert.equal(R.classify(new Error('{"code":-32602,"message":"Archive requests require a personal token"}')), 'old_state');
});

test('北京 00:00–00:30 日结窗口强制付费（And 2027-01-01 决定），窗口外免费优先', async () => {
  const bj = (h, m) => Date.UTC(2026, 11, 4, h, m) - 8 * 3600 * 1000;
  const mk = () => async () => resp(200, {mode: 'free', hist: []});
  for (const [h, m] of [[0, 0], [0, 10], [0, 29]]) {
    const env = {RPC_PIPELINE_TOKEN: 'x'};
    const r = await applyRpcMode({now: bj(h, m), env, fetchFn: mk(), log: quiet});
    assert.equal(r.effective, 'paid', `Beijing ${h}:${m}`); assert.equal(env.TP_RPC_EFFECTIVE, 'paid');
  }
  for (const [h, m] of [[0, 30], [23, 59], [12, 0]]) {
    const env = {RPC_PIPELINE_TOKEN: 'x'};
    const r = await applyRpcMode({now: bj(h, m), env, fetchFn: mk(), log: quiet});
    assert.equal(r.effective, 'free', `Beijing ${h}:${m}`);
  }
});

test('日结窗口面板 API 不通也付费；窗口外手动 paid 仍付费', async () => {
  const bj = (h, m) => Date.UTC(2026, 11, 4, h, m) - 8 * 3600 * 1000;
  const env = {};
  const r = await applyRpcMode({now: bj(0, 5), env, fetchFn: async () => { throw new Error('down'); }, log: quiet});
  assert.equal(r.effective, 'paid');
  const env2 = {RPC_PIPELINE_TOKEN: 'x'};
  const r2 = await applyRpcMode({now: bj(12, 0), env: env2, fetchFn: async () => resp(200, {mode: 'paid', hist: []}), log: quiet});
  assert.equal(r2.effective, 'paid');
});

test('节点池：所有节点都在歇（限流过）时仍然再试一遍，不直接判失败', async () => {
  process.env.TP_RPC_EFFECTIVE = 'free'; R.resetRouter(); resetRpcStats();
  let fail = true;
  const fetchFn = async () => fail ? resp(429, {}) : resp(200, {jsonrpc: '2.0', id: 1, result: '0x7'});
  await assert.rejects(R.freeRpc('eth_call', [], {fetchFn}), R.FreeFail); // 全部限流 → 全部歇着
  fail = false;
  assert.equal(await R.freeRpc('eth_call', [], {fetchFn}), '0x7');
  assert.ok(R.freeActive());
  delete process.env.TP_RPC_EFFECTIVE; R.resetRouter();
});
