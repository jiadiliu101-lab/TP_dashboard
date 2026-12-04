// Pipeline side of the RPC mode switch: read the mode set on the panel, decide this run's effective mode, report the run back.
// Needs the Actions secret RPC_PIPELINE_TOKEN. Without it, or if the panel API is unreachable, the run is paid (previous behavior).
import fs from 'fs';
import {resolveEffective, normalizeMode} from './rpc-mode.mjs';

const URL_DEFAULT = 'https://tp-dashboard-aeg.pages.dev/api/rpcmode';

export function isDailyCutWindow(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  return d.getUTCHours() === 0 && d.getUTCMinutes() < 40;
}

export async function applyRpcMode({force = false, env = process.env, fetchFn = globalThis.fetch, log = console.log, now = Date.now()} = {}) {
  const url = env.TP_RPCMODE_URL || URL_DEFAULT;
  const token = env.RPC_PIPELINE_TOKEN || '';
  let st = null, why = '';
  const override = normalizeMode(env.TP_RPC_MODE_OVERRIDE); // local testing only
  if (token && !override) {
    try {
      const r = await fetchFn(url, {headers: {'X-Pipeline-Token': token}, signal: AbortSignal.timeout(8000)});
      if (r.ok) st = await r.json(); else why = 'panel API http' + r.status;
    } catch (e) { why = 'panel API unreachable'; }
  } else if (!override) why = 'no RPC_PIPELINE_TOKEN';
  const res = resolveEffective({mode: override || (st && st.mode), hist: st && st.hist, force});
  if (!override && !st) { res.requested = 'paid'; res.effective = 'paid'; res.note = `paid (${why})`; }
  // 每天北京 00:00 的日结定格最重要：00:00–00:39 的刷新一律走付费节点，保证当天数据完整准确（用户 2026-12-04 要求）。
  if (!override && res.effective !== 'paid' && isDailyCutWindow(now)) { res.effective = 'paid'; res.note = 'paid (daily cut 00:00 Beijing)'; }
  env.TP_RPC_REQUESTED = res.requested;
  env.TP_RPC_EFFECTIVE = res.effective;
  log(`rpc mode requested=${res.requested} effective=${res.effective} (${res.note})`);
  return res;
}

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }

export function collectRunStats(files) {
  const out = {paidCalls: 0, freeCalls: 0, fallbacks: 0, reasons: {}};
  for (const f of files) {
    const s = readJson(f); if (!s) continue;
    out.paidCalls += Number(s.paid) || 0; out.freeCalls += Number(s.free) || 0; out.fallbacks += Number(s.fallbacks) || 0;
    for (const [k, v] of Object.entries(s.reasons || {})) out.reasons[k] = (out.reasons[k] || 0) + Number(v);
  }
  return out;
}

export async function reportRpcRun(res, {ok = true, files = [], env = process.env, fetchFn = globalThis.fetch, log = console.log} = {}) {
  const token = env.RPC_PIPELINE_TOKEN || '';
  if (!token || !res) return false;
  const stats = collectRunStats(files);
  const report = {at: Math.floor(Date.now() / 1000), requested: res.requested, effective: res.effective, note: res.note, ok, ...stats};
  try {
    const r = await fetchFn(env.TP_RPCMODE_URL || URL_DEFAULT, {method: 'POST', headers: {'content-type': 'application/json', 'X-Pipeline-Token': token}, body: JSON.stringify({report}), signal: AbortSignal.timeout(8000)});
    log(`rpc mode report ${r.status} paid=${stats.paidCalls} free=${stats.freeCalls} fallbacks=${stats.fallbacks}`);
    return r.ok;
  } catch (e) { log('rpc mode report failed:', e.message); return false; }
}
