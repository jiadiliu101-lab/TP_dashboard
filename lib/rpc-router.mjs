// Free-first RPC routing (2026-12-20 口径): every run starts free; free failure auto-switches
// to paid for the rest of that call/run to protect data; next run starts free again (auto switch-back).
// Manual panel switch retained: paid = paid only. eth_call: free pool rotation; getLogs: primary + cross-check.
import {recordRpc, recordFallback, recordRetry} from './rpc-stats.mjs';

// Env overrides exist for tests only.
export const FREE = {
  // 2026-12-04：48.club 改成只给最近 250 个区块的 getLogs，每次刷新都失败并把整轮切到付费。改为：
  // publicnode 做主（500 块一段），drpc 免费档做核对（最多 100 块一段，自动拆小段）。
  logsPrimary: process.env.TP_FREE_LOGS_URL || 'https://bsc-rpc.publicnode.com',
  logsCheck: process.env.TP_FREE_CHECK_URL || 'https://bsc.drpc.org',
  logsCheck2: process.env.TP_FREE_CHECK2_URL || '',   // 备用核对节点（NodeReal 免费档，带密钥，存在仓库密钥里）：drpc 限流时顶上
};
// eth_call / 区块查询的免费节点池（2026-12-05 实测）：一个节点失败（限流、读不到旧区块、超时）就换下一个，
// 全部失败才让这一笔走付费；连续 ALL_FAIL_FLIP 笔都全部失败，才把整轮切到付费。
// maxBatch = 一次批量最多几条（官方 dataseed 批量 80 条会被限流，15 条可以）。publicnode / blastapi 能读几小时前的旧区块，其余只读最近区块。
export const CALL_POOL = process.env.TP_FREE_CALL_URL
  ? [{url: process.env.TP_FREE_CALL_URL, maxBatch: 80}] // tests
  : [
    {url: 'https://bsc-rpc.publicnode.com', maxBatch: 80},
    {url: 'https://bsc.rpc.blxrbdn.com', maxBatch: 80},
    {url: 'https://bsc-mainnet.public.blastapi.io', maxBatch: 80},
    {url: 'https://bsc-dataseed.bnbchain.org', maxBatch: 15},
    {url: 'https://bsc-dataseed2.bnbchain.org', maxBatch: 15},
    {url: 'https://bsc-dataseed1.defibit.io', maxBatch: 15},
    {url: 'https://bsc-dataseed1.ninicoin.io', maxBatch: 15},
  ];
export const ALL_FAIL_FLIP = 3;
const COOL_MS = 60_000; // 限流 / 超时的节点歇 60 秒
export const FREE_CHUNK = 500;      // blocks per free getLogs on the primary (publicnode)
export const CHECK_CHUNK = Number(process.env.TP_FREE_CHECK_CHUNK || 100); // drpc free plan: ranges over 100 blocks are refused
export const CHECK2_CHUNK = Number(process.env.TP_FREE_CHECK2_CHUNK || 500);
export const FREE_HEAD_MARGIN = 10; // blocks behind head so both free nodes already have them
export const CATCHUP_BLOCKS = 6000; // auto: a larger gap than this goes straight to paid
export const HEAD_LAG_BLOCKS = Number(process.env.TP_HEAD_LAG_BLOCKS || 600); // 免费节点的区块号比池里其他节点落后超过这么多块（约 4.5 分钟）就算过期

let paidOnly = false;      // 整轮付费（只在免费节点池连续全失败时）
let logsPaidOnly = false;  // 只有日志（getLogs / 区块号）这条线改走付费；读待领取照样走免费节点池
let forcedWhy = null;
let rr = 0;               // 轮流起点，让各免费节点分摊
let allFailStreak = 0;
const coolUntil = new Map();
export class FreeFail extends Error { constructor(m, reason) { super(m); this.reason = reason; } }

export const mode = () => (process.env.TP_RPC_REQUESTED || 'paid');
export function freeActive() { return process.env.TP_RPC_EFFECTIVE === 'free' && !paidOnly; }
export function logsFreeActive() { return freeActive() && !logsPaidOnly; }
export function resetRouter() { paidOnly = false; logsPaidOnly = false; forcedWhy = null; rr = 0; allFailStreak = 0; coolUntil.clear(); retryLogs = 0; }
export function resetCooldown() { coolUntil.clear(); }
export function isPaidOnly() { return paidOnly; }

export function fallbackTo(reason) {
  if (paidOnly) return; // parallel in-flight calls failing together are one event
  console.log(`rpc_fallback ${reason} -> paid for the rest of this run (next run back to free)`);
  paidOnly = true;
  recordFallback(reason);
}
/** 日志这条线失败：本轮剩下的 getLogs 走付费，读待领取不受影响。 */
export function logsFallback(reason) {
  if (logsPaidOnly || paidOnly) return;
  console.log(`rpc_fallback ${reason} -> paid getLogs for the rest of this run (next run back to free; eth_call stays free)`);
  logsPaidOnly = true;
  recordFallback(reason);
}
/** Not a failure: this run's remaining work goes to paid (catch-up, guard). Counted as a reason, not as a fallback event. */
export function forcePaid(reason) { if (!logsPaidOnly) { logsPaidOnly = true; forcedWhy = reason; console.log(`rpc_paid_guard ${reason}: this run's getLogs use paid`); } }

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
    if (!noRecord) logsFallback(reason);
    throw new FreeFail(String(e && e.message || e), reason);
  }
}

function poolOrder(now = Date.now()) {
  const n = CALL_POOL.length, start = rr++ % n, out = [];
  const all = [];
  for (let k = 0; k < n; k++) { const node = CALL_POOL[(start + k) % n]; all.push(node); if ((coolUntil.get(node.url) || 0) <= now) out.push(node); }
  return out.length ? out : all; // 全都在歇：照样挨个再试，不直接判失败
}
let retryLogs = 0;
function nodeFailed(node, reason, msg = '') {
  if (retryLogs < 8) { retryLogs++; console.log(`rpc_retry ${reason} ${node.url} ${String(msg).slice(0, 160)}`); }
  // 读不到旧区块 / 空结果只跟这一笔有关，不歇；其余（限流、超时、报错）歇 60 秒
  if (reason !== 'old_state' && reason !== 'null_result') coolUntil.set(node.url, Date.now() + COOL_MS);
  recordRetry(reason);
}
function allFailed(reason, msg) {
  if (++allFailStreak >= ALL_FAIL_FLIP) fallbackTo(reason); else recordFallback(reason);
  throw new FreeFail(msg, reason);
}

/** eth_call / 区块查询：免费节点池轮流，失败换下一个；全部失败才 FreeFail（这一笔走付费）。 */
export async function freeRpc(method, params, {timeout = 15000, allowNull = false, fetchFn} = {}) {
  let last = 'error', msg = '';
  for (const node of poolOrder()) {
    try {
      recordRpc(method, node.url);
      const res = unwrap(await post(node.url, {jsonrpc: '2.0', id: 1, method, params}, timeout, fetchFn));
      if (res == null && !allowNull) throw new Error('null_result');
      allFailStreak = 0;
      return res;
    } catch (e) { last = classify(e); msg = String(e && e.message || e); nodeFailed(node, last, msg); }
  }
  return allFailed(last, msg);
}

async function batchOn(node, reqs, timeout, fetchFn) {
  const out = [];
  for (let i = 0; i < reqs.length; i += node.maxBatch) {
    const part = reqs.slice(i, i + node.maxBatch);
    for (const r of part) recordRpc(r.method, node.url);
    const j = await post(node.url, part, timeout, fetchFn);
    if (!Array.isArray(j) || j.length !== part.length) throw new Error('batch_shape');
    const want = new Set(part.map((r) => r.id));
    for (const it of j) {
      if (it.error || it.result == null) throw new Error(it.error ? JSON.stringify(it.error) : 'null_result');
      if (!want.has(it.id)) throw new Error('batch_shape');
    }
    out.push(...j);
  }
  return out;
}

/** Free batch: 节点池轮流（按各节点的批量上限拆小批）；每一条都要成功、id 对得上，否则换下一个节点。 */
export async function freeBatch(reqs, {timeout = 30000, fetchFn} = {}) {
  let last = 'error', msg = '';
  for (const node of poolOrder()) {
    try { const out = await batchOn(node, reqs, timeout, fetchFn); allFailStreak = 0; return out; }
    catch (e) { last = classify(e); msg = String(e && e.message || e); nodeFailed(node, last, msg); }
  }
  return allFailed(last, msg);
}

/** Run `freeFn` when free is active; on FreeFail (already counted) run `paidFn`. */
export async function routed(freeFn, paidFn) {
  if (process.env.TP_RPC_EFFECTIVE === 'paid') return paidFn(); // And 手动切付费
  if (!freeActive()) return paidFn(); // 本轮免费已判定不可用：本轮剩余走付费，下一轮 resetRouter 后自动回免费
  try { return await freeFn(); }
  catch (e) { if (!(e instanceof FreeFail)) throw e; return paidFn(); } // 免费失败自动切付费保数据
}


/** Settle two parallel free calls: record ONE fallback if either failed. */
async function both(a, b) {
  const [x, y] = await Promise.allSettled([a, b]);
  const bad = x.status === 'rejected' ? x.reason : (y.status === 'rejected' ? y.reason : null);
  if (bad) { logsFallback(bad.reason || classify(bad)); throw new FreeFail(String(bad.message || bad), bad.reason); }
  return [x.value, y.value];
}

/** Head block for free getLogs: the lower of both free nodes minus a margin; if one of them is rate-limited, the other one alone. */
export async function freeHead({fetchFn} = {}) {
  if (!logsFreeActive()) throw new FreeFail('logs paid', 'logs_paid');
  const [x, y] = await Promise.allSettled([
    freeCall(FREE.logsPrimary, 'eth_blockNumber', [], {noRecord: true, fetchFn}),
    freeCall(FREE.logsCheck, 'eth_blockNumber', [], {noRecord: true, fetchFn}),
  ]);
  const hs = [x, y].filter((r) => r.status === 'fulfilled').map((r) => parseInt(r.value, 16)).filter(Number.isFinite);
  if (!hs.length) { const bad = x.reason || y.reason; logsFallback(bad?.reason || classify(bad)); throw new FreeFail(String(bad?.message || bad), bad?.reason); }
  if (hs.length === 1) recordRetry('head_' + ((x.status === 'rejected' ? x.reason : y.reason)?.reason || 'error'));
  // 免费节点会悄悄返回过期的区块号（2026-12-19：有节点停在旧区块约 2.5 小时，取较低值就让新合约数据一直不更新）。
  // 再问池里一个节点；任一节点比最高的落后超过 HEAD_LAG_BLOCKS，这一轮区块号和日志改走付费（读待领取不受影响）。
  let ref = Math.max(...hs);
  try {
    const node = poolOrder()[0];
    if (node) { const v = parseInt(await freeCall(node.url, 'eth_blockNumber', [], {noRecord: true, fetchFn}), 16); if (Number.isFinite(v)) ref = Math.max(ref, v); }
  } catch { /* 参照节点读不到不影响，只用已有的两个 */ }
  const lag = ref - Math.min(...hs);
  if (lag > HEAD_LAG_BLOCKS) {
    recordRetry('head_lag');
    logsFallback('head_lag');
    throw new FreeFail(`free head lagging ${lag} blocks`, 'head_lag');
  }
  return Math.min(...hs) - FREE_HEAD_MARGIN;
}

const keyOf = (l) => `${l.transactionHash}:${parseInt(l.logIndex, 16)}`;
/** Check-node getLogs split into ≤CHECK_CHUNK-block pieces (drpc free plan caps the range). */
async function checkLogs(filter, {fetchFn, url = FREE.logsCheck, chunk = CHECK_CHUNK} = {}) {
  const from = parseInt(filter.fromBlock, 16), to = parseInt(filter.toBlock, 16);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to - from + 1 <= chunk)
    return freeCall(url, 'eth_getLogs', [filter], {timeout: 25000, noRecord: true, fetchFn});
  const out = [];
  for (let f = from; f <= to; f += chunk) {
    const t = Math.min(to, f + chunk - 1);
    const part = await freeCall(url, 'eth_getLogs', [{...filter, fromBlock: '0x' + f.toString(16), toBlock: '0x' + t.toString(16)}], {timeout: 25000, noRecord: true, fetchFn});
    if (!Array.isArray(part)) return part;
    out.push(...part);
  }
  return out;
}
/** 核对：先 drpc；drpc 不可用（限流等）且配了备用核对节点时，换备用节点核对。 */
async function checkWithBackup(filter, {fetchFn} = {}) {
  try { return await checkLogs(filter, {fetchFn}); }
  catch (e) {
    if (!FREE.logsCheck2) throw e;
    recordRetry('check_' + (e?.reason || classify(e)));
    return checkLogs(filter, {fetchFn, url: FREE.logsCheck2, chunk: CHECK2_CHUNK});
  }
}
/** getLogs from publicnode, cross-checked against drpc; any difference (incl. one side empty) falls back to paid.
 *  If only the check node is unavailable (rate limit etc.), this one getLogs goes to paid but the run stays free (eth_call is the big cost). */
export async function freeLogs(filter, {fetchFn} = {}) {
  if (!logsFreeActive()) throw new FreeFail('logs paid', 'logs_paid');
  const [x, y] = await Promise.allSettled([
    freeCall(FREE.logsPrimary, 'eth_getLogs', [filter], {timeout: 25000, noRecord: true, fetchFn}),
    checkWithBackup(filter, {fetchFn}),
  ]);
  if (x.status === 'rejected') { const r = x.reason; logsFallback(r.reason || classify(r)); throw new FreeFail(String(r.message || r), r.reason); }
  if (y.status === 'rejected') { recordFallback('check_' + (y.reason?.reason || 'error')); throw new FreeFail('check unavailable', 'check_unavailable'); }
  const a = x.value, b = y.value;
  if (!Array.isArray(a) || !Array.isArray(b)) { logsFallback('logs_mismatch'); throw new FreeFail('mismatch shape', 'logs_mismatch'); }
  const ka = new Set(a.map(keyOf)), kb = new Set(b.map(keyOf));
  if (ka.size !== kb.size || [...ka].some((k) => !kb.has(k))) { logsFallback('logs_mismatch'); throw new FreeFail('mismatch', 'logs_mismatch'); }
  return a;
}
