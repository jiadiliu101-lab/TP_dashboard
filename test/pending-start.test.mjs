import test from 'node:test';
import assert from 'node:assert/strict';
import {isPendingStartFresh, nextBackStep, PENDING_START_TOLERANCE_SEC} from '../pending.mjs';
import {previousCutPending, endOfDayPending, mapToByAddress} from '../lib/pending-sidecar.mjs';
import {applyCutDeltas, correctSnapshotDir} from '../lib/correct-pending-deltas.mjs';
import fs from 'fs';
import os from 'os';
import path from 'path';

test('stale mid-day pending_start is rejected', () => {
  const startTs = 1796054399; // 11-30 24:00 Beijing - 1s? actually 12-01 00:00-1
  assert.equal(isPendingStartFresh({byAddress: {a: {}}, block: 1, time: startTs}, startTs), true);
  assert.equal(isPendingStartFresh({byAddress: {a: {}}, block: 1, time: startTs + 60}, startTs), true);
  // 18:14 the same day is many hours off
  assert.equal(isPendingStartFresh({byAddress: {a: {}}, block: 136596461, time: startTs + 18 * 3600 + 14 * 60}, startTs), false);
  assert.equal(isPendingStartFresh({byAddress: {}, block: 1}, startTs), false);
});

test('backward walk is not capped at 16k blocks (covers a ~192k-block Beijing day)', () => {
  let lo = 136834327, step = 2000, n = 0;
  const target = lo - 192000;
  while (lo > target && n < 40) {
    ({lo, step} = nextBackStep(lo, step));
    n++;
  }
  assert.ok(n < 20, 'should reach a full day in a few exponential steps, got ' + n);
  assert.ok(lo <= target);
  // old 8×2000 only moved 16k
  let lo2 = 136834327, step2 = 2000;
  for (let i = 0; i < 8; i++) ({lo: lo2, step: step2} = nextBackStep(lo2, 2000));
  assert.equal(136834327 - lo2, 16000);
});

test('applyCutDeltas uses previous 00:00 cut, not a mid-day start', () => {
  const snap = {
    date: '2026-11-30', day: {pendingUsdtDelta: -2.745033, pendingTpDelta: 6284.9},
    cumulative: {pendingUsdt: 4811.731788, pendingTp: 40471.823227},
    pendingStartBlock: 136596461,
    rows: [
      {address: '0xa', referrer: null, personalPendingUsdt: 10, personalPendingTp: 100, personalUsdt: 0, teamUsdt: 0},
      {address: '0xb', referrer: '0xa', personalPendingUsdt: 5, personalPendingTp: 50, personalUsdt: 0, teamUsdt: 0},
    ],
    dayRows: [{address: '0xa'}],
  };
  const end = {map: {'0xa': [10, 100], '0xb': [5, 50]}, source: 'rows', block: 200};
  const prev = {map: {'0xa': [12, 80], '0xb': [8, 40]}, source: 'sidecar', block: 100};
  const r = applyCutDeltas(snap, end, prev);
  assert.equal(r.after.pendingUsdtDelta, 10 + 5 - 12 - 8);
  assert.equal(r.after.pendingTpDelta, 100 + 50 - 80 - 40);
  assert.equal(snap.pendingStartBlock, 100);
  assert.equal(snap.rows[0].personalPendingUsdtStart, 12);
  assert.equal(snap.dayRows[0].personalPendingUsdt, -2);
  assert.equal(snap.rows[0].teamPendingUsdt, 5);
});

test('correctSnapshotDir backfills 11-29 from seed-style sidecar and leaves 业绩 alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pend-'));
  const days = ['2026-11-28', '2026-11-29'];
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({days: days.map(date => ({date}))}));
  fs.writeFileSync(path.join(dir, '2026-11-28.core.json'), JSON.stringify({
    date: '2026-11-28', day: {}, cumulative: {}, rows: [{address: '0xa', personalUsdt: 100, teamUsdt: 0}],
  }));
  fs.writeFileSync(path.join(dir, '2026-11-29.core.json'), JSON.stringify({
    date: '2026-11-29', day: {totalUsdt: 500}, cumulative: {totalUsdt: 600},
    rows: [{address: '0xa', personalUsdt: 100, teamUsdt: 500, referrer: null}],
  }));
  fs.writeFileSync(path.join(dir, '2026-11-28.pending.json'), JSON.stringify({date: '2026-11-28', source: 'zero', rows: {}, sumUsdt: 0, sumTp: 0}));
  fs.writeFileSync(path.join(dir, '2026-11-29.pending.json'), JSON.stringify({date: '2026-11-29', source: 'seed', asOfBlock: 9, rows: {'0xa': [4821.3, 100]}, sumUsdt: 4821.3, sumTp: 100}));
  const rep = correctSnapshotDir(dir, {rebuildRegions: false, seedDirs: []});
  const d29 = JSON.parse(fs.readFileSync(path.join(dir, '2026-11-29.core.json'), 'utf8'));
  assert.equal(d29.day.totalUsdt, 500); // 业绩 unchanged
  assert.equal(d29.day.pendingUsdtDelta, 4821.3);
  assert.equal(d29.day.pendingTpDelta, 100);
  assert.equal(d29.rows[0].personalPendingUsdt, 4821.3);
  assert.equal(d29.rows[0].personalPendingUsdtStart, 0);
  const d28 = JSON.parse(fs.readFileSync(path.join(dir, '2026-11-28.core.json'), 'utf8'));
  assert.equal(d28.day.pendingUsdtDelta, 0);
});
