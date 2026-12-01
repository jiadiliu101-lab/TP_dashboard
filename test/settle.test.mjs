import test from 'node:test';
import assert from 'node:assert/strict';
import {computeDay, compactSnapshot, SETTLE_FIRST_DAY, SETTLE_FIRST_PERIOD_END} from '../lib/settle-calc.mjs';

// root R -> A(noted, seed-like) -> B -> C ; regions: A listed as tp
const snap = (date, v) => compactSnapshot({date, rows: [
  {address: 'R', referrer: '', personalNodeUsdt: 0, teamNodeUsdt: v.A + v.B + v.C},
  {address: '0xa', referrer: 'R', personalNodeUsdt: v.A, teamNodeUsdt: v.B + v.C},
  {address: '0xb', referrer: '0xa', personalNodeUsdt: v.B, teamNodeUsdt: v.C},
  {address: '0xc', referrer: '0xb', personalNodeUsdt: v.C, teamNodeUsdt: 0},
].map((r) => ({...r, address: r.address.toLowerCase(), referrer: r.referrer.toLowerCase()}))});
const listed = new Map([['0xa', 'tp']]);
const rates = {tp: 20, moore: 20, company: 0, other: 0};
const d0 = snap('2026-12-02', {A: 100, B: 100, C: 100});
const d1 = snap('2026-12-03', {A: 110, B: 150, C: 130});

test('new noted address: before start date its volume stays with the upline', () => {
  const notes = {'0xa': {note: 'A', createdAt: 1}, '0xb': {note: 'B', createdAt: 1}};
  const starts = {'0xa': SETTLE_FIRST_DAY, '0xb': '2026-12-04'};
  const r = computeDay({date: '2026-12-03', cur: d1, prev: d0, listed, notes, starts, rates});
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].indep, 90); // 10 + 50 + 30 all to A
  assert.equal(r.rows[0].pay, 18);
});
test('from its start date the new address takes only its own new volume and the upline stops including it', () => {
  const notes = {'0xa': {note: 'A', createdAt: 1}, '0xb': {note: 'B', createdAt: 1}};
  const starts = {'0xa': SETTLE_FIRST_DAY, '0xb': '2026-12-03'};
  const r = computeDay({date: '2026-12-03', cur: d1, prev: d0, listed, notes, starts, rates});
  const a = r.rows.find((x) => x.address === '0xa'), b = r.rows.find((x) => x.address === '0xb');
  assert.equal(a.indep, 10);
  assert.equal(b.indep, 80); // own 50 + downline 30, no back-pay of earlier 200
  assert.equal(r.totals.tp.indep, 90); // nothing counted twice
  assert.ok(b.isNew);
});
test('company region is computed but not in the paying total', () => {
  const r = computeDay({date: '2026-12-03', cur: d1, prev: d0, listed: new Map([['0xa', 'company']]), notes: {'0xa': {note: 'A'}}, starts: {'0xa': SETTLE_FIRST_DAY}, rates});
  assert.equal(r.totals.company.indep, 90);
  assert.equal(r.totals.paying.indep, 0);
  assert.equal(r.totals.company.pay, 0);
});

test('first settlement period is 2026-11-27 through 2026-11-30, then daily', () => {
  assert.equal(SETTLE_FIRST_DAY, '2026-11-27');
  assert.equal(SETTLE_FIRST_PERIOD_END, '2026-11-30');
});

test('independent volume includes own 1000 purchase plus unlabeled downline, and ignores 认购', () => {
  const cur = compactSnapshot({date: '2026-12-03', rows: [
    {address: '0xa', referrer: '', personalUsdt: 1110, personalSubUsdt: 110, personalNodeUsdt: 1000, teamUsdt: 2110, teamSubUsdt: 110, teamNodeUsdt: 2000},
    {address: '0xb', referrer: '0xa', personalUsdt: 1010, personalSubUsdt: 10, personalNodeUsdt: 1000, teamUsdt: 1000, teamSubUsdt: 0, teamNodeUsdt: 1000},
    {address: '0xc', referrer: '0xb', personalUsdt: 1100, personalSubUsdt: 100, personalNodeUsdt: 1000, teamUsdt: 0, teamSubUsdt: 0, teamNodeUsdt: 0},
  ]});
  const prev = compactSnapshot({date: '2026-12-02', rows: [
    {address: '0xa', referrer: '', personalNodeUsdt: 0, teamNodeUsdt: 0},
    {address: '0xb', referrer: '0xa', personalNodeUsdt: 0, teamNodeUsdt: 0},
    {address: '0xc', referrer: '0xb', personalNodeUsdt: 0, teamNodeUsdt: 0},
  ]});
  const r = computeDay({date: '2026-12-03', cur, prev, listed: new Map([['0xa', 'tp'], ['0xc', 'tp']]),
    notes: {'0xa': {note: 'A'}, '0xc': {note: 'C'}}, starts: {'0xa': SETTLE_FIRST_DAY, '0xc': SETTLE_FIRST_DAY}, rates});
  const a = r.rows.find((x) => x.address === '0xa'), c = r.rows.find((x) => x.address === '0xc');
  assert.equal(a.indep, 2000); // own 1000 + unlabeled B 1000, not C, not 认购
  assert.equal(c.indep, 1000); // C's own 1000
  assert.equal(a.selfTeam, 3000);
});
