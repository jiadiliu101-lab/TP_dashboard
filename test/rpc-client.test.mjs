import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyRpcMode, collectRunStats, reportRpcRun} from '../lib/rpc-mode-client.mjs';
import * as R from '../lib/rpc-router.mjs';
import {resetRpcStats, getTierStats} from '../lib/rpc-stats.mjs';

const quiet = () => {};
const resp = (status, body) => ({ok: status < 400, status, json: async () => body});

test('no token / API down / 401: run is paid (previous behavior)', async () => {
  for (const [env, f] of [
    [{}, async () => resp(200, {mode: 'free'})],
    [{RPC_PIPELINE_TOKEN: 'x'}, async () => { throw new Error('down'); }],
    [{RPC_PIPELINE_TOKEN: 'x'}, async () => resp(401, {error: 'unauthorized'})],
  ]) {
    const r = await applyRpcMode({env, fetchFn: f, log: quiet});
    assert.equal(r.effective, 'paid'); assert.equal(env.TP_RPC_EFFECTIVE, 'paid');
  }
});

test('panel mode free/auto -> free; paid -> paid; force run in auto -> paid', async () => {
  const mk = (mode) => async () => resp(200, {mode, hist: []});
  let env = {RPC_PIPELINE_TOKEN: 'x'};
  assert.equal((await applyRpcMode({env, fetchFn: mk('free'), log: quiet})).effective, 'free');
  assert.equal((await applyRpcMode({env: {RPC_PIPELINE_TOKEN: 'x'}, fetchFn: mk('auto'), log: quiet})).effective, 'free');
  assert.equal((await applyRpcMode({env: {RPC_PIPELINE_TOKEN: 'x'}, fetchFn: mk('paid'), log: quiet})).effective, 'paid');
  assert.equal((await applyRpcMode({env: {RPC_PIPELINE_TOKEN: 'x'}, fetchFn: mk('auto'), force: true, log: quiet})).effective, 'paid');
});

test('report posts summed stats with the pipeline token', async () => {
  let seen;
  const ok = await reportRpcRun({requested: 'auto', effective: 'free', note: 'n'}, {env: {RPC_PIPELINE_TOKEN: 'tok'}, files: [], log: quiet,
    fetchFn: async (u, o) => { seen = o; return resp(200, {ok: true}); }});
  assert.ok(ok); assert.equal(seen.headers['X-Pipeline-Token'], 'tok');
  assert.equal(JSON.parse(seen.body).report.effective, 'free');
  assert.deepEqual(collectRunStats(['/nonexistent']), {paidCalls: 0, freeCalls: 0, fallbacks: 0, reasons: {}});
});

test('router: 429 / timeout / null / bad batch each fall back once and flip the run to paid', async () => {
  process.env.TP_RPC_EFFECTIVE = 'free'; process.env.BSC_RPC_PRIMARY = 'http://paid.invalid';
  const cases = [
    ['429', async () => resp(429, {})],
    ['timeout', async () => { const e = new Error('The operation was aborted due to timeout'); throw e; }],
    ['null_result', async () => resp(200, {jsonrpc: '2.0', id: 1, result: null})],
  ];
  for (const [reason, fetchFn] of cases) {
    R.resetRouter(); resetRpcStats();
    assert.ok(R.freeActive());
    await assert.rejects(R.freeRpc('eth_call', [], {fetchFn}), R.FreeFail);
    assert.equal(R.freeActive(), false);
    assert.deepEqual(getTierStats().reasons, {[reason === '429' ? 'http429' === reason ? '' : '429' : reason]: 1});
    assert.equal(await R.routed(async () => 'free', async () => 'paid'), 'paid');
  }
  R.resetRouter(); resetRpcStats();
  await assert.rejects(R.freeBatch([{method: 'eth_call', params: [], id: 1}, {method: 'eth_call', params: [], id: 2}], {fetchFn: async () => resp(200, [{id: 1, result: '0x1'}])}), R.FreeFail);
  assert.equal(getTierStats().fallbacks, 1);
  delete process.env.TP_RPC_EFFECTIVE;
  R.resetRouter();
  assert.equal(R.freeActive(), false);
});

test('classify: pruned history is its own reason', () => {
  assert.equal(R.classify(new Error('{"code":-32000,"message":"missing trie node abc (path )"}')), 'old_state');
  assert.equal(R.classify(new Error('http429')), '429');
  assert.equal(R.classify(new Error('{"code":-32602,"message":"Archive requests require a personal token"}')), 'old_state');
});
