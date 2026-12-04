// node --test test/tracked.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {computeTracked, maximalNotedDescendants, teamRegs, childrenFromRows} from '../tracked.mjs';

const note = (address, text) => ({[address]: {address, note: text}});
const row = (address, referrer, extra = {}) => ({
  address, referrer,
  personalUsdt: 0, teamUsdt: 0, teamCount: 0,
  personalWithdraw: 0, teamWithdraw: 0,
  tpReceived: 0, teamTpReceived: 0,
  personalPendingUsdt: 0, teamPendingUsdt: 0,
  personalPendingTp: 0, teamPendingTp: 0,
  bindTime: 1,
  ...extra,
});

function byNote(result) {
  return Object.fromEntries(result.rows.map(r => [r.note, r]));
}

test('maximal noted descendants stop at the first noted address on each branch', () => {
  const rows = [
    row('0xa', null),
    row('0xb', '0xa'),
    row('0xc', '0xb'),
    row('0xd', '0xa'),
    row('0xe', '0xd'),
  ];
  const kids = childrenFromRows(rows);
  const noted = new Set(['0xa', '0xc', '0xd']);
  assert.deepEqual(maximalNotedDescendants('0xa', noted, kids).sort(), ['0xc', '0xd']);
  assert.deepEqual(maximalNotedDescendants('0xd', noted, kids), []);
  assert.deepEqual(maximalNotedDescendants('0xc', noted, kids), []);
});

test('independent figures subtract only maximal noted descendants, not the full umbrella or region-list cut', () => {
  // A
  // ├─ mid (not noted) ─ B (noted, selfTeam 40)
  // └─ C (noted, selfTeam 20)
  // Listed spine also has X under A (not noted) — region-list independent would
  // cut at X; noted-set independent must ignore X and only subtract B and C.
  const rows = [
    row('0xa', null, {personalUsdt: 10, teamUsdt: 100, teamCount: 10, personalWithdraw: 1, teamWithdraw: 9, tpReceived: 2, teamTpReceived: 8, personalPendingUsdt: 3, teamPendingUsdt: 7, personalPendingTp: 4, teamPendingTp: 6}),
    row('0xmid', '0xa', {personalUsdt: 0, teamUsdt: 40, teamCount: 4}),
    row('0xb', '0xmid', {personalUsdt: 5, teamUsdt: 35, teamCount: 3, personalWithdraw: 2, teamWithdraw: 2, tpReceived: 1, teamTpReceived: 3, personalPendingUsdt: 1, teamPendingUsdt: 1, personalPendingTp: 1, teamPendingTp: 1}),
    row('0xc', '0xa', {personalUsdt: 8, teamUsdt: 12, teamCount: 2, personalWithdraw: 1, teamWithdraw: 1, tpReceived: 1, teamTpReceived: 1, personalPendingUsdt: 2, teamPendingUsdt: 0, personalPendingTp: 2, teamPendingTp: 0}),
    row('0xx', '0xa', {personalUsdt: 1, teamUsdt: 39, teamCount: 4}), // listed, not noted
  ];
  const notes = {...note('0xa', '根'), ...note('0xb', 'B'), ...note('0xc', 'C')};
  const regionRows = [
    {id: 1, address: '0xa', segmentName: '测'},
    {id: 2, address: '0xx', segmentName: '测'},
  ];
  const tx = [
    {address: '0xa', type: 'subscribe', amount: 10, time: 100},
    {address: '0xb', type: 'subscribe', amount: 40, time: 100},
    {address: '0xc', type: 'subscribe', amount: 20, time: 100},
    {address: '0xb', type: 'bind', amount: 0, time: 100},
    {address: '0xc', type: 'usdt_out', amount: 3, time: 100},
  ];
  const result = computeTracked({
    notes, rows, tx, regionRows, root: '0xa',
    dayStart: 50, dayEnd: 200, asOf: 200,
  });
  const m = byNote(result);
  assert.equal(m['根'].selfTeamUsdt, 110);
  assert.equal(m['B'].selfTeamUsdt, 40);
  assert.equal(m['C'].selfTeamUsdt, 20);
  // indep(A) = 110 - 40 - 20 = 50  (must NOT cut at listed 0xx)
  assert.equal(m['根'].indepUsdt, 50);
  assert.equal(m['B'].indepUsdt, 40);
  assert.equal(m['C'].indepUsdt, 20);
  // 小区 = 伞下 − 下层最近备注地址的（个人+伞下）= 独立 − 个人
  assert.equal(m['根'].xiaoquUsdt, 40);
  assert.equal(m['B'].xiaoquUsdt, 35);
  assert.equal(m['C'].xiaoquUsdt, 12);
  assert.equal(m['根'].daquUsdt, 60);
  assert.equal(m['B'].daquUsdt, 0);
  assert.equal(m['C'].daquUsdt, 0);
  assert.equal(m['根'].daquUsdt + m['根'].xiaoquUsdt, m['根'].teamUsdt);
  assert.equal(m['根'].xiaoquUsdt + m['B'].indepUsdt + m['C'].indepUsdt, m['根'].teamUsdt);
  assert.equal(m['根'].personalUsdt + m['根'].xiaoquUsdt, m['根'].indepUsdt);
  // regs: A 1+10=11, B 1+3=4, C 1+2=3 → indep A = 4
  assert.equal(m['根'].selfTeamRegs, 11);
  assert.equal(m['根'].indepRegs, 4);
  assert.equal(m['B'].indepRegs, 4);
  assert.equal(m['C'].indepRegs, 3);
  // withdraw 10 - 4 - 2 = 4; tp 10 - 4 - 2 = 4; pending U 10 - 2 - 2 = 6; pending TP 10 - 2 - 2 = 6
  assert.equal(m['根'].indepWithdraw, 4);
  assert.equal(m['根'].indepTp, 4);
  assert.equal(m['根'].indepPendingUsdt, 6);
  assert.equal(m['根'].indepPendingTp, 6);
  // today: A subtree usdt 10+40+20=70, B 40, C 20 → indep day 10
  assert.equal(m['根'].dayUsdt, 70);
  assert.equal(m['根'].indepDayUsdt, 10);
  assert.equal(m['根'].indepDayRegs, 0);
  assert.equal(m['根'].indepDayWithdraw, 0);
  assert.equal(m['C'].indepDayWithdraw, 3);
  assert.deepEqual(m['根'].notedChildren.map(x => x.note).sort(), ['B', 'C']);
  assert.deepEqual(m['B'].notedChildren, []);
});

test('spine of noted addresses: each subtracts only the next noted child; leaf equals full umbrella', () => {
  const chain = [
    ['0x1', '山河股东号', null, 54540, 1781],
    ['0x2', '薛总股东号', '0x1', 48540, 1280],
    ['0x3', '谦哥', '0x2', 42540, 779],
    ['0x4', '船长', '0x3', 25300, 735],
    ['0x5', '赵姐', '0x4', 25060, 717],
    ['0x6', '薛总', '0x5', 23650, 672],
    ['0x7', 'OWEN', '0x6', 7450, 641],
  ];
  const rows = chain.map(([address, , referrer, self, teamCount], i) => {
    const next = chain[i + 1];
    const personalUsdt = i === 0 ? 1000 : 0;
    const teamUsdt = self - personalUsdt;
    return row(address, referrer, {personalUsdt, teamUsdt, teamCount});
  });
  const notes = Object.assign({}, ...chain.map(([address, name]) => note(address, name)));
  const m = byNote(computeTracked({notes, rows, tx: [], dayStart: 0, dayEnd: 1, asOf: 1}));
  assert.equal(m['山河股东号'].indepUsdt, 6000);
  assert.equal(m['薛总股东号'].indepUsdt, 6000);
  assert.equal(m['谦哥'].indepUsdt, 17240);
  assert.equal(m['船长'].indepUsdt, 240);
  assert.equal(m['赵姐'].indepUsdt, 1410);
  assert.equal(m['薛总'].indepUsdt, 16200);
  assert.equal(m['OWEN'].indepUsdt, 7450);
  assert.equal(m['OWEN'].indepUsdt, m['OWEN'].selfTeamUsdt);
  assert.equal(m['山河股东号'].xiaoquUsdt, 5000);
  assert.equal(m['薛总股东号'].xiaoquUsdt, 6000);
  assert.equal(m['OWEN'].xiaoquUsdt, 7450);
  assert.equal(m['山河股东号'].daquUsdt + m['山河股东号'].xiaoquUsdt, m['山河股东号'].teamUsdt);
  assert.equal(m['薛总股东号'].daquUsdt + m['薛总股东号'].xiaoquUsdt, m['薛总股东号'].teamUsdt);
  assert.equal(m['OWEN'].daquUsdt, 0);
  const chainXq = ['山河股东号','薛总股东号','谦哥','船长','赵姐','薛总','OWEN'].reduce((s,k)=>s+m[k].xiaoquUsdt,0);
  assert.equal(chainXq, m['山河股东号'].teamUsdt);
  assert.equal(m['OWEN'].indepRegs, 1 + 641);
  // 山河 regs 1782 minus 薛总股东号 1281 = 501
  assert.equal(m['山河股东号'].indepRegs, (1 + 1781) - (1 + 1280));
});

test('teamRegs counts self only when bound', () => {
  assert.equal(teamRegs({bound: true, teamCount: 5}), 6);
  assert.equal(teamRegs({bound: false, teamCount: 5}), 5);
  assert.equal(teamRegs(null), 0);
});

import fs from 'fs';
test('重点地址 table shows 大区 and 小区 next to 伞下 and leaves 大区页 indep cards alone', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  // 旧/新合约页仍是「下级重点 / 去重」；全部页是「最大直推线 / 其余直推线」（2026-12-05）
  assert.match(html, /伞下<div class="mut">累计<\/div><\/th><th>大区业绩<div class="mut">'\+\(AL1\?'最大直推线':'下级重点'\)\+'<\/div><\/th><th>小区业绩<div class="mut">'\+\(AL1\?'其余直推线':'去重'\)\+'<\/div>/);
  assert.match(html, /function bigLegOf\(addr, team, kids, teamNode\)/);
  assert.match(html, /if\(DS==='all'\) Object\.assign\(r, bigLegOf\(r\.address, r\.teamUsdt, kids, r\.teamNodeUsdt\)\)/);
  assert.match(html, /nodeSubLine\(x\.daquNodeUsdt,x\.daquSubUsdt\)/);
  assert.match(html, /f\(x\.daquUsdt\)/);
  assert.match(html, /f\(x\.xiaoquUsdt\)/);
  assert.match(html, /f\(x\.teamUsdt\)/);
  assert.match(html, /伞下 = 大区 \+ 小区/);
  assert.match(html, /f\(x\.indepUsdt\)/); // 大区页 cards still use indepUsdt
  assert.match(html, /名单独立业绩/);
  assert.equal(html.includes('本段名单地址个人合计'), false);
});
