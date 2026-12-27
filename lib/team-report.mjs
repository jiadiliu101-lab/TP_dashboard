// 业绩播报机器人用的团队数据（只在「全部」视图生成：site/all/bot/teams.json，根目录 bot/ 同一份）。
// 每个有备注的地址（根地址除外）一条，范围 = 本人 + 伞下，遇到伞下另一个「一级」备注地址就整条切掉（去重，和看板一级口径一样；
// 二级 / 三级不切）。数字：
//   total   总业绩（个人+伞下）= 范围内每个地址的个人入金（认购 + 1000U 股东）之和
//   today   今日新增 = 北京今天 00:00 到数据截止，范围内的认购 + 股东入金
//   claimed 伞下已领 U = 范围内除本人以外每个地址的已领 U 之和
//   soldTp  团队卖出 TP = 范围内（含本人）在求购市场卖出的 TP 之和（新旧合约都算）
// 没读到备注时不生成数字（notesOk:false），机器人这一轮就不发，避免发出没去重的数字。
import fs from 'fs';
import path from 'path';
import {loadNotes} from '../tracked.mjs';
import {parseNoteLabel} from './note-level.mjs';
import {readTxPayload} from './split-payload.mjs';

const LC = (a) => String(a || '').toLowerCase();
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
export const ROOT = '0x91af615af7eb28370b1e419cce75ab55f1094437';

export function computeTeamReport({rows, children, tx, todayStart, cutTime, notes, root = ROOT}) {
  root = LC(root);
  const kids = {};
  if (children && Object.keys(children).length) {
    for (const [k, v] of Object.entries(children)) kids[LC(k)] = (v || []).map(LC);
  } else {
    for (const r of rows || []) if (r.referrer) (kids[LC(r.referrer)] ??= []).push(LC(r.address));
  }
  const P = new Map(), W = new Map(), T = new Map(), S = new Map();
  for (const r of rows || []) { const a = LC(r.address); P.set(a, Number(r.personalUsdt) || 0); W.set(a, Number(r.personalWithdraw) || 0); }
  for (const t of tx || []) {
    if ((t.type === 'subscribe' || t.type === 'node') && todayStart != null && t.time >= todayStart && t.time <= (cutTime ?? Infinity)) {
      const a = LC(t.address); T.set(a, (T.get(a) || 0) + (Number(t.amount) || 0));
    } else if (t.type === 'buy_order_trade' && t.seller) {
      const a = LC(t.seller); S.set(a, (S.get(a) || 0) + (Number(t.amount) || 0));
    }
  }
  const level1 = new Set();
  const noted = [];
  for (const [k, v] of Object.entries(notes || {})) {
    const a = LC(k);
    if (!/^0x[0-9a-f]{40}$/.test(a) || a === root) continue;
    const p = parseNoteLabel(v && typeof v === 'object' ? v.note : v);
    if (!p) continue;
    noted.push(a);
    if (p.level === 1) level1.add(a);
  }
  const teams = {};
  for (const x of noted) {
    if (!P.has(x)) continue; // 备注了但链上还没有这个地址
    let total = 0, today = 0, claimed = 0, sold = 0;
    const stack = [x], seen = new Set();
    while (stack.length) {
      const a = stack.pop();
      if (seen.has(a)) continue;
      seen.add(a);
      total += P.get(a) || 0;
      today += T.get(a) || 0;
      sold += S.get(a) || 0;
      if (a !== x) claimed += W.get(a) || 0;
      for (const c of kids[a] || []) if (!level1.has(c)) stack.push(c);
    }
    teams[x] = [r2(total), r2(today), r2(claimed), r4(sold)];
  }
  return {fields: ['total', 'today', 'claimed', 'soldTp'], teams};
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** 大区合计（TP团队/Moore团队/公司账号）：取 regions.json segments 的 indepUsdt，不依赖备注。 */
export function computeRegions(regionsJ) {
  const out = {};
  for (const seg of (regionsJ && regionsJ.segments) || []) {
    if (!seg || !seg.name) continue;
    out[seg.name] = {today: r2(seg.period && seg.period.indepUsdt), total: r2(seg.live && seg.live.indepUsdt)};
  }
  return out;
}

/** 读 site/all 下已生成的文件，算好后写 site/all/bot/teams.json 和 site/bot/teams.json。不抛错。 */
export async function writeTeamReport(siteDir = 'site', {notesLoader = loadNotes, log = console} = {}) {
  try {
    const all = path.join(siteDir, 'all');
    if (!fs.existsSync(path.join(all, 'rows.json'))) { log.error('WARN team-report: site/all missing — skipped'); return null; }
    const rowsJ = readJson(path.join(all, 'rows.json'));
    const txJ = readTxPayload(all); // tx 已分片（tx-index.json + tx-N.json），tx.json 只是存根
    const sum = readJson(path.join(all, 'summary.json'));
    let regions = {};
    try { regions = computeRegions(readJson(path.join(all, 'regions.json'))); } catch {}
    const tb = sum.todayBeijing || {};
    const cutTime = sum.dataCutTime ?? null;
    const {notes, error} = await notesLoader();
    const notesOk = !error && Object.keys(notes || {}).length > 0;
    const body = {
      generatedAt: rowsJ.generatedAt || sum.generatedAt || null,
      cutTime,
      todayDate: tb.date || tb.label || (tb.start != null ? new Date((tb.start + 8 * 3600) * 1000).toISOString().slice(0, 10) : null),
      notesOk,
      regions,
      ...(notesOk ? computeTeamReport({rows: rowsJ.rows || [], children: rowsJ.children, tx: txJ.tx || [], todayStart: tb.start, cutTime, notes, root: (sum.regions && sum.regions.root) || ROOT}) : {fields: [], teams: {}}),
    };
    const s = JSON.stringify(body);
    for (const d of [path.join(all, 'bot'), path.join(siteDir, 'bot')]) {
      if (!fs.existsSync(d)) continue;
      fs.writeFileSync(path.join(d, 'teams.json'), s);
    }
    log.log(`team-report: ${Object.keys(body.teams).length} teams, notes ${notesOk ? 'ok' : 'FAILED ' + (error || 'empty')}`);
    return body;
  } catch (e) {
    log.error('WARN team-report failed (dashboard unaffected):', e?.message || e);
    return null;
  }
}
