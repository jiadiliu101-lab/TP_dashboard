// Node NODE_A word0 can be a discounted book value (e.g. 990.099 = 1000/1.01).
// Count the USDT the user actually transferred into BIND, from cached Transfer logs.
export const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const NODE_PRICE_USDT = 1000;

export function addrTopic(addr) {
  return '0x' + String(addr).slice(2).toLowerCase().padStart(64, '0');
}

export function humanUnits(data) {
  return Number(BigInt(data)) / 1e18;
}

export function bindInflowByTx(raw, {USDT, BIND}, transferTopic = TRANSFER) {
  const usdt = String(USDT).toLowerCase();
  const toBind = addrTopic(BIND);
  const topic0 = transferTopic.toLowerCase();
  const by = {};
  for (const l of raw) {
    if ((l.address || '').toLowerCase() !== usdt) continue;
    if ((l.topics?.[0] || '').toLowerCase() !== topic0) continue;
    if ((l.topics?.[2] || '').toLowerCase() !== toBind) continue;
    const tx = l.transactionHash;
    by[tx] = (by[tx] || 0) + humanUnits(l.data);
  }
  return by;
}

// Observed book values: 1000/1.01, 1000/1.03, 1000/1.035, 1000/1.04.
export function looksLikePricedNode(eventValue) {
  if (eventValue == null || !Number.isFinite(Number(eventValue))) return false;
  const ev = Number(eventValue);
  if (Math.abs(ev - NODE_PRICE_USDT) < 1e-6) return true;
  return ev >= 950 && ev < NODE_PRICE_USDT - 1e-6;
}

export function nodePaidAmount(eventValue, paidInflow) {
  if (paidInflow && paidInflow > 0) return paidInflow;
  if (looksLikePricedNode(eventValue)) return NODE_PRICE_USDT;
  return eventValue;
}

export function pendingFields(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/pending|locked/i.test(k)) out[k] = v;
  }
  return out;
}
