// 全部数据 (combined) view: 旧合约 + 新合约真实新增, migration imports NOT counted twice.
// Self-contained: reads the already-built old db (data/db.json) and the published v2 dataset,
// writes site/all/* (data.json, data-core.json, rows.json, tx.json, summary.json, regions.json, exports/*, snapshots/*).
// Hook: publish.mjs buildSite() calls buildAllView() once, at the very end (after site/_headers is written).
// Standalone: node merge-all.mjs   (rebuilds site/all only; no indexing, no deploy)
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import XLSX from 'xlsx';
import {csv, toAoa, summaryAoa} from './exporter.mjs';
import {attachRegions, regionAoa, segmentAoa, regionsForSnapshot, loadRegionConfig} from './regions.mjs';
import {todayUmbrellaByAddress, buildTodayUmbrellaJson} from './lib/today-umbrella.mjs';
import {buildDaySnapshot, beijingDayStart, fmtBJ} from './snapshots.mjs';
import {writeDashboardSplit, writeSnapshotSidecarsInDir} from './lib/split-payload.mjs';
import {buildMealData} from './lib/meal-data.mjs';
import {buildDepositFeed} from './lib/deposits-feed.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OLD_DB = path.join(DIR, 'data/db.json');
const OLD_SNAP = path.join(DIR, 'data/snapshots');
const OLD_SNAP_EXPORTS = path.join(DIR, 'exports/snapshots');
const V2_SITE = process.env.TP_V2_SITE || '/workspace/tp-dashboard-v2/published/current';
const OUT = path.join(DIR, 'site/all');
const V2_FIRST_DAY = '2026-11-30'; // new contracts deployed 2026-11-30 04:59 UTC+7; earlier Beijing days have no v2 activity
const MIGRATED = new Set(['bind_migrated', 'sub_migrated', 'node_migrated']);
const R6 = x => +Number(x || 0).toFixed(6);
const fmtT = ts => ts ? new Date((ts + 8 * 3600) * 1000).toISOString().replace('T', ' ').slice(0, 19) : '';
const fmtBK = ts => ts ? new Date((ts + 7 * 3600) * 1000).toISOString().replace('T', ' ').slice(0, 19) : '';
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const sumN = (...v) => v.every(x => x == null) ? null : R6(v.reduce((s, x) => s + (Number(x) || 0), 0));

export function mergeDbs(oldDb, newDb) {
  const so = oldDb.summary, sn = newDb.summary;
  const oRow = new Map(oldDb.rows.map(r => [r.address, r]));
  const nRow = new Map(newDb.rows.map(r => [r.address, r]));
  const addrs = [...new Set([...oRow.keys(), ...nRow.keys()])];
  // personal totals: old + new REAL (v2 rows' personal* fields already exclude migrated subs/nodes)
  const PF = ['personalSubUsdt', 'personalNodeUsdt', 'personalNodeCount', 'subCount', 'personalWithdraw', 'tpReceived', 'personalPendingUsdt', 'personalPendingTp', 'personalLockedTp', 'pendingTpSub', 'pendingGiftTp', 'claimedGiftTp', 'refRewardAccrued'];
  const users = {};
  for (const a of addrs) {
    const o = oRow.get(a), n = nRow.get(a);
    const x = {address: a, inOld: !!o, inNew: !!n};
    for (const k of PF) x[k] = (o?.[k] || 0) + (n?.[k] || 0);
    const nodeN = (row) => {
      if (!row) return 0;
      if (row.personalNodeCount != null && row.personalNodeCount !== '') return Number(row.personalNodeCount) || 0;
      if (row.selfNodeCount != null && row.selfNodeCount !== '') return Number(row.selfNodeCount) || 0;
      return Math.round((Number(row.personalNodeUsdt) || 0) / 1000);
    };
    x.personalNodeCount = nodeN(o) + nodeN(n);
    // tree: new contract binding tree (migrated tree == old tree, plus new binds); fall back to old for addresses not migrated
    x.referrer = (n && n.referrer) || (o && o.referrer) || null;
    x.bindTime = o?.bindTime || n?.bindTime || n?.migratedBindTime || null;
    x.qualified = !!(o?.qualified || n?.qualified);
    x.personalPendingUsdtStart = (o?.personalPendingUsdtStart == null && n?.personalPendingUsdtStart == null) ? null : (o?.personalPendingUsdtStart || 0) + (n?.personalPendingUsdtStart || 0);
    x.personalPendingTpStart = (o?.personalPendingTpStart == null && n?.personalPendingTpStart == null) ? null : (o?.personalPendingTpStart || 0) + (n?.personalPendingTpStart || 0);
    x.oldPersonalUsdt = o?.personalUsdt || 0;
    x.newPersonalUsdt = n?.personalUsdt || 0;
    x.migratedSubUsdt = n?.migratedSubUsdt || 0;
    x.migratedNodeUsdt = n?.migratedNodeUsdt || 0;
    users[a] = x;
  }
  // children (guard against cycles)
  const children = {};
  for (const a of addrs) { const r = users[a].referrer; if (r && r !== a) { (children[r] ??= []).push(a); users[r] ??= null; } }
  for (const a of Object.keys(children)) if (!users[a]) { // referrer without a row in either dataset (should not happen)
    users[a] = {address: a, inOld: false, inNew: false, referrer: null, bindTime: null, qualified: false, personalPendingUsdtStart: null, personalPendingTpStart: null, oldPersonalUsdt: 0, newPersonalUsdt: 0, migratedSubUsdt: 0, migratedNodeUsdt: 0};
    for (const k of PF) users[a][k] = 0;
  }
  const memo = {}, visiting = new Set();
  function team(a) {
    if (memo[a]) return memo[a];
    const s = {count: 0, usdt: 0, sub: 0, node: 0, nodes: 0, wd: 0, tp: 0, depth: 0, pendU: 0, pendTp: 0, lockTp: 0};
    if (visiting.has(a)) return s;
    visiting.add(a);
    for (const ch of children[a] || []) {
      const x = users[ch], t = team(ch);
      s.count += 1 + t.count; s.sub += x.personalSubUsdt + t.sub; s.node += x.personalNodeUsdt + t.node; s.nodes += (x.personalNodeCount || 0) + t.nodes;
      s.usdt += x.personalSubUsdt + x.personalNodeUsdt + t.usdt; s.wd += x.personalWithdraw + t.wd; s.tp += x.tpReceived + t.tp;
      s.pendU += x.personalPendingUsdt + t.pendU; s.pendTp += x.personalPendingTp + t.pendTp; s.lockTp += x.personalLockedTp + t.lockTp;
      s.depth = Math.max(s.depth, 1 + t.depth);
    }
    visiting.delete(a);
    return memo[a] = s;
  }
  const rows = Object.keys(users).map(a => {
    const x = users[a], t = team(a), ch = children[a] || [];
    return {address: a, referrer: x.referrer, bindTime: x.bindTime, directCount: ch.length,
      directActive: ch.filter(c => users[c].personalSubUsdt + users[c].personalNodeUsdt > 0).length, teamCount: t.count, teamDepth: t.depth,
      personalUsdt: R6(x.personalSubUsdt + x.personalNodeUsdt), personalSubUsdt: R6(x.personalSubUsdt), personalNodeUsdt: R6(x.personalNodeUsdt),
      personalNodeCount: x.personalNodeCount || 0, selfNodeCount: x.personalNodeCount || 0, subCount: x.subCount,
      teamUsdt: R6(t.usdt), teamSubUsdt: R6(t.sub), teamNodeUsdt: R6(t.node),
      teamNodeCount: t.nodes || 0, umbrellaNodeCount: (x.personalNodeCount || 0) + (t.nodes || 0),
      personalWithdraw: R6(x.personalWithdraw), teamWithdraw: R6(t.wd), tpReceived: R6(x.tpReceived), teamTpReceived: R6(t.tp),
      personalPendingUsdt: R6(x.personalPendingUsdt), teamPendingUsdt: R6(t.pendU),
      personalPendingTp: R6(x.personalPendingTp), teamPendingTp: R6(t.pendTp),
      personalLockedTp: R6(x.personalLockedTp), teamLockedTp: R6(t.lockTp),
      personalPendingUsdtStart: x.personalPendingUsdtStart == null ? null : R6(x.personalPendingUsdtStart),
      personalPendingTpStart: x.personalPendingTpStart == null ? null : R6(x.personalPendingTpStart),
      pendingTpSub: R6(x.pendingTpSub), pendingGiftTp: R6(x.pendingGiftTp), claimedGiftTp: R6(x.claimedGiftTp),
      refRewardAccrued: R6(x.refRewardAccrued), qualified: x.qualified,
      inOld: x.inOld, inNew: x.inNew, oldPersonalUsdt: R6(x.oldPersonalUsdt), newPersonalUsdt: R6(x.newPersonalUsdt),
      migratedSubUsdt: R6(x.migratedSubUsdt), migratedNodeUsdt: R6(x.migratedNodeUsdt)};
  });
  rows.sort((a, b) => b.teamUsdt - a.teamUsdt || b.personalUsdt - a.personalUsdt);

  // transactions: union, tagged; migration re-emits from the new contract are dropped (copies of old records)
  const tag = (t, cs) => ({...t, cs, csCn: cs === 'old' ? '旧合约' : '新合约', typeCn: (cs === 'old' ? '旧合约·' : '新合约·') + t.typeCn});
  const droppedMigration = newDb.tx.filter(t => MIGRATED.has(t.type)).length;
  const tx = [...oldDb.tx.map(t => tag(t, 'old')), ...newDb.tx.filter(t => !MIGRATED.has(t.type)).map(t => tag(t, 'new'))]
    .sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);

  const bucket = (key) => {
    const m = {};
    for (const t of tx) {
      const k = key(t.time); const d = m[k] ??= {period: k, subUsdt: 0, subCount: 0, nodeUsdt: 0, binds: 0, tpOut: 0, usdtOut: 0, foundationUsdt: 0};
      if (t.type === 'subscribe') { d.subUsdt += t.amount; d.subCount++; }
      if (t.type === 'node') d.nodeUsdt += t.amount;
      if (t.type === 'bind') d.binds++;
      if (t.type === 'tp_out') d.tpOut += t.amount;
      if (t.type === 'usdt_out') d.usdtOut += t.amount;
      if (t.type === 'foundation' && t.token === 'USDT') d.foundationUsdt += t.amount;
    }
    return Object.values(m).map(d => { for (const k in d) if (typeof d[k] === 'number') d[k] = R6(d[k]); return d; }).sort((a, b) => a.period < b.period ? -1 : 1);
  };
  const dayBJ = ts => new Date((ts + 8 * 3600) * 1000).toISOString().slice(0, 10);
  const hourBJ = ts => new Date((ts + 8 * 3600) * 1000).toISOString().slice(0, 13).replace('T', ' ') + ':00';

  const sum = (f) => tx.filter(f).reduce((s, t) => s + t.amount, 0);
  const cnt = (f) => tx.filter(f).length;
  const buyOrders = [
    ...(oldDb.buyOrders || []).map(o => ({...o, cs: 'old', csCn: '旧合约'})),
    ...(newDb.buyOrders || []).map(o => ({...o, cs: 'new', csCn: '新合约'})),
  ];
  const buyOrderStats = {
    total: buyOrders.length,
    open: buyOrders.filter(o => o.status === 'open').length,
    partial: buyOrders.filter(o => o.status === 'partial').length,
    filled: buyOrders.filter(o => o.status === 'filled').length,
    cancelled: buyOrders.filter(o => o.status === 'cancelled').length,
    filledAmount: R6(buyOrders.reduce((s, o) => s + o.filledAmount, 0)),
  };
  const bindAddrs = new Set(tx.filter(t => t.type === 'bind').map(t => t.address));
  const cutTime = Math.min(so.dataCutTime, sn.dataCutTime);
  const summary = {
    contractSet: 'all', contractSetCn: '全部数据',
    buyOrderStats,
    rule: '全部数据 = 旧合约 + 新合约真实新增，迁移导入不重复计算',
    dataCutBlock: Math.min(so.dataCutBlock, sn.dataCutBlock), dataCutTime: cutTime,
    oldCut: {block: so.dataCutBlock, time: so.dataCutTime, timeUtc8: fmtT(so.dataCutTime), timeUtc7: fmtBK(so.dataCutTime)},
    newCut: {block: sn.dataCutBlock, time: sn.dataCutTime, timeUtc8: fmtT(sn.dataCutTime), timeUtc7: fmtBK(sn.dataCutTime)},
    startBlock: so.startBlock,
    subUsdt: sum(t => t.type === 'subscribe'), subCount: cnt(t => t.type === 'subscribe'), subscribers: rows.filter(r => r.personalSubUsdt > 0).length,
    nodeUsdt: sum(t => t.type === 'node'), nodeCount: cnt(t => t.type === 'node'),
    registered: cnt(t => t.type === 'bind'), registeredDistinct: bindAddrs.size, addresses: rows.length,
    tpDelivered: sum(t => t.type === 'tp_out'), tpDeliveredCount: cnt(t => t.type === 'tp_out'),
    tpDeliveredSub: sum(t => t.type === 'tp_out' && t.from === 'SUB'), tpDeliveredBind: sum(t => t.type === 'tp_out' && t.from === 'BIND'),
    usdtWithdrawn: sum(t => t.type === 'usdt_out'), usdtWithdrawnCount: cnt(t => t.type === 'usdt_out'),
    usdtWithdrawnSub: sum(t => t.type === 'usdt_out' && t.from === 'SUB'), usdtWithdrawnBind: sum(t => t.type === 'usdt_out' && t.from === 'BIND'),
    wdContractOutflows: cnt(t => t.from === 'WD'),
    foundationUsdt: sum(t => t.type === 'foundation' && t.token === 'USDT'),
    refRewardAccrued: rows.reduce((s, r) => s + r.refRewardAccrued, 0),
    qualifiedCount: rows.filter(r => r.qualified).length,
  };
  summary.totalUsdt = summary.subUsdt + summary.nodeUsdt;
  for (const k of ['pendingUsdt', 'pendingUsdtCount', 'pendingTp', 'pendingTpSub', 'pendingTpGift', 'lockedTpGift', 'pendingTpCount', 'pendingUsdtContractBal', 'pendingUsdtStart', 'pendingTpStart', 'lockedTpGiftStart', 'pendingUsdtDelta', 'pendingTpDelta'])
    if (k in so || k in sn) summary[k] = sumN(so[k], sn[k]);
  summary.pendingAsOfBlock = so.pendingAsOfBlock; summary.pendingAsOfBlockNew = sn.pendingAsOfBlock;
  summary.pendingError = [so.pendingError, sn.pendingError].filter(Boolean).join(' | ') || null;
  summary.parts = {
    old: {totalUsdt: so.totalUsdt, subUsdt: so.subUsdt, nodeUsdt: so.nodeUsdt, registered: so.registered, addresses: so.addresses, foundationUsdt: so.foundationUsdt, dataCutTime: so.dataCutTime},
    new: {totalUsdt: sn.totalUsdt, subUsdt: sn.subUsdt, nodeUsdt: sn.nodeUsdt, registered: sn.registered, addresses: sn.addresses, foundationUsdt: sn.foundationUsdt, dataCutTime: sn.dataCutTime},
  };
  summary.migrationExcluded = {...(sn.migration || {}), droppedTx: droppedMigration, note: '新合约迁移导入的绑定/认购/1000U节点是旧合约记录的副本，已在旧合约中计入，全部数据中不再计入'};
  summary.check = {oldPlusNewTotal: R6(so.totalUsdt + sn.totalUsdt), combinedTotal: R6(summary.totalUsdt), ok: Math.abs(so.totalUsdt + sn.totalUsdt - summary.totalUsdt) < 0.01};
  for (const k in summary) if (typeof summary[k] === 'number' && !Number.isInteger(summary[k])) summary[k] = R6(summary[k]);

  // today (Beijing 00:00 cut) = old today + new today
  const to = oldDb.todayBeijing || {}, tn = newDb.todayBeijing || {};
  // Just after Beijing 00:00 one dataset may already have rolled to the new day while the other has not:
  // keep the earlier (just-finished) day until both have rolled, so the bot's live fallback still matches that day.
  const start = Math.min(to.start ?? tn.start, tn.start ?? to.start);
  const date = start === to.start ? to.date : tn.date;
  const todayTx = tx.filter(t => t.time >= start && t.time < start + 86400 && t.time <= Math.max(so.dataCutTime, sn.dataCutTime));
  const tsum = f => R6(todayTx.filter(f).reduce((s, t) => s + t.amount, 0));
  const tcnt = f => todayTx.filter(f).length;
  // a dataset whose clock already rolled past Beijing 00:00 while the other hasn't: only today's tx count
  const todayBeijing = {date, timezone: 'UTC+8', label: date + ' 00:00 起（北京时间）', start, end: start + 86400, asOf: cutTime, asOfBlock: summary.dataCutBlock,
    asOfOld: so.dataCutTime, asOfNew: sn.dataCutTime,
    subUsdt: tsum(t => t.type === 'subscribe'), subCount: tcnt(t => t.type === 'subscribe'),
    nodeUsdt: tsum(t => t.type === 'node'), nodeCount: tcnt(t => t.type === 'node'),
    binds: tcnt(t => t.type === 'bind'), tpOut: tsum(t => t.type === 'tp_out'), tpOutCount: tcnt(t => t.type === 'tp_out'),
    usdtOut: tsum(t => t.type === 'usdt_out'), usdtOutCount: tcnt(t => t.type === 'usdt_out'),
    foundationUsdt: tsum(t => t.type === 'foundation' && t.token === 'USDT')};
  todayBeijing.totalUsdt = R6(todayBeijing.subUsdt + todayBeijing.nodeUsdt);
  for (const k of ['pendingUsdt', 'pendingTp', 'pendingTpSub', 'pendingTpGift', 'lockedTpGift', 'pendingUsdtCount', 'pendingTpCount']) todayBeijing[k] = summary[k] ?? null;
  if (to.date === tn.date && to.pendingUsdtStart != null && tn.pendingUsdtStart != null) {
    for (const k of ['pendingUsdtStart', 'pendingTpStart', 'lockedTpGiftStart', 'pendingUsdtDelta', 'pendingTpDelta']) todayBeijing[k] = sumN(to[k], tn[k]);
    todayBeijing.pendingStartBlock = to.pendingStartBlock;
  }

  // 推荐奖励逐笔记录（ReferralReward 事件）：新合约里迁移导入认购带出的奖励是旧合约的副本，去掉。
  const refRewards = [
    ...(oldDb.refRewards || []).map(r => ({...r, cs: 'old'})),
    ...(newDb.refRewards || []).filter(r => !r.migrated).map(r => ({...r, cs: 'new'})),
  ].sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);
  const out = {generatedAt: Math.floor(Date.now() / 1000), summary, contracts: {old: oldDb.contracts, new: newDb.contracts}, rows, children, buyOrders, tx, refRewards,
    daily: bucket(dayBJ), hourly: bucket(hourBJ), todayBeijing, dailyBeijing: bucket(dayBJ)};
  attachRegions(out);
  return out;
}

const csvAoa = aoa => '\ufeff' + aoa.map(r => r.map(v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\n');
const TX_COLS = [['time', '时间(北京时间 UTC+8)', fmtT], ['csCn', '合约'], ['typeCn', '类型'], ['address', '地址'], ['amount', '数量'], ['token', '币种'], ['orderId', '订单号'], ['usdtAmount', '成交USDT'], ['refundUsdt', '取消退款USDT'], ['byAdmin', '管理员取消'], ['from', '来源合约'], ['counterparty', '上级/对手方'], ['block', '区块'], ['tx', '交易哈希']];
const txAoa = txs => [TX_COLS.map(c => c[1]), ...txs.map(t => TX_COLS.map(([k, , f]) => f ? f(t[k]) : (t[k] ?? '')))];

function headAoa(s) {
  return [['全部数据 = 旧合约 + 新合约真实新增，迁移导入不重复计算'],
    ['旧合约数据截止(北京时间 UTC+8)', s.oldCut.timeUtc8, '区块', s.oldCut.block],
    ['新合约数据截止(北京时间 UTC+8)', s.newCut.timeUtc8, '区块', s.newCut.block],
    ['旧合约总业绩USDT', s.parts.old.totalUsdt], ['新合约真实新增业绩USDT', s.parts.new.totalUsdt], ['合并总业绩USDT', s.totalUsdt],
    ['未计入的迁移导入', `绑定 ${s.migrationExcluded.binds ?? '-'} 个，认购 ${s.migrationExcluded.subs ?? '-'} 笔 ${s.migrationExcluded.subUsdt ?? '-'}U，股东 ${s.migrationExcluded.nodes ?? '-'} 个`], []];
}

function writeExports(db, dir) {
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'addresses.csv'), csv('addresses', db.rows));
  fs.writeFileSync(path.join(dir, 'transactions.csv'), csvAoa(txAoa(db.tx)));
  fs.writeFileSync(path.join(dir, 'daily.csv'), csv('daily', db.daily));
  const R = db.regions;
  if (R) {
    fs.writeFileSync(path.join(dir, 'regions.csv'), csvAoa(regionAoa(R.rows, {subNode: true})));
    fs.writeFileSync(path.join(dir, 'regions-today.csv'), csvAoa(regionAoa(R.rows, {period: true, subNode: true})));
    fs.writeFileSync(path.join(dir, 'regions-segments.csv'), csvAoa(segmentAoa(R.segments, {subNode: true})));
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([...headAoa(db.summary), ...summaryAoa(db.summary)]), '汇总');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(toAoa('addresses', db.rows)), '地址伞下统计');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(txAoa(db.tx)), '交易明细');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(toAoa('daily', db.daily)), '每日统计');
  if (R) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(segmentAoa(R.segments, {subNode: true})), '大区分段');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(regionAoa(R.rows, {subNode: true})), '大区名单');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(segmentAoa(R.segments, {period: true, subNode: true})), '大区今日分段');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(regionAoa(R.rows, {period: true, subNode: true})), '大区今日名单');
  }
  fs.writeFileSync(path.join(dir, 'tp_dashboard.xlsx'), XLSX.write(wb, {type: 'buffer', bookType: 'xlsx', compression: true}));
}

// Frozen daily snapshots for the combined view. Days before the new contracts existed are the old snapshot files verbatim
// (v2 had no activity); later days are rebuilt from the merged transactions once BOTH datasets have frozen that day.
function writeSnapshots(db, v2Dir, outDir) {
  fs.mkdirSync(outDir, {recursive: true});
  const oldIdx = fs.existsSync(path.join(OLD_SNAP, 'index.json')) ? readJson(path.join(OLD_SNAP, 'index.json')) : {days: []};
  const v2IdxPath = path.join(v2Dir, 'snapshots/index.json');
  const v2Days = new Set((fs.existsSync(v2IdxPath) ? readJson(v2IdxPath).days || [] : []).map(d => d.date));
  const days = [];
  let cfg = null;
  for (const d of oldIdx.days || []) {
    if (d.date < V2_FIRST_DAY) {
      for (const f of [`${d.date}.json`, `${d.date}.regions.json`]) if (fs.existsSync(path.join(OLD_SNAP, f))) fs.copyFileSync(path.join(OLD_SNAP, f), path.join(outDir, f));
      for (const f of [`${d.date}.csv`, `${d.date}.xlsx`, `${d.date}-regions.csv`, `${d.date}-regions-day.csv`, `${d.date}-regions.xlsx`]) if (fs.existsSync(path.join(OLD_SNAP_EXPORTS, f))) fs.copyFileSync(path.join(OLD_SNAP_EXPORTS, f), path.join(outDir, f));
      days.push(d);
      continue;
    }
    if (!v2Days.has(d.date)) continue; // new contract has not frozen this Beijing day yet
    const so = readJson(path.join(OLD_SNAP, `${d.date}.json`));
    const sn = readJson(path.join(v2Dir, `snapshots/${d.date}.json`));
    const snap = buildDaySnapshot(db, d.date);
    snap.frozenAt = Math.max(so.frozenAt || 0, sn.frozenAt || 0);
    snap.contractSet = 'all';
    for (const k of ['pendingUsdt', 'pendingTp', 'pendingTpSub', 'pendingTpGift', 'lockedTpGift', 'pendingUsdtCount']) if (so.cumulative?.[k] != null || sn.cumulative?.[k] != null) snap.cumulative[k] = sumN(so.cumulative?.[k], sn.cumulative?.[k]);
    for (const k of ['pendingUsdtDelta', 'pendingTpDelta']) if (so.day?.[k] != null || sn.day?.[k] != null) snap.day[k] = sumN(so.day?.[k], sn.day?.[k]);
    fs.writeFileSync(path.join(outDir, `${d.date}.json`), JSON.stringify(snap));
    cfg ??= loadRegionConfig();
    const stats = regionsForSnapshot(snap, cfg);
    fs.writeFileSync(path.join(outDir, `${d.date}.regions.json`), JSON.stringify({date: snap.date, cutLabel: snap.cutLabel, lastBlock: snap.lastBlock, lastTime: snap.lastTime, frozenAt: snap.frozenAt, timezone: 'UTC+8', ...stats}));
    const dayHead = ['地址', '上级', '当日是否新注册', '当日个人业绩USDT', '当日认购USDT', '当日购买股东USDT', '当日已领U', '当日已领TP', '切日累计个人业绩', '切日累计已领U', '切日累计已领TP', '切日伞下人数', '切日伞下业绩'];
    const dayAoa = [dayHead, ...snap.dayRows.map(r => [r.address, r.referrer || '', r.bind ? '是' : '', r.personalUsdt, r.personalSubUsdt, r.personalNodeUsdt, r.personalWithdraw, r.tpReceived, r.cumPersonalUsdt, r.cumPersonalWithdraw, r.cumTpReceived, r.teamCount, r.teamUsdt])];
    fs.writeFileSync(path.join(outDir, `${d.date}.csv`), csvAoa(dayAoa));
    const wb = XLSX.utils.book_new();
    const pairs = [['总业绩USDT', 'totalUsdt'], ['认购USDT', 'subUsdt'], ['认购笔数', 'subCount'], ['购买股东USDT', 'nodeUsdt'], ['购买股东笔数', 'nodeCount'], ['新增注册', 'binds'], ['已领U', 'usdtOut'], ['已领TP', 'tpOut'], ['转入基金会USDT', 'foundationUsdt'], ['USDT待领取', 'pendingUsdt'], ['TP待领取', 'pendingTp']];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['全部数据 = 旧合约 + 新合约真实新增，迁移导入不重复计算'], ['指标', '当日（' + snap.date + ' 北京时间 00:00–24:00）', '切日累计'], ...pairs.map(([n, k]) => [n, snap.day[k], snap.cumulative[k]]), ['切日最后区块', snap.lastBlock], ['切日最后时间(北京)', fmtBJ(snap.lastTime)]]), '当日汇总');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(dayAoa), '当日地址');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(txAoa(snap.tx)), '当日交易');
    fs.writeFileSync(path.join(outDir, `${d.date}.xlsx`), XLSX.write(wb, {type: 'buffer', bookType: 'xlsx', compression: true}));
    fs.writeFileSync(path.join(outDir, `${d.date}-regions.csv`), csvAoa(regionAoa(stats.rows, {subNode: true})));
    fs.writeFileSync(path.join(outDir, `${d.date}-regions-day.csv`), csvAoa(regionAoa(stats.rows, {period: true, subNode: true})));
    const rwb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(rwb, XLSX.utils.aoa_to_sheet(segmentAoa(stats.segments, {subNode: true})), '切日累计分段');
    XLSX.utils.book_append_sheet(rwb, XLSX.utils.aoa_to_sheet(regionAoa(stats.rows, {subNode: true})), '切日累计名单');
    XLSX.utils.book_append_sheet(rwb, XLSX.utils.aoa_to_sheet(segmentAoa(stats.segments, {period: true, subNode: true})), '当日增量分段');
    XLSX.utils.book_append_sheet(rwb, XLSX.utils.aoa_to_sheet(regionAoa(stats.rows, {period: true, subNode: true})), '当日增量名单');
    fs.writeFileSync(path.join(outDir, `${d.date}-regions.xlsx`), XLSX.write(rwb, {type: 'buffer', bookType: 'xlsx', compression: true}));
    days.push({date: d.date, cutLabel: snap.cutLabel, frozenAt: snap.frozenAt, lastBlock: snap.lastBlock, lastTime: snap.lastTime,
      totalUsdt: snap.day.totalUsdt, subUsdt: snap.day.subUsdt, nodeUsdt: snap.day.nodeUsdt, binds: snap.day.binds, usdtOut: snap.day.usdtOut, tpOut: snap.day.tpOut,
      cumTotalUsdt: snap.cumulative.totalUsdt, cumRegistered: snap.cumulative.binds});
  }
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({timezone: 'UTC+8', start: oldIdx.start, contractSet: 'all', days}, null, 2));
  return days.map(d => d.date);
}

const ALL_HEADERS = `/all/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/old/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
`;

// Telegram bot files (same shape as publish.mjs buildBotFiles) from the merged db; snap-<date>.json from the merged snapshots.
export function writeBotFiles(db, dir, snapDir) {
  const BJ = 8 * 3600;
  const bjDate = ts => new Date((ts + BJ) * 1000).toISOString().slice(0, 10);
  fs.rmSync(dir, {recursive: true, force: true});
  fs.mkdirSync(path.join(dir, 'a'), {recursive: true});
  const byA = new Map(db.rows.map(r => [r.address, r]));
  const perDay = {}, txBy = {};
  for (const t of db.tx) {
    (txBy[t.address] ??= []).push(t);
    if (t.type === 'foundation') continue;
    const d = bjDate(t.time);
    const m = (perDay[t.address] ??= {});
    const x = (m[d] ??= {date: d, usdt: 0, usdtOut: 0, tp: 0, bind: 0});
    if (t.type === 'subscribe' || t.type === 'node') x.usdt += t.amount;
    else if (t.type === 'usdt_out') x.usdtOut += t.amount;
    else if (t.type === 'tp_out') x.tp += t.amount;
    else if (t.type === 'bind') x.bind++;
  }
  const umbrella = todayUmbrellaByAddress(db);
  const slim = r => r && ({address: r.address, referrer: r.referrer, directCount: r.directCount, teamCount: r.teamCount, personalUsdt: r.personalUsdt, teamUsdt: r.teamUsdt, personalNodeUsdt: r.personalNodeUsdt, teamNodeUsdt: r.teamNodeUsdt, personalNodeCount: r.personalNodeCount, selfNodeCount: r.selfNodeCount ?? r.personalNodeCount, teamNodeCount: r.teamNodeCount, umbrellaNodeCount: r.umbrellaNodeCount, personalWithdraw: r.personalWithdraw, teamWithdraw: r.teamWithdraw, personalPendingUsdt: r.personalPendingUsdt, teamPendingUsdt: r.teamPendingUsdt, tpReceived: r.tpReceived, teamTpReceived: r.teamTpReceived, personalPendingTp: r.personalPendingTp, teamPendingTp: r.teamPendingTp, personalLockedTp: r.personalLockedTp});
  for (const r of db.rows) {
    const up = []; let x = r.referrer;
    while (x && up.length < 10) { up.push(x); x = byA.get(x)?.referrer; }
    const directs = (db.children[r.address] || []).map(c => slim(byA.get(c))).filter(Boolean).sort((a, b) => (b.teamUsdt + b.personalUsdt) - (a.teamUsdt + a.personalUsdt));
    const days = Object.values(perDay[r.address] || {}).sort((a, b) => a.date < b.date ? -1 : 1).map(d => ({...d, usdt: +d.usdt.toFixed(6), usdtOut: +d.usdtOut.toFixed(6), tp: +d.tp.toFixed(6)}));
    const dayU = umbrella[r.address] || {todayUmbrellaUsdt: 0, todayUmbrellaReg: 0};
    const out = {...r, ...dayU, uplines: up, directsTotal: directs.length, directs: directs.slice(0, 50), daily: days,
      recentTx: (txBy[r.address] || []).slice(0, 15).map(t => ({time: t.time, type: t.type, typeCn: t.typeCn, amount: t.amount, token: t.token, tx: t.tx}))};
    fs.writeFileSync(path.join(dir, `a/${r.address}.json`), JSON.stringify(out));
  }
  const top = by => [...db.rows].sort((a, b) => b[by] - a[by]).slice(0, 30).map(slim);
  fs.writeFileSync(path.join(dir, 'top.json'), JSON.stringify({generatedAt: db.generatedAt, dataCutTime: db.summary.dataCutTime, byTeamUsdt: top('teamUsdt'), byPersonalUsdt: top('personalUsdt'), byTeamCount: top('teamCount'), byDirectCount: top('directCount')}));
  fs.writeFileSync(path.join(dir, 'deposits.json'), JSON.stringify(buildDepositFeed(db)));
  fs.writeFileSync(path.join(dir, 'recent.json'), JSON.stringify({dataCutTime: db.summary.dataCutTime, tx: db.tx.slice(0, 50).map(t => ({time: t.time, type: t.type, typeCn: t.typeCn, address: t.address, amount: t.amount, token: t.token, tx: t.tx}))}));
  fs.writeFileSync(path.join(dir, 'daily.json'), JSON.stringify({timezone: 'UTC+8', days: db.dailyBeijing}));
  fs.writeFileSync(path.join(dir, 'today.json'), JSON.stringify(buildTodayUmbrellaJson(db)));
  if (db.regions) {
    const R = db.regions;
    const slimSeg = s => ({id: s.id, name: s.name, startId: s.startId, endId: s.endId, rows: s.rows, live: s.live, period: s.period});
    fs.writeFileSync(path.join(dir, 'regions.json'), JSON.stringify({
      generatedAt: R.generatedAt, todayLabel: R.todayLabel, root: R.rootLive, rootRow: R.rootRow,
      segments: (R.segments || []).map(slimSeg), listed: R.listed, listedPeriod: R.listedPeriod,
      checksum: R.checksum, periodChecksum: R.periodChecksum, integrity: R.integrity,
      outside: R.outside, outsideSum: R.outsideSum,
      topIndep: [...(R.rows || [])].sort((a, b) => b.indepUsdt - a.indepUsdt).slice(0, 20).map(r => ({id: r.id, address: r.address, segmentName: r.segmentName, label: r.label, personalUsdt: r.personalUsdt, teamUsdt: r.teamUsdt, indepUsdt: r.indepUsdt, indepRegs: r.indepRegs, indepWithdraw: r.indepWithdraw, indepTp: r.indepTp, indepPendingUsdt: r.indepPendingUsdt, indepPendingTp: r.indepPendingTp})),
    }));
  }
  if (fs.existsSync(snapDir)) {
    for (const f of fs.readdirSync(snapDir).filter(x => /^\d{4}-\d{2}-\d{2}\.json$/.test(x))) {
      const s = readJson(path.join(snapDir, f));
      fs.writeFileSync(path.join(dir, `snap-${s.date}.json`), JSON.stringify({date: s.date, cutLabel: s.cutLabel, lastBlock: s.lastBlock, lastTime: s.lastTime, frozenAt: s.frozenAt, day: s.day, cumulative: s.cumulative, topDayRows: s.dayRows.slice(0, 30), dayAddressCount: s.dayRows.length}));
    }
  }
}

// Root paths read by the Telegram bot Worker (cf-tgagnes: /summary.json, /regions.json, /snapshots/*, /bot/*) switch to
// the merged data; the old-only copies built by buildSite() move to /old/* (the 旧合约 page view reads /old/snapshots/*;
// it still loads its own /data.json and /exports/* at the root).
function promoteToRoot(siteDir, allDir) {
  const S = p => path.join(siteDir, p);
  const oldDir = S('old');
  // Only move when root still holds buildSite()'s old-only files (a standalone re-run must not copy merged data into /old).
  let rootIsMerged = false;
  try { rootIsMerged = readJson(S('summary.json')).contractSet === 'all'; } catch {}
  if (!rootIsMerged) {
    fs.rmSync(oldDir, {recursive: true, force: true});
    fs.mkdirSync(oldDir, {recursive: true});
    for (const f of ['summary.json', 'regions.json']) if (fs.existsSync(S(f))) fs.copyFileSync(S(f), path.join(oldDir, f));
    for (const d of ['bot', 'snapshots']) if (fs.existsSync(S(d))) fs.cpSync(S(d), path.join(oldDir, d), {recursive: true});
  } else if (!fs.existsSync(path.join(oldDir, 'summary.json'))) {
    throw new Error('root already merged but /old missing; run publish.mjs (buildSite) to regenerate');
  }
  fs.writeFileSync(path.join(oldDir, 'index.html'), '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=../?ds=old"><a href="../?ds=old">旧合约看板</a>');
  // root = merged
  fs.copyFileSync(path.join(allDir, 'summary.json'), S('summary.json'));
  if (fs.existsSync(path.join(allDir, 'regions.json'))) fs.copyFileSync(path.join(allDir, 'regions.json'), S('regions.json'));
  fs.rmSync(S('snapshots'), {recursive: true, force: true});
  fs.cpSync(path.join(allDir, 'snapshots'), S('snapshots'), {recursive: true});
  fs.rmSync(S('bot'), {recursive: true, force: true});
  fs.cpSync(path.join(allDir, 'bot'), S('bot'), {recursive: true});
}

export function buildAllView({oldDbPath = OLD_DB, v2Dir = V2_SITE, outDir = OUT, promoteRoot = process.env.TP_ALL_PROMOTE_ROOT !== '0'} = {}) {
  try {
    if (!fs.existsSync(path.join(v2Dir, 'data.json'))) { console.error('WARN all-view: v2 data missing at ' + v2Dir + ' — /all not built'); return null; }
    const v2Real = fs.realpathSync(v2Dir);
    const oldDb = readJson(oldDbPath), newDb = readJson(path.join(v2Real, 'data.json'));
    const db = mergeDbs(oldDb, newDb);
    const tmp = outDir + '.tmp';
    fs.rmSync(tmp, {recursive: true, force: true});
    fs.mkdirSync(tmp, {recursive: true});
    writeDashboardSplit(tmp, db);
    fs.writeFileSync(path.join(tmp, 'summary.json'), JSON.stringify({...db.summary, generatedAt: db.generatedAt, todayBeijing: db.todayBeijing, contracts: db.contracts, regions: db.regions && {segments: (db.regions.segments || []).map(s => ({id: s.id, name: s.name, startId: s.startId, endId: s.endId, rows: s.rows, live: s.live, period: s.period})), rootLive: db.regions.rootLive, outsideSum: db.regions.outsideSum, checksum: db.regions.checksum}}, null, 2));
    if (db.regions) {
      const R = db.regions;
      fs.writeFileSync(path.join(tmp, 'regions.json'), JSON.stringify({generatedAt: R.generatedAt, todayLabel: R.todayLabel, root: R.root, rootLive: R.rootLive, rootRow: R.rootRow, segments: R.segments, listed: R.listed, listedPeriod: R.listedPeriod, outside: R.outside, outsideSum: R.outsideSum, outsidePeriod: R.outsidePeriod, checksum: R.checksum, periodChecksum: R.periodChecksum, integrity: R.integrity, rows: R.rows}));
    }
    // 餐补客服机器人数据（全部视图专用）
    fs.writeFileSync(path.join(tmp, 'meal.json'), JSON.stringify(buildMealData(db.rows, db.tx, {root: (db.regions && db.regions.root) || '0x91af615af7eb28370b1e419cce75ab55f1094437', generatedAt: db.generatedAt, cut: {old: db.summary && db.summary.oldCut, new: db.summary && db.summary.newCut}})));
    writeExports(db, path.join(tmp, 'exports'));
    const snaps = writeSnapshots(db, v2Real, path.join(tmp, 'snapshots'));
    writeSnapshotSidecarsInDir(path.join(tmp, 'snapshots'));
    writeBotFiles(db, path.join(tmp, 'bot'), path.join(tmp, 'snapshots'));
    fs.writeFileSync(path.join(tmp, 'index.html'), '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=../?ds=all"><a href="../?ds=all">全部数据看板</a>');
    fs.rmSync(outDir, {recursive: true, force: true});
    fs.renameSync(tmp, outDir);
    if (promoteRoot) promoteToRoot(path.dirname(outDir), outDir);
    // Without a top-level 404.html Cloudflare Pages answers every missing path (e.g. a not-yet-frozen /snapshots/<date>.json)
    // with index.html + 200, which the daily-report cron cannot parse ("fetch-failed"). A 404.html makes missing files real 404s,
    // so the report falls back to the live summary as designed. Page routes use only ?ds= and #hash, so the dashboard is unaffected.
    fs.writeFileSync(path.join(path.dirname(outDir), '404.html'), '<!doctype html><meta charset="utf-8"><title>404</title><p>Not found. <a href="/">TP 链上业绩看板</a></p>');
    const hp = path.join(path.dirname(outDir), '_headers');
    if (fs.existsSync(hp)) { const h = fs.readFileSync(hp, 'utf8'); const add = ALL_HEADERS.split(/\n(?=\/)/).filter(b => !h.includes(b.split('\n')[0] + '\n')).join('\n'); if (add.trim()) fs.appendFileSync(hp, (h.endsWith('\n') ? '' : '\n') + add.replace(/\n?$/, '\n')); }
    const s = db.summary;
    console.log(`all-view built: total ${s.totalUsdt} (old ${s.parts.old.totalUsdt} + new ${s.parts.new.totalUsdt}) check ${s.check.ok ? 'ok' : 'MISMATCH'}; addresses ${s.addresses}; snapshots ${snaps.join(',') || '-'}`);
    return db;
  } catch (e) {
    console.error('all-view build failed (old/new views unaffected):', e?.stack || e);
    return null;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.chdir(DIR);
  const r = buildAllView();
  if (!r) process.exit(1);
}
