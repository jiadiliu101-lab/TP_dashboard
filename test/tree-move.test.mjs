import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../public/tree-move.js', import.meta.url), 'utf8');
const ctx = { window: {}, console };
ctx.globalThis = ctx;
vm.runInNewContext(src, ctx);
const { simulateFinanceTreeMoves, DEFAULT_MOVES } = ctx.window.TreeMovePreview;

const ROOT = '0x91af615af7eb28370b1e419cce75ab55f1094437';
const A = '0x1111111111111111111111111111111111111111';
const B = '0x2222222222222222222222222222222222222222';
const C = '0x3333333333333333333333333333333333333333';
const D = '0x4444444444444444444444444444444444444444';

test('DEFAULT_MOVES contains 6 valid unique enabled moves', () => {
  assert.equal(DEFAULT_MOVES.length, 6);
  for (const m of DEFAULT_MOVES) {
    assert.match(m.parent, /^0x[0-9a-f]{40}$/);
    assert.match(m.child, /^0x[0-9a-f]{40}$/);
    assert.notEqual(m.parent, m.child);
    assert.equal(m.enabled, true);
  }
});

test('simulateFinanceTreeMoves recalculates ONLY finance deposits while ignoring on-chain personalUsdt', () => {
  const rows = [
    { address: ROOT, referrer: null, personalUsdt: 0 },
    { address: A, referrer: ROOT, personalUsdt: 99999 },
    { address: B, referrer: A, personalUsdt: 88888 },
    { address: C, referrer: B, personalUsdt: 77777 },
    { address: D, referrer: C, personalUsdt: 66666 },
  ];
  const regions = {
    root: ROOT,
    rows: [
      { id: 1, addressLc: A, segmentName: 'TP团队' },
      { id: 2, addressLc: B, segmentName: 'Moore团队' },
      { id: 3, addressLc: C, segmentName: 'Moore团队' },
      { id: 4, addressLc: D, segmentName: '公司账号' },
    ],
  };
  const presale = {
    ok: true,
    items: [
      { address: A, amountUsd: '100', status: '释放中' },
      { address: B, amountUsd: '200', status: '释放中' },
      { address: C, amountUsd: '300', status: '释放中' },
      { address: D, amountUsd: '400', status: '释放中' },
      { address: D, amountUsd: '500', status: '已作废' },
    ],
  };
  // Move B under ROOT, A under C, D under A -> ROOT -> B -> C -> A -> D
  const moves = [
    { parent: ROOT, child: B, enabled: true },
    { parent: C, child: A, enabled: true },
    { parent: A, child: D, enabled: true },
  ];
  const sim = simulateFinanceTreeMoves({ rows, regions, presale, moves, root: ROOT });
  assert.equal(sim.ok, true);
  assert.equal(sim.cycles.length, 0);
  assert.equal(sim.branches, 0);
  assert.equal(sim.chainCount, 5);
  assert.equal(sim.totalFinance, 1000);
  assert.equal(sim.totalFinanceOrders, 4);
  assert.equal(sim.indepChangedCount, 0);
  assert.equal(sim.after.memo.get(B).lineU, 1000);
  assert.equal(sim.after.memo.get(C).lineU, 800);
  assert.equal(sim.after.memo.get(A).lineU, 500);
  assert.equal(sim.after.memo.get(D).lineU, 400);
});

test('simulateFinanceTreeMoves detects cycles cleanly', () => {
  const rows = [
    { address: ROOT, referrer: null, personalUsdt: 0 },
    { address: A, referrer: ROOT, personalUsdt: 100 },
    { address: B, referrer: A, personalUsdt: 200 },
  ];
  const regions = { root: ROOT, rows: [{ id: 1, addressLc: A, segmentName: 'TP团队' }, { id: 2, addressLc: B, segmentName: 'Moore团队' }] };
  const sim = simulateFinanceTreeMoves({ rows, regions, presale: { items: [] }, moves: [{ parent: B, child: A, enabled: true }], root: ROOT });
  assert.equal(sim.ok, false);
  assert.ok(sim.cycles.length > 0);
  assert.match(sim.errors.join(' '), /环路/);
});
