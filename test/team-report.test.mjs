import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {computeTeamReport, writeTeamReport} from '../lib/team-report.mjs';

const A = (n) => '0x' + n.toString(16).padStart(40, '0');
const ROOT = A(1), X = A(2), L1 = A(3), C = A(4), D = A(5), L2 = A(6), E = A(7);
// ROOT → X → {L1 → D, C → {L2 → E}}
const rows = [
  {address: ROOT, referrer: null, personalUsdt: 0, personalWithdraw: 0},
  {address: X, referrer: ROOT, personalUsdt: 10, personalWithdraw: 5},
  {address: L1, referrer: X, personalUsdt: 1000, personalWithdraw: 100},
  {address: D, referrer: L1, personalUsdt: 1000, personalWithdraw: 7},
  {address: C, referrer: X, personalUsdt: 1000, personalWithdraw: 30},
  {address: L2, referrer: C, personalUsdt: 50, personalWithdraw: 2},
  {address: E, referrer: L2, personalUsdt: 100, personalWithdraw: 1},
];
const TODAY = 1_000_000;
const tx = [
  {type: 'subscribe', address: C, amount: 10, time: TODAY + 5},
  {type: 'node', address: E, amount: 1000, time: TODAY + 6},
  {type: 'node', address: D, amount: 1000, time: TODAY + 7}, // 在被切掉的一级 L1 伞下
  {type: 'subscribe', address: C, amount: 999, time: TODAY - 1}, // 昨天
  {type: 'subscribe', address: E, amount: 5, time: TODAY + 99}, // 截止时间之后
  {type: 'buy_order_trade', seller: X, amount: 48, usdtAmount: 50},
  {type: 'buy_order_trade', seller: E, amount: 1.23456, usdtAmount: 1},
  {type: 'buy_order_trade', seller: D, amount: 500, usdtAmount: 500},
];
const notes = {
  [X]: {note: '薛总'}, [L1]: {note: 'CK'}, [L2]: {note: '二级：Steve'}, [ROOT]: {note: '一级 根'},
  [A(99)]: {note: '还没上链'},
};

test('一级切掉、二级不切；本人已领不算伞下已领；卖出含本人', () => {
  const r = computeTeamReport({rows, tx, todayStart: TODAY, cutTime: TODAY + 50, notes, root: ROOT});
  assert.deepEqual(r.fields, ['total', 'today', 'claimed', 'soldTp']);
  // X：X + C + L2 + E（L1 整条切掉）
  assert.deepEqual(r.teams[X], [10 + 1000 + 50 + 100, 10 + 1000, 30 + 2 + 1, 49.2346]);
  // L1 自己：L1 + D
  assert.deepEqual(r.teams[L1], [2000, 1000, 7, 500]);
  // 二级 L2：L2 + E
  assert.deepEqual(r.teams[L2], [150, 1000, 1, 1.2346]);
  assert.equal(r.teams[ROOT], undefined, '根地址不播');
  assert.equal(r.teams[A(99)], undefined, '链上没有的地址不出');
  assert.equal(r.teams[C], undefined, '没备注的不出');
});

test('写文件：读不到备注就不给数字', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-'));
  fs.mkdirSync(path.join(dir, 'all', 'bot'), {recursive: true});
  fs.mkdirSync(path.join(dir, 'bot'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'all', 'rows.json'), JSON.stringify({generatedAt: 123, rows}));
  fs.writeFileSync(path.join(dir, 'all', 'tx.json'), JSON.stringify({tx}));
  fs.writeFileSync(path.join(dir, 'all', 'summary.json'), JSON.stringify({dataCutTime: TODAY + 50, todayBeijing: {date: '2026-12-09', start: TODAY}, regions: {root: ROOT}}));
  const quiet = {log() {}, error() {}};
  const ok = await writeTeamReport(dir, {notesLoader: async () => ({notes, error: null}), log: quiet});
  assert.equal(ok.notesOk, true);
  const f = JSON.parse(fs.readFileSync(path.join(dir, 'bot', 'teams.json'), 'utf8'));
  assert.equal(f.todayDate, '2026-12-09');
  assert.equal(f.generatedAt, 123);
  assert.deepEqual(f.teams[L1], [2000, 1000, 7, 500]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'all', 'bot', 'teams.json'), 'utf8')), f);
  const bad = await writeTeamReport(dir, {notesLoader: async () => ({notes: {}, error: 'http 401'}), log: quiet});
  assert.equal(bad.notesOk, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'bot', 'teams.json'), 'utf8')).teams, {});
});
