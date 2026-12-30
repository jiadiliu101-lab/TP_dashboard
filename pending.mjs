// Read-only claimable balances via eth_call.
// USDT 待领取 = 认购合约 pendingUSDT(address)（含推荐奖及合格节点额外可领）
// TP 待领取  = 认购合约 pendingTP(address) + 绑定合约 giftAccount(address)[0]（已释放未领的赠送）
// TP 尚未释放 = giftAccount(address)[1]
import fs from 'fs';
import {RPCS, C} from './config.mjs';
import {recordRpc, rpcUrlsForMode} from './lib/rpc-stats.mjs';
import {previousCutPending} from './lib/pending-sidecar.mjs';
import * as R from './lib/rpc-router.mjs';

const SEL = {
  pendingUSDT: '0xbcfb498c',
  pendingTP: '0xc8709759',
  giftAccount: '0xee519d74',
  balanceOf: '0x70a08231',
};
const START_DIR = 'data/pending_start';

let ri = 0;
async function rpc(method, params, {timeout = 20000} = {}) {
  if (R.freeActive()) {
    try { return await R.freeRpc(method, params, {timeout}); }
    catch (e) { if (!(e instanceof R.FreeFail)) throw e; }
  }
  let last;
  for (let i = 0; i < 8; i++) {
    const urls = rpcUrlsForMode(RPCS); const url = urls[(ri + i) % urls.length];
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), timeout);
      recordRpc(method, url);
      const r = await fetch(url, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
        signal: ac.signal,
      });
      clearTimeout(t);
      const j = await r.json();
      if (j.error) throw new Error(JSON.stringify(j.error));
      ri = (ri + i) % urls.length;
      return j.result;
    } catch (e) {
      last = e;
      await new Promise(r => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw last;
}

async function rpcBatch(reqs, {timeout = 40000} = {}) {
  // reqs: [{method, params, id}]
  if (R.freeActive()) {
    try { return await R.freeBatch(reqs, {timeout}); }
    catch (e) { if (!(e instanceof R.FreeFail)) throw e; }
  }
  let last;
  for (let i = 0; i < 6; i++) {
    const urls = rpcUrlsForMode(RPCS); const url = urls[(ri + i) % urls.length];
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), timeout);
      for (const req of reqs) recordRpc(req.method, url);
      const r = await fetch(url, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify(reqs),
        signal: ac.signal,
      });
      clearTimeout(t);
      const j = await r.json();
      if (!Array.isArray(j)) throw new Error('batch not array');
      ri = (ri + i) % urls.length;
      return j;
    } catch (e) {
      last = e;
      await new Promise(r => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw last;
}

function padAddr(a) {
  return a.replace(/^0x/, '').toLowerCase().padStart(64, '0');
}
function callData(sel, addr) {
  return sel + padAddr(addr);
}
function words(hex) {
  const h = (hex || '0x').replace(/^0x/, '');
  if (!h) return [];
  return h.match(/.{1,64}/g) || [];
}
function asUnits(word) {
  if (!word) return 0;
  const n = BigInt('0x' + word);
  if (n === 0n) return 0;
  return Number(n) / 1e18;
}
const num = (n, d = 6) => Math.round((Number(n) || 0) * (10 ** d)) / (10 ** d);

function tag(block) {
  if (block == null || block === 'latest') return 'latest';
  if (typeof block === 'string' && block.startsWith('0x')) return block;
  return '0x' + Number(block).toString(16);
}

async function callMany(to, sel, addrs, blockTag, decode) {
  const out = {};
  const chunk = 80;
  const inflight = 2; // was 3, and fields ran in parallel: 9x80-call bursts tripped free-node rate limits -> paid flip
  let i = 0;
  async function runChunk(start) {
    const slice = addrs.slice(start, start + chunk);
    if (!slice.length) return;
    const reqs = slice.map((a, k) => ({
      jsonrpc: '2.0',
      id: start + k + 1,
      method: 'eth_call',
      params: [{to, data: callData(sel, a)}, blockTag],
    }));
    let results;
    try {
      results = await rpcBatch(reqs);
    } catch {
      // fallback: individual calls
      results = [];
      for (let k = 0; k < slice.length; k++) {
        try {
          const r = await rpc('eth_call', [{to, data: callData(sel, slice[k])}, blockTag]);
          results.push({id: start + k + 1, result: r});
        } catch {
          results.push({id: start + k + 1, result: '0x'});
        }
      }
    }
    const byId = new Map((results || []).map(r => [r.id, r]));
    for (let k = 0; k < slice.length; k++) {
      const r = byId.get(start + k + 1);
      const ok = r && r.result && r.result !== '0x';
      if (!ok) {
        try {
          const one = await rpc('eth_call', [{to, data: callData(sel, slice[k])}, blockTag]);
          out[slice[k]] = decode(one || '0x');
        } catch {
          out[slice[k]] = decode('0x');
        }
      } else {
        out[slice[k]] = decode(r.result);
      }
    }
  }
  const jobs = [];
  while (i < addrs.length) {
    const start = i;
    i += chunk;
    jobs.push(start);
  }
  for (let j = 0; j < jobs.length; j += inflight) {
    await Promise.all(jobs.slice(j, j + inflight).map(runChunk));
    process.stdout.write(`\r  ${sel} ${Math.min(j * chunk + inflight * chunk, addrs.length)}/${addrs.length} @${blockTag}   `);
  }
  process.stdout.write('\n');
  return out;
}

export function emptyPending() {
  return {pendingUsdt: 0, pendingTpSub: 0, pendingGiftTp: 0, lockedGiftTp: 0, claimedGiftTp: 0, pendingTp: 0};
}

export async function fetchPendingMap(addresses, {block = 'latest', giftAddresses} = {}) {
  const addrs = [...new Set((addresses || []).map(a => a.toLowerCase()).filter(a => /^0x[0-9a-f]{40}$/.test(a)))];
  const giftAddrs = [...new Set(((giftAddresses && giftAddresses.length) ? giftAddresses : addrs).map(a => a.toLowerCase()).filter(a => /^0x[0-9a-f]{40}$/.test(a)))];
  const blockTag = tag(block);
  const empty = emptyPending();
  const out = Object.fromEntries(addrs.map(a => [a, {...empty}]));
  if (!addrs.length) return {byAddress: out, block, blockTag};
  // Sequential fields (was Promise.all): same results, ~1/3 the burst against free
  // nodes, so fewer 429s and fewer whole-run flips to the paid node.
  const usdt = await callMany(C.SUB, SEL.pendingUSDT, addrs, blockTag, r => asUnits(words(r)[0]));
  const tp = await callMany(C.SUB, SEL.pendingTP, addrs, blockTag, r => asUnits(words(r)[0]));
  const gift = await callMany(C.BIND, SEL.giftAccount, giftAddrs, blockTag, r => {
    const w = words(r);
    return {pendingGiftTp: asUnits(w[0]), lockedGiftTp: asUnits(w[1]), claimedGiftTp: asUnits(w[2])};
  });
  for (const a of addrs) {
    const g = gift[a] || {};
    const pendingTpSub = tp[a] || 0;
    const pendingGiftTp = g.pendingGiftTp || 0;
    out[a] = {
      pendingUsdt: num(usdt[a] || 0),
      pendingTpSub: num(pendingTpSub, 6),
      pendingGiftTp: num(pendingGiftTp, 6),
      lockedGiftTp: num(g.lockedGiftTp || 0, 6),
      claimedGiftTp: num(g.claimedGiftTp || 0, 6),
      pendingTp: num(pendingTpSub + pendingGiftTp, 6),
    };
  }
  return {byAddress: out, block, blockTag};
}

export async function contractBalances({block = 'latest'} = {}) {
  const blockTag = tag(block);
  const bal = async (token, addr) => {
    const r = await rpc('eth_call', [{to: token, data: SEL.balanceOf + padAddr(addr)}, blockTag]);
    return num(asUnits(words(r)[0]));
  };
  return {
    subUsdt: await bal(C.USDT, C.SUB),
    subTp: await bal(C.TP, C.SUB),
    bindUsdt: await bal(C.USDT, C.BIND),
    bindTp: await bal(C.TP, C.BIND),
  };
}

export function blockFromTimes(ts, blockTimes) {
  let best = null, bestTs = -1;
  for (const [b, t] of Object.entries(blockTimes || {})) {
    const bn = Number(b), tn = Number(t);
    if (tn <= ts && tn >= bestTs) { best = bn; bestTs = tn; }
  }
  return best == null ? null : {block: best, time: bestTs};
}

// Cached pending_start is only reusable if its block time is the Beijing 00:00 cut (startTs).
export const PENDING_START_TOLERANCE_SEC = 120;
export function isPendingStartFresh(pack, startTs, tol = PENDING_START_TOLERANCE_SEC) {
  if (!pack?.byAddress || !pack.block || pack.time == null || startTs == null) return false;
  return Math.abs(Number(pack.time) - Number(startTs)) <= tol;
}

// BSC is ~0.45s/block (~192k blocks/day). A late hint must walk back a full day, not 8×2000.
export function nextBackStep(lo, step) {
  return {lo: Math.max(1, lo - step), step: Math.min(step * 2, 200000)};
}

export async function findBlockAtOrBefore(ts, {blockTimes = {}, hint} = {}) {
  const known = blockFromTimes(ts, blockTimes);
  // Prefer a known block already at-or-before ts. A late hint (e.g. end-30000) must not win.
  let lo = null;
  if (known && known.time <= ts) lo = known.block;
  else if (hint != null) lo = hint;
  else if (known) lo = known.block;
  if (lo == null) throw new Error('no hint block for ' + ts);
  let loBlk = await rpc('eth_getBlockByNumber', [tag(lo), false]);
  let loTs = parseInt(loBlk.timestamp, 16);
  if (loTs > ts) {
    let step = 2000;
    while (loTs > ts && lo > 1) {
      ({lo, step} = nextBackStep(lo, step));
      loBlk = await rpc('eth_getBlockByNumber', [tag(lo), false]);
      loTs = parseInt(loBlk.timestamp, 16);
    }
  }
  let hi = lo;
  let hiTs = loTs;
  while (hiTs < ts) {
    const next = hi + Math.max(16, Math.ceil((ts - hiTs) / 0.5));
    const blk = await rpc('eth_getBlockByNumber', [tag(next), false]);
    if (!blk) break;
    hi = next;
    hiTs = parseInt(blk.timestamp, 16);
    if (hi - lo > 200000) break;
  }
  // binary search last block with time <= ts
  let a = lo, b = hi;
  while (a < b) {
    const mid = Math.ceil((a + b) / 2);
    const blk = await rpc('eth_getBlockByNumber', [tag(mid), false]);
    const t = parseInt(blk.timestamp, 16);
    if (t <= ts) a = mid;
    else b = mid - 1;
  }
  const final = await rpc('eth_getBlockByNumber', [tag(a), false]);
  return {block: a, time: parseInt(final.timestamp, 16)};
}

function startPath(date) {
  return `${START_DIR}/${date}.json`;
}

export function loadPendingStart(date) {
  const p = startPath(date);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch { return null; }
}

export function savePendingStart(date, pack) {
  fs.mkdirSync(START_DIR, {recursive: true});
  fs.writeFileSync(startPath(date), JSON.stringify(pack));
}

export async function loadOrFetchPendingStart(date, addresses, {startTs, blockTimes, giftAddresses, snapDir = 'data/snapshots', emptyIfMissing = false} = {}) {
  const existing = loadPendingStart(date);
  if (isPendingStartFresh(existing, startTs)) {
    // Reuse only when the cached block is the Beijing 00:00 cut. New addresses get 0.
    return existing;
  }
  if (existing?.byAddress && existing.block) {
    console.warn(`pending start ${date} cached block ${existing.block} time ${existing.time} != startTs ${startTs}, ignoring`);
  }
  try {
    const prev = previousCutPending(date, snapDir, {emptyIfMissing});
    if (prev) {
      const pack = {
        date, startTs, block: prev.block ?? null, time: startTs,
        fetchedAt: Math.floor(Date.now() / 1000),
        byAddress: prev.byAddress || {},
        source: 'previous-cut:' + (prev.source || ''),
      };
      savePendingStart(date, pack);
      console.log(`pending start ${date} from previous cut (${pack.source}) block ${pack.block}`);
      return pack;
    }
  } catch (e) {
    console.warn('previous cut pending failed', date, e?.message || e);
  }
  const found = await findBlockAtOrBefore(startTs, {blockTimes, hint: existing?.block});
  console.log(`pending start ${date} block ${found.block} time ${found.time}`);
  const fetched = await fetchPendingMap(addresses, {block: found.block, giftAddresses});
  const pack = {
    date,
    startTs,
    block: found.block,
    time: found.time,
    fetchedAt: Math.floor(Date.now() / 1000),
    byAddress: fetched.byAddress,
  };
  savePendingStart(date, pack);
  return pack;
}

export function summarizePending(byAddress) {
  let pendingUsdt = 0, pendingTpSub = 0, pendingGiftTp = 0, lockedGiftTp = 0, claimedGiftTp = 0;
  let pendingUsdtCount = 0, pendingTpCount = 0;
  for (const v of Object.values(byAddress || {})) {
    pendingUsdt += v.pendingUsdt || 0;
    pendingTpSub += v.pendingTpSub || 0;
    pendingGiftTp += v.pendingGiftTp || 0;
    lockedGiftTp += v.lockedGiftTp || 0;
    claimedGiftTp += v.claimedGiftTp || 0;
    if (v.pendingUsdt) pendingUsdtCount++;
    if ((v.pendingTpSub || 0) + (v.pendingGiftTp || 0)) pendingTpCount++;
  }
  const pendingTp = pendingTpSub + pendingGiftTp;
  return {
    pendingUsdt: num(pendingUsdt),
    pendingUsdtCount,
    pendingTpSub: num(pendingTpSub, 6),
    pendingTpGift: num(pendingGiftTp, 6),
    pendingTp: num(pendingTp, 6),
    pendingTpCount,
    lockedTpGift: num(lockedGiftTp, 6),
    claimedGiftTp: num(claimedGiftTp, 6),
  };
}

export function getPending(byAddress, addr) {
  return (byAddress && byAddress[addr]) || emptyPending();
}

// 给 lib/contract-balances.mjs 用：和 pending 读链共用同一套免费 / 付费节点切换
export {rpcBatch as rpcBatchRouted};
