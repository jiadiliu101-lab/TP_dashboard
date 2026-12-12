import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDepositFeed} from '../lib/deposits-feed.mjs';

const db = {generatedAt: 100, summary: {dataCutTime: 90}, tx: [
  {block: 10, logIndex: 1, time: 50, type: 'bind', address: '0xa', amount: 0, tx: '0x1'},
  {block: 12, logIndex: 0, time: 60, type: 'subscribe', typeCn: '新合约·认购入金', address: '0xb', amount: 10, tx: '0x2', cs: 'new'},
  {block: 12, logIndex: 3, time: 60, type: 'node', typeCn: '新合约·绑定合约入金(1000U)', address: '0xc', amount: 1000, tx: '0x3', cs: 'new'},
  {block: 11, logIndex: 2, time: 55, type: 'node', typeCn: '后台录入股东', manual: true, address: '0xd', amount: 1000, tx: '0x4'},
  {block: 13, logIndex: 0, time: 70, type: 'usdt_out', address: '0xe', amount: 5, tx: '0x5'},
]};

test('only deposits, newest first, small fields', () => {
  const f = buildDepositFeed(db);
  assert.equal(f.generatedAt, 100);
  assert.equal(f.dataCutTime, 90);
  assert.deepEqual(f.tx.map(t => t.tx), ['0x3', '0x2', '0x4']);
  assert.equal(f.tx[2].manual, true);
  assert.equal(f.tx[0].cs, 'new');
  assert.equal(f.count, 3);
});

test('caps the list', () => {
  const f = buildDepositFeed(db, 2);
  assert.equal(f.tx.length, 2);
  assert.equal(f.count, 2);
});
