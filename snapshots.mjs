// Frozen daily snapshots cut at 00:00 Beijing (UTC+8). A day is written once
// and never overwritten (unless --force-snapshots). Read-only on already indexed data.
import fs from 'fs';
import XLSX from 'xlsx';
import {fetchPendingMap, findBlockAtOrBefore, summarizePending, getPending} from './pending.mjs';
import {previousCutPending} from './lib/pending-sidecar.mjs';
import {loadPendingLive} from './lib/pending-refresh.mjs';
import {pendingFields} from './lib/paid-amount.mjs';

export const BJ_OFFSET = 8 * 3600;
export const SNAP_START = '2026-11-27';

export const beijingDate = ts => new Date((ts + BJ_OFFSET) * 1000).toISOString().slice(0, 10);
export const beijingDayStart = dateStr => Math.floor(new Date(dateStr + 'T00:00:00+08:00').getTime() / 1000);
export function nextDate(dateStr) { return beijingDate(beijingDayStart(dateStr) + 86400); }
export function fmtBJ(ts) {
  if (!ts) return '';
  return new Date((ts + BJ_OFFSET) * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

export function periodStats(txs) {
  const s = {subUsdt: 0, subCount: 0, nodeUsdt: 0, nodeCount: 0, binds: 0, tpOut: 0, tpOutCount: 0, usdtOut: 0, usdtOutCount: 0, foundationUsdt: 0, totalUsdt: 0};
  for (const t of txs) {
    if (t.type === 'subscribe') { s.subUsdt += t.amount; s.subCount++; }
    if (t.type === 'node') { s.nodeUsdt += t.amount; s.nodeCount++; }
    if (t.type === 'bind') s.binds++;
    if (t.type === 'tp_out') { s.tpOut += t.amount; s.tpOutCount++; }
    if (t.type === 'usdt_out') { s.usdtOut += t.amount; s.usdtOutCount++; }
    if (t.type === 'foundation' && t.token === 'USDT') s.foundationUsdt += t.amount;
  }
  s.totalUsdt = s.subUsdt + s.nodeUsdt;
  for (const k of Object.keys(s)) if (typeof s[k] === 'number' && !Number.isInteger(s[k])) s[k] = +s[k].toFixed(6);
  return s;
}

export function todayBeijing(db, now = Math.floor(Date.now() / 1000)) {
  const date = beijingDate(now);
  const start = beijingDayStart(date);
  const cut = db.summary.dataCutTime;
  const txs = db.tx.filter(t => t.time >= start && t.time <= cut);
  return {date, timezone: 'UTC+8', label: `${date} 00:00 起（北京时间）`, start, end: start + 86400, asOf: cut, asOfBlock: db.summary.dataCutBlock, ...periodStats(txs)};
}

function rowsAsOf(txs) {
  const users = {}, ref = {};
  const u = a => users[a] ??= {address: a, referrer: null, bindTime: null, subUsdt: 0, subCount: 0, nodeUsdt: 0, nodeCount: 0, refRewardAccrued: 0, usdtWithdrawn: 0, tpReceived: 0, qualified: false};
  for (const t of txs) {
    if (t.type === 'bind') { const x = u(t.address); x.referrer = t.counterparty; x.bindTime = t.time; u(t.counterparty); ref[t.address] = t.counterparty; }
    else if (t.type === 'subscribe') { const x = u(t.address); x.subUsdt += t.amount; x.subCount++; }
    else if (t.type === 'node') { const x = u(t.address); x.nodeUsdt += t.amount; x.nodeCount++; }
    else if (t.type === 'tp_out') { u(t.address).tpReceived += t.amount; }
    else if (t.type === 'usdt_out') { u(t.address).usdtWithdrawn += t.amount; }
  }
  const children = {};
  for (const [a, r] of Object.entries(ref)) (children[r] ??= []).push(a);
  const memo = {};
  function team(a) {
    if (memo[a]) return memo[a];
    const s = {count: 0, usdt: 0, sub: 0, node: 0, nodes: 0, wd: 0, tp: 0, depth: 0};
    memo[a] = s;
    for (const ch of children[a] || []) {
      const x = users[ch], t = team(ch);
      s.count += 1 + t.count; s.sub += x.subUsdt + t.sub; s.node += x.nodeUsdt + t.node; s.nodes += (x.nodeCount || 0) + t.nodes;
      s.usdt += x.subUsdt + x.nodeUsdt + t.usdt; s.wd += x.usdtWithdrawn + t.wd; s.tp += x.tpReceived + t.tp;
      s.depth = Math.max(s.depth, 1 + t.depth);
    }
    return s;
  }
  const rows = Object.keys(users).map(a => {
    const x = users[a], t = team(a);
    return {
      address: a, referrer: x.referrer, bindTime: x.bindTime,
      directCount: (children[a] || []).length,
      directActive: (children[a] || []).filter(c => users[c].subUsdt + users[c].nodeUsdt > 0).length,
      teamCount: t.count, teamDepth: t.depth,
      personalUsdt: +(x.subUsdt + x.nodeUsdt).toFixed(6),
      personalSubUsdt: +x.subUsdt.toFixed(6), personalNodeUsdt: +x.nodeUsdt.toFixed(6),
      personalNodeCount: x.nodeCount || 0, selfNodeCount: x.nodeCount || 0,
      subCount: x.subCount, teamUsdt: +t.usdt.toFixed(6),
      teamSubUsdt: +t.sub.toFixed(6), teamNodeUsdt: +t.node.toFixed(6),
      teamNodeCount: t.nodes || 0, umbrellaNodeCount: (x.nodeCount || 0) + (t.nodes || 0),
      personalWithdraw: +x.usdtWithdrawn.toFixed(6), teamWithdraw: +t.wd.toFixed(6),
      tpReceived: +x.tpReceived.toFixed(6), teamTpReceived: +t.tp.toFixed(6),
    };
  });
  rows.sort((a, b) => b.teamUsdt - a.teamUsdt || b.personalUsdt - a.personalUsdt);
  return rows;
}

function dayActivity(dayTx) {
  const m = {};
  const g = a => m[a] ??= {address: a, personalSubUsdt: 0, personalNodeUsdt: 0, personalUsdt: 0, subCount: 0, bind: false, personalWithdraw: 0, tpReceived: 0};
  for (const t of dayTx) {
    if (t.type === 'bind') g(t.address).bind = true;
    else if (t.type === 'subscribe') { const x = g(t.address); x.personalSubUsdt += t.amount; x.subCount++; }
    else if (t.type === 'node') g(t.address).personalNodeUsdt += t.amount;
    else if (t.type === 'usdt_out') g(t.address).personalWithdraw += t.amount;
    else if (t.type === 'tp_out') g(t.address).tpReceived += t.amount;
  }
  return Object.values(m).map(x => {
    x.personalUsdt = +(x.personalSubUsdt + x.personalNodeUsdt).toFixed(6);
    for (const k of ['personalSubUsdt', 'personalNodeUsdt', 'personalWithdraw', 'tpReceived']) x[k] = +x[k].toFixed(6);
    return x;
  }).sort((a, b) => b.personalUsdt - a.personalUsdt || b.tpReceived - a.tpReceived);
}

export function buildDaySnapshot(db, dateStr) {
  const start = beijingDayStart(dateStr);
  const end = start + 86400;
  const dayTx = db.tx.filter(t => t.time >= start && t.time < end).sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
  const cumTx = db.tx.filter(t => t.time < end);
  const last = dayTx.at(-1) || cumTx.sort((a, b) => a.block - b.block)[cumTx.length - 1];
  // restore cumTx order was mutated? re-filter
  const cum = db.tx.filter(t => t.time < end);
  const rows = rowsAsOf(cum);
  const by = new Map(rows.map(r => [r.address, r]));
  const dayRows = dayActivity(dayTx).map(d => {
    const c = by.get(d.address) || {};
    return {...d, referrer: c.referrer || null, bindTime: c.bindTime || null,
      teamCount: c.teamCount || 0, teamUsdt: c.teamUsdt || 0,
      cumPersonalUsdt: c.personalUsdt || 0, cumPersonalWithdraw: c.personalWithdraw || 0,
      cumTpReceived: c.tpReceived || 0, directCount: c.directCount || 0};
  });
  return {
    date: dateStr,
    timezone: 'UTC+8',
    dayStart: start,
    dayEnd: end,
    cutLabel: `${dateStr} 24:00 北京时间（UTC+8）`,
    bangkokCutLabel: `${dateStr} 23:00 曼谷时间（UTC+7）为切日前一时刻`,
    frozenAt: Math.floor(Date.now() / 1000),
    lastBlock: last?.block || null,
    lastTime: last?.time || null,
    day: periodStats(dayTx),
    cumulative: periodStats(cum),
    buyOrderStats: db.summary?.buyOrderStats ?? null,
    dayRows,
    rows,
    tx: dayTx,
  };
}

function snapshotCsv(snap) {
  const head = ['地址','上级','当日是否新注册','当日个人业绩USDT','当日认购USDT','当日绑定合约入金USDT','当日提现USDT','当日TP到账','切日累计个人业绩','切日累计提现','切日累计TP','切日伞下人数','切日伞下业绩'];
  const lines = [head.join(',')];
  for (const r of snap.dayRows) {
    const cells = [r.address, r.referrer || '', r.bind ? '是' : '', r.personalUsdt, r.personalSubUsdt, r.personalNodeUsdt, r.personalWithdraw, r.tpReceived, r.cumPersonalUsdt, r.cumPersonalWithdraw, r.cumTpReceived, r.teamCount, r.teamUsdt];
    lines.push(cells.map(v => { v = String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','));
  }
  return '\ufeff' + lines.join('\n');
}

function snapshotXlsx(snap) {
  const wb = XLSX.utils.book_new();
  const sum = [['指标','当日（'+snap.date+' 北京时间 00:00–24:00）','切日累计']];
  const pairs = [['总业绩USDT','totalUsdt'],['认购USDT','subUsdt'],['认购笔数','subCount'],['绑定合约入金USDT','nodeUsdt'],['绑定合约入金笔数','nodeCount'],['新增注册','binds'],['USDT提现','usdtOut'],['TP到账','tpOut'],['转入基金会USDT','foundationUsdt'],['USDT待领取','pendingUsdt'],['TP待领取','pendingTp'],['赠送尚未释放TP','lockedTpGift']];
  for (const [n,k] of pairs) sum.push([n, snap.day[k], snap.cumulative[k]]);
  sum.push(['切日最后区块', snap.lastBlock, ''], ['切日最后时间(北京)', fmtBJ(snap.lastTime), ''], ['定格生成时间(北京)', fmtBJ(snap.frozenAt), '']);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sum), '当日汇总');
  const cols = ['address','referrer','bind','personalUsdt','personalSubUsdt','personalNodeUsdt','personalWithdraw','tpReceived','cumPersonalUsdt','cumPersonalWithdraw','cumTpReceived','teamCount','teamUsdt'];
  const headers = ['地址','上级','当日新注册','当日个人业绩','当日认购','当日1000U入金','当日提现','当日TP到账','累计个人业绩','累计提现','累计TP','伞下人数(切日)','伞下业绩(切日)'];
  const aoa = [headers, ...snap.dayRows.map(r => cols.map(k => k === 'bind' ? (r.bind ? '是' : '') : (r[k] ?? '')))];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), '当日地址');
  const cumHead = ['地址','上级','绑定时间(北京)','直推人数','伞下总人数','个人业绩','伞下业绩','个人提现','伞下提现','TP到账','伞下TP'];
  const cumKeys = ['address','referrer','bindTime','directCount','teamCount','personalUsdt','teamUsdt','personalWithdraw','teamWithdraw','tpReceived','teamTpReceived'];
  const cumAoa = [cumHead, ...snap.rows.map(r => cumKeys.map(k => k === 'bindTime' ? fmtBJ(r[k]) : (r[k] ?? '')))];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cumAoa), '切日累计地址');
  const txHead = ['时间(北京)','类型','地址','数量','币种','区块','交易哈希'];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([txHead, ...snap.tx.map(t => [fmtBJ(t.time), t.typeCn, t.address, t.amount ?? '', t.token || '', t.block, t.tx])]), '当日交易');
  return XLSX.write(wb, {type: 'buffer', bookType: 'xlsx', compression: true});
}


export function snapshotAmountKey(snap) {
  const n = snap?.cumulative || {};
  const d = snap?.day || {};
  return [d.nodeUsdt, d.totalUsdt, n.nodeUsdt, n.totalUsdt, n.nodeCount, d.nodeCount].join('|');
}

export function rowsMissingNodeCounts(snap) {
  const rows = snap?.rows || [];
  if (!rows.length) return false;
  return rows.some(r => r.teamNodeCount == null && r.personalNodeCount == null && r.umbrellaNodeCount == null);
}

// Recompute USDT / row / tx figures from the current db (so a cached snapshot
// picks up paid-in BIND amounts) while keeping the frozen cutoff and pending stock.
export function refreshSnapshotAmounts(snap, db) {
  if (!snap?.date || !db) return snap;
  const rebuilt = buildDaySnapshot(db, snap.date);
  const oldRows = new Map((snap.rows || []).map(r => [r.address, r]));
  const oldDayRows = new Map((snap.dayRows || []).map(r => [r.address, r]));
  rebuilt.frozenAt = snap.frozenAt;
  rebuilt.lastBlock = snap.lastBlock ?? rebuilt.lastBlock;
  rebuilt.lastTime = snap.lastTime ?? rebuilt.lastTime;
  if (snap.cutLabel) rebuilt.cutLabel = snap.cutLabel;
  if (snap.bangkokCutLabel) rebuilt.bangkokCutLabel = snap.bangkokCutLabel;
  Object.assign(rebuilt.day, pendingFields(snap.day));
  Object.assign(rebuilt.cumulative, pendingFields(snap.cumulative));
  for (const r of rebuilt.rows || []) Object.assign(r, pendingFields(oldRows.get(r.address)));
  for (const r of rebuilt.dayRows || []) Object.assign(r, pendingFields(oldDayRows.get(r.address)));
  Object.assign(rebuilt, pendingFields(snap));
  if (snap.buyOrderStats != null) rebuilt.buyOrderStats = snap.buyOrderStats;
  return rebuilt;
}

export function generateSnapshots(db, {force = false} = {}) {
  fs.mkdirSync('data/snapshots', {recursive: true});
  fs.mkdirSync('exports/snapshots', {recursive: true});
  const today = beijingDate(Math.floor(Date.now() / 1000));
  const created = [];
  const index = [];
  for (let d = SNAP_START; d < today; d = nextDate(d)) {
    const end = beijingDayStart(d) + 86400;
    if (db.summary.dataCutTime < end) break; // not yet past the cut, leave unfrozen
    const jsonPath = `data/snapshots/${d}.json`;
    let snap;
    if (fs.existsSync(jsonPath) && !force) {
      snap = JSON.parse(fs.readFileSync(jsonPath));
      const refreshed = refreshSnapshotAmounts(snap, db);
      if (snapshotAmountKey(refreshed) !== snapshotAmountKey(snap) || rowsMissingNodeCounts(snap)) {
        console.log(`refreshed snapshot amounts ${d}: nodeUsdt ${snap.cumulative?.nodeUsdt} -> ${refreshed.cumulative?.nodeUsdt}`);
        snap = refreshed;
        fs.writeFileSync(jsonPath, JSON.stringify(snap));
        fs.writeFileSync(`exports/snapshots/${d}.csv`, snapshotCsv(snap));
        fs.writeFileSync(`exports/snapshots/${d}.xlsx`, snapshotXlsx(snap));
      }
    } else {
      snap = buildDaySnapshot(db, d);
      fs.writeFileSync(jsonPath, JSON.stringify(snap));
      fs.writeFileSync(`exports/snapshots/${d}.csv`, snapshotCsv(snap));
      fs.writeFileSync(`exports/snapshots/${d}.xlsx`, snapshotXlsx(snap));
      created.push(d);
    }
    index.push({
      date: d, cutLabel: snap.cutLabel, frozenAt: snap.frozenAt, lastBlock: snap.lastBlock, lastTime: snap.lastTime,
      totalUsdt: snap.day.totalUsdt, subUsdt: snap.day.subUsdt, nodeUsdt: snap.day.nodeUsdt,
      binds: snap.day.binds, usdtOut: snap.day.usdtOut, tpOut: snap.day.tpOut,
      cumTotalUsdt: snap.cumulative.totalUsdt, cumRegistered: snap.cumulative.binds,
    });
  }
  fs.writeFileSync('data/snapshots/index.json', JSON.stringify({timezone: 'UTC+8', start: SNAP_START, days: index}, null, 2));
  return {index, created};
}


export async function attachPendingToSnapshot(snap, {blockTimes = {}, snapDir = 'data/snapshots'} = {}) {
  if (!snap?.rows?.length || !snap.dayEnd) return snap;
  const addrs = snap.rows.map(r => r.address);
  const giftAddresses = snap.rows.filter(r => r.personalNodeUsdt > 0).map(r => r.address);
  // 旧合约已停用：TP_OLD_FROZEN=1 时用最后一次的待领取结果，不再查链上。
  const frozen = process.env.TP_OLD_FROZEN === '1' ? loadPendingLive() : null;
  const end = frozen ? {block: frozen.block} : await findBlockAtOrBefore(snap.dayEnd - 1, {blockTimes, hint: snap.lastBlock});
  const live = frozen ? {byAddress: frozen.byAddress || {}} : await fetchPendingMap(addrs, {block: end.block, giftAddresses});
  let start = null;
  try {
    // Start = previous Beijing 00:00 cut (stored end-of-yesterday). Never hint end-30000:
    // at ~0.45s/block that lands mid-afternoon and the old 8×2000 walk could not reach 00:00.
    const prev = previousCutPending(snap.date, snapDir, {emptyIfMissing: false});
    if (prev) {
      start = prev;
      snap.pendingStartBlock = prev.block ?? null;
    } else if (frozen) {
      start = live;
    } else {
      const s = await findBlockAtOrBefore(snap.dayStart - 1, {blockTimes, hint: Math.max(1, (end.block || 1) - 250000)});
      start = await fetchPendingMap(addrs, {block: s.block, giftAddresses});
      snap.pendingStartBlock = s.block;
    }
  } catch (e) {
    console.error('snapshot pending start failed', snap.date, e.message || e);
  }
  const sum = summarizePending(live.byAddress);
  const startSum = start ? summarizePending(start.byAddress) : null;
  Object.assign(snap.cumulative, {
    pendingUsdt: sum.pendingUsdt, pendingTp: sum.pendingTp, pendingTpSub: sum.pendingTpSub,
    pendingTpGift: sum.pendingTpGift, lockedTpGift: sum.lockedTpGift, pendingUsdtCount: sum.pendingUsdtCount,
    pendingAsOfBlock: end.block,
  });
  if (startSum) {
    snap.day.pendingUsdtDelta = +(sum.pendingUsdt - startSum.pendingUsdt).toFixed(6);
    snap.day.pendingTpDelta = +(sum.pendingTp - startSum.pendingTp).toFixed(6);
  }
  const children = {};
  for (const r of snap.rows) if (r.referrer) (children[r.referrer] ??= []).push(r.address);
  const by = new Map(snap.rows.map(r => [r.address, r]));
  for (const r of snap.rows) {
    const p = getPending(live.byAddress, r.address);
    r.personalPendingUsdt = p.pendingUsdt;
    r.personalPendingTp = p.pendingTp;
    r.personalLockedTp = p.lockedGiftTp;
    r.pendingGiftTp = p.pendingGiftTp;
    r.pendingTpSub = p.pendingTpSub;
    if (start) {
      const s = getPending(start.byAddress, r.address);
      r.personalPendingUsdtStart = s.pendingUsdt;
      r.personalPendingTpStart = s.pendingTp;
    }
  }
  const memo = {};
  function teamPend(a) {
    if (memo[a]) return memo[a];
    const s = {u: 0, tp: 0, lock: 0};
    for (const ch of children[a] || []) {
      const c = by.get(ch);
      const t = teamPend(ch);
      s.u += (c?.personalPendingUsdt || 0) + t.u;
      s.tp += (c?.personalPendingTp || 0) + t.tp;
      s.lock += (c?.personalLockedTp || 0) + t.lock;
    }
    return memo[a] = s;
  }
  for (const r of snap.rows) {
    const t = teamPend(r.address);
    r.teamPendingUsdt = +t.u.toFixed(6);
    r.teamPendingTp = +t.tp.toFixed(6);
    r.teamLockedTp = +t.lock.toFixed(6);
  }
  if (snap.dayRows) {
    const cmap = new Map(snap.rows.map(r => [r.address, r]));
    for (const d of snap.dayRows) {
      const c = cmap.get(d.address);
      if (!c) continue;
      d.cumPersonalPendingUsdt = c.personalPendingUsdt;
      d.cumPersonalPendingTp = c.personalPendingTp;
      d.personalPendingUsdt = (c.personalPendingUsdtStart == null) ? null : +(c.personalPendingUsdt - c.personalPendingUsdtStart).toFixed(6);
      d.personalPendingTp = (c.personalPendingTpStart == null) ? null : +(c.personalPendingTp - c.personalPendingTpStart).toFixed(6);
    }
  }
  snap.pendingAsOfBlock = end.block;
  return snap;
}

export async function attachPendingToNewSnapshots(created, {blockTimes} = {}) {
  const written = [];
  for (const d of created || []) {
    const jsonPath = `data/snapshots/${d}.json`;
    if (!fs.existsSync(jsonPath)) continue;
    const snap = JSON.parse(fs.readFileSync(jsonPath));
    await attachPendingToSnapshot(snap, {blockTimes});
    fs.writeFileSync(jsonPath, JSON.stringify(snap));
    fs.writeFileSync(`exports/snapshots/${d}.csv`, snapshotCsv(snap));
    fs.writeFileSync(`exports/snapshots/${d}.xlsx`, snapshotXlsx(snap));
    written.push(d);
  }
  return written;
}
