// Daily settlement (结算) API. Records live only in KV (not in static files or snapshot JSON). Reads/edits need the dashboard session or a bot token (lib/notes-auth.mjs); tick stays open.
//   POST {op:'tick'}                        -> locks any frozen-but-unlocked days (called by the refresh workflow)
//   GET  ?from=YYYY-MM-DD&to=YYYY-MM-DD     -> locked days + payouts + starts
//   POST {op:'pay', date, address, status, tx}   发放状态 待发/已发 (+ tx hash)
//   POST {op:'relock', date, confirm:'relock:<date>'}  重新锁定某一天（旧记录先备份到 settle:bak:*）
//   POST {op:'start', address, date}             settlement start date of a noted address (affects unlocked days only)
// KV (binding NOTES, prefix settle:):
//   settle:day:<date>      locked record, written once, never overwritten
//   settle:days            list of locked dates
//   settle:starts          {addr: date}
//   settle:pay:<date>      {addr: {status, tx, at}}
import {computeDay, compactSnapshot, regionList, isDate, addDays, bjToday, startDateOf, SETTLE_FIRST_DAY, SEED_ORDER, DEFAULT_RATES} from '../../lib/settle-calc.mjs';
import {cfgGet} from '../../lib/kv-store.mjs';
import {authorized, deny, writeGate, pipelineRead} from '../../lib/notes-auth.mjs';
import {relockDay} from '../../lib/settle-relock.mjs';

const H = {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex'};
const json = (d, s = 200) => new Response(JSON.stringify(d), {status: s, headers: H});
const GEN_PER_REQUEST = 2;

async function asset(env, path) {
  const r = await env.ASSETS.fetch(new Request('https://assets.local' + path));
  if (!r.ok) return null;
  try { return await r.json(); } catch { return null; }
}
async function frozenDays(env) {
  const j = await asset(env, '/snapshots/index.json');
  return ((j && j.days) || []).map((d) => d.date).filter(isDate).sort();
}
async function loadSnap(env, date, cache) {
  if (cache.has(date)) return cache.get(date);
  let j = await asset(env, `/snapshots/${date}.core.json`);
  if (!j || !Array.isArray(j.rows)) j = await asset(env, `/snapshots/${date}.json`);
  const v = j && Array.isArray(j.rows) ? compactSnapshot(j) : null;
  cache.set(date, v);
  return v;
}
async function settleRates(env) {
  try { const c = await cfgGet(env, 'site'); return {...DEFAULT_RATES, ...((c.config && c.config.settlement && c.config.settlement.rates) || {})}; }
  catch { return {...DEFAULT_RATES}; }
}
async function lockedDays(env) { return (await env.NOTES.get('settle:days', {type: 'json'})) || []; }

/** Lock up to `limit` frozen days that have no record yet, oldest first. Never overwrites a record. */
async function generate(env, limit = GEN_PER_REQUEST, onlyDates = null) {
  const frozen = await frozenDays(env);
  const locked = new Set(await lockedDays(env));
  const todo = frozen.filter((d) => d >= SETTLE_FIRST_DAY && !locked.has(d) && (!onlyDates || onlyDates.has(d)));
  const done = [];
  if (!todo.length) return {done, remaining: 0};
  const [notesAll, starts, rates] = await Promise.all([env.NOTES.get('all', {type: 'json'}), env.NOTES.get('settle:starts', {type: 'json'}), settleRates(env)]);
  const cache = new Map();
  const frozenSet = new Set(frozen);
  for (const date of todo.slice(0, limit)) {
    if (await env.NOTES.get('settle:day:' + date)) { locked.add(date); continue; }
    const cur = await loadSnap(env, date, cache);
    if (!cur) continue;
    const pd = addDays(date, -1);
    const prev = frozenSet.has(pd) ? await loadSnap(env, pd, cache) : null;
    const reg = await asset(env, `/snapshots/${date}.regions.json`);
    const rec = computeDay({date, cur, prev, listed: regionList(reg), notes: notesAll || {}, starts: starts || {}, rates});
    rec.lockedAt = Math.floor(Date.now() / 1000);
    await env.NOTES.put('settle:day:' + date, JSON.stringify(rec));
    locked.add(date); done.push(date);
    cache.delete(addDays(date, -2));
  }
  await env.NOTES.put('settle:days', JSON.stringify([...locked].sort()));
  return {done, remaining: todo.length - done.length};
}

export async function onRequestGet({request, env}) {
  if (!(await authorized(request, env))) return deny();
  const u = new URL(request.url);
  const today = bjToday();
  let from = u.searchParams.get('from'), to = u.searchParams.get('to');
  if (!isDate(to)) to = today;
  if (!isDate(from)) from = addDays(to, -1);
  if (from > to) [from, to] = [to, from];
  if (from < SETTLE_FIRST_DAY) from = SETTLE_FIRST_DAY;
  const dates = []; for (let d = to; d >= from && dates.length < 62; d = addDays(d, -1)) dates.push(d);
  const gen = await generate(env, GEN_PER_REQUEST, new Set(dates));
  const days = {}, payouts = {};
  await Promise.all(dates.map(async (d) => {
    const [rec, pay] = await Promise.all([env.NOTES.get('settle:day:' + d, {type: 'json'}), env.NOTES.get('settle:pay:' + d, {type: 'json'})]);
    if (rec) days[d] = rec;
    payouts[d] = pay || {};
  }));
  const [notesAll, starts, frozen] = await Promise.all([env.NOTES.get('all', {type: 'json'}), env.NOTES.get('settle:starts', {type: 'json'}), frozenDays(env)]);
  const current = {};
  for (const [a, v] of Object.entries(notesAll || {})) {
    if (!v || !String(v.note || '').trim()) continue;
    current[a] = {note: v.note, createdAt: v.createdAt || null, start: startDateOf(a, v, starts || {}), seed: SEED_ORDER.includes(a)};
  }
  // 今日预结算（未定格）：用实时 rows + 昨日定格，按同一 computeDay 口径算今天，
  // 新加备注地址立刻进累计（只算其生效日起的新量，不追溯）。不写 KV，00:00 定格后以锁定记录为准。
  let preview = null;
  try {
    const lockedSet = new Set(await lockedDays(env));
    if (!lockedSet.has(today)) {
      const [liveRows, liveReg] = await Promise.all([asset(env, '/all/rows.json'), asset(env, '/all/regions.json')]);
      const rowsArr = Array.isArray(liveRows) ? liveRows : (liveRows && liveRows.rows);
      if (Array.isArray(rowsArr) && rowsArr.length) {
        const cache = new Map();
        const prev = await loadSnap(env, addDays(today, -1), cache);
        const rates = await settleRates(env);
        preview = computeDay({date: today, cur: compactSnapshot({rows: rowsArr}), prev, listed: regionList(liveReg), notes: notesAll || {}, starts: starts || {}, rates});
        preview.preview = true;
      }
    }
  } catch { preview = null; }
  return json({today, from, to, dates, frozen: frozen.filter((d) => d >= from && d <= to), days, payouts, current, preview, seedOrder: SEED_ORDER, pending: gen.remaining > 0});
}

export async function onRequestPost({request, env}) {
  let b; try { b = await request.json(); } catch { return json({error: '无效 JSON'}, 400); }
  if (b.op === 'tick') {
    if (!pipelineRead(request, env)) return deny();
    return json(await generate(env, GEN_PER_REQUEST));
  }
  // 写操作（pay 发钱标记 / relock 重锁 / start 改起始日）只认编辑令牌；只读令牌 403，会话 cookie 也不能写。
  { const g = writeGate(request, env); if (g) return g; }
  if (b.op === 'relock') {
    if (!isDate(b.date) || b.date < SETTLE_FIRST_DAY) return json({error: '日期无效'}, 400);
    if (b.confirm !== 'relock:' + b.date) return json({error: '缺少确认：confirm 要写 relock:' + b.date}, 400);
    if (!(await frozenDays(env)).includes(b.date)) return json({error: '这一天还没定格'}, 400);
    try { return json({ok: true, date: b.date, ...(await relockDay(env.NOTES, b.date, (d) => generate(env, 1, new Set([d]))))}); }
    catch (e) { return json({error: String(e.message || e)}, 500); }
  }
  const addr = String(b.address || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(addr)) return json({error: '地址无效'}, 400);
  if (b.op === 'pay') {
    if (!isDate(b.date)) return json({error: '日期无效'}, 400);
    const status = b.status === '已发' ? '已发' : '待发';
    const tx = String(b.tx || '').trim();
    if (tx && !/^0x[0-9a-fA-F]{64}$/.test(tx)) return json({error: '交易哈希格式不对（0x + 64 位）'}, 400);
    const k = 'settle:pay:' + b.date;
    const all = (await env.NOTES.get(k, {type: 'json'})) || {};
    if (status === '待发' && !tx) delete all[addr]; else all[addr] = {status, tx: tx || null, at: Math.floor(Date.now() / 1000)};
    await env.NOTES.put(k, JSON.stringify(all));
    return json({ok: true, date: b.date, address: addr, item: all[addr] || null});
  }
  if (b.op === 'start') {
    const starts = (await env.NOTES.get('settle:starts', {type: 'json'})) || {};
    if (b.date === null || b.date === '') delete starts[addr];
    else if (!isDate(b.date) || b.date < SETTLE_FIRST_DAY) return json({error: '日期无效'}, 400);
    else starts[addr] = b.date;
    await env.NOTES.put('settle:starts', JSON.stringify(starts));
    const locked = await lockedDays(env);
    return json({ok: true, address: addr, start: starts[addr] || null, note: '只影响尚未锁定的日期；已锁定日期（最晚 ' + (locked[locked.length - 1] || '—') + '）不会改变'});
  }
  return json({error: '未知操作'}, 400);
}
