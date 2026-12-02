// node --test test/node-count.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeDbs} from '../merge-all.mjs';
import {buildDaySnapshot, refreshSnapshotAmounts, rowsMissingNodeCounts} from '../snapshots.mjs';
import {createRequire} from 'module';
const L2 = createRequire(import.meta.url)('../public/l2-frozen.js');

const T0 = Date.parse('2026-11-30T04:00:00+08:00') / 1000;

function row(addr, ref, personalNodeCount, rest = {}) {
  const personalNodeUsdt = (personalNodeCount || 0) * 1000;
  return {
    address: addr, referrer: ref, bindTime: T0,
    directCount: 0, teamCount: 0, teamDepth: 0,
    personalUsdt: personalNodeUsdt, personalSubUsdt: 0, personalNodeUsdt,
    personalNodeCount, selfNodeCount: personalNodeCount, subCount: 0,
    teamUsdt: 0, teamSubUsdt: 0, teamNodeUsdt: 0, teamNodeCount: 0, umbrellaNodeCount: personalNodeCount,
    personalWithdraw: 0, teamWithdraw: 0, tpReceived: 0, teamTpReceived: 0,
    personalPendingUsdt: 0, teamPendingUsdt: 0, personalPendingTp: 0, teamPendingTp: 0,
    personalLockedTp: 0, teamLockedTp: 0, pendingTpSub: 0, pendingGiftTp: 0, claimedGiftTp: 0,
    refRewardAccrued: 0, qualified: false, ...rest,
  };
}

function stubDb({rows, tx, extraSummary = {}, contractSet = 'old'}) {
  const nodeUsdt = rows.reduce((s, r) => s + (r.personalNodeUsdt || 0), 0);
  const nodeCount = rows.reduce((s, r) => s + (r.personalNodeCount || 0), 0);
  return {
    generatedAt: T0,
    summary: {
      contractSet, dataCutBlock: 100, dataCutTime: T0 + 3600, startBlock: 1,
      totalUsdt: nodeUsdt, subUsdt: 0, subCount: 0, nodeUsdt, nodeCount,
      registered: rows.length, addresses: rows.length, foundationUsdt: 0, ...extraSummary,
    },
    rows, tx, children: {}, buyOrders: [], contracts: {},
    daily: [], hourly: [], dailyBeijing: [],
    todayBeijing: {date: '2026-11-30', start: T0, dataCutTime: T0 + 3600},
  };
}

test('mergeDbs rolls up umbrella node counts and does not double-count migration', () => {
  // tree: root -> a -> b ; root has 0, a has 2 old + 1 new real, b has 1 old
  const oldRows = [
    row('0xroot', null, 0),
    row('0xa', '0xroot', 2),
    row('0xb', '0xa', 1),
  ];
  const newRows = [
    row('0xroot', null, 0, {migratedNodeUsdt: 0}),
    row('0xa', '0xroot', 1, {migratedNodeUsdt: 2000}), // personalNodeCount is real only
    row('0xb', '0xa', 0, {migratedNodeUsdt: 1000}),
  ];
  const tx = (addr, i, type = 'node') => ({type, typeCn: type, address: addr, amount: type === 'node' ? 1000 : 0, token: 'USDT', time: T0 + i, block: 10 + i, logIndex: i});
  const oldDb = stubDb({
    rows: oldRows,
    tx: [tx('0xa', 1), tx('0xa', 2), tx('0xb', 3)],
  });
  const newDb = stubDb({
    rows: newRows,
    tx: [
      {type: 'node_migrated', typeCn: '迁移', address: '0xa', amount: 1000, token: 'USDT', time: T0, block: 1, logIndex: 0},
      {type: 'node_migrated', typeCn: '迁移', address: '0xa', amount: 1000, token: 'USDT', time: T0, block: 1, logIndex: 1},
      {type: 'node_migrated', typeCn: '迁移', address: '0xb', amount: 1000, token: 'USDT', time: T0, block: 1, logIndex: 2},
      tx('0xa', 4),
    ],
    extraSummary: {migration: {binds: 0, subs: 0, nodes: 3, nodeUsdt: 3000}},
    contractSet: 'new',
  });
  const db = mergeDbs(oldDb, newDb);
  const by = Object.fromEntries(db.rows.map(r => [r.address, r]));
  assert.equal(by['0xb'].personalNodeCount, 1);
  assert.equal(by['0xb'].selfNodeCount, 1);
  assert.equal(by['0xb'].teamNodeCount, 0);
  assert.equal(by['0xb'].umbrellaNodeCount, 1);
  assert.equal(by['0xa'].personalNodeCount, 3); // 2 old + 1 new real
  assert.equal(by['0xa'].teamNodeCount, 1);
  assert.equal(by['0xa'].umbrellaNodeCount, 4);
  assert.equal(by['0xroot'].personalNodeCount, 0);
  assert.equal(by['0xroot'].selfNodeCount, 0);
  assert.equal(by['0xroot'].teamNodeCount, 4);
  assert.equal(by['0xroot'].umbrellaNodeCount, 4);
  assert.equal(db.summary.nodeCount, 4); // migrated txs excluded
});

test('mergeDbs falls back to paid USDT/1000 when count fields are missing', () => {
  const oldRows = [
    {address: '0xroot', referrer: null, personalSubUsdt: 0, personalNodeUsdt: 0, subCount: 0, personalWithdraw: 0, tpReceived: 0, personalPendingUsdt: 0, personalPendingTp: 0, personalLockedTp: 0, pendingTpSub: 0, pendingGiftTp: 0, claimedGiftTp: 0, refRewardAccrued: 0},
    {address: '0xa', referrer: '0xroot', personalSubUsdt: 0, personalNodeUsdt: 2000, subCount: 0, personalWithdraw: 0, tpReceived: 0, personalPendingUsdt: 0, personalPendingTp: 0, personalLockedTp: 0, pendingTpSub: 0, pendingGiftTp: 0, claimedGiftTp: 0, refRewardAccrued: 0},
  ];
  const oldDb = stubDb({rows: oldRows, tx: []});
  const newDb = stubDb({rows: oldRows.map(r => ({...r, personalNodeUsdt: 0})), tx: [], contractSet: 'new', extraSummary: {totalUsdt: 0, nodeUsdt: 0, nodeCount: 0}});
  const db = mergeDbs(oldDb, newDb);
  const by = Object.fromEntries(db.rows.map(r => [r.address, r]));
  assert.equal(by['0xa'].personalNodeCount, 2);
  assert.equal(by['0xroot'].teamNodeCount, 2);
  assert.equal(by['0xroot'].umbrellaNodeCount, 2);
});

test('buildDaySnapshot cumulative rows count each node purchase as of the cut', () => {
  const t0 = Date.parse('2026-11-29T01:00:00+08:00') / 1000; // 11-29 Beijing
  const t1 = Date.parse('2026-11-30T01:00:00+08:00') / 1000; // next day, should be excluded from 11-29 snap
  const db = {
    summary: {dataCutTime: t1 + 100, dataCutBlock: 20, buyOrderStats: null},
    tx: [
      {type: 'bind', address: '0xa', counterparty: '0xroot', amount: 0, time: t0, block: 1, logIndex: 0, typeCn: '绑定'},
      {type: 'bind', address: '0xb', counterparty: '0xa', amount: 0, time: t0, block: 2, logIndex: 0, typeCn: '绑定'},
      {type: 'node', address: '0xa', amount: 1000, time: t0, block: 3, logIndex: 0, typeCn: '节点'},
      {type: 'node', address: '0xa', amount: 1000, time: t0, block: 4, logIndex: 0, typeCn: '节点'},
      {type: 'node', address: '0xb', amount: 1000, time: t0, block: 5, logIndex: 0, typeCn: '节点'},
      {type: 'node', address: '0xb', amount: 1000, time: t1, block: 6, logIndex: 0, typeCn: '节点'}, // next day
    ],
  };
  const snap = buildDaySnapshot(db, '2026-11-29');
  const by = Object.fromEntries(snap.rows.map(r => [r.address, r]));
  assert.equal(by['0xb'].personalNodeCount, 1);
  assert.equal(by['0xb'].umbrellaNodeCount, 1);
  assert.equal(by['0xa'].personalNodeCount, 2);
  assert.equal(by['0xa'].teamNodeCount, 1);
  assert.equal(by['0xa'].umbrellaNodeCount, 3);
  assert.equal(by['0xroot'].teamNodeCount, 3);
  assert.equal(by['0xroot'].umbrellaNodeCount, 3);
  assert.equal(snap.cumulative.nodeCount, 3);
  assert.equal(rowsMissingNodeCounts(snap), false);
  const stale = {date: '2026-11-29', rows: [{address: '0xa', personalNodeUsdt: 2000, teamNodeUsdt: 1000}], day: {}, cumulative: {}};
  assert.equal(rowsMissingNodeCounts(stale), true);
  const refreshed = refreshSnapshotAmounts(stale, db);
  const rby = Object.fromEntries(refreshed.rows.map(r => [r.address, r]));
  assert.equal(rby['0xa'].umbrellaNodeCount, 3);
});

test('l2-frozen passes through node counts (USDT/1000 fallback)', () => {
  const rows = [
    {address: '0xr', referrer: null, personalUsdt: 0, teamUsdt: 2000, teamCount: 1, personalNodeUsdt: 0, teamNodeUsdt: 2000},
    {address: '0xa', referrer: '0xr', personalUsdt: 2000, teamUsdt: 0, teamCount: 0, personalNodeUsdt: 2000, teamNodeUsdt: 0, personalNodeCount: 2, selfNodeCount: 2, teamNodeCount: 0, umbrellaNodeCount: 2},
  ];
  const res = L2.compute({rows, tx: [], notes: [{address: '0xr', note: '根'}, {address: '0xa', note: '二级（谦哥）：张三'}]});
  const by = Object.fromEntries(res.rows.map(r => [r.address, r]));
  assert.equal(by['0xa'].umbrellaNodeCount, 2);
  assert.equal(by['0xa'].personalNodeCount, 2);
  assert.equal(by['0xr'].teamNodeCount, 2);
  assert.equal(by['0xr'].umbrellaNodeCount, 2);
});
