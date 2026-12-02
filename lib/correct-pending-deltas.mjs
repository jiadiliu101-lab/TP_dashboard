// Correct frozen 当日待领取变动 so it is (end-of-day pending − previous Beijing 00:00 cut).
// Uses already-stored per-address maps (snapshot rows, pending sidecars, pending_start seeds). No extra RPC.
// Also fills personalPending*Start on rows and rebuilds region period pending, then patches bot/snap-*.json.
// Existing performance totals (业绩/认购/入金/注册/领取) are not changed.
import fs from 'fs';
import path from 'path';
import {endOfDayPending, prevDate, totals, writePendingSidecars} from './pending-sidecar.mjs';
import {regionsForSnapshot, loadRegionConfig} from '../regions.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FIRST = '2026-11-27';
const R6 = x => +Number(x || 0).toFixed(6);
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));

function frozenDates(dir) {
  const p = path.join(dir, 'index.json');
  if (!fs.existsSync(p)) return [];
  try { return (readJson(p).days || []).map(d => d.date).filter(d => DATE.test(d)).sort(); } catch { return []; }
}

function loadSnapFiles(dir, date) {
  const fullP = path.join(dir, `${date}.json`);
  const coreP = path.join(dir, `${date}.core.json`);
  const txP = path.join(dir, `${date}.tx.json`);
  let snap = null, hasFull = false;
  if (fs.existsSync(fullP)) {
    try { snap = readJson(fullP); hasFull = Array.isArray(snap.tx); } catch {}
  }
  if (!snap && fs.existsSync(coreP)) {
    try { snap = readJson(coreP); } catch {}
  }
  if (snap && !Array.isArray(snap.tx) && fs.existsSync(txP)) {
    try { const t = readJson(txP); snap.tx = t.tx || t; } catch {}
  }
  return {snap, hasFull, fullP, coreP};
}

function rollupTeamPending(snap) {
  const children = {};
  for (const r of snap.rows || []) {
    if (r.referrer) (children[String(r.referrer).toLowerCase()] ??= []).push(String(r.address).toLowerCase());
  }
  const by = new Map((snap.rows || []).map(r => [String(r.address).toLowerCase(), r]));
  const memo = {};
  function team(a) {
    if (memo[a]) return memo[a];
    const s = {u: 0, tp: 0, lock: 0};
    for (const ch of children[a] || []) {
      const c = by.get(ch);
      const t = team(ch);
      s.u += (Number(c?.personalPendingUsdt) || 0) + t.u;
      s.tp += (Number(c?.personalPendingTp) || 0) + t.tp;
      s.lock += (Number(c?.personalLockedTp) || 0) + t.lock;
    }
    return memo[a] = s;
  }
  for (const r of snap.rows || []) {
    const t = team(String(r.address).toLowerCase());
    r.teamPendingUsdt = R6(t.u);
    r.teamPendingTp = R6(t.tp);
    r.teamLockedTp = R6(t.lock);
  }
}

function get(map, addr) {
  const v = map && map[String(addr || '').toLowerCase()];
  return v ? [Number(v[0]) || 0, Number(v[1]) || 0] : [0, 0];
}

/** Patch one snapshot in memory. Returns {before, after} or null if nothing to do. */
export function applyCutDeltas(snap, end, prev) {
  if (!snap || !end) return null;
  const before = {
    pendingUsdtDelta: snap.day?.pendingUsdtDelta ?? null,
    pendingTpDelta: snap.day?.pendingTpDelta ?? null,
    pendingStartBlock: snap.pendingStartBlock ?? null,
  };
  const te = totals(end.map);
  if (snap.cumulative) {
    // Only fill missing cumulative pending; do not overwrite a known live stock unless it already exists and matches.
    if (snap.cumulative.pendingUsdt == null) snap.cumulative.pendingUsdt = te.sumUsdt;
    if (snap.cumulative.pendingTp == null) snap.cumulative.pendingTp = te.sumTp;
    if (end.block && snap.pendingAsOfBlock == null) {
      snap.pendingAsOfBlock = end.block;
      snap.cumulative.pendingAsOfBlock = snap.cumulative.pendingAsOfBlock ?? end.block;
    }
  }
  const hasEndOnRows = (snap.rows || []).some(r => r.personalPendingUsdt != null || r.personalPendingTp != null);
  // Attach end-of-day personal pending when missing (11-28/11-29) so region period can be computed.
  if (!hasEndOnRows && (snap.rows || []).length) {
    for (const r of snap.rows) {
      const [u, t] = get(end.map, r.address);
      r.personalPendingUsdt = u;
      r.personalPendingTp = t;
    }
  }
  if (prev) {
    const tp = totals(prev.map);
    snap.day = snap.day || {};
    snap.day.pendingUsdtDelta = R6(te.sumUsdt - tp.sumUsdt);
    snap.day.pendingTpDelta = R6(te.sumTp - tp.sumTp);
    snap.pendingStartBlock = prev.block ?? null;
    if ((snap.rows || []).length) {
      for (const r of snap.rows) {
        const [u, t] = get(prev.map, r.address);
        r.personalPendingUsdtStart = u;
        r.personalPendingTpStart = t;
        if (r.personalPendingUsdt == null) {
          const [eu, et] = get(end.map, r.address);
          r.personalPendingUsdt = eu;
          r.personalPendingTp = et;
        }
      }
      rollupTeamPending(snap);
      if (snap.dayRows) {
        const cmap = new Map(snap.rows.map(r => [r.address, r]));
        for (const d of snap.dayRows) {
          const c = cmap.get(d.address);
          if (!c) continue;
          d.cumPersonalPendingUsdt = c.personalPendingUsdt;
          d.cumPersonalPendingTp = c.personalPendingTp;
          d.personalPendingUsdt = c.personalPendingUsdtStart == null ? null : R6((c.personalPendingUsdt || 0) - c.personalPendingUsdtStart);
          d.personalPendingTp = c.personalPendingTpStart == null ? null : R6((c.personalPendingTp || 0) - c.personalPendingTpStart);
        }
      }
    }
  }
  const after = {
    pendingUsdtDelta: snap.day?.pendingUsdtDelta ?? null,
    pendingTpDelta: snap.day?.pendingTpDelta ?? null,
    pendingStartBlock: snap.pendingStartBlock ?? null,
  };
  return {before, after};
}

function writeSnap(dir, date, snap, files) {
  const core = {...snap};
  delete core.tx;
  if (files.hasFull || fs.existsSync(files.fullP)) {
    fs.writeFileSync(files.fullP, JSON.stringify(snap));
  }
  if (fs.existsSync(files.coreP) || !files.hasFull) {
    fs.writeFileSync(path.join(dir, `${date}.core.json`), JSON.stringify(core));
  }
}

function patchBot(botDir, date, snap) {
  if (!botDir || !fs.existsSync(botDir)) return;
  const p = path.join(botDir, `snap-${date}.json`);
  if (!fs.existsSync(p)) return;
  try {
    const j = readJson(p);
    j.day = {...(j.day || {}), ...(snap.day || {})};
    j.cumulative = {...(j.cumulative || {}), ...(snap.cumulative || {})};
    if (snap.pendingStartBlock != null) j.pendingStartBlock = snap.pendingStartBlock;
    if (snap.pendingAsOfBlock != null) j.pendingAsOfBlock = snap.pendingAsOfBlock;
    fs.writeFileSync(p, JSON.stringify(j));
  } catch {}
}

/** Correct one snapshots directory (and optional bot dir). seedDirs used to resolve early days. */
export function correctSnapshotDir(dir, {seedDirs = ['data/pending_start', 'seed/pending_start'], botDir = null, rebuildRegions = true, warn = console.warn, emptyPrevIfMissing = false} = {}) {
  const dates = frozenDates(dir).filter(d => d >= FIRST);
  const report = [];
  let cfg = null;
  for (const date of dates) {
    if (date < '2026-11-28') continue; // user asked 11-28 onward
    const files = loadSnapFiles(dir, date);
    if (!files.snap) continue;
    const seeds = emptyPrevIfMissing ? [] : seedDirs;
    const end = endOfDayPending(dir, date, seeds);
    if (!end) { warn(`correct-pending: no end map for ${dir} ${date}`); continue; }
    let prev = endOfDayPending(dir, prevDate(date), seeds);
    if (!prev && (emptyPrevIfMissing || date === '2026-11-28')) {
      prev = {map: {}, source: 'zero', block: null};
    }
    const r = applyCutDeltas(files.snap, end, prev);
    if (!r) continue;
    writeSnap(dir, date, files.snap, files);
    if (rebuildRegions && Array.isArray(files.snap.rows)) {
      try {
        cfg ??= loadRegionConfig();
        const stats = regionsForSnapshot(files.snap, cfg);
        const out = {
          date: files.snap.date, cutLabel: files.snap.cutLabel, lastBlock: files.snap.lastBlock, lastTime: files.snap.lastTime,
          frozenAt: files.snap.frozenAt, timezone: files.snap.timezone || 'UTC+8',
          ...stats,
        };
        fs.writeFileSync(path.join(dir, `${date}.regions.json`), JSON.stringify(out));
      } catch (e) {
        warn(`correct-pending regions ${dir} ${date}: ${e?.message || e}`);
      }
    }
    patchBot(botDir, date, files.snap);
    report.push({date, dir, ...r, endSource: end.source, prevSource: prev && prev.source});
  }
  return report;
}

/** Entry: correct source snapshots (so the next copy is right) and/or a built site/. */
export function correctPendingDeltas({
  dataDir = 'data/snapshots',
  v2DataDir = 'v2/data/snapshots',
  v2SiteDir = 'v2/site/snapshots',
  siteDir = null,
  seedDirs = ['data/pending_start', 'seed/pending_start'],
  warn = console.warn,
} = {}) {
  const all = [];
  if (dataDir && fs.existsSync(dataDir)) all.push(...correctSnapshotDir(dataDir, {seedDirs, warn}));
  if (v2DataDir && fs.existsSync(v2DataDir)) all.push(...correctSnapshotDir(v2DataDir, {seedDirs, warn, emptyPrevIfMissing: true}));
  if (v2SiteDir && fs.existsSync(v2SiteDir)) all.push(...correctSnapshotDir(v2SiteDir, {seedDirs, warn, emptyPrevIfMissing: true}));
  if (siteDir && fs.existsSync(siteDir)) {
    // Ensure sidecars exist so 全部 can use 旧+新 sums.
    try { writePendingSidecars(siteDir, {seedDirs, warn}); } catch (e) { warn('correct-pending sidecars: ' + (e?.message || e)); }
    const bot = path.join(siteDir, 'bot');
    const allBot = path.join(siteDir, 'all/bot');
    if (fs.existsSync(path.join(siteDir, 'old/snapshots'))) {
      all.push(...correctSnapshotDir(path.join(siteDir, 'old/snapshots'), {seedDirs, botDir: null, warn}));
    }
    if (fs.existsSync(path.join(siteDir, 'v2/snapshots'))) {
      all.push(...correctSnapshotDir(path.join(siteDir, 'v2/snapshots'), {seedDirs, warn, emptyPrevIfMissing: true}));
    }
    // 全部 / root snapshots (bot Worker reads these)
    if (fs.existsSync(path.join(siteDir, 'snapshots/index.json'))) {
      all.push(...correctSnapshotDir(path.join(siteDir, 'snapshots'), {seedDirs, botDir: bot, warn}));
    }
    // The 全部 page reads /all/snapshots/*. Do not re-correct that dir from incomplete
    // maps (it has no sidecars of its own and would fall back to old-contract seeds,
    // overwriting a merged -9.57 delta with the old-only -79). Copy the already
    // corrected root /snapshots (and /bot) instead.
    const allSnap = path.join(siteDir, 'all/snapshots');
    const rootSnap = path.join(siteDir, 'snapshots');
    if (fs.existsSync(allSnap) && fs.existsSync(rootSnap)) {
      const snapFile = f => f === 'index.json' || /^\d{4}-\d{2}-\d{2}(\.(core|tx|pending|regions))?\.json$/.test(f);
      for (const f of fs.readdirSync(rootSnap)) {
        if (snapFile(f) || (f.includes('regions') && f.endsWith('.json') && f.startsWith('20'))) {
          fs.copyFileSync(path.join(rootSnap, f), path.join(allSnap, f));
        }
      }
      if (fs.existsSync(bot) && fs.existsSync(allBot)) {
        for (const f of fs.readdirSync(bot).filter(x => x.startsWith('snap-') && x.endsWith('.json'))) {
          fs.copyFileSync(path.join(bot, f), path.join(allBot, f));
        }
      }
    }
  }
  return all;
}
