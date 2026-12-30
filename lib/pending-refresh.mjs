// Pending-scan policy (2026-12-30 RPC optimisation): logs are already scanned once,
// unified, by the indexer (eth_getLogs); pending balances are view-function state and
// cannot be derived from logs alone (gift release is time-based, node qualification
// is computed in-contract), so eth_call reconciliation stays but is throttled:
// full scan every 6h (was hourly) and once per Beijing day; between those, only
// last-known active-pending addresses plus addresses in new logs. Locked-only gift
// addresses are re-checked hourly (release cadence), not every 10-minute round.
// Also: deploy skip policy and UTC+7 night dispatch cadence (shared with tp-refresh-cron).
import fs from 'fs';

export const FULL_PENDING_MS = 6 * 60 * 60 * 1000;
export const LOCKED_CHECK_MS = 60 * 60 * 1000;
export function fullPendingMs() {
  const h = Number(process.env.TP_PENDING_FULL_HOURS);
  return Number.isFinite(h) && h > 0 ? h * 60 * 60 * 1000 : FULL_PENDING_MS;
}
export const PENDING_LIVE_FILE = 'data/pending_live.json';
// 定格保底（2026-12-31 凌晨）：日切全量扫描曾拖住定格快照 1 小时。全量扫描给 10 分钟预算，
// 超时先用上一轮待领取继续（定格金额来自日志、不受影响），lastFull 不更新，下一轮自动再扫。
export const FULL_PENDING_DEADLINE_MS = 10 * 60 * 1000;
export function withDeadline(promise, ms, label) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${label} 超过 ${Math.round(ms / 60000)} 分钟预算`)), ms); }),
  ]);
}
export const REFRESH_META_FILE = 'data/refresh_meta.json';

export function emptyPending() {
  return {pendingUsdt: 0, pendingTpSub: 0, pendingGiftTp: 0, lockedGiftTp: 0, claimedGiftTp: 0, pendingTp: 0};
}

// Active claimable only. Locked-only gift (lockedGiftTp>0, nothing claimable) is
// deliberately excluded: it changes on the release cadence, checked hourly via
// includeLocked, instead of forcing an eth_call trio every refresh round.
export function isNonZeroPending(p) {
  if (!p) return false;
  return Boolean(
    (p.pendingUsdt || 0) ||
    (p.pendingTpSub || 0) ||
    (p.pendingGiftTp || 0) ||
    (p.pendingTp || 0)
  );
}
export function isLockedOnlyPending(p) {
  return Boolean(p && (p.lockedGiftTp || 0) && !isNonZeroPending(p));
}

export function beijingDateFromMs(ms = Date.now()) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

// Cloudflare cron stays */10. At night (00:00-08:00 UTC+7) only fire at minute 0 and 30.
export function shouldDispatchRefresh(date = new Date()) {
  const utc7 = new Date(date.getTime() + 7 * 3600 * 1000);
  const hour = utc7.getUTCHours();
  const minute = utc7.getUTCMinutes();
  if (hour >= 0 && hour < 8) return minute % 30 === 0;
  return true;
}

export function pendingFullReason(live, {now = Date.now(), force = false} = {}) {
  if (force) return 'force';
  if (!live || !live.byAddress || typeof live.block !== 'number') return 'cold';
  const lastFullMs = Number(live.lastFullAt || 0) * 1000;
  if (!lastFullMs || (now - lastFullMs) >= fullPendingMs()) return 'periodic';
  const lastDay = live.lastFullDate || (lastFullMs ? beijingDateFromMs(lastFullMs) : null);
  if (lastDay !== beijingDateFromMs(now)) return 'daily';
  return null;
}

export function topicAddress(topic) {
  if (!topic || typeof topic !== 'string' || topic.length < 42) return null;
  const a = '0x' + topic.slice(-40).toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(a) || /^0x0{40}$/.test(a)) return null;
  return a;
}

export function addressesFromLogs(raw, afterBlock) {
  const out = new Set();
  const after = Number(afterBlock);
  const minBlock = Number.isFinite(after) ? after : -1;
  for (const l of raw || []) {
    if (Number(l.blockNumber) <= minBlock) continue;
    for (const t of (l.topics || []).slice(1)) {
      const a = topicAddress(t);
      if (a) out.add(a);
    }
  }
  return [...out];
}

export function selectPendingAddresses({addrs, prevByAddress = {}, newLogAddrs = [], giftAddrs = [], includeLocked = false} = {}) {
  const addrSet = new Set((addrs || []).map((a) => a.toLowerCase()));
  const selected = new Set();
  for (const a of addrSet) {
    if (isNonZeroPending(prevByAddress[a])) selected.add(a);
    else if (includeLocked && isLockedOnlyPending(prevByAddress[a])) selected.add(a);
  }
  for (const a of newLogAddrs || []) {
    const k = String(a).toLowerCase();
    if (addrSet.has(k)) selected.add(k);
  }
  const giftSelected = (giftAddrs || []).map((a) => a.toLowerCase()).filter((a) => selected.has(a));
  return {selected: [...selected], giftSelected};
}

export function mergePendingMaps(prev = {}, inc = {}, addrs = []) {
  const out = {};
  for (const a of addrs) {
    const k = a.toLowerCase();
    out[k] = inc[k] || prev[k] || emptyPending();
  }
  return out;
}

export function loadPendingLive(file = PENDING_LIVE_FILE) {
  if (!fs.existsSync(file)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!j || typeof j !== 'object' || !j.byAddress) return null;
    return j;
  } catch {
    return null;
  }
}

export function savePendingLive(file, pack) {
  fs.mkdirSync('data', {recursive: true});
  const dest = file || PENDING_LIVE_FILE;
  fs.writeFileSync(dest, JSON.stringify(pack));
}

export async function refreshPendingLive({
  addrs,
  giftAddrs,
  rawLogs,
  st,
  fetchPendingMap,
  contractBalances,
  force = process.env.TP_PENDING_FULL === '1',
  livePath = PENDING_LIVE_FILE,
  label = 'pending',
  now = Date.now(),
} = {}) {
  const prev = loadPendingLive(livePath);
  const reason = pendingFullReason(prev, {now, force});
  const newLogAddrs = addressesFromLogs(rawLogs, prev && typeof prev.block === 'number' ? prev.block : -1);
  const block = st.last;
  let byAddress;
  let lockedCheckedAt = prev?.lastLockedCheckAt || null;
  let queried = [];
  let giftQueried = [];
  if (reason) {
    queried = [...addrs];
    giftQueried = [...giftAddrs];
    console.log(`${label} full refresh (${reason}) at block ${block}: ${queried.length} addresses, ${giftQueried.length} gift`);
    try {
      const fetched = await withDeadline(fetchPendingMap(queried, {block, giftAddresses: giftQueried}), FULL_PENDING_DEADLINE_MS, `${label} full pending`);
      byAddress = fetched.byAddress;
    } catch (e) {
      if (!prev?.byAddress) throw e;
      console.error(`${label} full pending 未完成（${e.message}），先用上一轮待领取保定格，下一轮再扫`);
      byAddress = mergePendingMaps(prev.byAddress, {}, addrs);
      return {byAddress, block: prev.block ?? block, pendingBal: prev.contractBalances || null, mode: 'full-deferred', reason: 'full-deferred', queried: 0, pack: prev};
    }
  } else {
    const lastLockedMs = Number(prev.lastLockedCheckAt || prev.lastFullAt || 0) * 1000;
    const includeLocked = !lastLockedMs || (now - lastLockedMs) >= LOCKED_CHECK_MS;
    if (includeLocked) lockedCheckedAt = Math.floor(now / 1000);
    const sel = selectPendingAddresses({addrs, prevByAddress: prev.byAddress, newLogAddrs, giftAddrs, includeLocked});
    queried = sel.selected;
    giftQueried = sel.giftSelected;
    console.log(`${label} incremental at block ${block}: query ${queried.length} (nonzero+new logs ${newLogAddrs.length}), gift ${giftQueried.length}`);
    let inc = {byAddress: {}};
    if (queried.length) {
      inc = await fetchPendingMap(queried, {block, giftAddresses: giftQueried});
    }
    byAddress = mergePendingMaps(prev.byAddress || {}, inc.byAddress, addrs);
  }
  let pendingBal = prev?.contractBalances || null;
  if (reason || queried.length) {
    pendingBal = await contractBalances({block});
  }
  const nowSec = Math.floor(now / 1000);
  const pack = {
    fetchedAt: nowSec,
    block,
    mode: reason ? 'full' : 'incremental',
    reason: reason || 'incremental',
    queried: queried.length,
    giftQueried: giftQueried.length,
    lastFullAt: reason ? nowSec : prev.lastFullAt,
    lastFullDate: reason ? beijingDateFromMs(now) : prev.lastFullDate,
    lastFullBlock: reason ? block : prev.lastFullBlock,
    lastLockedCheckAt: reason ? nowSec : lockedCheckedAt,
    byAddress,
    contractBalances: pendingBal,
  };
  savePendingLive(livePath, pack);
  console.log(`${label} done mode=${pack.reason} queried=${pack.queried}`);
  return {byAddress, block, pendingBal, mode: pack.mode, reason: pack.reason, queried: pack.queried, pack};
}

export function siteFigures(db, snapInfo, v2sum) {
  return {
    nodeUsdt: db.summary.nodeUsdt,
    totalUsdt: db.summary.totalUsdt,
    pendingUsdt: db.summary.pendingUsdt,
    pendingTp: db.summary.pendingTp,
    v2NodeUsdt: v2sum?.nodeUsdt ?? null,
    v2TotalUsdt: v2sum?.totalUsdt ?? null,
    v2PendingUsdt: v2sum?.pendingUsdt ?? null,
    v2PendingTp: v2sum?.pendingTp ?? null,
    snapFigures: (snapInfo.index || []).map((d) => [d.date, d.cumTotalUsdt, d.nodeUsdt, d.totalUsdt]),
  };
}

export function deployNeeded({force = false, oldAdded = 0, v2Added = 0, prev = {}, snapDates = [], figures = {}} = {}) {
  if (force) return {needed: true, reason: 'force'};
  if (Number(oldAdded) > 0) return {needed: true, reason: `old logs +${oldAdded}`};
  if (Number(v2Added) > 0) return {needed: true, reason: `v2 logs +${v2Added}`};
  if (JSON.stringify(prev.snapshotDates || []) !== JSON.stringify(snapDates)) return {needed: true, reason: 'snapshots'};
  if (JSON.stringify(prev.figures || null) !== JSON.stringify(figures)) return {needed: true, reason: 'figures'};
  return {needed: false, reason: 'no new logs and pending figures unchanged'};
}

export function writeRefreshMeta(file, meta) {
  fs.mkdirSync('data', {recursive: true});
  fs.writeFileSync(file || REFRESH_META_FILE, JSON.stringify(meta));
}

export function readRefreshMeta(file) {
  const p = file || REFRESH_META_FILE;
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch { return null; }
}
