import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizePresale} from '../lib/presale-summary.mjs';

const A = (n) => '0x' + String(n).padStart(40, '0');
// 一级体系：天总(id4,tp)、1949(id115,moore)、Moore1(id102,moore)、公司(id201,company)、新体系(id130,tp)
const regionRows = [
  {id: 4, address: A(4), segmentId: 'tp'},
  {id: 115, address: A(115), segmentId: 'moore'},
  {id: 102, address: A(102), segmentId: 'moore'},
  {id: 201, address: A(201), segmentId: 'company'},
  {id: 130, address: A(130), segmentId: 'tp'},
];
// 上级链：下级 9001 -> 9002 -> 天总；9003 -> 1949；9004 -> 9005 -> 9004（环）
const allRows = [
  {address: A(9001), referrer: A(9002)},
  {address: A(9002), referrer: A(4)},
  {address: A(9003), referrer: A(115)},
  {address: A(9004), referrer: A(9005)},
  {address: A(9005), referrer: A(9004)},
];
const presale = {
  ok: true,
  summary: {totalAmountUsd: '1850.50', todayAmountUsd: '300', validOrders: 6, todayOrders: 1},
  items: [
    {address: A(9001), amountUsd: '1000', date: '2026-12-24'},
    {address: A(4), amountUsd: '200', date: '2026-12-23'},
    {address: A(9003), amountUsd: '300.50', date: '2026-12-24'},
    {address: A(102), amountUsd: '50', date: '2026-12-24'},
    {address: A(201), amountUsd: '100', date: '2026-12-24'},
    {address: A(9004), amountUsd: '200', date: '2026-12-24'},
  ],
};

test('按上级链归体系，大区汇总 TP/Moore，公司与未归属单列', () => {
  const r = summarizePresale({presale, regionRows, allRows, day: '2026-12-24'});
  assert.equal(r.total, 1850.5);
  assert.equal(r.teams.tp.amt, 1200);
  assert.equal(r.teams.tp.n, 2);
  assert.equal(r.teams.moore.amt, 350.5);
  assert.equal(r.company.amt, 100);
  assert.equal(r.unassigned.amt, 200); // 环链找不到一级，不猜
  const tian = r.teams.tp.systems.find((s) => s.name === '天总');
  assert.equal(tian.amt, 1200);
  const mooreAgg = r.teams.moore.systems.find((s) => s.name.startsWith('Moore'));
  assert.equal(mooreAgg.amt, 50);
});

test('每个体系都列出，为 0 明说 0；新体系动态补列', () => {
  const r = summarizePresale({presale, regionRows, allRows});
  const yang = r.teams.tp.systems.find((s) => s.name.startsWith('杨总'));
  assert.deepEqual([yang.amt, yang.n], [0, 0]);
  const fresh = r.teams.tp.systems.find((s) => s.name.includes('id130'));
  assert.ok(fresh);
  assert.equal(fresh.amt, 0);
  // 无一级地址的开销体系也列 0
  assert.equal(r.teams.tp.systems.find((s) => s.name === '村长').amt, 0);
  assert.equal(r.teams.moore.systems.find((s) => s.name === '商学院').amt, 0);
});

test('结算日金额按订单 date 拆大区与体系', () => {
  const r = summarizePresale({presale, regionRows, allRows, day: '2026-12-24'});
  assert.equal(r.dayTotal, 1650.5);
  assert.equal(r.dayOrders, 5);
  assert.equal(r.teams.tp.dayAmt, 1000);
  assert.equal(r.teams.moore.dayAmt, 350.5);
  assert.equal(r.teams.tp.systems.find((s) => s.name === '天总').dayAmt, 1000);
});

test('全为 0 时大区与体系都是 0，不省略', () => {
  const r = summarizePresale({
    presale: {ok: true, summary: {totalAmountUsd: '0', todayAmountUsd: '0', validOrders: 0}, items: []},
    regionRows, allRows,
  });
  assert.equal(r.total, 0);
  assert.equal(r.teams.tp.amt, 0);
  assert.equal(r.teams.moore.amt, 0);
  assert.ok(r.teams.tp.systems.length >= 6 && r.teams.moore.systems.length >= 15);
  assert.ok(r.teams.moore.systems.every((s) => s.amt === 0));
});

test('拆分与总额对不上抛错，不发送', () => {
  const bad = {...presale, summary: {...presale.summary, totalAmountUsd: '9999'}};
  assert.throws(() => summarizePresale({presale: bad, regionRows, allRows}), /对不上/);
  assert.throws(() => summarizePresale({presale: {ok: false}, regionRows, allRows}), /不可用/);
});
