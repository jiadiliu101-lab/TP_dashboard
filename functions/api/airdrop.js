// 独立空投模块：「确认已完成」记录（和备注 / 结算互不相干，只用 KV 键 airdrop:confirmed）。
// GET  需要看板会话（同 /api/notes）。
// POST 需要 X-Edit-Token（同备注修改密码）；body {date, action:'confirm'|'undo'}。
// 金额以仓库里 airdrop/days/<date>.json 为准（服务器自己去读），不信任浏览器传来的数字。
import {authorized, hasToken, deny} from '../../lib/notes-auth.mjs';
import {dispatchShots} from '../../lib/airdrop-dispatch.mjs';

const KEY = 'airdrop:confirmed';
const RAW = 'https://raw.githubusercontent.com/jiadiliu101-lab/TP_dashboard/main/airdrop/days/';
const H = {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex'};
const json = (d, s = 200) => new Response(JSON.stringify(d), {status: s, headers: H});

const milli = (s) => { const [i, f = ''] = String(s).trim().split('.'); return Number(i) * 1000 + Number((f + '000').slice(0, 3)); };
const fmt = (m) => `${Math.floor(m / 1000)}.${String(m % 1000).padStart(3, '0')}`;

/** days[date] = {at, count, total(milli), rows:{address: milli}} → 各地址累计（milli） */
function totals(store) {
  const t = {};
  for (const d of Object.values(store.days || {})) for (const [a, m] of Object.entries(d.rows || {})) t[a] = (t[a] || 0) + m;
  return t;
}
function view(store) {
  const t = totals(store), out = {};
  for (const [a, m] of Object.entries(t)) out[a] = fmt(m);
  const days = {};
  for (const [k, d] of Object.entries(store.days || {})) days[k] = {at: d.at, count: d.count, total: fmt(d.total)};
  return {days, totals: out};
}

export async function onRequestGet({request, env}) {
  if (!(await authorized(request, env))) return deny();
  return json(view((await env.NOTES.get(KEY, {type: 'json'})) || {days: {}}));
}

export async function onRequestPost({request, env}) {
  if (!hasToken(request, env)) return json({error: '密码错误'}, 401);
  let b; try { b = await request.json(); } catch { return json({error: '无效 JSON'}, 400); }
  const date = String(b.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({error: '日期无效'}, 400);
  const store = (await env.NOTES.get(KEY, {type: 'json'})) || {days: {}};
  if (b.action === 'undo') {
    delete store.days[date];
  } else if (b.action === 'confirm') {
    if (store.days[date]) return json({error: `${date} 已确认过，不会重复累计`}, 409);
    const r = await fetch(RAW + date + '.json', {cf: {cacheTtl: 0}});
    if (!r.ok) return json({error: `读不到 ${date} 的名单`}, 404);
    const doc = await r.json();
    const rows = {}; let total = 0;
    for (const x of doc.rows || []) {
      const a = String(x.address || '').toLowerCase(); if (!/^0x[0-9a-f]{40}$/.test(a)) continue;
      const m = milli(x.amount); rows[a] = (rows[a] || 0) + m; total += m;
    }
    store.days[date] = {at: Math.floor(Date.now() / 1000), count: Object.keys(rows).length, total, rows};
  } else return json({error: 'action 无效'}, 400);
  await env.NOTES.put(KEY, JSON.stringify(store));
  const out = view(store);
  if (b.action === 'confirm') out.shots = await dispatchShots(env, date);
  return json(out);
}
