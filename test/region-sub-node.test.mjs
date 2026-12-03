// 大区：认购（10/50/100 档）与 1000U 股东（绑定合约入金）的去重拆分。
import test from 'node:test';
import assert from 'node:assert/strict';
import {computeRegionStats} from '../regions.mjs';

// Tree: R -> A -> B -> C, and R -> X (名单外). List = A, B (spine). Segment s1 starts at A.
const R = '0x' + '1'.repeat(40), A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40);
const C = '0x' + 'c'.repeat(40), X = '0x' + 'd'.repeat(40);

const tx = [
  {type: 'subscribe', address: A, amount: 100, time: 10},
  {type: 'node', address: A, amount: 1000, time: 11},
  {type: 'subscribe', address: B, amount: 50, time: 12},
  {type: 'node', address: C, amount: 1000, time: 13},
  {type: 'node', address: C, amount: 1000, time: 14},
  {type: 'subscribe', address: C, amount: 10, time: 15},
  {type: 'node', address: X, amount: 1000, time: 16},
  {type: 'subscribe', address: R, amount: 10, time: 17},
  {type: 'bind', address: C, time: 9},
];

function rowsFromTx(all) {
  const ref = {[A]: R, [B]: A, [C]: B, [X]: R, [R]: null};
  const me = {};
  for (const a of Object.keys(ref)) me[a] = {sub: 0, node: 0, nodes: 0};
  for (const t of all) {
    if (t.type === 'subscribe') me[t.address].sub += t.amount;
    if (t.type === 'node') { me[t.address].node += t.amount; me[t.address].nodes += 1; }
  }
  const kids = {};
  for (const [a, r] of Object.entries(ref)) if (r) (kids[r] ??= []).push(a);
  const team = a => (kids[a] || []).reduce((s, c) => {
    const t = team(c);
    return {sub: s.sub + me[c].sub + t.sub, node: s.node + me[c].node + t.node, nodes: s.nodes + me[c].nodes + t.nodes, count: s.count + 1 + t.count};
  }, {sub: 0, node: 0, nodes: 0, count: 0});
  return Object.keys(ref).map(a => {
    const t = team(a);
    return {address: a, referrer: ref[a], bindTime: ref[a] ? 1 : null,
      personalUsdt: me[a].sub + me[a].node, personalSubUsdt: me[a].sub, personalNodeUsdt: me[a].node, personalNodeCount: me[a].nodes,
      teamUsdt: t.sub + t.node, teamSubUsdt: t.sub, teamNodeUsdt: t.node, teamNodeCount: t.nodes, teamCount: t.count};
  });
}

const list = [{id: 1, address: A, referrer: R}, {id: 2, address: B, referrer: A}];
const segments = [{id: 's1', name: '段一', startAddress: A}];

test('今日新增认购 / 1000U 股东按名单去重，且与全网合计对账', () => {
  const stats = computeRegionStats({rows: rowsFromTx(tx), list, segments, root: R, periodTx: tx});
  const [ra, rb] = stats.rows;
  // A 独立 = A 自己 + (A 伞下 − B 及 B 伞下) → A 的认购 100、股东 1 个
  assert.equal(ra.period.indepSubUsdt, 100);
  assert.equal(ra.period.indepNodeCount, 1);
  assert.equal(ra.period.indepNodeUsdt, 1000);
  // B 独立 = B + C → 认购 50 + 10，股东 2 个
  assert.equal(rb.period.indepSubUsdt, 60);
  assert.equal(rb.period.indepNodeCount, 2);
  // 分段合计 = 首地址 A 的个人 + 伞下
  const seg = stats.segments[0].period;
  assert.equal(seg.indepSubUsdt, 160);
  assert.equal(seg.indepNodeCount, 3);
  assert.equal(seg.indepNodeUsdt, 3000);
  // 名单 + 根个人 + 名单外 = 全网
  const pc = stats.periodChecksum;
  assert.equal(pc.totalSubUsdt, 170);
  assert.equal(pc.totalNodeCount, 4);
  assert.equal(pc.outsideNodeCount, 1);
  assert.equal(pc.rootSubUsdt, 10);
  assert.equal(pc.subNodeOk, true);
  assert.equal(pc.ok, true);
});

test('累计口径同样拆分，独立认购 + 独立 1000U 入金 = 独立业绩', () => {
  const stats = computeRegionStats({rows: rowsFromTx(tx), list, segments, root: R, periodTx: tx});
  for (const r of stats.rows) assert.equal(r.indepSubUsdt + r.indepNodeUsdt, r.indepUsdt);
  assert.equal(stats.rows[1].indepNodeCount, 2);
  assert.equal(stats.segments[0].live.indepNodeCount, 3);
  assert.equal(stats.checksum.subNodeOk, true);
});

test('只统计北京 00:00 之后的交易时，今日数字只含当天', () => {
  const today = tx.filter(t => t.time >= 13);
  const stats = computeRegionStats({rows: rowsFromTx(tx), list, segments, root: R, periodTx: today});
  assert.equal(stats.segments[0].period.indepNodeCount, 2);
  assert.equal(stats.segments[0].period.indepSubUsdt, 10);
  assert.equal(stats.rows[0].period.indepNodeCount, 0);
});

test('大区 A 方案：每行带本人认购 / 购买股东，小区 = 去重 − 本人', () => {
  const stats = computeRegionStats({rows: rowsFromTx(tx), list, segments, root: R, periodTx: tx});
  const [ra, rb] = stats.rows;
  assert.equal(ra.personalSubUsdt, 100);
  assert.equal(ra.personalNodeCount, 1);
  assert.equal(ra.indepSubUsdt - ra.personalSubUsdt, 0);              // A 的小区认购
  assert.equal(rb.indepSubUsdt - rb.personalSubUsdt, 10);             // B 的小区认购 = C 的 10
  assert.equal(rb.indepNodeCount - rb.personalNodeCount, 2);          // B 的小区股东 = C 的 2 个
  assert.equal(rb.period.personalSubUsdt, 50);
  assert.equal(rb.period.personalNodeCount, 0);
});

test('根地址一行：小区 = 伞下 − 第一个名单地址的个人+伞下，且不计入名单合计', () => {
  const stats = computeRegionStats({rows: rowsFromTx(tx), list, segments, root: R, periodTx: tx});
  const rr = stats.rootRow;
  assert.equal(rr.id, 0);
  assert.equal(rr.segmentId, 'root');
  // R 的伞下 = A 支 + X；减去 A 的个人+伞下 → 只剩 X 的 1000 与 R 本人 10
  assert.equal(rr.indepUsdt, 10 + 1000);
  assert.equal(rr.period.indepNodeCount, 1);
  assert.equal(stats.rows.length, 2);
  assert.equal(stats.periodChecksum.ok, true);
});
