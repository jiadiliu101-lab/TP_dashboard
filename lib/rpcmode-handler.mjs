// /api/rpcmode — owner-only RPC mode switch. Binding: NOTES (KV). Secrets: NOTES_EDIT_TOKEN (owner), RPC_PIPELINE_TOKEN (refresh job).
//  GET  (owner or pipeline token)  -> {mode, since, by, last, hist}
//  POST {mode}   (owner token)     -> set mode
//  POST {report} (pipeline token)  -> store last run report + history
// Anything else is 401 with no body detail. Invalid-token attempts are throttled per IP.
import {normalizeMode, sanitizeReport, pushHist, KV_MODE, KV_LAST, KV_HIST, KV_LOG, DEFAULT_MODE} from './rpc-mode.mjs';
import {ipBucket} from './ip-bucket.mjs'; // IPv6 按 /64 计桶，防换地址轮换绕限流

const H = {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex'};
const json = (d, s = 200) => new Response(JSON.stringify(d), {status: s, headers: H});
export const deny = () => json({error: 'unauthorized'}, 401);
const MAX_FAILS = 8, FAIL_TTL = 600;

function eq(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
export function roleOf(request, env) {
  const owner = request.headers.get('X-Edit-Token') || '';
  const pipe = request.headers.get('X-Pipeline-Token') || '';
  if (env.NOTES_EDIT_TOKEN && owner && eq(owner, env.NOTES_EDIT_TOKEN)) return 'owner';
  if (env.RPC_PIPELINE_TOKEN && pipe && eq(pipe, env.RPC_PIPELINE_TOKEN)) return 'pipeline';
  return null;
}
async function state(env) {
  const get = async (k, d) => (await env.NOTES.get(k, {type: 'json'})) ?? d;
  const m = await get(KV_MODE, null);
  return {mode: normalizeMode(m && m.mode) || DEFAULT_MODE, since: (m && m.since) || null, by: (m && m.by) || null,
    last: await get(KV_LAST, null), hist: (await get(KV_HIST, [])).slice(-10)};
}

export async function handle({request, env}) {
  const method = request.method;
  if (method === 'OPTIONS') return new Response(null, {status: 204, headers: {'x-robots-tag': 'noindex'}});
  if (method !== 'GET' && method !== 'POST') return json({error: 'method'}, 405);
  const ip = ipBucket(request.headers.get('CF-Connecting-IP'));
  const failKey = 'rpc:fail:' + ip;
  const fails = Number(await env.NOTES.get(failKey)) || 0;
  if (fails >= MAX_FAILS) return json({error: 'too many attempts'}, 429);
  const role = roleOf(request, env);
  if (!role) {
    await env.NOTES.put(failKey, String(fails + 1), {expirationTtl: FAIL_TTL});
    return deny();
  }
  if (method === 'GET') return json(await state(env));
  let b;
  try { b = await request.json(); } catch { return json({error: 'bad json'}, 400); }
  const now = Math.floor(Date.now() / 1000);
  if (b && b.report !== undefined) {
    if (role !== 'pipeline') return deny();
    const rep = sanitizeReport(b.report, now);
    const hist = pushHist(await env.NOTES.get(KV_HIST, {type: 'json'}), rep);
    await env.NOTES.put(KV_LAST, JSON.stringify(rep));
    await env.NOTES.put(KV_HIST, JSON.stringify(hist));
    return json({ok: true});
  }
  if (role !== 'owner') return deny();
  const mode = normalizeMode(b && b.mode);
  if (!mode) return json({error: 'mode must be paid|free|auto'}, 400);
  const prev = await state(env);
  if (prev.mode !== mode || !prev.since) {
    await env.NOTES.put(KV_MODE, JSON.stringify({mode, since: now, by: 'panel'}));
    const log = ((await env.NOTES.get(KV_LOG, {type: 'json'})) || []).slice(-19);
    log.push({at: now, from: prev.mode, to: mode});
    await env.NOTES.put(KV_LOG, JSON.stringify(log));
  }
  return json(await state(env));
}
