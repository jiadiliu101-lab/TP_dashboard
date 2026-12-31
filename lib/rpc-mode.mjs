// RPC mode switch: shared pure helpers (Pages Function, pipeline, tests).
// paid = paid node first (manual rollback via panel); free = public nodes first, any failure auto-switches to paid for that run, next run back to free;
// auto = free first every run; failure auto-switches to paid within the run, next run back to free (2026-12-20).
export const MODES = ['paid', 'free', 'auto'];
export const DEFAULT_MODE = 'free'; // 2026-12-20 用户要求：默认免费优先，失败自动切付费保数据，下一轮自动切回免费；面板仍可手动切 paid 回滚
export const KV_MODE = 'rpc:mode';
export const KV_LAST = 'rpc:last';
export const KV_HIST = 'rpc:hist';
export const KV_LOG = 'rpc:modelog';

export function normalizeMode(m) {
  const s = String(m == null ? '' : m).trim().toLowerCase();
  return MODES.includes(s) ? s : null;
}

const num = (v, max = 1e9) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0; };
const str = (v, n = 80) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, n);

/** Clean a pipeline run report before it is stored (never trust sizes or types). */
export function sanitizeReport(r = {}, nowSec = Math.floor(Date.now() / 1000)) {
  const reasons = {};
  for (const [k, v] of Object.entries(r.reasons || {}).slice(0, 12)) reasons[str(k, 40)] = num(v, 1e6);
  return {
    at: num(r.at, 4e9) || nowSec,
    requested: normalizeMode(r.requested) || DEFAULT_MODE,
    effective: normalizeMode(r.effective) === 'free' ? 'free' : 'paid',
    note: str(r.note, 120),
    paidCalls: num(r.paidCalls),
    freeCalls: num(r.freeCalls),
    fallbacks: num(r.fallbacks, 1e6),
    reasons,
    ok: r.ok === false ? false : true,
  };
}

export function pushHist(hist, report, cap = 30) {
  const list = Array.isArray(hist) ? hist.slice() : [];
  list.push({at: report.at, requested: report.requested, effective: report.effective, paidCalls: report.paidCalls,
    freeCalls: report.freeCalls, fallbacks: report.fallbacks, ok: report.ok});
  return list.slice(-cap);
}

/** Auto-mode breaker: the last two runs both fell back to paid -> go paid for this run (the run after succeeds on free again). */
export function breakerTripped(hist) {
  const h = Array.isArray(hist) ? hist.filter((x) => x && x.requested && x.requested !== 'paid') : [];
  if (h.length < 2) return false;
  return h.slice(-2).every((x) => x.effective === 'free' && Number(x.fallbacks) > 0);
}

/**
 * Decide the effective mode for one pipeline run.
 * opts.force: forced/cold run; opts.mode: requested mode; opts.hist: recent run history.
 * Returns {requested, effective, note}. effective is only 'paid' or 'free' (free = free-first with per-call paid fallback).
 */
/** 北京时间 00:00–00:30 日结窗口（2027-01-01 And 决定：结算 30 分钟付费兜底，不再免费卡一小时）。 */
export function inSettlementWindow(now = Date.now()) {
  const bj = new Date(now + 8 * 3600 * 1000);
  return bj.getUTCHours() === 0 && bj.getUTCMinutes() < 30;
}

export function resolveEffective({mode, hist, force = false, now = Date.now()} = {}) {
  const requested = normalizeMode(mode) || DEFAULT_MODE;
  if (inSettlementWindow(now)) return {requested, effective: 'paid', note: 'settlement window 00:00-00:30 Beijing: paid'};
  if (requested === 'paid') return {requested, effective: 'paid', note: 'paid'};
  if (requested === 'free') return {requested, effective: 'free', note: 'free'};
  // 2026-12-20 口径：每轮都从免费开始（force/熔断都不预切付费）；失败在本轮内自动切付费，下一轮自动切回免费。
  return {requested, effective: 'free', note: 'auto: free first, fallback paid, back to free next run'};
}
