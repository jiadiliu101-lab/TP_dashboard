// Per-address pending (待领取) at each frozen Beijing day cut, as small sidecars: snapshots/<date>.pending.json
//   { date, source, asOfBlock, sumUsdt, sumTp, rows: { addr: [pendingUsdt, pendingTp] } }   (non-zero entries only)
// Used by the 定格数据 页的「重点地址 / 二级地址」 to show 待领取 and 待领取变动 (= 切日 − 前一日切日) with no extra RPC:
//   - day >= 2026-11-30: personalPendingUsdt/Tp already attached to the frozen snapshot rows (old and v2);
//     全部 = 旧 + 新 per address.
//   - day <= 2026-11-29: old-contract pending at that cut from the stored pending_start seed of the NEXT day
//     (pending_start/<D+1>.json is the balance map at the end of D). 2026-11-27: nothing existed yet, so zero.
// Existing snapshot files and numbers are not modified.
import fs from 'fs';
import path from 'path';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const R6 = x => +Number(x || 0).toFixed(6);
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));
export const nextDate = d => new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10);
export const FIRST_DAY = '2026-11-27';

export function mapFromRows(rows) {
  const out = {};
  let any = false;
  for (const r of rows || []) {
    if (r.personalPendingUsdt != null || r.personalPendingTp != null) any = true;
    const u = Number(r.personalPendingUsdt) || 0, t = Number(r.personalPendingTp) || 0;
    if (u || t) out[String(r.address).toLowerCase()] = [R6(u), R6(t)];
  }
  return any ? out : null;
}

export function mapFromSeed(pack) {
  const out = {};
  for (const [a, v] of Object.entries((pack && pack.byAddress) || {})) {
    const u = Number(v.pendingUsdt) || 0, t = Number(v.pendingTp) || 0;
    if (u || t) out[a.toLowerCase()] = [R6(u), R6(t)];
  }
  return out;
}

export function sumMaps(...maps) {
  const out = {};
  for (const m of maps) for (const [a, v] of Object.entries(m || {})) {
    const o = out[a] || (out[a] = [0, 0]);
    o[0] = R6(o[0] + v[0]); o[1] = R6(o[1] + v[1]);
  }
  return out;
}

export function totals(map) {
  let u = 0, t = 0;
  for (const v of Object.values(map || {})) { u += v[0]; t += v[1]; }
  return { sumUsdt: R6(u), sumTp: R6(t) };
}

function loadSnap(dir, date) {
  for (const f of [`${date}.core.json`, `${date}.json`]) {
    const p = path.join(dir, f);
    if (fs.existsSync(p)) { try { return readJson(p); } catch {} }
  }
  return null;
}
function loadSeed(seedDirs, date) {
  for (const d of seedDirs) {
    const p = path.join(d, `${date}.json`);
    if (fs.existsSync(p)) { try { return readJson(p); } catch {} }
  }
  return null;
}
function frozenDates(dir) {
  const p = path.join(dir, 'index.json');
  if (!fs.existsSync(p)) return [];
  try { return (readJson(p).days || []).map(d => d.date).filter(d => DATE.test(d)); } catch { return []; }
}

/** Old-contract (or merged-before-launch) map for one day: rows, else seed, else null. */
export function oldDayMap(dir, date, seedDirs) {
  const snap = loadSnap(dir, date);
  const fromRows = snap && mapFromRows(snap.rows);
  if (fromRows) return { map: fromRows, source: 'rows', block: snap.pendingAsOfBlock ?? snap.cumulative?.pendingAsOfBlock ?? null, snap };
  if (date === FIRST_DAY) return { map: {}, source: 'zero', block: null, snap };
  const seed = loadSeed(seedDirs, nextDate(date));
  if (seed) return { map: mapFromSeed(seed), source: 'seed', block: seed.block ?? null, snap };
  return null;
}

function write(dir, date, source, block, map, warn, snap) {
  const t = totals(map);
  const want = snap && snap.cumulative && snap.cumulative.pendingUsdt;
  if (want != null && Math.abs(want - t.sumUsdt) > 0.01) warn(`pending sidecar ${dir} ${date}: per-address sum ${t.sumUsdt} != snapshot ${want}`);
  fs.writeFileSync(path.join(dir, `${date}.pending.json`), JSON.stringify({date, source, asOfBlock: block, ...t, rows: map}));
}


export const prevDate = d => new Date(Date.parse(d + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10);

export function mapToByAddress(map) {
  const out = {};
  for (const [a, v] of Object.entries(map || {})) out[a] = {pendingUsdt: v[0] || 0, pendingTp: v[1] || 0, pendingTpSub: 0, pendingGiftTp: v[1] || 0};
  return out;
}

/** End-of-day pending for `date` as {map, source, block}, or null if unknown. */
export function endOfDayPending(dir, date, seedDirs = ['data/pending_start', 'seed/pending_start']) {
  const snap = loadSnap(dir, date);
  const fromRows = snap && mapFromRows(snap.rows);
  if (fromRows) return {map: fromRows, source: 'rows', block: snap.pendingAsOfBlock ?? snap.cumulative?.pendingAsOfBlock ?? snap.lastBlock ?? null, snap};
  const side = path.join(dir, `${date}.pending.json`);
  if (fs.existsSync(side)) {
    try {
      const j = readJson(side);
      return {map: j.rows || {}, source: 'sidecar', block: j.asOfBlock ?? null, snap};
    } catch {}
  }
  if (date === FIRST_DAY) return {map: {}, source: 'zero', block: null, snap};
  const seed = loadSeed(seedDirs, nextDate(date));
  if (seed) return {map: mapFromSeed(seed), source: 'seed', block: seed.block ?? null, snap};
  return null;
}

/**
 * Pending balances at this day's Beijing 00:00 cut = previous day's end-of-day map.
 * Used as snapshot/live pending_start so we do not re-query a mid-day block.
 * If `emptyIfMissing` (新合约 first day), a missing previous cut is all zeros, not a fetch.
 */
export function previousCutPending(date, dir, {seedDirs = ['data/pending_start', 'seed/pending_start'], emptyIfMissing = false} = {}) {
  // 新合约 must not fall back to old-contract pending_start seeds.
  const seeds = emptyIfMissing ? [] : seedDirs;
  const got = endOfDayPending(dir, prevDate(date), seeds);
  if (!got) {
    if (emptyIfMissing) return {byAddress: {}, block: null, time: null, source: 'pre-deploy'};
    return null;
  }
  return {byAddress: mapToByAddress(got.map), block: got.block, time: null, source: got.source};
}

/** siteDir = the built site/ folder. Writes sidecars next to 旧合约 (old/), 新合约 (v2/) and 全部 (root) snapshots. */
export function writePendingSidecars(siteDir = 'site', {seedDirs = ['data/pending_start', 'seed/pending_start'], warn = console.warn} = {}) {
  const dOld = path.join(siteDir, 'old/snapshots'), dNew = path.join(siteDir, 'v2/snapshots'), dAll = path.join(siteDir, 'snapshots');
  const wrote = {old: 0, new: 0, all: 0};
  const v2Maps = new Map();
  for (const date of frozenDates(dNew)) {
    const snap = loadSnap(dNew, date);
    const m = snap && mapFromRows(snap.rows);
    if (!m) continue;
    v2Maps.set(date, m);
    write(dNew, date, 'rows', snap.pendingAsOfBlock ?? snap.cumulative?.pendingAsOfBlock ?? null, m, warn, snap);
    wrote.new++;
  }
  const oldMaps = new Map();
  for (const date of frozenDates(dOld)) {
    const r = oldDayMap(dOld, date, seedDirs);
    if (!r) continue;
    oldMaps.set(date, r.map);
    write(dOld, date, r.source, r.block, r.map, warn, r.snap);
    wrote.old++;
  }
  for (const date of frozenDates(dAll)) {
    const o = oldMaps.get(date) ?? oldDayMap(dAll, date, seedDirs)?.map;
    if (!o) continue;
    const v = v2Maps.get(date);
    const map = v ? sumMaps(o, v) : o;
    write(dAll, date, v ? 'sum' : (oldDayMap(dOld, date, seedDirs)?.source || 'old'), null, map, warn, loadSnap(dAll, date));
    wrote.all++;
  }
  return wrote;
}
