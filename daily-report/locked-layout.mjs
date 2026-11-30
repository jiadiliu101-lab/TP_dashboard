// Locked TP daily-report layout (plain text). SELF-CONTAINED: no imports, no I/O.
// Canonical copy: keep layout.mjs, layout.draft.mjs, layout-default.mjs identical
// so the sandbox (scheduler) and Node previews cannot drift.
// Contract: export function render(model, {analysis, config}?) -> string (<= 4096).
// analysis is ignored (no 简要分析). Title and sections are fixed (今日, no 昨日,
// no emoji/bars/numbered headings). 待领取 / 待释放 omitted when missing or 0.

export function dispW(s) {
  let w = 0;
  for (const ch of String(s)) w += /[\u1100-\uFFFF]/.test(ch) ? 2 : 1;
  return w;
}
function padEndW(s, w) { s = String(s); while (dispW(s) < w) s += ' '; return s; }
function padStartW(s, w) { s = String(s); while (dispW(s) < w) s = ' ' + s; return s; }

export function fmtUsdt(n) {
  const r = Math.round((Number(n) || 0) * 10) / 10;
  return r.toLocaleString('zh-CN', {maximumFractionDigits: 1, minimumFractionDigits: 0});
}
export function fmtTp(n) {
  const r = Math.round((Number(n) || 0) * 100) / 100;
  return r.toLocaleString('zh-CN', {maximumFractionDigits: 2, minimumFractionDigits: 0});
}
export function fmtInt(n) {
  return Math.round(Number(n) || 0).toLocaleString('zh-CN');
}
export function signedUsdt(n) {
  const x = Number(n) || 0;
  return (x > 0 ? '+' : '') + fmtUsdt(x);
}
export function sharePct(part, total) {
  const t = Number(total) || 0, p = Number(part) || 0;
  const pct = t > 0 ? (p / t) * 100 : 0;
  return pct.toLocaleString('zh-CN', {maximumFractionDigits: 1, minimumFractionDigits: 0}) + '%';
}

/** Unix seconds → {bj, u7} as HH:MM. */
export function clocksHM(ts) {
  if (ts == null || ts === '' || !Number.isFinite(Number(ts))) return null;
  const sec = Number(ts);
  const hm = (offset) => new Date((sec + offset * 3600) * 1000).toISOString().slice(11, 16);
  return {bj: hm(8), u7: hm(7)};
}

/** True if Beijing wall time is within 30 minutes of 00:00 (23:30–00:30). */
export function isNearBeijingMidnight(ts) {
  if (ts == null || !Number.isFinite(Number(ts))) return false;
  const bj = new Date((Number(ts) + 8 * 3600) * 1000);
  const minutes = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return minutes <= 30 || minutes >= 24 * 60 - 30;
}

export function present(v) {
  return v != null && v !== '' && Number.isFinite(Number(v));
}
export function nonzero(v) {
  return present(v) && Number(v) !== 0;
}

function pairDayCum(day, cum, kind = 'usdt') {
  const f = kind === 'int' ? fmtInt : fmtUsdt;
  return `今日${kind === 'int' ? '注册' : '新增'} ${f(day)}   累计 ${f(cum)}`;
}

function claimedLine(token, amount, count, unit, fmt) {
  const amt = fmt(amount);
  const n = present(count) ? `（${fmtInt(count)} ${unit}）` : '';
  return `${padEndW(token, 10)} ${amt}${n}`;
}

function regionClaimed(usdt, tp) {
  return `USDT已领取 ${fmtUsdt(usdt)} · TP已领取 ${fmtTp(tp)}`;
}
function regionPending(usdt, tp) {
  const parts = [];
  if (nonzero(usdt)) parts.push(`USDT待领取 ${fmtUsdt(usdt)}`);
  if (nonzero(tp)) parts.push(`TP待领取 ${fmtTp(tp)}`);
  return parts.length ? parts.join(' · ') : '';
}

function subBindLines(t) {
  const hasSub = present(t.subPeople) || present(t.subUsdt);
  const hasNode = present(t.nodeCount) || present(t.nodeUsdt);
  if (!hasSub && !hasNode) return [];
  const peopleSub = present(t.subPeople) ? t.subPeople : t.subCount;
  const peopleNode = t.nodeCount;
  const a = present(peopleSub) ? fmtInt(peopleSub) : '—';
  const b = present(peopleNode) ? fmtInt(peopleNode) : '—';
  const w = Math.max(dispW(a), dispW(b), 1);
  const lines = [];
  if (hasSub) lines.push(`认购 ${padStartW(a, w)} 人 / ${fmtUsdt(t.subUsdt)} USDT`);
  if (hasNode) lines.push(`绑定 ${padStartW(b, w)} 人 / ${fmtUsdt(t.nodeUsdt)} USDT`);
  return lines;
}

function outsideLine(o) {
  if (!o) return '';
  if (!nonzero(o.cumUsdt) && !nonzero(o.pendingUsdt) && !nonzero(o.pendingTp) && !nonzero(o.cumRegs)) return '';
  if (!nonzero(o.cumUsdt) && !nonzero(o.dayUsdt)) return '';
  const parts = [`名单外 累计 ${fmtUsdt(o.cumUsdt)}`];
  if (nonzero(o.pendingUsdt)) parts.push(`USDT待领取 ${fmtUsdt(o.pendingUsdt)}`);
  if (nonzero(o.pendingTp)) parts.push(`TP待领取 ${fmtTp(o.pendingTp)}`);
  if (present(o.cumRegs) && Number(o.cumRegs) > 0) parts.push(`${fmtInt(o.cumRegs)} 个地址不在三大区`);
  return parts.join(' · ');
}

function header(model) {
  const date = model.date || '';
  const lines = [`TP 链上日报 · ${date}`];
  const clk = clocksHM(model.asOf);
  if (model.preview) {
    if (clk) lines.push(`截至北京 ${clk.bj}（UTC+7 ${clk.u7}），未定格`);
    else lines.push('未定格');
    return lines;
  }
  lines.push('统计区间：北京时间 00:00 至 24:00（UTC+8），已定格');
  if (clk && !isNearBeijingMidnight(model.asOf)) {
    lines.push(`截至北京 ${clk.bj}（UTC+7 ${clk.u7}）`);
  }
  return lines;
}

function overview(model) {
  const t = model.total || {};
  const out = ['总览', pairDayCum(t.dayUsdt, t.cumUsdt, 'usdt'), pairDayCum(t.dayRegs, t.cumRegs, 'int')];
  out.push(...subBindLines(t));
  if (present(t.cumWithdraw) || present(t.withdrawCount)) {
    out.push(claimedLine('USDT已领取', t.cumWithdraw, t.withdrawCount, '笔', fmtUsdt));
  }
  if (nonzero(t.pendingUsdt)) {
    out.push(claimedLine('USDT待领取', t.pendingUsdt, t.pendingUsdtCount, '人', fmtUsdt));
  }
  if (present(t.cumTp) || present(t.tpCount)) {
    out.push(claimedLine('TP已领取', t.cumTp, t.tpCount, '笔', fmtTp));
  }
  if (nonzero(t.pendingTp)) {
    out.push(claimedLine('TP待领取', t.pendingTp, t.pendingTpCount, '人', fmtTp));
  }
  if (nonzero(t.lockedTpGift) || nonzero(t.lockedTp)) {
    out.push(claimedLine('TP待释放', t.lockedTpGift ?? t.lockedTp, null, '', fmtTp));
  }
  out.push(`净流入 ${signedUsdt(t.netDay)}`);
  if (present(t.foundationUsdt)) out.push(`基金会 ${fmtUsdt(t.foundationUsdt)} USDT`);
  const orders = model.buyOrderStats;
  if (orders && ['total', 'open', 'partial', 'filled', 'cancelled'].some(k => present(orders[k]))) {
    out.push('求购订单');
    if (present(orders.total)) out.push(`总计 ${fmtInt(orders.total)}`);
    if (present(orders.open)) out.push(`未成交挂单 ${fmtInt(orders.open)}`);
    if (present(orders.partial)) out.push(`部分成交仍挂单 ${fmtInt(orders.partial)}`);
    if (present(orders.filled)) out.push(`已成交 ${fmtInt(orders.filled)}`);
    if (present(orders.cancelled)) out.push(`已取消 ${fmtInt(orders.cancelled)}`);
  }
  const outLine = outsideLine(model.outside);
  if (outLine) out.push(outLine);
  return out;
}

function regionBlock(seg, totalCum) {
  const m = seg.metrics || {};
  const name = seg.name || seg.id || '';
  const lines = [`${name}  ${sharePct(m.cumUsdt, totalCum)}`];
  lines.push(pairDayCum(m.dayUsdt, m.cumUsdt, 'usdt'));
  if (present(m.cumRegs)) lines.push(`注册 ${fmtInt(m.cumRegs)}`);
  lines.push(regionClaimed(m.cumWithdraw || 0, m.cumTp || 0));
  const pend = regionPending(m.pendingUsdt, m.pendingTp);
  if (pend) lines.push(pend);
  lines.push(`净流入 ${signedUsdt(m.netDay)}`);
  return lines;
}

export function render(model = {}, _opts = {}) {
  const parts = [...header(model), '', ...overview(model)];
  const totalCum = model.total?.cumUsdt;
  for (const seg of model.segs || []) {
    parts.push('');
    parts.push(...regionBlock(seg, totalCum));
  }
  let text = parts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > 4096) text = text.slice(0, 4050) + '\n……（已截断，完整内容见看板）';
  return text;
}

export const renderLocked = render;

/** Beijing calendar date of a unix-ms (or Date) instant. */
export function beijingDateFromMs(ms) {
  const d = new Date(Number(ms) + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

/** Report date at a cron fire: the Beijing day that just ended. */
export function reportDateFromScheduledTime(ms) {
  const bj = beijingDateFromMs(ms);
  const [y, m, d] = bj.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  return prev.toISOString().slice(0, 10);
}
