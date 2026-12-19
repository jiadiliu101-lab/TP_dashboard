import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ---- mock chain: logs at known blocks; three mock servers: paid, free-A (logs primary), free-B (check + calls) ----
const HEAD = 10_000;
const LOG_BLOCKS = [9_100, 9_700, 9_950];
const SUB = '0x287Bc7b9852e2d3977A5ddE8e11A458A40ABFA4F';
const mkLog = (b) => ({address: SUB, topics: ['0x01'], data: '0x', blockNumber: '0x' + b.toString(16), transactionHash: '0x' + b.toString(16).padStart(64, '0'), logIndex: '0x0'});
const PORTS = {paid: 18781, A: 18782, B: 18783};
function mockServer(name) {
  const calls = {}; const opts = {};
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
      const one = (r) => {
        calls[r.method] = (calls[r.method] || 0) + 1;
        if (opts.fail && opts.fail(r)) return {jsonrpc: '2.0', id: r.id, error: {code: -32005, message: 'limit exceeded'}};
        if (r.method === 'eth_blockNumber') return {jsonrpc: '2.0', id: r.id, result: '0x' + (HEAD + (opts.headOffset || 0)).toString(16)};
        if (r.method === 'eth_getLogs') {
          const f = r.params[0]; const lo = parseInt(f.fromBlock, 16), hi = parseInt(f.toBlock, 16);
          const isProj = Array.isArray(f.address);
          let out = isProj ? LOG_BLOCKS.filter((b) => b >= lo && b <= hi).map(mkLog) : [];
          if (opts.dropLogs) out = [];
          return {jsonrpc: '2.0', id: r.id, result: out};
        }
        if (r.method === 'eth_getBlockByNumber') return {jsonrpc: '2.0', id: r.id, result: {timestamp: '0x' + (1_700_000_000 + parseInt(r.params[0], 16)).toString(16)}};
        if (r.method === 'eth_call') return {jsonrpc: '2.0', id: r.id, result: '0x' + '0'.repeat(63) + '5'};
        return {jsonrpc: '2.0', id: r.id, error: {code: -32601, message: 'nope'}};
      };
      const j = JSON.parse(body);
      const out = Array.isArray(j) ? j.map(one) : one(j);
      res.writeHead(200, {'content-type': 'application/json'}); res.end(JSON.stringify(out));
    });
  });
  return new Promise((ok) => srv.listen(PORTS[name], '127.0.0.1', () => ok({srv, calls, opts, url: `http://127.0.0.1:${PORTS[name]}`, name})));
}

let S;
before(async () => {
  // module-level config (RPC urls) is read once at first import, so the mock servers use fixed ports and live for the whole file
  Object.assign(process.env, {BSC_RPC_PRIMARY: 'http://127.0.0.1:18781', TP_FREE_LOGS_URL: 'http://127.0.0.1:18782', TP_FREE_CHECK_URL: 'http://127.0.0.1:18783', TP_FREE_CALL_URL: 'http://127.0.0.1:18783'});
  S = {paid: await mockServer('paid'), a: await mockServer('A'), b: await mockServer('B')};
});
after(() => { for (const s of Object.values(S)) { s.srv.closeAllConnections(); s.srv.close(); } });

async function runIndexerWith({effective, mode = 'free', paidOpts = {}, aOpts = {}, bOpts = {}, startLast = 8_900}) {
  const {paid, a, b} = S;
  for (const [s, o] of [[paid, paidOpts], [a, aOpts], [b, bOpts]]) { for (const k of Object.keys(s.calls)) delete s.calls[k]; for (const k of Object.keys(s.opts)) delete s.opts[k]; Object.assign(s.opts, o); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpcr-'));
  const cwd = process.cwd();
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data/state.json'), JSON.stringify({last: startLast}));
  process.env.TP_RPC_REQUESTED = mode;
  if (effective) process.env.TP_RPC_EFFECTIVE = effective; else delete process.env.TP_RPC_EFFECTIVE;
  process.chdir(dir);
  try {
    const stats = await import('../lib/rpc-stats.mjs');
    const router = await import('../lib/rpc-router.mjs');
    stats.resetRpcStats(); router.resetRouter();
    const idx = await import('../indexer.mjs');
    let st, err = null;
    try { st = await idx.runIndexer(); } catch (e) { err = e; st = {added: -1}; }
    const raw = fs.existsSync(path.join(dir, 'data/raw_logs.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'data/raw_logs.json'))) : [];
    return {st, err, raw, calls: {paid: {...paid.calls}, a: {...a.calls}, b: {...b.calls}}, tiers: stats.getTierStats(), router};
  } finally { process.chdir(cwd); }
}

test('paid mode: nothing touches the free servers', async () => {
  const r = await runIndexerWith({effective: 'paid', mode: 'paid'});
  assert.equal(r.st.added, 3);
  assert.equal(Object.keys(r.calls.a).length, 0); assert.equal(Object.keys(r.calls.b).length, 0);
});

test('free mode: same logs as paid, zero paid calls, free tier counted', async () => {
  const paid = await runIndexerWith({effective: 'paid', mode: 'paid'});
  const free = await runIndexerWith({effective: 'free'});
  assert.equal(free.st.added, 3);
  assert.deepEqual(free.raw.map((l) => l.transactionHash), paid.raw.map((l) => l.transactionHash));
  assert.equal(free.tiers.paid, 0); assert.ok(free.tiers.free > 0); assert.equal(free.tiers.fallbacks, 0);
  assert.equal(Object.keys(free.calls.paid).length, 0);
});

test('free primary returns -32005 (rate limit): auto-switch to paid this run, data kept, next run back to free', async () => {
  const r = await runIndexerWith({effective: 'free', aOpts: {fail: (q) => q.method === 'eth_getLogs'}});
  assert.equal(r.st.added, 3);
  assert.ok(r.tiers.fallbacks >= 1); assert.equal(r.tiers.reasons['-32005'], 1);
  assert.ok((r.calls.paid.eth_getLogs || 0) > 0);
  const r2 = await runIndexerWith({effective: 'free'});
  assert.equal(r2.tiers.paid, 0, '下一轮自动切回免费，付费调用为零');
});

test('suspicious empty getLogs (free nodes disagree): auto-switch to paid, logs kept', async () => {
  const r = await runIndexerWith({effective: 'free', bOpts: {dropLogs: true}});
  assert.equal(r.st.added, 3);
  assert.ok(r.tiers.fallbacks >= 1, '不一致被记录并切付费核对');
});

test('核对节点取区块号失败：用主节点的区块号，本轮不切付费', async () => {
  const r = await runIndexerWith({effective: 'free', bOpts: {fail: (q) => q.method === 'eth_blockNumber'}});
  assert.equal(r.st.added, 3); assert.equal(r.tiers.fallbacks, 0); assert.equal(r.tiers.paid, 0);
  assert.equal(r.tiers.reasons['retry_head_-32005'], 1);
  assert.ok(r.router.freeActive());
});

test('主节点区块号过期（落后 5000 块）：判定落后，本轮日志自动切付费补齐，下一轮回免费', async () => {
  const r = await runIndexerWith({effective: 'free', aOpts: {headOffset: -5000}});
  assert.equal(r.st.added, 3, '日志不能因为过期节点而漏');
  assert.ok((r.calls.paid.eth_blockNumber || 0) > 0, '区块号改用付费节点');
  assert.ok((r.tiers.reasons.head_lag || 0) >= 1 || (r.tiers.reasons.retry_head_lag || 0) >= 1, '记下 head_lag');
  assert.equal(r.router.logsFreeActive(), false);
  assert.ok(r.router.freeActive(), 'eth_call 仍走免费');
});

test('两个免费节点相差不大（100 块）：照常走免费，不切付费', async () => {
  const r = await runIndexerWith({effective: 'free', aOpts: {headOffset: -100}});
  assert.equal(r.st.added, 2, '取较低的区块号：9950 那条在本轮窗口之外，下一轮再读'); assert.equal(r.tiers.fallbacks, 0); assert.equal(r.tiers.paid, 0);
  assert.ok(r.router.logsFreeActive());
});

test('两个免费节点都取不到区块号：本轮日志自动切付费，读待领取仍免费', async () => {
  const r = await runIndexerWith({effective: 'free', aOpts: {fail: (q) => q.method === 'eth_blockNumber'}, bOpts: {fail: (q) => q.method === 'eth_blockNumber'}});
  assert.equal(r.st.added, 3); assert.ok(r.tiers.fallbacks >= 1);
  assert.ok((r.calls.paid.eth_blockNumber || 0) > 0);
  assert.ok(r.router.freeActive(), 'eth_call 仍走免费');
  assert.equal(r.router.logsFreeActive(), false);
});

test('auto mode with a big catch-up gap stays free (no auto paid guard)', async () => {
  const r = await runIndexerWith({effective: 'free', mode: 'auto', startLast: 1_000});
  assert.equal(r.st.added, 3);
  assert.equal(r.tiers.fallbacks, 0); assert.equal(r.tiers.paid, 0);
});

test('free mode keeps free for a big gap (no guard), still correct', async () => {
  const r = await runIndexerWith({effective: 'free', mode: 'free', startLast: 1_000});
  assert.equal(r.st.added, 3); assert.equal(r.tiers.fallbacks, 0); assert.equal(r.tiers.paid, 0);
});

test('核对节点按 100 块拆段；核对节点不可用时这一笔自动切付费，整轮不切', async () => {
  process.env.TP_RPC_EFFECTIVE = 'free';
  const saved = [process.env.TP_FREE_LOGS_URL, process.env.TP_FREE_CHECK_URL];
  process.env.TP_FREE_LOGS_URL = 'https://pri.example'; process.env.TP_FREE_CHECK_URL = 'https://drpc.example';
  const R = await import('../lib/rpc-router.mjs?t=chunk');
  [process.env.TP_FREE_LOGS_URL, process.env.TP_FREE_CHECK_URL] = saved;
  R.resetRouter();
  const calls = [];
  const log = (bn, i) => ({transactionHash: '0x' + bn.toString(16), logIndex: '0x' + i.toString(16), blockNumber: '0x' + bn.toString(16)});
  const okFetch = async (url, init) => {
    const body = JSON.parse(init.body); const f = body.params[0];
    const from = parseInt(f.fromBlock, 16), to = parseInt(f.toBlock, 16);
    calls.push([url.includes('drpc') ? 'chk' : 'pri', from, to]);
    if (url.includes('drpc') && to - from + 1 > 100) return {ok: true, json: async () => ({error: {code: 35, message: 'ranges over 100 blocks are not supported'}})};
    const res = [log(from + 5, 0), log(to, 1)].filter(l => parseInt(l.blockNumber, 16) <= to);
    // 主节点一次返回整段；核对节点每段返回段内的日志
    if (url.includes('drpc')) return {ok: true, json: async () => ({result: [150, 250, 300].filter(b => b >= from && b <= to).map(b => log(b, 0))})};
    return {ok: true, json: async () => ({result: [150, 250, 300].filter(b => b >= from && b <= to).map(b => log(b, 0))})};
  };
  const r = await R.freeLogs({fromBlock: '0x64', toBlock: '0x12b'}, {fetchFn: okFetch}); // 100..299
  assert.equal(r.length, 2);
  assert.deepEqual(calls.filter(c => c[0] === 'chk').map(c => [c[1], c[2]]), [[100, 199], [200, 299]]);
  assert.equal(R.freeActive(), true);
  const badCheck = async (url, init) => url.includes('drpc') ? {ok: false, status: 429, json: async () => ({})} : okFetch(url, init);
  await assert.rejects(() => R.freeLogs({fromBlock: '0x64', toBlock: '0xc7'}, {fetchFn: badCheck}), e => e.reason === 'check_unavailable');
  assert.equal(R.freeActive(), true, '核对节点失败不应切整轮付费');
});

test('drpc 核对限流时换备用核对节点（NodeReal），不走付费', async () => {
  process.env.TP_RPC_EFFECTIVE = 'free';
  const saved = [process.env.TP_FREE_LOGS_URL, process.env.TP_FREE_CHECK_URL, process.env.TP_FREE_CHECK2_URL];
  Object.assign(process.env, {TP_FREE_LOGS_URL: 'https://pri.example', TP_FREE_CHECK_URL: 'https://drpc.example', TP_FREE_CHECK2_URL: 'https://nodereal.example/v1/k'});
  const R = await import('../lib/rpc-router.mjs?t=check2');
  const S = await import('../lib/rpc-stats.mjs');
  [process.env.TP_FREE_LOGS_URL, process.env.TP_FREE_CHECK_URL, process.env.TP_FREE_CHECK2_URL] = saved;
  if (saved[2] === undefined) delete process.env.TP_FREE_CHECK2_URL;
  R.resetRouter(); S.resetRpcStats();
  const seen = [];
  const lg = (b) => ({transactionHash: '0x' + b.toString(16), logIndex: '0x0', blockNumber: '0x' + b.toString(16)});
  const fetchFn = async (url, init) => {
    seen.push(url.includes('drpc') ? 'drpc' : url.includes('nodereal') ? 'nodereal' : 'pri');
    if (url.includes('drpc')) return {ok: false, status: 429, json: async () => ({})};
    const f = JSON.parse(init.body).params[0]; const lo = parseInt(f.fromBlock, 16), hi = parseInt(f.toBlock, 16);
    return {ok: true, json: async () => ({result: [150, 250].filter((b) => b >= lo && b <= hi).map(lg)})};
  };
  const r = await R.freeLogs({fromBlock: '0x64', toBlock: '0x12b'}, {fetchFn});
  assert.equal(r.length, 2);
  assert.ok(seen.includes('nodereal'));
  assert.equal(S.getTierStats().fallbacks, 0);
  assert.equal(S.getTierStats().reasons.retry_check_429, 1);
  assert.ok(R.logsFreeActive());
  // 备用节点数据对不上：判不一致、自动切付费核对
  R.resetRouter(); S.resetRpcStats();
  const bad = async (url, init) => url.includes('nodereal') ? {ok: true, json: async () => ({result: []})} : fetchFn(url, init);
  await assert.rejects(() => R.freeLogs({fromBlock: '0x64', toBlock: '0x12b'}, {fetchFn: bad}), (e) => e.reason === 'logs_mismatch');
  delete process.env.TP_RPC_EFFECTIVE; R.resetRouter();
});
