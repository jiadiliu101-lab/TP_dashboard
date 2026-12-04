import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {createRequire} from 'module';
import {writePendingSidecars, sumMaps, mapFromRows} from '../lib/pending-sidecar.mjs';
const L2 = createRequire(import.meta.url)('../public/l2-frozen.js');

// root R -> A(noted) -> B -> C(noted) ; R -> D
const rows = [
  {address: '0xr', referrer: null, personalUsdt: 0, teamUsdt: 3150, teamCount: 4, personalWithdraw: 0, teamWithdraw: 30, tpReceived: 0, teamTpReceived: 7},
  {address: '0xa', referrer: '0xr', personalUsdt: 1000, teamUsdt: 2010, teamCount: 2, personalWithdraw: 10, teamWithdraw: 20, tpReceived: 3, teamTpReceived: 4, bindTime: 1},
  {address: '0xb', referrer: '0xa', personalUsdt: 0, teamUsdt: 1010, teamCount: 1, personalWithdraw: 0, teamWithdraw: 20, tpReceived: 0, teamTpReceived: 4, bindTime: 1},
  {address: '0xc', referrer: '0xb', personalUsdt: 1010, teamUsdt: 0, teamCount: 0, personalWithdraw: 20, teamWithdraw: 0, tpReceived: 4, teamTpReceived: 0, bindTime: 1},
  {address: '0xd', referrer: '0xr', personalUsdt: 140, teamUsdt: 0, teamCount: 0, personalWithdraw: 0, teamWithdraw: 0, tpReceived: 0, teamTpReceived: 0, bindTime: 1},
];
const tx = [
  {address: '0xc', type: 'subscribe', amount: 10}, {address: '0xc', type: 'node', amount: 1000}, {address: '0xc', type: 'bind'},
  {address: '0xb', type: 'bind'}, {address: '0xa', type: 'subscribe', amount: 50}, {address: '0xc', type: 'usdt_out', amount: 20}, {address: '0xc', type: 'tp_out', amount: 4},
  {address: '0xd', type: 'subscribe', amount: 140},
];
const notes = [{address: '0xr', note: '根'}, {address: '0xa', note: '二级（谦哥）：张三'}, {address: '0xc', note: '李四'}];

test('own-terms stats, dedup, day split, pending delta', () => {
  const res = L2.compute({rows, tx, notes, pendEnd: {'0xc': [5, 2], '0xd': [1, 0]}, pendPrev: {'0xc': [3, 2]}});
  const by = Object.fromEntries(res.rows.map(r => [r.address, r]));
  assert.deepEqual(res.rows.map(r => r.address), ['0xr', '0xa', '0xc']);
  assert.equal(by['0xa'].level, 2);
  assert.equal(by['0xa'].isSecond, true);       // explicit 二级 note and chain L2
  assert.equal(by['0xc'].depth, 3);
  assert.equal(by['0xa'].selfTeam, 3010);
  // 大区 = 最大直推线；A 只有一个直推 B → 大区 = B 线（个人 0 + 伞下 1010）。
  // （本夹具 A 的伞下写成 2010，与 B 线 1010 不一致，差额 1000 落在小区；真实数据里一条线时小区为 0。）
  assert.equal(by['0xa'].daquUsdt, 1010);
  assert.equal(by['0xa'].xiaoquUsdt, 1000);
  assert.equal(by['0xa'].bigLeg, '0xb');
  assert.equal(by['0xa'].indepUsdt, 2000);      // 去重仍按备注：个人 1000 + 伞下 2010 − C 的 1010
  // R 有两个直推 A（3010）、D（140）→ 大区 = A 线 3010，小区 = 3150 − 3010 = 140
  assert.equal(by['0xr'].daquUsdt, 3010);
  assert.equal(by['0xr'].xiaoquUsdt, 140);
  assert.equal(by['0xr'].bigLeg, '0xa');
  // 夹具没有股东字段 → 股东 0，认购 = 线业绩；小区同理
  assert.equal(by['0xr'].daquNodeUsdt, 0); assert.equal(by['0xr'].daquSubUsdt, 3010);
  assert.equal(by['0xr'].xiaoquNodeUsdt, 0); assert.equal(by['0xr'].xiaoquSubUsdt, 140);
  assert.equal(by['0xa'].dayUsdt, 1060);        // 50 + 10 + 1000
  assert.equal(by['0xa'].daySub, 60); assert.equal(by['0xa'].dayNode, 1000);
  assert.equal(by['0xa'].indepDayUsdt, 50);
  assert.equal(by['0xa'].dayRegs, 2); assert.equal(by['0xa'].indepDayRegs, 1);
  assert.equal(by['0xa'].dayWd, 20); assert.equal(by['0xa'].dayTp, 4);
  assert.equal(by['0xa'].pendUsdt, 5); assert.equal(by['0xa'].pendUsdtDelta, 2);
  assert.equal(by['0xr'].pendUsdt, 6); assert.equal(by['0xr'].pendUsdtDelta, 3);
  assert.equal(res.checks.ok, true);
});


test('二级 = not in the first-level key list; nearest 一级 ancestor and 股东数量', () => {
  const extra = [...notes, {address: '0xb', note: '路人'}]; // 路人 is 一级 (no 二级 prefix)
  const more = L2.compute({
    rows: rows.map(r => r.address==='0xa' ? {...r, personalNodeUsdt: 1000, teamNodeUsdt: 1010, selfNodeCount: 1, teamNodeCount: 1, personalNodeCount: 1} : r),
    tx, notes: extra,
  });
  const by = Object.fromEntries(more.rows.map(r => [r.address, r]));
  assert.equal(by['0xr'].isFirstLevel, true);
  assert.equal(by['0xr'].isSecond, false);
  assert.equal(by['0xa'].isSecond, true);
  assert.equal(by['0xa'].l1Ancestor, '0xr');
  assert.equal(by['0xa'].l1Name, '根');
  assert.equal(by['0xa'].umbrellaNodeCount, 2);
  assert.equal(by['0xa'].selfNodeCount, 1);
  assert.equal(by['0xb'].isSecond, false); // 一级备注, even though chain L2
  assert.equal(by['0xc'].isSecond, false);
  assert.equal(by['0xc'].l1Ancestor, '0xb'); // nearest 一级 upline is 路人, not 根
});

test('missing pending data shows null, never 0', () => {
  const res = L2.compute({rows, tx, notes, pendEnd: null, pendPrev: null});
  assert.equal(res.rows[0].pendUsdt, null); assert.equal(res.rows[0].indepPendUsdt, null);
  const res2 = L2.compute({rows, tx, notes, pendEnd: {}, pendPrev: null});
  assert.equal(res2.rows[0].pendUsdt, 0); assert.equal(res2.rows[0].pendUsdtDelta, null);
});

test('address not in snapshot is zero, not an error', () => {
  const res = L2.compute({rows: [], tx: [], notes});
  assert.equal(res.rows.length, 3); assert.equal(res.rows[0].found, false); assert.equal(res.rows[0].selfTeam, 0);
});

test('pending sidecars: rows, seed fallback, 全部 = 旧 + 新, written next to snapshots only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l2-'));
  const mk = (p, o) => { fs.mkdirSync(path.dirname(path.join(dir, p)), {recursive: true}); fs.writeFileSync(path.join(dir, p), JSON.stringify(o)); };
  const idx = days => ({days: days.map(date => ({date}))});
  const row = (address, u, t) => ({address, personalPendingUsdt: u, personalPendingTp: t});
  mk('site/old/snapshots/index.json', idx(['2026-11-29', '2026-11-30']));
  mk('site/old/snapshots/2026-11-29.core.json', {rows: [{address: '0xa'}], cumulative: {}});
  mk('site/old/snapshots/2026-11-30.core.json', {rows: [row('0xa', 4, 1), row('0xb', 0, 0)], cumulative: {pendingUsdt: 4}});
  mk('site/v2/snapshots/index.json', idx(['2026-11-30']));
  mk('site/v2/snapshots/2026-11-30.core.json', {rows: [row('0xa', 1, 0), row('0xc', 2, 5)], cumulative: {pendingUsdt: 3}});
  mk('site/snapshots/index.json', idx(['2026-11-29', '2026-11-30']));
  mk('site/snapshots/2026-11-29.core.json', {rows: [{address: '0xa'}]});
  mk('site/snapshots/2026-11-30.core.json', {rows: [{address: '0xa'}], cumulative: {pendingUsdt: 7}});
  mk('seed/2026-11-30.json', {block: 9, byAddress: {'0xa': {pendingUsdt: 6, pendingTp: 2}, '0xz': {pendingUsdt: 0, pendingTp: 0}}});
  const warns = [];
  const w = writePendingSidecars(path.join(dir, 'site'), {seedDirs: [path.join(dir, 'seed')], warn: m => warns.push(m)});
  assert.deepEqual(w, {old: 2, new: 1, all: 2});
  const rd = p => JSON.parse(fs.readFileSync(path.join(dir, p), 'utf8'));
  assert.deepEqual(rd('site/old/snapshots/2026-11-29.pending.json').rows, {'0xa': [6, 2]});
  assert.equal(rd('site/old/snapshots/2026-11-29.pending.json').source, 'seed');
  assert.deepEqual(rd('site/old/snapshots/2026-11-30.pending.json').rows, {'0xa': [4, 1]});
  assert.deepEqual(rd('site/snapshots/2026-11-30.pending.json').rows, {'0xa': [5, 1], '0xc': [2, 5]});
  assert.equal(rd('site/snapshots/2026-11-30.pending.json').sumUsdt, 7);
  assert.deepEqual(warns, []);
  assert.deepEqual(sumMaps({a: [1, 2]}, {a: [3, 4]}), {a: [4, 6]});
  assert.equal(mapFromRows([{address: 'x'}]), null);
});
