// node --test test/today-umbrella.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {todayUmbrellaByAddress, buildTodayUmbrellaJson} from '../lib/today-umbrella.mjs';

const START = 1_000_000;
const CUT = 1_000_500;

function db({rows, children, tx, start = START, cut = CUT}) {
  return {
    generatedAt: cut + 10,
    summary: {dataCutTime: cut, totalUsdt: 99999, addresses: rows.length},
    todayBeijing: {date: '2026-12-02', timezone: 'UTC+8', start, end: start + 86400, asOf: cut, asOfBlock: 1, label: '2026-12-02 00:00 起（北京时间）'},
    rows, children, tx,
  };
}

test('today umbrella is self plus descendants, same window as 重点地址 今日新增', () => {
  // A ─ B ─ C
  //   └ D
  const rows = [
    {address: '0xa', referrer: null},
    {address: '0xb', referrer: '0xa'},
    {address: '0xc', referrer: '0xb'},
    {address: '0xd', referrer: '0xa'},
    {address: '0xe', referrer: null},
  ];
  const children = { '0xa': ['0xb', '0xd'], '0xb': ['0xc'] };
  const tx = [
    {address: '0xc', type: 'subscribe', amount: 100, time: START + 10},
    {address: '0xb', type: 'bind', amount: 0, time: START + 20},
    {address: '0xa', type: 'node', amount: 1000, time: START + 30},
    {address: '0xd', type: 'subscribe', amount: 40, time: START}, // inclusive start
    {address: '0xd', type: 'bind', time: CUT}, // inclusive cut
    {address: '0xe', type: 'subscribe', amount: 7, time: START + 1},
    // ignored: outside window, other types
    {address: '0xc', type: 'subscribe', amount: 999, time: START - 1},
    {address: '0xc', type: 'subscribe', amount: 999, time: CUT + 1},
    {address: '0xa', type: 'usdt_out', amount: 50, time: START + 40},
    {address: '0xa', type: 'tp_out', amount: 50, time: START + 40},
    {address: '0xa', type: 'foundation', amount: 50, time: START + 40},
  ];
  const m = todayUmbrellaByAddress(db({rows, children, tx}));
  assert.deepEqual(m['0xc'], {todayUmbrellaUsdt: 100, todayUmbrellaReg: 0});
  assert.deepEqual(m['0xb'], {todayUmbrellaUsdt: 100, todayUmbrellaReg: 1});
  assert.deepEqual(m['0xd'], {todayUmbrellaUsdt: 40, todayUmbrellaReg: 1});
  assert.deepEqual(m['0xa'], {todayUmbrellaUsdt: 1140, todayUmbrellaReg: 2});
  assert.deepEqual(m['0xe'], {todayUmbrellaUsdt: 7, todayUmbrellaReg: 0});
  // existing totals on the db object are not part of this map and stay untouched
  const d = db({rows, children, tx});
  todayUmbrellaByAddress(d);
  assert.equal(d.summary.totalUsdt, 99999);
  assert.equal(d.summary.addresses, 5);
});

test('buildTodayUmbrellaJson writes the bot/today.json shape without altering summary totals', () => {
  const rows = [{address: '0xa', referrer: null}];
  const d = db({
    rows,
    children: {},
    tx: [{address: '0xa', type: 'subscribe', amount: 10, time: START + 1}],
  });
  const j = buildTodayUmbrellaJson(d);
  assert.equal(j.timezone, 'UTC+8');
  assert.equal(j.dataCutTime, CUT);
  assert.equal(j.todayBeijing.start, START);
  assert.equal(j.todayBeijing.date, '2026-12-02');
  assert.deepEqual(j.addresses['0xa'], {todayUmbrellaUsdt: 10, todayUmbrellaReg: 0});
  assert.equal(d.summary.totalUsdt, 99999);
});
