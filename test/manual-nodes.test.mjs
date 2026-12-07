import test from 'node:test';
import assert from 'node:assert/strict';
import {manualMatcher, MANUAL_FROM} from '../lib/manual-nodes.mjs';

const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40);
test('manual nodes: only listed, only after start, at most count', () => {
  const m = manualMatcher([{address: A.toUpperCase().replace('0X', '0x'), count: 2, note: '批1'}, {address: B, count: 1, date: '2026-12-10'}]);
  assert.equal(m(A, MANUAL_FROM - 100), null);            // 11-30 迁移导入那类：不算
  assert.deepEqual(m(A, MANUAL_FROM + 10), {note: '批1'});
  assert.ok(m(A, MANUAL_FROM + 20));
  assert.equal(m(A, MANUAL_FROM + 30), null);              // 超出名单个数
  assert.equal(m(B, Date.parse('2026-12-09T12:00:00+08:00') / 1000), null); // 名单日期之前
  assert.equal(m('0x' + 'c'.repeat(40), MANUAL_FROM + 10), null);
  assert.deepEqual(m.unmatched(), [{address: B, left: 1}]);
});

test('manual nodes: list file found from any cwd', async () => {
  const {loadManualNodes} = await import('../lib/manual-nodes.mjs');
  const cwd = process.cwd(); process.chdir('v2');
  try { assert.ok(loadManualNodes().length >= 1); } finally { process.chdir(cwd); }
});
