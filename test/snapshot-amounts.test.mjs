import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildDaySnapshot, refreshSnapshotAmounts, snapshotAmountKey, beijingDayStart} from '../snapshots.mjs';

const date = '2026-11-29';
const start = beijingDayStart(date);
const user = '0x202b8476e675d8cb96a4bf28581464d4a54ef777';
const ref = '0x1111111111111111111111111111111111111111';

function dbWithNodes(amount) {
  return {
    summary: {dataCutTime: start + 80000, buyOrderStats: null},
    tx: [
      {type: 'bind', typeCn: '绑定注册', address: user, counterparty: ref, amount: 0, time: start + 100, block: 10, logIndex: 1, tx: '0xbind'},
      {type: 'node', typeCn: '绑定合约入金(1000U)', address: user, amount, token: 'USDT', time: start + 200, block: 20, logIndex: 2, tx: '0xnode'},
    ],
  };
}

test('refreshSnapshotAmounts rewrites discounted node totals from current tx and keeps pending stock', () => {
  const staleDb = dbWithNodes(990.09900990099);
  const snap = buildDaySnapshot(staleDb, date);
  snap.frozenAt = 1795968759;
  snap.lastBlock = 136450164;
  snap.lastTime = 1795967770;
  snap.pendingStartBlock = 111;
  snap.pendingAsOfBlock = 222;
  snap.cumulative.pendingUsdt = 4742.3;
  snap.cumulative.pendingTp = 27876.237625;
  snap.day.pendingUsdtDelta = -10;
  const row = snap.rows.find(r => r.address === user);
  row.personalPendingUsdt = 1.5;
  row.teamPendingTp = 2.5;

  assert.equal(snap.day.nodeUsdt, 990.09901);
  assert.equal(snap.cumulative.nodeUsdt, 990.09901);

  const live = dbWithNodes(1000);
  const out = refreshSnapshotAmounts(snap, live);

  assert.equal(out.day.nodeUsdt, 1000);
  assert.equal(out.day.totalUsdt, 1000);
  assert.equal(out.cumulative.nodeUsdt, 1000);
  assert.equal(out.cumulative.totalUsdt, 1000);
  assert.equal(out.day.nodeCount, 1);
  assert.equal(out.frozenAt, 1795968759);
  assert.equal(out.lastBlock, 136450164);
  assert.equal(out.lastTime, 1795967770);
  assert.equal(out.pendingStartBlock, 111);
  assert.equal(out.pendingAsOfBlock, 222);
  assert.equal(out.cumulative.pendingUsdt, 4742.3);
  assert.equal(out.cumulative.pendingTp, 27876.237625);
  assert.equal(out.day.pendingUsdtDelta, -10);
  const fresh = out.rows.find(r => r.address === user);
  assert.equal(fresh.personalNodeUsdt, 1000);
  assert.equal(fresh.personalUsdt, 1000);
  assert.equal(fresh.personalPendingUsdt, 1.5);
  assert.equal(fresh.teamPendingTp, 2.5);
  assert.notEqual(snapshotAmountKey(out), snapshotAmountKey(snap));
});
