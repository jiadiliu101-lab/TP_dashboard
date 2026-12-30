// Count JSON-RPC method calls in this process (for Actions log measurement).
// Each call is also tagged paid (the BSC_RPC_PRIMARY node) or free (everything else); fallbacks from free to paid are counted by reason.
import fs from 'fs';
const counts = Object.create(null);
const tiers = {paid: 0, free: 0, nodereal: 0};
let fallbacks = 0;
const reasons = Object.create(null);

export function tierOf(url) {
  const p = process.env.BSC_RPC_PRIMARY;
  if (p && url && String(url) === p) return 'paid';
  // NodeReal free tier has its own CU quota and can bill on overage; it used to be
  // counted as plain 'free', so overage was invisible in rpc_stats. Count it apart
  // (host match only; the keyed URL itself is never logged).
  const check2 = process.env.TP_FREE_CHECK2_URL;
  if (url && ((check2 && String(url) === check2) || /nodereal/i.test(String(url)))) return 'nodereal';
  return 'free';
}

export const isPaidUrl = (url) => tierOf(url) === 'paid';
/** 2026-12-20 口径：免费优先，免费失败自动切付费保数据，下一轮自动切回免费；手动开关保留。
 *  free/auto（默认）: 免费在前、付费最后兜底；paid（And 手动）: 只用付费节点。 */
export function rpcUrlsForMode(urls) {
  const paid = process.env.BSC_RPC_PRIMARY;
  if (process.env.TP_RPC_EFFECTIVE === 'paid') return paid ? [paid] : urls;
  return [...urls.filter((u) => !isPaidUrl(u)), ...urls.filter((u) => isPaidUrl(u))];
}

export function recordRpc(method, url) {
  const key = method || 'unknown';
  counts[key] = (counts[key] || 0) + 1;
  if (url) tiers[tierOf(url)]++;
}

export function recordFallback(reason) {
  fallbacks++;
  const k = String(reason || 'other').slice(0, 40);
  reasons[k] = (reasons[k] || 0) + 1;
}

/** A free node failed but another free node took over (not a paid fallback). Shown as reasons.retry_<why>. */
export function recordRetry(reason) {
  const k = 'retry_' + String(reason || 'other').slice(0, 34);
  reasons[k] = (reasons[k] || 0) + 1;
}

export function resetRpcStats() {
  for (const k of Object.keys(counts)) delete counts[k];
  tiers.paid = 0; tiers.free = 0; tiers.nodereal = 0; fallbacks = 0;
  for (const k of Object.keys(reasons)) delete reasons[k];
}

export function getRpcStats() {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return {...counts, total};
}

export function getTierStats() {
  return {paid: tiers.paid, free: tiers.free, nodereal: tiers.nodereal, fallbacks, reasons: {...reasons}};
}

export function logRpcStats(label) {
  const stats = getRpcStats();
  const parts = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`);
  const t = getTierStats();
  const rs = Object.entries(t.reasons).map(([k, v]) => `${k}:${v}`).join(',');
  console.log(`rpc_stats ${label} ${parts.join(' ') || '(none)'} total=${stats.total} paid=${t.paid} free=${t.free} nodereal=${t.nodereal} fallbacks=${t.fallbacks}${rs ? ' reasons=' + rs : ''}`);
  try { fs.mkdirSync('data', {recursive: true}); fs.writeFileSync(`data/rpc_stats_${label}.json`, JSON.stringify({label, total: stats.total, ...t, at: Math.floor(Date.now() / 1000)})); } catch {}
  return stats;
}
