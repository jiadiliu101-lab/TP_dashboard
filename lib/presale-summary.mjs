// 预售理财独立汇总（体系资金图 + 每日结算截图附页共用）。
// 累计口径（主人 2026-12-25 确认）：按理财网体面板口径算独立业绩，不按链上上级链归订单。
// 理财网体顺序已重新排列（#102..#112 -> #115 -> #113 -> #114 -> #116..#199
// -> #2..#101 -> #200..#222），与链上 regions.json 顺序不同；每个一级地址的
// 理财独立业绩 = byAddress.lineUsd（个人+伞下）减理财网体下一节点的 lineUsd，
// 再按该地址所属体系/大区汇总。旧口径沿链上 referrer 归订单会把重排部分的
// 理财错记到公司/未归属（2026-12-25 实测差 850，公司账号实际无理财）。
// 公司账号、未归属单列；每个体系都列出，为 0 也明说 0，不省略。
// 独立业绩之和超过接口总额直接抛错（byAddress 不完整/口径不一致），调用方不发送；
// 不足部分记未归属并在图上明示，绝不并进公司账号冒充公司理财。
// 结算日金额按日初基线差分（当前累计 - 结算日 00:00 基线），与累计同一理财网体口径；
// 基线缺失时 dayAmt 置 null（调用方明说暂未取到），绝不退回订单地址链上归属编数
// （2027-01-02 实测：1949 当日 3,200 被链上归属记到雄鹰）。笔数仍按订单 date 统计总数，
// 体系/大区当日笔数无理财网体口径，置 null。
// 数据来源：/api/presale（items/summary/byAddress）+ all/regions.json + all/rows.json。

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

// 理财网体下一节点 overrides（与面板 public/index.html、客服机器人 presale-client 同一份）。
// 链上 regions.json 不变，只改理财独立业绩的减法顺序。
export const FINANCE_SPINE_NEXT_OVERRIDES = {
  '0x1e4240c57aa8da2453e5bbe314b22c6798c2471d': '0xd6eb73ea5441b7a165f8f7c6738ae78511d9571c', // #112 -> #115
  '0xd6eb73ea5441b7a165f8f7c6738ae78511d9571c': '0x0c377d45f27bc6a9ee8b6a3f0910b8663492efe7', // #115 -> #113
  '0xe00f27afee0b4a50db4ddb7487daaf725511d83f': '0xfb1a702b091e6f6e32ce0ce11e27e259f513c9c6', // #114 -> #116
  '0x6f2cb2da15ab31f4bc2c63e98dda74814553f91b': '0xdcb6c3a85751c2ae9b591beda577d0340d077652', // #199 -> #2
  '0xac4528655611f062cd0f36fd2e456a776a9dcac2': '0x222779ee8eb3ec00ff8be3dbd0ba5d092a1e21ec', // #101 -> #200
};

const blank = () => ({amt: 0, n: 0, dayAmt: 0, dayN: 0});

/**
 * presale = /api/presale 返回；regionRows = regions.json 的 rows；allRows = rows.json 的 rows（或数组本身）。
 * day = 可选 'YYYY-MM-DD'，额外统计该日（按订单 date）入金，供结算附页标结算日金额。
 * 返回 {total, today, validOrders, todayOrders, dayTotal, dayOrders,
 *       teams: {tp: {amt,n,dayAmt,dayN,systems:[{name,amt,n,dayAmt,dayN}]}, moore: {...}},
 *       company: {amt,n,dayAmt,dayN}, unassigned: {amt,n,dayAmt,dayN}}
 */
export function summarizePresale({presale, regionRows, allRows, day = '', baseline = null} = {}) {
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
    teams[seg] = {...blank(), systems: PRESALE_SYSTEMS[seg].map((s) => ({name: s.name, ids: [...s.ids], ...blank()}))};
    PRESALE_SYSTEMS[seg].forEach((s, i) => s.ids.forEach((id) => sysById.set(id, teams[seg].systems[i])));
  }
  for (const r of regionRows || []) {
    if ((r.segmentId === 'tp' || r.segmentId === 'moore') && !sysById.has(r.id)) {
      const sys = {name: `新体系 id${r.id}（待确认）`, ids: [r.id], ...blank()};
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
    // 累计 amt 不在这里加（见下方理财网体独立业绩）；这里只记笔数与结算日。
    bucket.n++;
    if (isDay) bucket.dayN++;
    if ((seg === 'tp' || seg === 'moore') && sysById.has(l1.id)) {
      sysById.get(l1.id).n++;
    }
  }

  const total = Number(presale.summary?.totalAmountUsd) || 0;
  // 累计金额：理财网体独立业绩（面板口径）。byAddress 缺失时不能把理财当 0 或
  // 退回链上归属（那正是错记 850 的旧口径），直接抛错不发送。
  const byAddress = presale.byAddress && typeof presale.byAddress === 'object' ? presale.byAddress : null;
  if (total > 0 && (!byAddress || !Object.keys(byAddress).length)) {
    throw new Error('预售理财 byAddress 缺失，无法按理财网体口径归属，不发送');
  }
  const line = (addr) => {
    const e = byAddress?.[String(addr || '').toLowerCase()];
    return e ? Number(e.lineUsd ?? ((Number(e.personalUsd) || 0) + (Number(e.teamUsd) || 0))) || 0 : 0;
  };
  const rowById = new Map((regionRows || []).filter((r) => r && r.id != null).map((r) => [r.id, r]));
  const round4 = (v) => Math.round(v * 10000) / 10000;
  for (const r of regionRows || []) {
    if (!r || !r.address) continue;
    const addr = String(r.address).toLowerCase();
    let nextLine = 0;
    const ovNext = FINANCE_SPINE_NEXT_OVERRIDES[addr];
    if (ovNext) nextLine = line(ovNext);
    else if (r.nextUnder && r.nextId != null) {
      const nxt = rowById.get(r.nextId);
      if (nxt) nextLine = line(nxt.address);
    }
    const indep = Math.max(0, round4(line(addr) - nextLine));
    if (!indep) continue;
    if (r.segmentId === 'tp' || r.segmentId === 'moore') {
      teams[r.segmentId].amt = round4(teams[r.segmentId].amt + indep);
      const sys = sysById.get(r.id);
      if (sys) sys.amt = round4(sys.amt + indep);
    } else if (r.segmentId === 'company') {
      company.amt = round4(company.amt + indep);
    } else {
      unassigned.amt = round4(unassigned.amt + indep);
    }
  }
  const assigned = round4(teams.tp.amt + teams.moore.amt + company.amt + unassigned.amt);
  if (assigned - total > 0.01) {
    throw new Error(`预售理财独立业绩拆分 ${assigned.toFixed(2)} 超过总额 ${total.toFixed(2)}，byAddress 可能不完整，不发送`);
  }
  // 不足部分是名单外/未定位到的理财，单列未归属（图上明示），不并进公司账号。
  if (total - assigned > 0.01) unassigned.amt = round4(unassigned.amt + (total - assigned));
  // 体系之和必须等于大区合计（防名单漏 id 时大区对、体系少）。
  for (const seg of ['tp', 'moore']) {
    const sysSum = teams[seg].systems.reduce((s, x) => s + x.amt, 0);
    if (Math.abs(sysSum - teams[seg].amt) > 0.01) {
      throw new Error(`预售理财 ${seg} 体系之和 ${sysSum.toFixed(2)} 与大区合计 ${teams[seg].amt.toFixed(2)} 对不上`);
    }
  }

  // 结算日差分：baseline 须为结算日日初基线（presaleBaselineFromSummary 形状）。
  const base = day && baseline && baseline.date === day ? baseline : null;
  const diff = (cur, prev) => (prev == null || !Number.isFinite(Number(prev)) ? null : round4(cur - Number(prev)));
  if (day) {
    for (const seg of ['tp', 'moore']) {
      teams[seg].dayAmt = base ? diff(teams[seg].amt, base.teams?.[seg]) : null;
      teams[seg].dayN = null;
      for (const sys of teams[seg].systems) {
        sys.dayAmt = base ? diff(sys.amt, base.systems?.[sys.name]) : null;
        sys.dayN = null;
      }
    }
    company.dayAmt = base ? diff(company.amt, base.company) : null;
    company.dayN = null;
    unassigned.dayAmt = base ? diff(unassigned.amt, base.unassigned) : null;
    unassigned.dayN = null;
  }

  return {
    total,
    today: Number(presale.summary?.todayAmountUsd) || 0,
    validOrders: Number(presale.summary?.validOrders) || 0,
    todayOrders: Number(presale.summary?.todayOrders) || 0,
    dayTotal: items.filter((it) => day && String(it.date || '') === day).reduce((sum, it) => sum + (Number(it.amountUsd) || 0), 0),
    dayOrders: items.filter((it) => day && String(it.date || '') === day).length,
    teams, company, unassigned,
  };
}

/** 从 summarizePresale 结果提取日初基线（只含体系/大区合计，无地址）。 */
export function presaleBaselineFromSummary(summary, date) {
  const systems = {};
  for (const seg of ['tp', 'moore']) {
    for (const sys of summary.teams[seg].systems) systems[sys.name] = sys.amt;
  }
  return {
    date,
    total: summary.total,
    teams: {tp: summary.teams.tp.amt, moore: summary.teams.moore.amt},
    company: summary.company.amt,
    unassigned: summary.unassigned.amt,
    systems,
  };
}
