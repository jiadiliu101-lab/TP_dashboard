import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {splitDashboard, writeDashboardSplit, writeSnapshotSidecarsInDir, readTxPayload} from '../lib/split-payload.mjs';

test('splitDashboard keeps summary numbers and drops heavy fields from core', () => {
  const db = {
    generatedAt: 100,
    summary: {totalUsdt: 104062.67, subUsdt: 20330, nodeUsdt: 83732.67},
    contracts: {TP: '0x1'},
    rows: [{address: '0xa', referrer: '0xb', teamUsdt: 10}],
    children: {'0xb': ['0xa']},
    buyOrders: [{orderId: '1'}],
    tx: [{type: 'subscribe', amount: 10, address: '0xa'}],
    daily: [{period: '2026-11-30', subUsdt: 1}],
    hourly: [],
    todayBeijing: {totalUsdt: 9},
    dailyBeijing: [],
    regions: {root: '0xb', todayLabel: 'x', segments: [{id: 1, name: 'TP团队', startId: 2, endId: 101, rows: 100, live: {}}]},
  };
  const parts = splitDashboard(db);
  assert.equal(parts.core.summary.totalUsdt, 104062.67);
  assert.equal(parts.core.buyOrders.length, 1);
  assert.equal(parts.core.todayBeijing.totalUsdt, 9);
  assert.equal(parts.core.regionMeta.segments[0].name, 'TP团队');
  assert.equal(parts.core.rows, undefined);
  assert.equal(parts.core.tx, undefined);
  assert.equal(parts.rows.rows.length, 1);
  assert.equal(parts.rows.children['0xb'][0], '0xa');
  assert.equal(parts.tx.tx[0].amount, 10);
});

test('writeDashboardSplit and snapshot sidecars are readable back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-split-'));
  const db = {
    generatedAt: 200,
    summary: {totalUsdt: 20},
    contracts: {},
    rows: [{address: '0x1'}],
    children: {},
    buyOrders: [],
    tx: [{type: 'bind', address: '0x1'}],
    daily: [], hourly: [], todayBeijing: {}, dailyBeijing: [],
  };
  writeDashboardSplit(dir, db);
  const core = JSON.parse(fs.readFileSync(path.join(dir, 'data-core.json')));
  const rows = JSON.parse(fs.readFileSync(path.join(dir, 'rows.json')));
  const txStub = JSON.parse(fs.readFileSync(path.join(dir, 'tx.json')));
  const tx = readTxPayload(dir);
  const full = JSON.parse(fs.readFileSync(path.join(dir, 'data.json')));
  assert.equal(core.summary.totalUsdt, 20);
  assert.ok(!('rows' in core) && !('tx' in core));
  assert.equal(rows.rows[0].address, '0x1');
  assert.deepEqual(txStub.tx, []); // tx.json 只是存根，明细在分片里
  assert.deepEqual(txStub.shards, ['tx-0.json']);
  assert.equal(tx.tx[0].type, 'bind');
  assert.equal(full.tx.length, 1);
  assert.equal(full.summary.totalUsdt, 20);

  fs.writeFileSync(path.join(dir, '2026-11-29.json'), JSON.stringify({
    date: '2026-11-29', day: {totalUsdt: 1}, rows: [{address: '0x1'}], tx: [{type: 'subscribe'}],
  }));
  const n = writeSnapshotSidecarsInDir(dir);
  assert.equal(n, 1);
  const sc = JSON.parse(fs.readFileSync(path.join(dir, '2026-11-29.core.json')));
  const st = JSON.parse(fs.readFileSync(path.join(dir, '2026-11-29.tx.json')));
  assert.equal(sc.day.totalUsdt, 1);
  assert.equal(sc.tx, undefined);
  assert.equal(st.tx[0].type, 'subscribe');
  fs.rmSync(dir, {recursive: true, force: true});
});

import {shardRefRewards} from '../lib/split-payload.mjs';
test('推荐奖励按推荐人地址第一位分 16 份，合起来等于全部，空份也有', () => {
  const list = [
    {referrer: '0xa1', amount: 1}, {referrer: '0xa2', amount: 2}, {referrer: '0x1f', amount: 3}, {referrer: '0xff', amount: 4},
  ];
  const s = shardRefRewards(list);
  assert.equal(Object.keys(s).length, 16);
  assert.deepEqual(s.a.map((x) => x.amount), [1, 2]);
  assert.equal(s['1'].length, 1); assert.equal(s.f.length, 1); assert.equal(s['0'].length, 0);
  assert.equal(Object.values(s).flat().length, list.length);
});

test('tx 分片：每片不超上限、按序拼回等于原数组、存根不带明细', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-txshard-'));
  const tx = Array.from({length: 50}, (_, i) => ({type: 'subscribe', i, address: '0x' + 'a'.repeat(40), amount: i}));
  const db = {generatedAt: 300, summary: {}, contracts: {}, rows: [], children: {}, buyOrders: [], tx, daily: [], hourly: [], todayBeijing: {}, dailyBeijing: []};
  writeDashboardSplit(dir, db, {txShardBytes: 600});
  const idx = JSON.parse(fs.readFileSync(path.join(dir, 'tx-index.json')));
  assert.ok(idx.shards.length > 1);
  assert.equal(idx.count, 50);
  for (const name of idx.shards) {
    const raw = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.ok(Buffer.byteLength(raw) <= 600 + 200, name + ' too big: ' + Buffer.byteLength(raw));
  }
  const back = readTxPayload(dir);
  assert.deepEqual(back.tx, tx);
  const stub = JSON.parse(fs.readFileSync(path.join(dir, 'tx.json')));
  assert.deepEqual(stub.tx, []);
  assert.deepEqual(stub.shards, idx.shards);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('readTxPayload 退回旧整包 tx.json（没有分片索引时）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-txlegacy-'));
  fs.writeFileSync(path.join(dir, 'tx.json'), JSON.stringify({generatedAt: 1, tx: [{type: 'bind'}]}));
  assert.equal(readTxPayload(dir).tx[0].type, 'bind');
  fs.rmSync(dir, {recursive: true, force: true});
});
