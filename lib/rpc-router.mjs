// Free-first RPC routing for the refresh pipeline. Active only when TP_RPC_EFFECTIVE=free (set by publish.mjs from the panel switch);
// otherwise every function here is a no-op and the old paid-first code runs unchanged.
// Any free failure (429, -32005, timeout, null/mismatching result) falls back to paid for that call, flips the process to paid for the
// rest of the run, and is counted in rpc_stats.
import {recordRpc, recordFallback} from './rpc-stats.mjs';

// Env overrides exist for tests only.
export const FREE = {
  // 2026-12-04：48.club 改成只给最近 250 个区块的 getLogs，每次刷新都失败并把整轮切到付费。改为：
  // publicnode 做主（500 块一段），drpc 免费档做核对（最多 100 块一段，自动拆小段）。
  logsPrimary: process.env.TP_FREE_LOGS_URL || 'https://bsc-rpc.publicnode.com',
  logsCheck: process.env.TP_FREE_CHECK_URL || 'https://bsc.drpc.org',
  call: process.env.TP_FREE_CALL_URL || 'https://bsc-rpc.publicnode.com',        // eth_call / batches / blocks
};
export const FREE_CHUNK = 500;      // blocks per free getLogs on the primary (publicnode)
export const CHECK_CHUNK = Number(process.env.TP_FREE_CHECK_CHUNK || 100); // drpc free plan: ranges over 100 blocks are refused
export const FREE_HEAD_MARGIN = 10; // blocks behind head so both free nodes already have them
export const CATCHUP_BLOCKS = 6000; // auto: a larger gap than this goes straight to paid

let paidOnly = false;
let forcedWhy = null;
export class FreeFail extends Error { constructor(m, reason) { super(m); this.reason = reason; } }

export const mode = () => (process.env.TP_RPC_REQUESTED || 'paid');
export function freeActive() { return process.env.TP_RPC_EFFECTIVE === 'free' && !paidOnly; }
export function resetRouter() { paidOnly = false; forcedWhy = null; }
export function isPaidOnly() { return paidOnly; }

export function fallbackTo(reason) {
  if (paidOnly) return; // parallel in-flight calls failing together are one event
  console.log(`rpc_fallback ${reason} -> paid for the rest of this run`);
  paidOnly = true;
  recordFallback(reason);
}
/** Not a failure: this run's remaining work goes to paid (catch-up, guard). Counted as a reason, not as a fallback event. */
export function forcePaid(reason) { if (!paidOnly) { paidOnly = true; forcedWhy = reason; console.log(`rpc_paid_guard ${reason}: this run uses paid`); } }

export function classify(e) {
  const m = String((e && (e.message || e.name)) || e || '');
  if (/429|too many|rate.?limit/i.test(m)) return '429';
  if (/-32005|limit exceeded/i.test(m)) return '-32005';
  if (/abort|timeout|timed out/i.test(m)) return 'timeout';
  if (/missing trie|state.*(not available|pruned)|header not found|historical state|archive requests|-32000/i.test(m)) return 'old_state'; // free nodes keep recent state only
  if (/mismatch/i.test(m)) return 'logs_mismatch';
  if (/null_result/i.test(m)) return 'null_result';
  if (/http\d+/i.test(m)) return (m.match(/http\d+/i) || ['http'])[0].toLowerCase();
  return 'error';
}

async function post(url, body, timeout, fetchFn = globalThis.fetch) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetchFn(url, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), signal: ac.signal});
    if (!r.ok) throw new Error('http' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

function unwrap(j) {
  if (!j || j.error) throw new Error(JSON.stringify((j && j.error) || 'empty'));
  return j.result;
}

/** One free JSON-RPC call (no retry). Throws FreeFail after recording the fallback. */
export async function freeCall(url, method, params, {timeout = 15000, allowNull = false, fetchFn, noRecord = false} = {}) {
  try {
    recordRpc(method, url);
    const res = unwrap(await post(url, {jsonrpc: '2.0', id: 1, method, params}, timeout, fetchFn));
    if (res == null && !allowNull) throw new Error('null_result');
    return res;
  } catch (e) {
    const reason = classify(e);
    if (process.env.TP_RPC_DEBUG) console.log('DBGERR', String(e && e.stack));
    if (!noRecord) fallbackTo(reason);
    throw new FreeFail(String(e && e.message || e), reason);
  }
}

/** Free batch: every item must succeed and ids must match, else fallback. */
export async function freeBatch(reqs, {timeout = 30000, fetchFn} = {}) {
  const url = FREE.call;
  try {
    for (const r of reqs) recordRpc(r.method, url);
    const j = await post(url, reqs, timeout, fetchFn);
    if (!Array.isArray(j) || j.length !== reqs.length) throw new Error('batch_shape');
    for (const it of j) if (it.error || it.result == null) throw new Error(it.error ? JSON.stringify(it.error) : 'null_result');
    return j;
  } catch (e) {
    const reason = classify(e);
    fallbackTo(reason);
    throw new FreeFail(String(e && e.message || e), reason);
  }
}

/** Run `freeFn` when free is active; on FreeFail (already counted) run `paidFn`. */
export async function routed(freeFn, paidFn) {
  if (!freeActive()) return paidFn();
  try { return await freeFn(); }
  catch (e) { if (!(e instanceof FreeFail)) throw e; return paidFn(); }
}

export const freeRpc = (method, params, opts) => freeCall(FREE.call, method, params, opts);

/** Settle two parallel free calls: record ONE fallback if either failed. */
async function both(a, b) {
  const [x, y] = await Promise.allSettled([a, b]);
  const bad = x.status === 'rejected' ? x.reason : (y.status === 'rejected' ? y.reason : null);
  if (bad) { fallbackTo(bad.reason || classify(bad)); throw new FreeFail(String(bad.message || bad), bad.reason); }
  return [x.value, y.value];
}

/** Head block for free getLogs: the lower of both free nodes minus a margin. */
export async function freeHead({fetchFn} = {}) {
  const [a, b] = await both(
    freeCall(FREE.logsPrimary, 'eth_blockNumber', [], {noRecord: true, fetchFn}),
    freeCall(FREE.logsCheck, 'eth_blockNumber', [], {noRecord: true, fetchFn}),
  );
  return Math.min(parseInt(a, 16), parseInt(b, 16)) - FREE_HEAD_MARGIN;
}

const keyOf = (l) => `${l.transactionHash}:${parseInt(l.logIndex, 16)}`;
/** Check-node getLogs split into ≤CHECK_CHUNK-block pieces (drpc free plan caps the range). */
async function checkLogs(filter, {fetchFn} = {}) {
  const from = parseInt(filter.fromBlock, 16), to = parseInt(filter.toBlock, 16);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to - from + 1 <= CHECK_CHUNK)
    return freeCall(FREE.logsCheck, 'eth_getLogs', [filter], {timeout: 25000, noRecord: true, fetchFn});
  const out = [];
  for (let f = from; f <= to; f += CHECK_CHUNK) {
    const t = Math.min(to, f + CHECK_CHUNK - 1);
    const part = await freeCall(FREE.logsCheck, 'eth_getLogs', [{...filter, fromBlock: '0x' + f.toString(16), toBlock: '0x' + t.toString(16)}], {timeout: 25000, noRecord: true, fetchFn});
    if (!Array.isArray(part)) return part;
    out.push(...part);
  }
  return out;
}
/** getLogs from publicnode, cross-checked against drpc; any difference (incl. one side empty) falls back to paid.
 *  If only the check node is unavailable (rate limit etc.), this one getLogs goes to paid but the run stays free (eth_call is the big cost). */
export async function freeLogs(filter, {fetchFn} = {}) {
  const [x, y] = await Promise.allSettled([
    freeCall(FREE.logsPrimary, 'eth_getLogs', [filter], {timeout: 25000, noRecord: true, fetchFn}),
    checkLogs(filter, {fetchFn}),
  ]);
  if (x.status === 'rejected') { const r = x.reason; fallbackTo(r.reason || classify(r)); throw new FreeFail(String(r.message || r), r.reason); }
  if (y.status === 'rejected') { recordFallback('check_' + (y.reason?.reason || 'error')); throw new FreeFail('check unavailable', 'check_unavailable'); }
  const a = x.value, b = y.value;
  if (!Array.isArray(a) || !Array.isArray(b)) { fallbackTo('logs_mismatch'); throw new FreeFail('mismatch shape', 'logs_mismatch'); }
  const ka = new Set(a.map(keyOf)), kb = new Set(b.map(keyOf));
  if (ka.size !== kb.size || [...ka].some((k) => !kb.has(k))) { fallbackTo('logs_mismatch'); throw new FreeFail('mismatch', 'logs_mismatch'); }
  return a;
}
