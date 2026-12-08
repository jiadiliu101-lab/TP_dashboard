import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {computeQaStats, writeQaStats, bjDay} from '../lib/qa-stats.mjs';

// 2026-12-07 00:00 北京 = 2026-12-06 16:00 UTC
const D7 = Date.UTC(2026, 11, 6, 16) / 1000;
const tx = [
  {cs: 'new', type: 'subscribe', amount: 10, time: D7 + 1},
  {cs: 'new', type: 'node', amount: 1000, time: D7 + 2},
  {cs: 'old', type: 'subscribe', amount: 50, time: D7 + 3},
  {cs: 'new', type: 'bind', time: D7 + 4},
  {cs: 'new', type: 'usdt_out', from: 'BIND', amount: 100, time: D7 + 5},
  {cs: 'new', type: 'usdt_out', from: 'SUB', amount: 3, time: D7 + 5},
  {cs: 'new', type: 'usdt_refund', from: 'BUY', amount: 9, time: D7 + 5}, // 撤单退回不算已领
  {cs: 'new', type: 'tp_out', from: 'BIND', amount: 7, time: D7 + 6},
  {cs: 'new', type: 'foundation', token: 'USDT', amount: 980, time: D7 + 6},
  {cs: 'new', type: 'foundation', token: 'TP', amount: 5, time: D7 + 6}, // 手续费 TP 不算基金会 U
  {cs: 'new', type: 'buy_order', orderId: '1', amount: 100, priceRaw: '1100000000000000000', time: D7 + 10},
  {cs: 'new', type: 'buy_order', orderId: '2', amount: 20, priceRaw: '1000000000000000000', time: D7 + 11},
  {cs: 'old', type: 'buy_order', orderId: '1', amount: 30, priceRaw: '1000000000000000000', time: D7 + 11}, // 旧合约同号订单分开算
  {cs: 'new', type: 'buy_order_trade', orderId: '1', amount: 40, usdtAmount: 44, fee: 2, time: D7 + 86400 - 1},
  {cs: 'new', type: 'buy_order_trade', orderId: '1', amount: 10, usdtAmount: 11, fee: 0.5, time: D7 + 86400}, // 第二天 00:00:00
  {cs: 'new', type: 'buy_order_cancel', orderId: '2', refundUsdt: 20, time: D7 + 86400 + 5},
  {cs: 'new', type: 'subscribe', amount: 999, time: D7 + 86400 * 5}, // 截止之后
];

test('按北京日、按合约汇总；卖出 TP = 求购成交；未成交 = 挂单 − 成交，撤单算 0', () => {
  assert.equal(bjDay(D7), '2026-12-07');
  const q = computeQaStats({tx, cutTime: D7 + 86400 * 2});
  assert.deepEqual(Object.keys(q.days), ['2026-12-07', '2026-12-08']);
  const n7 = q.days['2026-12-07'].new, o7 = q.days['2026-12-07'].old, n8 = q.days['2026-12-08'].new;
  assert.equal(n7.totalUsdt, 1010); assert.equal(n7.subCount, 1); assert.equal(n7.nodeCount, 1); assert.equal(n7.binds, 1);
  assert.equal(o7.totalUsdt, 50);
  assert.equal(n7.usdtOut, 103); assert.equal(n7.usdtOutBind, 100); assert.equal(n7.usdtOutSub, 3);
  assert.equal(n7.tpOutGift, 7); assert.equal(n7.foundationUsdt, 980);
  assert.equal(n7.buyMadeN, 2); assert.equal(n7.buyMadeTp, 120); assert.equal(n7.buyMadeU, 130);
  assert.equal(n7.buyFillTp, 40); assert.equal(n7.buyFillU, 44); assert.equal(n7.buyFeeTp, 2);
  assert.equal(n8.buyFillTp, 10); assert.equal(n8.buyCancelN, 1); assert.equal(n8.buyRefundU, 20);
  assert.deepEqual(q.open.new, {n: 1, tp: 50, u: 55});
  assert.deepEqual(q.open.old, {n: 1, tp: 30, u: 30});
});

test('writeQaStats 写 all/bot 和 bot 两份', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-'));
  fs.mkdirSync(path.join(dir, 'all', 'bot'), {recursive: true});
  fs.mkdirSync(path.join(dir, 'bot'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'all', 'tx.json'), JSON.stringify({tx}));
  fs.writeFileSync(path.join(dir, 'all', 'summary.json'), JSON.stringify({dataCutTime: D7 + 86400 * 2, generatedAt: 1, todayBeijing: {date: '2026-12-08'}, pendingUsdt: 1.5, pendingTp: 2}));
  const quiet = {log() {}, error() {}};
  const b = writeQaStats(dir, {log: quiet});
  assert.equal(b.today, '2026-12-08');
  const a = JSON.parse(fs.readFileSync(path.join(dir, 'all', 'bot', 'qa-stats.json')));
  const r = JSON.parse(fs.readFileSync(path.join(dir, 'bot', 'qa-stats.json')));
  assert.deepEqual(a, r);
  assert.equal(a.pending.usdt, 1.5);
  assert.equal(a.days['2026-12-07'].new.totalUsdt, 1010);
  assert.equal(writeQaStats(path.join(dir, 'nope'), {log: quiet}), null);
});
