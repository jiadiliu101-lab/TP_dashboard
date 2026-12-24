// 预售理财独立汇总（体系资金图 + 每日结算截图附页共用）。
// 口径（主人 2026-12-24 确认）：预售理财独立统计，不计入业绩总额/入金/沉淀/结算金额；
// 按订单地址的上级链归到一级体系，再汇总 TP团队 / Moore团队大区；公司账号、未归属单列；
// 每个体系都列出，为 0 也明说 0，不省略。拆分与接口总额对不上直接抛错，调用方不发送/报警。
// 数据来源：/api/presale（items/summary）+ all/regions.json（一级体系与大区）+ all/rows.json（上级链）。

// 一级体系名单与体系资金图一致（id = regions.json rows[].id）。
// 村长/商学院/海外系统只有开销、没有一级地址，预售理财恒为 0，仍列出明说。
export const PRESALE_SYSTEMS = {
  tp: [
    {name: '天总', ids: [4]},
    {name: '杨总（含胡姐、冯姐、中国）', ids: [2]},
    {name: '亮总（阿亮）', ids: [3]},
    {name: '老孙', ids: [5]},
    {name: '胡维', ids: [6]},
    {name: '村长', ids: []},
  ],
  moore: [
    {name: '1949', ids: [115]},
    {name: '正心', ids: [113]},
    {name: '雄鹰', ids: [114]},
    {name: '蓝海（含少帅开销）', ids: [116]},
    {name: '山河股东号', ids: [111]},
    {name: '薛总股东号', ids: [112]},
    {name: 'OWEN', ids: [117]},
    {name: 'ted哥', ids: [122]},
    {name: '二小姐', ids: [123]},
    {name: '崔总', ids: [118]},
    {name: '金姐', ids: [120]},
    {name: 'Moore（含 Moore1–8）', ids: [102, 103, 104, 105, 106, 107, 108, 109, 110]},
    {name: '老许', ids: [119]},
    {name: '可可', ids: [121]},
    {name: '商学院', ids: []},
    {name: '海外系统（Moore运营）', ids: []},
  ],
};

const blank = () => ({amt: 0, n: 0, dayAmt: 0, dayN: 0});

/**
 * presale = /api/presale 返回；regionRows = regions.json 的 rows；allRows = rows.json 的 rows（或数组本身）。
 * day = 可选 'YYYY-MM-DD'，额外统计该日（按订单 date）入金，供结算附页标结算日金额。
 * 返回 {total, today, validOrders, todayOrders, dayTotal, dayOrders,
 *       teams: {tp: {amt,n,dayAmt,dayN,systems:[{name,amt,n,dayAmt,dayN}]}, moore: {...}},
 *       company: {amt,n,dayAmt,dayN}, unassigned: {amt,n,dayAmt,dayN}}
 */
export function summarizePresale({presale, regionRows, allRows, day = ''} = {}) {
  if (!presale || !presale.ok) throw new Error('预售理财数据不可用');
  const items = Array.isArray(presale.items) ? presale.items : [];
  const l1ByAddr = new Map();
  for (const r of regionRows || []) {
    if (r && r.address) l1ByAddr.set(String(r.address).toLowerCase(), r);
  }
  const rowByAddr = new Map();
  for (const r of (Array.isArray(allRows) ? allRows : allRows?.rows) || []) {
    if (r && r.address) rowByAddr.set(String(r.address).toLowerCase(), r);
  }

  // 体系表：已知名单全列（含 0）；名单外新一级体系（tp/moore）动态补列，不漏、不并进别人。
  const teams = {};
  const sysById = new Map();
  for (const seg of ['tp', 'moore']) {
    teams[seg] = {...blank(), systems: PRESALE_SYSTEMS[seg].map((s) => ({name: s.name, ...blank()}))};
    PRESALE_SYSTEMS[seg].forEach((s, i) => s.ids.forEach((id) => sysById.set(id, teams[seg].systems[i])));
  }
  for (const r of regionRows || []) {
    if ((r.segmentId === 'tp' || r.segmentId === 'moore') && !sysById.has(r.id)) {
      const sys = {name: `新体系 id${r.id}（待确认）`, ...blank()};
      teams[r.segmentId].systems.push(sys);
      sysById.set(r.id, sys);
    }
  }
  const company = blank();
  const unassigned = blank();

  for (const it of items) {
    const amt = Number(it.amountUsd) || 0;
    const isDay = !!day && String(it.date || '') === day;
    // 沿上级链找一级体系；防环、限深，找不到归未归属，绝不猜。
    let a = String(it.address || '').toLowerCase();
    let l1 = null;
    const seen = new Set();
    for (let i = 0; i < 50 && a && !seen.has(a); i++) {
      seen.add(a);
      if (l1ByAddr.has(a)) { l1 = l1ByAddr.get(a); break; }
      const row = rowByAddr.get(a);
      a = row ? String(row.referrer || '').toLowerCase() : '';
    }
    const seg = l1?.segmentId;
    const bucket = seg === 'tp' || seg === 'moore' ? teams[seg]
      : seg === 'company' ? company : unassigned;
    bucket.amt += amt; bucket.n++;
    if (isDay) { bucket.dayAmt += amt; bucket.dayN++; }
    if ((seg === 'tp' || seg === 'moore') && sysById.has(l1.id)) {
      const sys = sysById.get(l1.id);
      sys.amt += amt; sys.n++;
      if (isDay) { sys.dayAmt += amt; sys.dayN++; }
    }
  }

  const total = Number(presale.summary?.totalAmountUsd) || 0;
  const split = teams.tp.amt + teams.moore.amt + company.amt + unassigned.amt;
  if (Math.abs(split - total) > 0.01) {
    throw new Error(`预售理财拆分 ${split.toFixed(2)} 与总额 ${total.toFixed(2)} 对不上`);
  }
  // 体系之和必须等于大区合计（防名单漏 id 时大区对、体系少）。
  for (const seg of ['tp', 'moore']) {
    const sysSum = teams[seg].systems.reduce((s, x) => s + x.amt, 0);
    if (Math.abs(sysSum - teams[seg].amt) > 0.01) {
      throw new Error(`预售理财 ${seg} 体系之和 ${sysSum.toFixed(2)} 与大区合计 ${teams[seg].amt.toFixed(2)} 对不上`);
    }
  }

  return {
    total,
    today: Number(presale.summary?.todayAmountUsd) || 0,
    validOrders: Number(presale.summary?.validOrders) || 0,
    todayOrders: Number(presale.summary?.todayOrders) || 0,
    dayTotal: teams.tp.dayAmt + teams.moore.dayAmt + company.dayAmt + unassigned.dayAmt,
    dayOrders: teams.tp.dayN + teams.moore.dayN + company.dayN + unassigned.dayN,
    teams, company, unassigned,
  };
}
