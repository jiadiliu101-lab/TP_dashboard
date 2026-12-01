// Daily settlement (结算) calculation. Pure JS, shared by functions/api/settle.js and tests.
// Inputs are the frozen 全部数据 snapshots (/snapshots/<date>.json, Beijing 00:00 cut).
// Settlement volume is 绑定合约入金 only (type=node, 每笔 1000U): personalNodeUsdt + teamNodeUsdt.
// 10/50/100 认购 (personalSubUsdt/teamSubUsdt) and other flows are excluded. Other dashboard views are unchanged.
// 独立业绩 = 本人 1000U 购买 + 未另作备注的伞下 1000U 购买 − 其下最近一层已生效备注地址的（本人+伞下）1000U。
// 每日独立业绩 = 独立累计(当日切日) − 独立累计(前一日切日), both computed with the SAME active set,
// so a newly activated address takes only its own new volume from its start date and its upline
// stops including it from that same day (no back-pay; earlier days stay with the upline).

export const SETTLE_FIRST_DAY = '2026-11-27';
export const SETTLE_FIRST_PERIOD_END = '2026-11-30';
// First settlement period is SETTLE_FIRST_DAY 00:00:00 through SETTLE_FIRST_PERIOD_END 23:59:59 Beijing time (UTC+8), combined in the UI and in totals.
// Each later frozen day is added daily. Computation uses 全部数据 snapshots (old + new contracts), 1000U node deposits only.
// Original nodes from the TP每日结算表 sheet, in sheet order. They settle from the first day.
export const SEED_ORDER = [
  '0xdcb6c3a85751c2ae9b591beda577d0340d077652', '0xd0a4fc08bc84b8e129b1a443ca87efab78177681',
  '0x67da98ba1cf366375a2613a656c89c6d466fc1d9', '0xd41e7821a464477e8ba504a6030e3ca06e6c3691',
  '0x3071ac24b762c922caab70334e047f31adc6f2e8', '0x8900edf64e3b7aa561c193094ce708660fe4d7e9',
  '0x1e4240c57aa8da2453e5bbe314b22c6798c2471d', '0x0c377d45f27bc6a9ee8b6a3f0910b8663492efe7',
  '0xe00f27afee0b4a50db4ddb7487daaf725511d83f', '0xd6eb73ea5441b7a165f8f7c6738ae78511d9571c',
  '0xfb1a702b091e6f6e32ce0ce11e27e259f513c9c6', '0xd5a4decf588e834387e2df1b426cc84da9752e13',
  '0x1f7fdff4bc7e0c18d7c7cb48aa190d1184cb98a1',
];
export const SETTLE_REGIONS = {tp: 'TP团队', moore: 'Moore团队', company: '公司账号', other: '名单外'};
export const PAYING_REGIONS = ['tp', 'moore'];
export const DEFAULT_RATES = {tp: 20, moore: 20, company: 0, other: 0};

export const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
export const bjDate = (ts) => new Date((Number(ts) + 8 * 3600) * 1000).toISOString().slice(0, 10);
export const bjToday = (nowMs = Date.now()) => new Date(nowMs + 8 * 3600e3).toISOString().slice(0, 10);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Settlement start date of a noted address: explicit override > seed (first day) > Beijing date of first note. */
export function startDateOf(addr, note, starts = {}) {
  if (starts[addr] && isDate(starts[addr])) return starts[addr];
  if (SEED_ORDER.includes(addr)) return SETTLE_FIRST_DAY;
  if (note && note.createdAt) return bjDate(note.createdAt);
  return SETTLE_FIRST_DAY;
}

/** Compact a snapshot JSON into {st: Map addr->本人+伞下 1000U入金, ref, kids}. */
export function nodeSelfTeam(r) {
  return (Number(r && r.personalNodeUsdt) || 0) + (Number(r && r.teamNodeUsdt) || 0);
}
export function compactSnapshot(j) {
  const st = new Map(), ref = new Map(), kids = {};
  for (const r of (j && j.rows) || []) {
    const a = String(r.address || '').toLowerCase(); if (!a) continue;
    st.set(a, nodeSelfTeam(r));
    const p = String(r.referrer || '').toLowerCase();
    if (p) { ref.set(a, p); (kids[p] ??= []).push(a); }
  }
  return {date: j && j.date, frozenAt: j && j.frozenAt, lastBlock: j && j.lastBlock, st, ref, kids};
}
export function regionList(reg) {
  const listed = new Map();
  for (const r of (reg && reg.rows) || []) listed.set(String(r.addressLc || r.address || '').toLowerCase(), r.segmentId || 'other');
  return listed;
}
export function regionOf(addr, snap, listed) {
  let x = addr, g = 0;
  while (x && g++ < 20000) { const s = listed.get(x); if (s) return SETTLE_REGIONS[s] ? s : 'other'; x = snap.ref.get(x); }
  return 'other';
}
export function maximalNoted(addr, set, kids) {
  const out = [];
  const walk = (a) => { for (const c of kids[a] || []) { if (set.has(c)) out.push(c); else walk(c); } };
  walk(addr);
  return out;
}
function indepMap(snap, set) {
  const out = new Map(); if (!snap) return out;
  const st = (a) => snap.st.get(a) || 0;
  for (const a of set) out.set(a, st(a) - maximalNoted(a, set, snap.kids).reduce((s, c) => s + st(c), 0));
  return out;
}

/**
 * Compute one locked day.
 * notes: {addr: {note, createdAt}}; starts: {addr: 'YYYY-MM-DD'}; rates: {tp, moore, company, other} percents.
 * cur/prev: compactSnapshot() of date and date−1 (prev null = nothing before, counts as 0).
 */
export function computeDay({date, cur, prev, listed, notes, starts = {}, rates = DEFAULT_RATES}) {
  const active = [];
  for (const [a0, v] of Object.entries(notes || {})) {
    const a = a0.toLowerCase();
    const item = v && typeof v === 'object' ? v : {note: String(v || '')};
    if (!String(item.note || '').trim()) continue;
    const start = startDateOf(a, item, starts);
    if (start <= date) active.push({address: a, note: String(item.note).trim(), start, createdAt: item.createdAt || null});
  }
  const set = new Set(active.map((x) => x.address));
  const ic = indepMap(cur, set), ip = indepMap(prev, set);
  const rate = (k) => Number.isFinite(Number(rates[k])) ? Number(rates[k]) : (DEFAULT_RATES[k] ?? 0);
  const rows = active.map((x) => {
    const region = regionOf(x.address, cur, listed);
    const indepCum = r2(ic.get(x.address) || 0), indepPrev = r2(prev ? (ip.get(x.address) || 0) : 0);
    const indep = r2(indepCum - indepPrev);
    const rt = rate(region);
    return {address: x.address, note: x.note, region, start: x.start, isNew: !SEED_ORDER.includes(x.address) || x.start !== SETTLE_FIRST_DAY,
      found: cur.st.has(x.address), selfTeam: r2(cur.st.get(x.address) || 0), indepCum, indepPrev, indep, rate: rt, pay: r2(indep * rt / 100)};
  });
  const totals = {};
  for (const k of Object.keys(SETTLE_REGIONS)) {
    const rs = rows.filter((r) => r.region === k);
    totals[k] = {n: rs.length, indep: r2(rs.reduce((s, r) => s + r.indep, 0)), pay: r2(rs.reduce((s, r) => s + r.pay, 0))};
  }
  totals.paying = {indep: r2(PAYING_REGIONS.reduce((s, k) => s + totals[k].indep, 0)), pay: r2(PAYING_REGIONS.reduce((s, k) => s + totals[k].pay, 0))};
  return {version: 1, date, prevDate: prev ? prev.date : null, frozenAt: cur.frozenAt || null, lastBlock: cur.lastBlock || null, rates: {...rates}, rows, totals};
}
