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
    const st = await idx.runIndexer();
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'data/raw_logs.json')));
    return {st, raw, calls: {paid: {...paid.calls}, a: {...a.calls}, b: {...b.calls}}, tiers: stats.getTierStats(), router};
  } finally { process.chdir(cwd); }
}

test('paid mode: nothing touches the free servers', async () => {
  const r = await runIndexerWith({effective: null, mode: 'paid'});
  assert.equal(r.st.added, 3);
  assert.equal(Object.keys(r.calls.a).length, 0); assert.equal(Object.keys(r.calls.b).length, 0);
});

test('free mode: same logs as paid, zero paid calls, free tier counted', async () => {
  const paid = await runIndexerWith({effective: null, mode: 'paid'});
  const free = await runIndexerWith({effective: 'free'});
  assert.equal(free.st.added, 3);
  assert.deepEqual(free.raw.map((l) => l.transactionHash), paid.raw.map((l) => l.transactionHash));
  assert.equal(free.tiers.paid, 0); assert.ok(free.tiers.free > 0); assert.equal(free.tiers.fallbacks, 0);
  assert.equal(Object.keys(free.calls.paid).length, 0);
});

test('free primary returns -32005 (rate limit): immediate fallback to paid, same data, reason counted', async () => {
  const r = await runIndexerWith({effective: 'free', aOpts: {fail: (q) => q.method === 'eth_getLogs'}});
  assert.equal(r.st.added, 3);
  assert.equal(r.tiers.fallbacks, 1); assert.equal(r.tiers.reasons['-32005'], 1);
  assert.ok((r.calls.paid.eth_getLogs || 0) > 0);
});

test('suspicious empty getLogs (free nodes disagree): falls back to paid and keeps the logs', async () => {
  const r = await runIndexerWith({effective: 'free', bOpts: {dropLogs: true}});
  assert.equal(r.st.added, 3);
  assert.equal(r.tiers.reasons.logs_mismatch, 1);
});

test('free head error falls back to paid head', async () => {
  const r = await runIndexerWith({effective: 'free', bOpts: {fail: (q) => q.method === 'eth_blockNumber'}});
  assert.equal(r.st.added, 3); assert.ok(r.tiers.fallbacks >= 1);
  assert.ok((r.calls.paid.eth_blockNumber || 0) > 0);
});

test('auto mode with a big catch-up gap goes straight to paid (guard, not a fallback)', async () => {
  const r = await runIndexerWith({effective: 'free', mode: 'auto', startLast: 1_000});
  assert.equal(r.st.added, 3);
  assert.equal(r.tiers.fallbacks, 0);
  assert.ok((r.calls.paid.eth_getLogs || 0) > 0); assert.equal(Object.keys(r.calls.a).filter((k) => k === 'eth_getLogs').length, 0);
});

test('free mode keeps free for a big gap (no guard), still correct', async () => {
  const r = await runIndexerWith({effective: 'free', mode: 'free', startLast: 1_000});
  assert.equal(r.st.added, 3); assert.equal(r.tiers.fallbacks, 0); assert.equal(r.tiers.paid, 0);
});
