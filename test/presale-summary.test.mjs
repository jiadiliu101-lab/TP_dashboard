import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizePresale, presaleBaselineFromSummary} from '../lib/presale-summary.mjs';

const A = (n) => '0x' + String(n).padStart(40, '0');
// 一级体系：天总(id4,tp)、1949(id115,moore)、Moore1(id102,moore)、公司(id201,company)、新体系(id130,tp)
// nextId/nextUnder 是链上名单顺序；累计理财按理财网体独立业绩 = line - 下一节点 line。
const regionRows = [
  {id: 4, address: A(4), segmentId: 'tp', nextId: 130, nextUnder: true},
  {id: 115, address: A(115), segmentId: 'moore', nextId: 102, nextUnder: true},
  {id: 102, address: A(102), segmentId: 'moore', nextUnder: false},
  {id: 201, address: A(201), segmentId: 'company', nextUnder: false},
  {id: 130, address: A(130), segmentId: 'tp', nextUnder: false},
];
// 上级链（只用于笔数/结算日）：下级 9001 -> 9002 -> 天总；9003 -> 1949；9004 -> 9005 -> 9004（环）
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
  // lineUsd：天总 1200（下一节点 id130 为 0）=> 独立 1200；
  // 1949 line 400.50 - Moore1 line 50 => 独立 350.50；Moore1 独立 50；公司独立 100。
  // 独立之和 1700.50，总额 1850.50，差 150 记未归属，不并进公司。
  byAddress: {
    [A(4)]: {lineUsd: 1200},
    [A(115)]: {lineUsd: 400.50},
    [A(102)]: {lineUsd: 50},
    [A(201)]: {lineUsd: 100},
  },
  items: [
    {address: A(9001), amountUsd: '1000', date: '2026-12-24'},
    {address: A(4), amountUsd: '200', date: '2026-12-23'},
    {address: A(9003), amountUsd: '300.50', date: '2026-12-24'},
    {address: A(102), amountUsd: '50', date: '2026-12-24'},
    {address: A(201), amountUsd: '100', date: '2026-12-24'},
    {address: A(9004), amountUsd: '200', date: '2026-12-24'},
  ],
};

test('累计按理财网体独立业绩归体系，大区汇总 TP/Moore，公司与未归属单列', () => {
  const r = summarizePresale({presale, regionRows, allRows, day: '2026-12-24'});
  assert.equal(r.total, 1850.5);
  assert.equal(r.teams.tp.amt, 1200);
  assert.equal(r.teams.tp.n, 2);
  assert.equal(r.teams.moore.amt, 400.5);
  assert.equal(r.company.amt, 100);
  assert.equal(r.unassigned.amt, 150); // 总额 - 独立之和，单列未归属，不猜、不并公司
  const tian = r.teams.tp.systems.find((s) => s.name === '天总');
  assert.equal(tian.amt, 1200);
  const mooreAgg = r.teams.moore.systems.find((s) => s.name.startsWith('Moore'));
  assert.equal(mooreAgg.amt, 50);
  assert.equal(r.teams.moore.systems.find((s) => s.name === '1949').amt, 350.5);
});

test('理财网体重排口径：2026-12-25 面板 5 个地址合计 16500，公司为 0', () => {
  // 面板大区理财独立业绩（主人截图 2026-12-25 03:58）：山河 id111=200、1949 id115=7200、
  // 雄鹰 id114=500、蓝海 id116=5500、杨总 id2=3100，合计 16500。
  // 理财网体顺序 #111->#112->#115->#113->#114->#116、#2->#3，据此反推 lineUsd：
  // id116 line=5500；id114 line=500+5500=6000；id113 line=6000；id115 line=7200+6000=13200；
  // id112 line=13200；id111 line=200+13200=13400；id2 line=3100。
  const rows = [
    {id: 111, address: '0x8900Edf64e3B7aA561c193094Ce708660fE4d7e9', segmentId: 'moore', nextId: 112, nextUnder: true},
    {id: 112, address: '0x1E4240c57AA8Da2453e5bbe314B22c6798C2471d', segmentId: 'moore', nextId: 113, nextUnder: true},
    {id: 113, address: '0x0c377D45F27bC6a9ee8B6a3f0910b8663492EfE7', segmentId: 'moore', nextId: 114, nextUnder: true},
    {id: 114, address: '0xe00f27aFeE0B4A50dB4ddb7487dAaf725511d83F', segmentId: 'moore', nextId: 115, nextUnder: true},
    {id: 115, address: '0xD6eB73Ea5441B7a165f8F7c6738aE78511d9571C', segmentId: 'moore', nextId: 116, nextUnder: true},
    {id: 116, address: '0xFB1a702b091E6f6E32cE0CE11e27E259f513c9c6', segmentId: 'moore', nextId: 117, nextUnder: true},
    {id: 2, address: '0xDcb6C3A85751c2Ae9b591beda577D0340d077652', segmentId: 'tp', nextId: 3, nextUnder: true},
    {id: 200, address: '0x222779EE8Eb3EC00ff8bE3DBD0bA5d092a1E21eC', segmentId: 'company', nextId: 201, nextUnder: true},
  ];
  const line = (addr, v) => [addr.toLowerCase(), {lineUsd: v}];
  const r = summarizePresale({
    presale: {
      ok: true,
      summary: {totalAmountUsd: '16500', todayAmountUsd: '100', validOrders: 1},
      items: [],
      byAddress: Object.fromEntries([
        line(rows[0].address, 13400), line(rows[1].address, 13200), line(rows[2].address, 6000),
        line(rows[3].address, 6000), line(rows[4].address, 13200), line(rows[5].address, 5500),
        line(rows[6].address, 3100),
      ]),
    },
    regionRows: rows, allRows: [],
  });
  assert.equal(r.teams.moore.amt, 13400); // 200+7200+500+5500
  assert.equal(r.teams.tp.amt, 3100);
  assert.equal(r.company.amt, 0);
  assert.equal(r.unassigned.amt, 0);
  assert.equal(r.teams.moore.systems.find((s) => s.name === '1949').amt, 7200);
  assert.equal(r.teams.moore.systems.find((s) => s.name === '雄鹰').amt, 500);
  assert.equal(r.teams.moore.systems.find((s) => s.name.startsWith('蓝海')).amt, 5500);
  assert.equal(r.teams.moore.systems.find((s) => s.name === '山河股东号').amt, 200);
  assert.equal(r.teams.moore.systems.find((s) => s.name === '正心').amt, 0);
  assert.equal(r.teams.moore.systems.find((s) => s.name === '薛总股东号').amt, 0);
  assert.equal(r.teams.tp.systems.find((s) => s.name.startsWith('杨总')).amt, 3100);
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

test('结算日金额按日初基线差分（理财网体口径），不按订单链上归属', () => {
  // 基线：天总 200、1949 50.50、Moore 合计 100、TP 合计 200、公司 0、未归属 0。
  // 当前累计天总 1200、1949 350.50 => 结算日天总 1000、1949 300（订单链上归属
  // 会把 9003 的 300.50 记 1949、9001 的 1000 记天总，差分口径以累计变化为准）。
  const baseline = {
    date: '2026-12-24', total: 300,
    teams: {tp: 200, moore: 100}, company: 0, unassigned: 0,
    systems: {'天总': 200, '1949': 50.5},
  };
  const r = summarizePresale({presale, regionRows, allRows, day: '2026-12-24', baseline});
  assert.equal(r.dayTotal, 1650.5); // 当日订单总额仍按 date 统计
  assert.equal(r.dayOrders, 5);
  assert.equal(r.teams.tp.dayAmt, 1000);
  assert.equal(r.teams.moore.dayAmt, 300.5);
  assert.equal(r.teams.tp.systems.find((s) => s.name === '天总').dayAmt, 1000);
  assert.equal(r.teams.moore.systems.find((s) => s.name === '1949').dayAmt, 300);
  assert.equal(r.teams.tp.dayN, null); // 体系当日笔数无理财网体口径
});

test('结算日基线缺失时 dayAmt 为 null，不退回链上归属编数', () => {
  const r = summarizePresale({presale, regionRows, allRows, day: '2026-12-24'});
  assert.equal(r.teams.tp.dayAmt, null);
  assert.equal(r.teams.moore.systems.find((s) => s.name === '1949').dayAmt, null);
  assert.equal(r.dayTotal, 1650.5);
  const wrongDay = summarizePresale({
    presale, regionRows, allRows, day: '2026-12-24',
    baseline: {date: '2026-12-23', teams: {tp: 0, moore: 0}, systems: {}},
  });
  assert.equal(wrongDay.teams.tp.dayAmt, null);
});

test('presaleBaselineFromSummary 只含体系/大区合计', () => {
  const r = summarizePresale({presale, regionRows, allRows});
  const b = presaleBaselineFromSummary(r, '2026-12-24');
  assert.equal(b.date, '2026-12-24');
  assert.equal(b.teams.tp, 1200);
  assert.equal(b.systems['1949'], 350.5);
  assert.equal(b.company, 100);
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

test('独立业绩超过总额或 byAddress 缺失抛错，不发送', () => {
  const bad = {...presale, summary: {...presale.summary, totalAmountUsd: '1000'}};
  assert.throws(() => summarizePresale({presale: bad, regionRows, allRows}), /超过总额/);
  const noBy = {...presale, byAddress: {}};
  assert.throws(() => summarizePresale({presale: noBy, regionRows, allRows}), /byAddress 缺失/);
  assert.throws(() => summarizePresale({presale: {ok: false}, regionRows, allRows}), /不可用/);
});
