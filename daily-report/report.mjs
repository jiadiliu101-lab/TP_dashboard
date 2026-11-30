// Build a mobile-portrait Telegram HTML daily report from frozen snapshots
// (or a today-preview from live db.json). Numbers are computed here only.
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {beijingDate, beijingDayStart, fmtBJ} from '../snapshots.mjs';
import {computeTracked, loadNotes} from '../tracked.mjs';
import {render as renderDefault} from './layout-default.mjs';
import {effectiveConfig} from '../lib/config-schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SNAP_DIR = path.join(ROOT, 'data', 'snapshots');
const DB_PATH = path.join(ROOT, 'data', 'db.json');

// 待领取：仅当数据源里已有明确字段时取值；没有则保持 null，版式不显示该行（不把 0 当成真实待领取）。
const PENDING_KEYS = ['pendingUsdt','pendingClaim','unclaimedUsdt','claimableUsdt','toClaimUsdt','usdtPending','pendingTotal','indepPendingUsdt'];
const PENDING_TP_KEYS = ['pendingTp','pendingTpGift','toClaimTp','tpPending','indepPendingTp'];
export function pickPending(...objs) {
  for (const obj of objs) {
    if (!obj || typeof obj !== 'object') continue;
    for (const k of PENDING_KEYS) {
      if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] != null && obj[k] !== '') {
        const n = Number(obj[k]);
        if (Number.isFinite(n)) return +n;
      }
    }
  }
  return null;
}
export function pickPendingTp(...objs) {
  for (const obj of objs) {
    if (!obj || typeof obj !== 'object') continue;
    for (const k of PENDING_TP_KEYS) {
      if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] != null && obj[k] !== '') {
        const n = Number(obj[k]);
        if (Number.isFinite(n)) return +n;
      }
    }
  }
  return null;
}


const SEG_META = [
  {id: 'tp', name: 'TP团队', ordinal: '二'},
  {id: 'moore', name: 'Moore团队', ordinal: '三'},
  {id: 'company', name: '公司账号', ordinal: '四'},
];
const RULE = '────────────────────';


export const fmtU = n => {
  const x = Number(n) || 0;
  const s = x.toLocaleString('zh-CN', {maximumFractionDigits: 2, minimumFractionDigits: 0});
  return s;
};
export const fmtTp = n => {
  const x = +(Number(n) || 0).toFixed(4);
  return x.toLocaleString('zh-CN', {maximumFractionDigits: 4, minimumFractionDigits: 0});
};
export const fmtInt = n => Math.round(Number(n) || 0).toLocaleString('zh-CN');

function dispW(s) {
  let w = 0;
  for (const ch of String(s)) w += /[\u1100-\uFFFF]/.test(ch) ? 2 : 1;
  return w;
}
function padEndW(s, w) { s = String(s); while (dispW(s) < w) s += ' '; return s; }
function padStartW(s, w) { s = String(s); while (dispW(s) < w) s = ' ' + s; return s; }

export function sharePct(part, total) {
  const t = Number(total) || 0;
  const p = Number(part) || 0;
  const pct = t > 0 ? (p / t) * 100 : 0;
  return (t > 0 ? pct : 0).toLocaleString('zh-CN', {maximumFractionDigits: 1, minimumFractionDigits: 0}) + '%';
}

// Plain-text change vs prior day. No arrows. Avoid huge percentages when the base is tiny.
export function changeTag(curr, prev) {
  const c = Number(curr) || 0;
  const p = prev == null ? null : Number(prev) || 0;
  if (p == null) return '';
  if (c === p) return '较前日持平';
  if (p === 0) return '较前日（前日为 0）';
  const d = c - p;
  const pct = (d / Math.abs(p)) * 100;
  if (Math.abs(pct) >= 1000) return `较前日${d > 0 ? '增加' : '减少'} ${fmtU(Math.abs(d))}（前日 ${fmtU(p)}）`;
  const pctStr = `${pct > 0 ? '+' : ''}${pct.toLocaleString('zh-CN', {maximumFractionDigits: 1, minimumFractionDigits: 0})}%`;
  return `较前日 ${pctStr}`;
}

export function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function shortAddr(a) {
  if (!a) return '';
  return a.slice(0, 6) + '…' + a.slice(-4);
}

function line(label, value, extra = '') {
  return `${padEndW(label, 10)} ${padStartW(value, 12)}${extra}`;
}

function emptyMetrics() {
  return {
    cumUsdt: 0, dayUsdt: 0, prevDayUsdt: 0, dayRegs: 0, cumRegs: 0,
    cumWithdraw: 0, dayWithdraw: 0, cumTp: 0, dayTp: 0, netDay: 0, netCum: 0,
    pendingUsdt: null, pendingTp: null, pendingUsdtCount: null, pendingTpCount: null,
    lockedTpGift: null, foundationUsdt: null, subPeople: null, subUsdt: null,
    nodeCount: null, nodeUsdt: null, withdrawCount: null, tpCount: null,
  };
}

function fromSeg(live, period, prevPeriod) {
  const cumUsdt = live?.indepUsdt || 0;
  const dayUsdt = period?.indepUsdt || 0;
  const prevDayUsdt = prevPeriod?.indepUsdt || 0;
  const dayRegs = period?.indepRegs || 0;
  const cumRegs = live?.indepRegs || 0;
  const cumWithdraw = live?.indepWithdraw || 0;
  const dayWithdraw = period?.indepWithdraw || 0;
  const cumTp = live?.indepTp || 0;
  const dayTp = period?.indepTp || 0;
  return {
    cumUsdt, dayUsdt, prevDayUsdt, dayRegs, cumRegs, cumWithdraw, dayWithdraw, cumTp, dayTp,
    netDay: +(dayUsdt - dayWithdraw).toFixed(6),
    netCum: +(cumUsdt - cumWithdraw).toFixed(6),
    pendingUsdt: pickPending(live, period),
    pendingTp: pickPendingTp(live, period),
  };
}

function numOrNull(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? +n : null;
}

function fromTotal(cum, day, prevDay) {
  const cumUsdt = cum?.totalUsdt || 0;
  const dayUsdt = day?.totalUsdt || 0;
  const prevDayUsdt = prevDay?.totalUsdt || 0;
  const dayRegs = day?.binds ?? day?.totalRegs ?? 0;
  const cumRegs = cum?.binds ?? cum?.registered ?? cum?.totalRegs ?? 0;
  const cumWithdraw = cum?.usdtOut ?? cum?.usdtWithdrawn ?? cum?.totalWithdraw ?? 0;
  const dayWithdraw = day?.usdtOut ?? day?.usdtWithdrawn ?? day?.totalWithdraw ?? 0;
  const cumTp = cum?.tpOut ?? cum?.tpDelivered ?? cum?.totalTp ?? 0;
  const dayTp = day?.tpOut ?? day?.tpDelivered ?? day?.totalTp ?? 0;
  return {
    cumUsdt, dayUsdt, prevDayUsdt, dayRegs, cumRegs, cumWithdraw, dayWithdraw, cumTp, dayTp,
    netDay: +(dayUsdt - dayWithdraw).toFixed(6),
    netCum: +(cumUsdt - cumWithdraw).toFixed(6),
    pendingUsdt: pickPending(cum, day),
    pendingTp: pickPendingTp(cum, day),
    pendingUsdtCount: numOrNull(cum?.pendingUsdtCount ?? day?.pendingUsdtCount),
    pendingTpCount: numOrNull(cum?.pendingTpCount ?? day?.pendingTpCount),
    lockedTpGift: numOrNull(cum?.lockedTpGift ?? day?.lockedTpGift),
    foundationUsdt: numOrNull(cum?.foundationUsdt ?? day?.foundationUsdt),
    subPeople: numOrNull(cum?.subscribers ?? cum?.subPeople),
    subCount: numOrNull(cum?.subCount),
    subUsdt: numOrNull(cum?.subUsdt),
    nodeCount: numOrNull(cum?.nodeCount),
    nodeUsdt: numOrNull(cum?.nodeUsdt),
    withdrawCount: numOrNull(cum?.usdtWithdrawnCount ?? cum?.usdtOutCount ?? cum?.withdrawCount),
    tpCount: numOrNull(cum?.tpDeliveredCount ?? cum?.tpOutCount ?? cum?.tpCount),
  };
}

function signed(n) {
  const x = Number(n) || 0;
  if (x > 0) return '+' + fmtU(x);
  if (x < 0) return fmtU(x); // fmtU already has minus via toLocaleString
  return fmtU(0);
}

function appendChange(lines, label, value, tag) {
  const main = line(label, value);
  if (!tag) { lines.push(main); return; }
  // Keep a single short line when it still fits a phone <pre> (~34 cols).
  if (dispW(main) + 1 + dispW(tag) <= 34) lines.push(main + '  ' + tag);
  else {
    lines.push(main);
    lines.push(padEndW('', 8) + ' ' + tag);
  }
}

function metricsBlock(m, {showCumRegs = false} = {}) {
  const lines = [];
  lines.push(line('累计业绩', fmtU(m.cumUsdt)));
  appendChange(lines, '昨日新增', fmtU(m.dayUsdt), changeTag(m.dayUsdt, m.prevDayUsdt));
  lines.push(line('昨日注册', fmtInt(m.dayRegs)));
  if (showCumRegs) lines.push(line('累计注册', fmtInt(m.cumRegs)));
  lines.push(line('累计提现', fmtU(m.cumWithdraw)));
  lines.push(line('昨日提现', fmtU(m.dayWithdraw)));
  lines.push(line('净流入', signed(m.netDay)));
  if (showCumRegs || m.netCum !== m.netDay) lines.push(line('累计净流入', signed(m.netCum)));
  lines.push(line('TP到账', fmtTp(m.cumTp)));
  if (m.dayTp) lines.push(line('昨日TP到账', fmtTp(m.dayTp)));
  return '<pre>' + lines.join('\n') + '</pre>';
}

function loadJson(p, fallback = null) {
  if (!fs.existsSync(p)) return fallback;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export function loadFrozenPack(date) {
  const snap = loadJson(path.join(SNAP_DIR, `${date}.json`));
  const regions = loadJson(path.join(SNAP_DIR, `${date}.regions.json`));
  if (!snap) throw new Error('缺少定格数据 ' + date);
  return {snap, regions};
}

export function prevDate(date) {
  return beijingDate(beijingDayStart(date) - 86400);
}

export function buildModel({date, snap, regions, prevSnap, prevRegions, preview = null, notes = {}, tracked = null}) {
  const cum = preview ? preview.cumulative : snap.cumulative;
  const day = preview ? preview.day : snap.day;
  const prevDay = prevSnap?.day || {totalUsdt: 0, binds: 0, usdtOut: 0, tpOut: 0};
  const total = fromTotal(cum, day, prevDay);
  const buyOrderStats = preview?.sources?.summary?.buyOrderStats
    ?? snap?.buyOrderStats ?? snap?.summary?.buyOrderStats ?? cum?.buyOrderStats ?? null;
  // Prefer checksum totals when present (same numbers, more consistent keys)
  if (regions?.checksum && !preview) {
    total.cumUsdt = regions.checksum.totalUsdt;
    total.cumRegs = regions.checksum.totalRegs;
    total.cumWithdraw = regions.checksum.totalWithdraw;
    total.cumTp = regions.checksum.totalTp;
    total.netCum = +(total.cumUsdt - total.cumWithdraw).toFixed(6);
  }
  if (regions?.periodChecksum && !preview) {
    total.dayUsdt = regions.periodChecksum.totalUsdt;
    total.dayRegs = regions.periodChecksum.totalRegs;
    total.dayWithdraw = regions.periodChecksum.totalWithdraw;
    total.dayTp = regions.periodChecksum.totalTp;
    total.netDay = +(total.dayUsdt - total.dayWithdraw).toFixed(6);
  }
  const pendingSrc = [total, cum, day, regions?.checksum, regions?.periodChecksum, snap?.cumulative, snap?.day, preview?.cumulative, preview?.day, preview?.sources?.summary, preview?.sources?.todayBeijing];
  total.pendingUsdt = pickPending(...pendingSrc);
  total.pendingTp = pickPendingTp(...pendingSrc);
  const s = preview?.sources?.summary || cum || {};
  if (total.pendingUsdtCount == null) total.pendingUsdtCount = numOrNull(s.pendingUsdtCount);
  if (total.pendingTpCount == null) total.pendingTpCount = numOrNull(s.pendingTpCount);
  if (total.lockedTpGift == null) total.lockedTpGift = numOrNull(s.lockedTpGift ?? cum?.lockedTpGift);
  if (total.foundationUsdt == null) total.foundationUsdt = numOrNull(s.foundationUsdt ?? cum?.foundationUsdt);
  if (total.subPeople == null) total.subPeople = numOrNull(s.subscribers ?? cum?.subscribers);
  if (total.subUsdt == null) total.subUsdt = numOrNull(s.subUsdt ?? cum?.subUsdt);
  if (total.nodeCount == null) total.nodeCount = numOrNull(s.nodeCount ?? cum?.nodeCount);
  if (total.nodeUsdt == null) total.nodeUsdt = numOrNull(s.nodeUsdt ?? cum?.nodeUsdt);
  if (total.withdrawCount == null) total.withdrawCount = numOrNull(s.usdtWithdrawnCount ?? cum?.usdtWithdrawnCount ?? cum?.usdtOutCount);
  if (total.tpCount == null) total.tpCount = numOrNull(s.tpDeliveredCount ?? cum?.tpDeliveredCount ?? cum?.tpOutCount);

  const segs = SEG_META.map(meta => {
    const cur = (regions?.segments || []).find(s => s.id === meta.id || s.name === meta.name);
    const prev = (prevRegions?.segments || []).find(s => s.id === meta.id || s.name === meta.name);
    const live = cur?.live || emptyMetrics();
    const period = cur?.period || emptyMetrics();
    const prevPeriod = prev?.period || {indepUsdt: 0, indepRegs: 0, indepWithdraw: 0, indepTp: 0};
    return {
      ...meta,
      name: cur?.name || meta.name,
      startId: cur?.startId ?? null,
      endId: cur?.endId ?? null,
      metrics: fromSeg(live, period, prevPeriod),
    };
  });

  const outsideCum = regions?.outsideSum || {usdt: 0, regs: 0, withdraw: 0, tp: 0};
  const outsideDay = regions?.outsidePeriod || {usdt: 0, regs: 0, withdraw: 0, tp: 0};
  const root = regions?.rootLive || {};
  const rootPersonalCum = preview ? (root.personalUsdt || 0) : (root.personalUsdt || 0);
  const rootPersonalDay = root.period?.personalUsdt || 0;

  return {
    date,
    preview: !!preview,
    asOf: preview?.asOf || snap.lastTime || null,
    asOfBlock: preview?.asOfBlock || snap.lastBlock || null,
    cutLabel: preview ? preview.cutLabel : (snap.cutLabel || `${date} 24:00 北京时间`),
    total,
    buyOrderStats,
    segs,
    outside: {
      cumUsdt: outsideCum.usdt || 0,
      dayUsdt: outsideDay.usdt || 0,
      cumRegs: outsideCum.regs || 0,
      dayRegs: outsideDay.regs || 0,
      cumWithdraw: outsideCum.withdraw || 0,
      dayWithdraw: outsideDay.withdraw || 0,
      pendingUsdt: numOrNull(outsideCum.pendingUsdt ?? regions?.checksum?.outsidePendingUsdt),
      pendingTp: numOrNull(outsideCum.pendingTp ?? regions?.checksum?.outsidePendingTp),
    },
    rootPersonalCum,
    rootPersonalDay,
    tracked: tracked || {count: 0, rows: []},
    checksumOk: preview ? preview.checksumOk : !!(regions?.checksum?.ok && regions?.periodChecksum?.ok),
  };
}

export function livePreviewPack() {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const date = db.todayBeijing?.date || beijingDate(Math.floor(Date.now() / 1000));
  const R = db.regions || {};
  const s = db.summary || {};
  const t = db.todayBeijing || {};
  return {
    date,
    db,
    snap: {date, lastTime: s.dataCutTime, lastBlock: s.dataCutBlock, cutLabel: `${date} 00:00 起（截至当前，未定格）`, day: t, cumulative: {
      totalUsdt: s.totalUsdt, binds: s.registered, registered: s.registered,
      usdtOut: s.usdtWithdrawn, usdtWithdrawn: s.usdtWithdrawn, usdtWithdrawnCount: s.usdtWithdrawnCount, usdtOutCount: s.usdtWithdrawnCount,
      tpOut: s.tpDelivered, tpDelivered: s.tpDelivered, tpDeliveredCount: s.tpDeliveredCount, tpOutCount: s.tpDeliveredCount,
      pendingUsdt: s.pendingUsdt, pendingTp: s.pendingTp, pendingUsdtCount: s.pendingUsdtCount, pendingTpCount: s.pendingTpCount,
      lockedTpGift: s.lockedTpGift, foundationUsdt: s.foundationUsdt,
      subscribers: s.subscribers, subPeople: s.subscribers, subCount: s.subCount, subUsdt: s.subUsdt,
      nodeCount: s.nodeCount, nodeUsdt: s.nodeUsdt,
    }},
    regions: R,
    preview: {
      asOf: t.asOf || s.dataCutTime,
      asOfBlock: t.asOfBlock || s.dataCutBlock,
      cutLabel: `截至北京 ${fmtBJ(t.asOf || s.dataCutTime)} · 区块 ${t.asOfBlock || s.dataCutBlock}（未定格）`,
      day: {
        totalUsdt: t.totalUsdt, binds: t.binds, totalRegs: t.binds,
        usdtOut: t.usdtOut, usdtWithdrawn: t.usdtOut, usdtOutCount: t.usdtOutCount, totalWithdraw: t.usdtOut,
        tpOut: t.tpOut, tpDelivered: t.tpOut, tpOutCount: t.tpOutCount, totalTp: t.tpOut,
        pendingUsdt: t.pendingUsdt, pendingTp: t.pendingTp, pendingUsdtCount: t.pendingUsdtCount, pendingTpCount: t.pendingTpCount,
        lockedTpGift: t.lockedTpGift, foundationUsdt: t.foundationUsdt,
        subUsdt: t.subUsdt, subCount: t.subCount, nodeCount: t.nodeCount, nodeUsdt: t.nodeUsdt,
      },
      cumulative: {
        totalUsdt: s.totalUsdt, binds: s.registered, registered: s.registered, totalRegs: s.registered,
        usdtOut: s.usdtWithdrawn, usdtWithdrawn: s.usdtWithdrawn, usdtWithdrawnCount: s.usdtWithdrawnCount, usdtOutCount: s.usdtWithdrawnCount, totalWithdraw: s.usdtWithdrawn,
        tpOut: s.tpDelivered, tpDelivered: s.tpDelivered, tpDeliveredCount: s.tpDeliveredCount, tpOutCount: s.tpDeliveredCount, totalTp: s.tpDelivered,
        pendingUsdt: s.pendingUsdt, pendingTp: s.pendingTp, pendingUsdtCount: s.pendingUsdtCount, pendingTpCount: s.pendingTpCount,
        lockedTpGift: s.lockedTpGift, foundationUsdt: s.foundationUsdt,
        subscribers: s.subscribers, subPeople: s.subscribers, subCount: s.subCount, subUsdt: s.subUsdt,
        nodeCount: s.nodeCount, nodeUsdt: s.nodeUsdt,
      },
      checksumOk: !!(R.checksum?.ok && R.periodChecksum?.ok),
      sources: {summary: s, todayBeijing: t},
    },
  };
}

export async function collectTracked({rows, children, tx, regionRows, root, dayStart, dayEnd, asOf, notes}) {
  let bag = notes;
  if (!bag) {
    const loaded = await loadNotes();
    bag = loaded.notes;
  }
  return computeTracked({notes: bag, rows, children, tx, regionRows, root, dayStart, dayEnd, asOf});
}

export function renderReport(model, {analysis = null, config = null, layout = null} = {}) {
  const cfg = effectiveConfig('report', config);
  // Segment display names follow the regions snapshot (renames via regions config).
  return (layout || renderDefault)(model, {analysis, config: cfg});
}

export function factsForGemini(model) {
  const share = (part) => {
    const t = Number(model.total.cumUsdt) || 0;
    const p = Number(part) || 0;
    return t > 0 ? +((p / t) * 100).toFixed(1) : 0;
  };
  const delta = (cur, prev) => +(Number(cur || 0) - Number(prev || 0)).toFixed(6);
  return {
    date: model.date,
    preview: model.preview,
    total: {
      累计业绩: model.total.cumUsdt,
      昨日新增: model.total.dayUsdt,
      前日新增: model.total.prevDayUsdt,
      较前日差额: delta(model.total.dayUsdt, model.total.prevDayUsdt),
      昨日注册: model.total.dayRegs,
      累计注册: model.total.cumRegs,
      累计提现: model.total.cumWithdraw,
      昨日提现: model.total.dayWithdraw,
      昨日净流入: model.total.netDay,
      ...(model.total.pendingUsdt != null ? {待领取USDT: model.total.pendingUsdt} : {}),
      ...(model.total.pendingTp != null ? {待领取TP: model.total.pendingTp} : {}),
      累计净流入: model.total.netCum,
      累计TP: model.total.cumTp,
      昨日TP: model.total.dayTp,
    },
    大区: Object.fromEntries(model.segs.map(s => [s.name, {
      累计: s.metrics.cumUsdt, 昨日: s.metrics.dayUsdt, 前日: s.metrics.prevDayUsdt,
      较前日差额: delta(s.metrics.dayUsdt, s.metrics.prevDayUsdt),
      占比: share(s.metrics.cumUsdt),
      昨日注册: s.metrics.dayRegs, 累计提现: s.metrics.cumWithdraw, 昨日提现: s.metrics.dayWithdraw,
      昨日净流入: s.metrics.netDay, 累计TP: s.metrics.cumTp, 昨日TP: s.metrics.dayTp,
      ...(s.metrics.pendingUsdt != null ? {待领取USDT: s.metrics.pendingUsdt} : {}),
      ...(s.metrics.pendingTp != null ? {待领取TP: s.metrics.pendingTp} : {}),
    }])),
    名单外: {累计: model.outside.cumUsdt, 昨日: model.outside.dayUsdt, 累计地址: model.outside.cumRegs, 占比: share(model.outside.cumUsdt)},
    重点地址: (model.tracked?.rows || []).map(r => ({
      备注: r.note, 地址: shortAddr(r.address), 大区: r.region,
      伞下累计: r.selfTeamUsdt, 独立业绩: r.indepUsdt,
      独立注册: r.indepRegs, 独立提现: r.indepWithdraw, 独立TP: r.indepTp,
      昨日新增: r.dayUsdt, 独立昨日新增: r.indepDayUsdt,
      自备注起新增: r.sinceUsdt,
      ...(r.pendingUsdt != null ? {待领取USDT: r.pendingUsdt} : {}),
      ...(r.pendingTp != null ? {待领取TP: r.pendingTp} : {}),
      ...(r.indepPendingUsdt != null ? {独立待领取USDT: r.indepPendingUsdt} : {}),
      ...(r.indepPendingTp != null ? {独立待领取TP: r.indepPendingTp} : {}),
    })),
  };
}

export async function buildForDate(date, {previewToday = false, notes = null} = {}) {
  if (previewToday) {
    const pack = livePreviewPack();
    const prev = prevDate(pack.date);
    let prevSnap = null, prevRegions = null;
    try { ({snap: prevSnap, regions: prevRegions} = loadFrozenPack(prev)); } catch {}
    const db = pack.db;
    const tracked = await collectTracked({
      rows: db.rows, children: db.children, tx: db.tx,
      regionRows: db.regions?.rows, root: db.regions?.root,
      dayStart: db.todayBeijing?.start, dayEnd: Infinity,
      asOf: db.summary?.dataCutTime, notes,
    });
    const model = buildModel({
      date: pack.date, snap: pack.snap, regions: pack.regions,
      prevSnap, prevRegions, preview: pack.preview, tracked,
    });
    return {model, pack};
  }
  const {snap, regions} = loadFrozenPack(date);
  let prevSnap = null, prevRegions = null;
  try { ({snap: prevSnap, regions: prevRegions} = loadFrozenPack(prevDate(date))); } catch {}
  const tracked = await collectTracked({
    rows: snap.rows, children: null, tx: snap.tx || [],
    regionRows: regions?.rows, root: regions?.root,
    dayStart: snap.dayStart, dayEnd: snap.dayEnd,
    asOf: snap.lastTime || snap.dayEnd, notes,
  });
  const model = buildModel({date, snap, regions, prevSnap, prevRegions, tracked});
  return {model, snap, regions};
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const get = (flag) => {
    const i = process.argv.indexOf(flag);
    return i >= 0 ? process.argv[i + 1] : null;
  };
  const previewToday = args.has('--preview-today');
  const date = get('--date');
  const out = get('--out');
  const noNotes = args.has('--no-notes');
  if (!previewToday && !date) {
    console.error('usage: node report.mjs --date YYYY-MM-DD [--out file] | --preview-today [--out file]');
    process.exit(2);
  }
  let notes = undefined;
  if (noNotes) notes = {};
  const {model} = await buildForDate(previewToday ? 'today' : date, {previewToday, notes});
  const text = renderReport(model);
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
    fs.writeFileSync(out, text);
    console.log('wrote', out, 'chars', text.length);
  } else {
    process.stdout.write(text + '\n');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => { console.error(e); process.exit(1); });
}
