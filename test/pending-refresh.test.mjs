import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  isNonZeroPending,
  pendingFullReason,
  addressesFromLogs,
  selectPendingAddresses,
  mergePendingMaps,
  emptyPending,
  siteFigures,
  deployNeeded,
  shouldDispatchRefresh,
  beijingDateFromMs,
  FULL_PENDING_MS,
} from '../lib/pending-refresh.mjs';

test('isNonZeroPending ignores claimed-only and empty rows', () => {
  assert.equal(isNonZeroPending(null), false);
  assert.equal(isNonZeroPending(emptyPending()), false);
  assert.equal(isNonZeroPending({...emptyPending(), claimedGiftTp: 12}), false);
  assert.equal(isNonZeroPending({...emptyPending(), pendingUsdt: 1}), true);
  assert.equal(isNonZeroPending({...emptyPending(), lockedGiftTp: 0.5}), false); // locked-only: hourly check, not every round
});

test('pendingFullReason is cold, periodic (6h), daily, or incremental', () => {
  const now = Date.parse('2026-11-30T16:00:00Z'); // 23:00 UTC+7, 00:00 Beijing Dec 1
  assert.equal(pendingFullReason(null, {now}), 'cold');
  assert.equal(pendingFullReason({byAddress: {}, block: 1, lastFullAt: Math.floor(now / 1000) - 3700, lastFullDate: beijingDateFromMs(now)}, {now}), null); // 1h no longer forces full
  assert.equal(pendingFullReason({byAddress: {}, block: 1, lastFullAt: Math.floor(now / 1000) - 6 * 3600 - 60, lastFullDate: beijingDateFromMs(now)}, {now}), 'periodic');
  // Last full was 40 minutes earlier, still on Beijing Nov 30; now is Beijing Dec 1 00:00 — daily, not hourly.
  const justBeforeMidnightBJ = Date.parse('2026-11-30T15:20:00Z'); // 22:20 UTC+7 / 23:20 Beijing Nov 30
  const live = {byAddress: {x: emptyPending()}, block: 10, lastFullAt: Math.floor(justBeforeMidnightBJ / 1000), lastFullDate: '2026-11-30'};
  assert.equal(pendingFullReason(live, {now}), 'daily');
  const recent = {byAddress: {x: emptyPending()}, block: 10, lastFullAt: Math.floor(now / 1000) - 600, lastFullDate: beijingDateFromMs(now)};
  assert.equal(pendingFullReason(recent, {now}), null);
  assert.equal(pendingFullReason(recent, {now, force: true}), 'force');
  assert.ok(FULL_PENDING_MS === 6 * 3600000);
});

test('addressesFromLogs reads user topics after a cutoff block', () => {
  const user = '0x' + '11'.repeat(20);
  const other = '0x' + '22'.repeat(20);
  const raw = [
    {blockNumber: 10, topics: ['0xddf2', '0x' + user.slice(2).padStart(64, '0')]},
    {blockNumber: 12, topics: ['0xddf2', '0x' + other.slice(2).padStart(64, '0')]},
    {blockNumber: 12, topics: ['0xddf2', '0x' + '0'.repeat(64)]},
  ];
  const got = addressesFromLogs(raw, 10);
  assert.deepEqual(got, [other]);
  assert.deepEqual(addressesFromLogs(raw, 12), []);
});

test('selectPendingAddresses unions nonzero cache with new log addresses', () => {
  const addrs = ['0xaaa0000000000000000000000000000000000001', '0xbbb0000000000000000000000000000000000002', '0xccc0000000000000000000000000000000000003'];
  const prev = {
    [addrs[0]]: {...emptyPending(), pendingUsdt: 4},
    [addrs[1]]: emptyPending(),
  };
  const {selected, giftSelected} = selectPendingAddresses({
    addrs,
    prevByAddress: prev,
    newLogAddrs: [addrs[2], '0xdead000000000000000000000000000000000000'],
    giftAddrs: [addrs[0], addrs[1]],
  });
  assert.deepEqual(new Set(selected), new Set([addrs[0], addrs[2]]));
  assert.deepEqual(giftSelected, [addrs[0]]);
});

test('selectPendingAddresses includes locked-only only on the hourly locked check', () => {
  const addrs = ['0xaaa0000000000000000000000000000000000001', '0xbbb0000000000000000000000000000000000002'];
  const prev = {[addrs[0]]: {...emptyPending(), lockedGiftTp: 9}, [addrs[1]]: emptyPending()};
  assert.deepEqual(selectPendingAddresses({addrs, prevByAddress: prev}).selected, []);
  assert.deepEqual(selectPendingAddresses({addrs, prevByAddress: prev, includeLocked: true}).selected, [addrs[0]]);
  // a new log touching the locked address always re-checks it immediately
  assert.deepEqual(selectPendingAddresses({addrs, prevByAddress: prev, newLogAddrs: [addrs[0]]}).selected, [addrs[0]]);
});

test('mergePendingMaps keeps cached zeros and overlays fresh rows', () => {
  const addrs = ['0xa', '0xb', '0xc'];
  const prev = {'0xa': {...emptyPending(), pendingUsdt: 1}, '0xb': emptyPending()};
  const inc = {'0xa': {...emptyPending(), pendingUsdt: 2}};
  const out = mergePendingMaps(prev, inc, addrs);
  assert.equal(out['0xa'].pendingUsdt, 2);
  assert.equal(out['0xb'].pendingUsdt, 0);
  assert.equal(out['0xc'].pendingUsdt, 0);
});

test('deployNeeded skips when only the cut block would have moved', () => {
  const figures = {totalUsdt: 100, pendingUsdt: 1};
  const prev = {dataCutBlock: 1, snapshotDates: ['2026-11-29'], figures};
  const r = deployNeeded({force: false, oldAdded: 0, v2Added: 0, prev, snapDates: ['2026-11-29'], figures});
  assert.equal(r.needed, false);
  assert.match(r.reason, /no new logs/);
  assert.equal(deployNeeded({oldAdded: 3, prev, snapDates: ['2026-11-29'], figures}).needed, true);
  assert.equal(deployNeeded({v2Added: 1, prev, snapDates: ['2026-11-29'], figures}).needed, true);
  assert.equal(deployNeeded({force: true, prev, snapDates: ['2026-11-29'], figures}).needed, true);
  assert.equal(deployNeeded({prev, snapDates: ['2026-11-29', '2026-11-30'], figures}).needed, true);
  assert.equal(deployNeeded({prev, snapDates: ['2026-11-29'], figures: {...figures, pendingUsdt: 2}}).needed, true);
});

test('siteFigures includes pending and v2 totals used for skip-deploy', () => {
  const db = {summary: {nodeUsdt: 10, totalUsdt: 20, pendingUsdt: 3, pendingTp: 4}};
  const snap = {index: [{date: '2026-11-30', cumTotalUsdt: 20, nodeUsdt: 10, totalUsdt: 20}]};
  const v2 = {nodeUsdt: 7, totalUsdt: 8, pendingUsdt: 0.5, pendingTp: 1};
  const f = siteFigures(db, snap, v2);
  assert.equal(f.pendingUsdt, 3);
  assert.equal(f.v2TotalUsdt, 8);
  assert.deepEqual(f.snapFigures[0][0], '2026-11-30');
});

test('shouldDispatchRefresh is every tick by day and every 30 min at night UTC+7', () => {
  // 23:20 UTC+7 = 16:20Z — daytime, allow
  assert.equal(shouldDispatchRefresh(new Date('2026-11-30T16:20:00Z')), true);
  // 00:10 UTC+7 = 17:10Z Nov 29? 2026-11-30 17:10Z = Dec 1 00:10 UTC+7 — night, skip
  assert.equal(shouldDispatchRefresh(new Date('2026-11-30T17:10:00Z')), false);
  assert.equal(shouldDispatchRefresh(new Date('2026-11-30T17:00:00Z')), true); // 00:00 UTC+7
  assert.equal(shouldDispatchRefresh(new Date('2026-11-30T17:30:00Z')), true); // 00:30 UTC+7
  assert.equal(shouldDispatchRefresh(new Date('2026-12-01T00:50:00Z')), false); // 07:50 UTC+7
  assert.equal(shouldDispatchRefresh(new Date('2026-12-01T01:00:00Z')), true); // 08:00 UTC+7
});
