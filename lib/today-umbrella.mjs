// Today's new deposits/regs for an address plus its whole umbrella.
// Same basis as the 重点地址 page 今日新增 / 今日注册 and regions.mjs attachRegions period:
// txs in [todayBeijing.start, dataCutTime], subscribe|node -> USDT, bind -> regs,
// rolled up over db.children (self + descendants). Does not change existing totals.

const num = (n, d = 6) => +(Number(n) || 0).toFixed(d);

function childrenFromRows(rows) {
  const children = {};
  for (const r of rows) {
    if (r.referrer) (children[r.referrer] ??= []).push(r.address);
  }
  return children;
}

// Kept in lockstep with periodMapFromTx / rollupPeriod in regions.mjs.
function periodMapFromTx(tx) {
  const m = {};
  const g = a => m[a] ??= {personalUsdt: 0, personalWithdraw: 0, tpReceived: 0, binds: 0};
  for (const t of tx || []) {
    if (t.type === 'subscribe' || t.type === 'node') g(t.address).personalUsdt += t.amount || 0;
    else if (t.type === 'usdt_out') g(t.address).personalWithdraw += t.amount || 0;
    else if (t.type === 'tp_out') g(t.address).tpReceived += t.amount || 0;
    else if (t.type === 'bind') g(t.address).binds += 1;
  }
  return m;
}

function rollupPeriod(addr, children, pmap, memo) {
  if (memo[addr]) return memo[addr];
  const p = pmap[addr] || {personalUsdt: 0, personalWithdraw: 0, tpReceived: 0, binds: 0, pendingUsdt: 0, pendingTp: 0};
  const s = {personalUsdt: p.personalUsdt, personalWithdraw: p.personalWithdraw, tpReceived: p.tpReceived, binds: p.binds,
    teamUsdt: 0, teamWithdraw: 0, teamTp: 0, teamRegs: 0,
    pendingUsdt: p.pendingUsdt || 0, pendingTp: p.pendingTp || 0, teamPendingUsdt: 0, teamPendingTp: 0};
  for (const ch of children[addr] || []) {
    const t = rollupPeriod(ch, children, pmap, memo);
    s.teamUsdt += t.personalUsdt + t.teamUsdt;
    s.teamWithdraw += t.personalWithdraw + t.teamWithdraw;
    s.teamTp += t.tpReceived + t.teamTp;
    s.teamRegs += t.binds + t.teamRegs;
    s.teamPendingUsdt += (t.pendingUsdt || 0) + (t.teamPendingUsdt || 0);
    s.teamPendingTp += (t.pendingTp || 0) + (t.teamPendingTp || 0);
  }
  return memo[addr] = s;
}

export function todayUmbrellaByAddress(db) {
  const todayStart = db.todayBeijing?.start;
  const cut = db.summary?.dataCutTime;
  const todayTx = todayStart != null
    ? (db.tx || []).filter(t => t.time >= todayStart && t.time <= (cut ?? Infinity))
    : (db.tx || []);
  const pmap = periodMapFromTx(todayTx);
  const children = (db.children && Object.keys(db.children).length)
    ? db.children
    : childrenFromRows(db.rows || []);
  const memo = {};
  const addresses = {};
  for (const r of db.rows || []) {
    const p = rollupPeriod(r.address, children, pmap, memo);
    addresses[r.address] = {
      todayUmbrellaUsdt: num((p.personalUsdt || 0) + (p.teamUsdt || 0)),
      todayUmbrellaReg: (p.binds || 0) + (p.teamRegs || 0),
    };
  }
  return addresses;
}

export function buildTodayUmbrellaJson(db) {
  const tb = db.todayBeijing || null;
  return {
    generatedAt: db.generatedAt ?? null,
    dataCutTime: db.summary?.dataCutTime ?? null,
    timezone: 'UTC+8',
    todayBeijing: tb ? {
      date: tb.date, start: tb.start, end: tb.end,
      asOf: tb.asOf, asOfBlock: tb.asOfBlock, label: tb.label,
    } : null,
    addresses: todayUmbrellaByAddress(db),
  };
}
