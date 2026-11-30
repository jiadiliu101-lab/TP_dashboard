// Count JSON-RPC method calls in this process (for Actions log measurement).
const counts = Object.create(null);

export function recordRpc(method) {
  const key = method || 'unknown';
  counts[key] = (counts[key] || 0) + 1;
}

export function resetRpcStats() {
  for (const k of Object.keys(counts)) delete counts[k];
}

export function getRpcStats() {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return {...counts, total};
}

export function logRpcStats(label) {
  const stats = getRpcStats();
  const parts = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`);
  console.log(`rpc_stats ${label} ${parts.join(' ') || '(none)'} total=${stats.total}`);
  return stats;
}
