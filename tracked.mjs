import fs from 'fs';
import { sortAddressTree, referrerMapFromRows } from './lib/tree-sort.mjs';
// Tracked addresses = any address with a 备注.
// Full figures are personal+umbrella (不去重). Independent figures are exclusive
// among the noted set only: indep(A) = full(A) minus full() of each maximal
// noted descendant (a noted address under A with no other noted address on the
// path). This is not the region-list 独立业绩 (which cuts at the next listed id).
// Notes are loaded live from the Pages API.
const LC = a => (a || '').toLowerCase();
const num = (n, d = 6) => +(Number(n) || 0).toFixed(d);

export const NOTES_URL = 'https://tp-dashboard-aeg.pages.dev/api/notes';
// 备用看板（另一个 Cloudflare 账户，只读，备注每 30 分钟从主看板复制一次）。主看板接口被额度挡住时从这里读，数字和原来一样。
export const NOTES_FALLBACK_URL = 'https://tp-dashboard-383.pages.dev/api/notes';

export function noteCreatedAt(item) {
  if (!item || typeof item !== 'object') return null;
  const t = item.createdAt || item.updatedAt || null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// /api/notes is private: send the edit token (env TP_NOTES_TOKEN or data/notes_edit_token). Never logged.
function notesAuthHeaders() {
  let t = process.env.TP_NOTES_TOKEN || process.env.NOTES_EDIT_TOKEN || '';
  if (!t) { try { t = fs.readFileSync(new URL('./data/notes_edit_token', import.meta.url), 'utf8').trim(); } catch {} }
  if (!t) { try { t = fs.readFileSync('/workspace/tp-dashboard/data/notes_edit_token', 'utf8').trim(); } catch {} }
  if (t) return {'X-Edit-Token': t};
  const pipe = process.env.RPC_PIPELINE_TOKEN || '';
  return pipe ? {'X-Pipeline-Token': pipe} : {};
}

export async function loadNotes(opts = {}) {
  const first = await loadNotesFrom(opts);
  if (!first.error || opts.url || opts.noFallback) return first;
  const second = await loadNotesFrom({...opts, url: NOTES_FALLBACK_URL});
  if (second.error) return first;
  console.log(`notes: 主看板读取失败（${first.error}），改用备用看板的备注 ${Object.keys(second.notes).length} 条`);
  return {...second, fallback: true};
}

async function loadNotesFrom({url = NOTES_URL, timeout = 8000, fetchImpl = fetch} = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetchImpl(url, {cache: 'no-cache', signal: ac.signal, headers: notesAuthHeaders()});
    if (!r.ok) return {notes: {}, error: 'http ' + r.status};
    const j = await r.json();
    const raw = j.notes || j || {};
    const notes = {};
    for (const [k, v] of Object.entries(raw)) {
      const addr = LC(k);
      const item = typeof v === 'object' && v ? v : {note: String(v || '')};
      const note = String(item.note || '').trim();
      if (!note) continue;
      notes[addr] = {address: addr, note, createdAt: noteCreatedAt(item), updatedAt: item.updatedAt ? Number(item.updatedAt) : null};
    }
    return {notes, error: null};
  } catch (e) {
    return {notes: {}, error: String(e?.message || e)};
  } finally {
    clearTimeout(t);
  }
}

export function childrenFromRows(rows) {
  const children = {};
  for (const r of rows || []) {
    if (r.referrer) (children[LC(r.referrer)] ??= []).push(LC(r.address));
  }
  return children;
}

export function subtree(addr, children) {
  let out = [];
  const walk = a => {
    out.push(a);
    for (const c of children[a] || []) walk(c);
  };
  walk(LC(addr));
  return out;
}

// First noted addresses reached when walking down from addr (exclusive of addr).
export function maximalNotedDescendants(addr, notedSet, children) {
  const out = [];
  const noted = new Set([...(notedSet || [])].map(LC));
  const walk = a => {
    for (const c of children[LC(a)] || []) {
      if (noted.has(c)) out.push(c);
      else walk(c);
    }
  };
  walk(LC(addr));
  return out;
}

export function teamRegs(row) {
  if (!row) return 0;
  return (row.bound ? 1 : 0) + (Number(row.teamCount) || 0);
}

export function sumTx(tx, addrSet, since = 0, until = Infinity) {
  const s = {usdt: 0, withdraw: 0, tp: 0, binds: 0};
  for (const t of tx || []) {
    if (!addrSet.has(LC(t.address))) continue;
    const ts = Number(t.time) || 0;
    if (ts < since || ts >= until) continue;
    if (t.type === 'subscribe' || t.type === 'node') s.usdt += t.amount || 0;
    else if (t.type === 'usdt_out') s.withdraw += t.amount || 0;
    else if (t.type === 'tp_out') s.tp += t.amount || 0;
    else if (t.type === 'bind') s.binds += 1;
  }
  s.usdt = num(s.usdt);
  s.withdraw = num(s.withdraw);
  s.tp = num(s.tp, 6);
  return s;
}

// Deepest listed ancestor (or self if listed) determines the 大区.
// Addresses under root but not under the listed spine are 名单外.
export function regionOf(address, {regionRows = [], root = ''} = {}) {
  const lc = LC(address);
  const by = new Map((regionRows || []).map(r => [LC(r.address || r.addressLc), r]));
  const rootLc = LC(root);
  if (by.has(lc)) {
    const r = by.get(lc);
    return {segmentId: r.segmentId || null, segmentName: r.segmentName || null, listedId: r.id ?? null, kind: 'listed'};
  }
  let x = null;
  // referrer walk uses on-chain referrer from region rows or we need a byAddr map
  // filled in by computeTracked via a referrer map.
  return {segmentId: null, segmentName: null, listedId: null, kind: 'unknown', rootLc};
}

export function computeTracked({notes, rows, children, tx, regionRows, root, dayStart, dayEnd, asOf}) {
  const byA = new Map((rows || []).map(r => [LC(r.address), {...r, address: LC(r.address), referrer: r.referrer ? LC(r.referrer) : null}]));
  const kids = children
    ? Object.fromEntries(Object.entries(children).map(([k, v]) => [LC(k), (v || []).map(LC)]))
    : childrenFromRows([...byA.values()]);
  const listed = new Map((regionRows || []).map(r => [LC(r.address || r.addressLc), r]));
  const rootLc = LC(root);
  const end = dayEnd ?? Infinity;
  const start = dayStart ?? 0;
  const cut = asOf ?? (Number.isFinite(end) ? end : Math.floor(Date.now() / 1000));

  function assignRegion(addr) {
    const self = listed.get(addr);
    if (self) return {segmentId: self.segmentId || null, segmentName: self.segmentName || '—', listedId: self.id ?? null, kind: 'listed'};
    let x = byA.get(addr)?.referrer, guard = 0, hit = null;
    while (x && guard++ < 20000) {
      if (listed.has(x)) hit = listed.get(x); // keep walking to find the *closest* listed ancestor; so break on first (we're walking up)
      if (hit) break;
      x = byA.get(x)?.referrer;
    }
    if (hit) return {segmentId: hit.segmentId || null, segmentName: hit.segmentName || '—', listedId: hit.id ?? null, kind: 'under'};
    // under root but not on the spine?
    x = byA.get(addr)?.referrer; guard = 0;
    let underRoot = addr === rootLc;
    while (x && guard++ < 20000) {
      if (x === rootLc) { underRoot = true; break; }
      x = byA.get(x)?.referrer;
    }
    if (underRoot || addr === rootLc) return {segmentId: 'outside', segmentName: '名单外', listedId: null, kind: 'outside'};
    return {segmentId: null, segmentName: '未在树中', listedId: null, kind: 'unknown'};
  }

  const items = Object.values(notes || {}).filter(n => n && String(n.note || '').trim());
  let out = items.map(n => {
    const addr = LC(n.address);
    const row = byA.get(addr);
    const personal = row?.personalUsdt || 0;
    const team = row?.teamUsdt || 0;
    const selfTeam = personal + team;
    const wdCum = (row?.personalWithdraw || 0) + (row?.teamWithdraw || 0);
    const tpCum = (row?.tpReceived || 0) + (row?.teamTpReceived || 0);
    const teamCount = row?.teamCount || 0;
    const bound = !!(row?.bindTime || row?.referrer);
    const addrs = new Set(subtree(addr, kids));
    const day = sumTx(tx, addrs, start, end);
    const createdAt = noteCreatedAt(n);
    const since = createdAt ? sumTx(tx, addrs, createdAt, end) : null;
    const prevDayStart = start - 86400;
    const prev = start ? sumTx(tx, addrs, prevDayStart, start) : {usdt: 0, withdraw: 0, tp: 0, binds: 0};
    const region = assignRegion(addr);
    return {
      address: addr,
      note: String(n.note).trim(),
      createdAt,
      updatedAt: n.updatedAt || null,
      region: region.segmentName,
      segmentId: region.segmentId,
      regionKind: region.kind,
      listedId: region.listedId,
      found: !!row,
      personalUsdt: num(personal),
      teamUsdt: num(team),
      selfTeamUsdt: num(selfTeam),
      teamCount,
      bound,
      withdrawCum: num(wdCum),
      tpCum: num(tpCum, 6),
      pendingUsdt: num((row?.personalPendingUsdt || 0) + (row?.teamPendingUsdt || 0)),
      pendingTp: num((row?.personalPendingTp || 0) + (row?.teamPendingTp || 0), 6),
      lockedTp: num((row?.personalLockedTp || 0) + (row?.teamLockedTp || 0), 6),
      dayUsdt: day.usdt,
      dayWithdraw: day.withdraw,
      dayTp: day.tp,
      dayRegs: day.binds,
      prevDayUsdt: prev.usdt,
      sinceUsdt: since ? since.usdt : null,
      sinceWithdraw: since ? since.withdraw : null,
      sinceTp: since ? since.tp : null,
      sinceRegs: since ? since.binds : null,
    };
  });

  const byNoted = new Map(out.map(r => [r.address, r]));
  const notedSet = new Set(byNoted.keys());
  for (const r of out) {
    const kidsNoted = maximalNotedDescendants(r.address, notedSet, kids);
    r.notedChildren = kidsNoted.map(a => {
      const x = byNoted.get(a);
      return {address: a, note: x?.note || ''};
    });
    const sub = (key, digits = 6) => {
      let s = Number(r[key]) || 0;
      for (const a of kidsNoted) s -= Number(byNoted.get(a)?.[key]) || 0;
      return num(s, digits);
    };
    r.selfTeamRegs = teamRegs(r);
    r.indepUsdt = sub('selfTeamUsdt');
    r.xiaoquUsdt = num((Number(r.indepUsdt) || 0) - (Number(r.personalUsdt) || 0));
    r.daquUsdt = num((Number(r.teamUsdt) || 0) - (Number(r.xiaoquUsdt) || 0));
    r.indepRegs = teamRegs(r) - kidsNoted.reduce((s, a) => s + teamRegs(byNoted.get(a)), 0);
    r.indepWithdraw = sub('withdrawCum');
    r.indepTp = sub('tpCum', 6);
    r.indepPendingUsdt = sub('pendingUsdt');
    r.indepPendingTp = sub('pendingTp', 6);
    r.indepDayUsdt = sub('dayUsdt');
    r.indepDayWithdraw = sub('dayWithdraw');
    r.indepDayTp = sub('dayTp', 6);
    r.indepDayRegs = (Number(r.dayRegs) || 0) - kidsNoted.reduce((s, a) => s + (Number(byNoted.get(a)?.dayRegs) || 0), 0);
  }

  const ref = referrerMapFromRows(rows);
  out = sortAddressTree(out.map(r => ({...r, selfTeam: r.selfTeamUsdt})), ref);
  return {asOf: cut, dayStart: start, dayEnd: end, count: out.length, rows: out};
}
