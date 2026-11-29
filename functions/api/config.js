// Bot-editable configuration (report layout options, regions boundaries, site layout).
// GET  /api/config?key=report|regions|site      public read (effective config)
// GET  /api/config?help=1                        schema help
// GET  /api/config?key=..&history=1              token
// GET  /api/config?op=preview_queue              token (box poller)
// POST /api/config {action, key, ...}            token: update|undo|reset|restore|request_preview|ack_preview
// Access: admin:access = off disables all writes (single kill switch, see /api/admin).
import {json, cors, authed, getAccess, cfgGet, cfgHistory, cfgUpdate, cfgUndo, cfgReset, cfgRestore,
  previewRequest, previewQueue, previewAck, CONFIG_KEYS, SCHEMA_HELP} from '../../lib/kv-store.mjs';

export async function onRequestOptions() { return new Response(null, {status: 204, headers: cors}); }

export async function onRequestGet({request, env}) {
  const u = new URL(request.url);
  if (u.searchParams.get('help')) return json({help: SCHEMA_HELP});
  if (u.searchParams.get('op') === 'preview_queue') {
    if (!authed(request, env)) return json({error: 'unauthorized'}, 401);
    return json(await previewQueue(env));
  }
  const key = u.searchParams.get('key');
  if (!key) {
    const out = {};
    for (const k of CONFIG_KEYS) out[k] = await cfgGet(env, k);
    return json(out);
  }
  if (!CONFIG_KEYS.includes(key)) return json({error: 'key 必须是 ' + CONFIG_KEYS.join('/')}, 400);
  if (u.searchParams.get('history')) {
    if (!authed(request, env)) return json({error: 'unauthorized'}, 401);
    return json(await cfgHistory(env, key));
  }
  return json(await cfgGet(env, key));
}

export async function onRequestPost({request, env}) {
  if (!authed(request, env)) return json({error: 'unauthorized'}, 401);
  let b;
  try { b = await request.json(); } catch { return json({error: '无效 JSON'}, 400); }
  const access = await getAccess(env);
  if (b.action === 'ack_preview') return json(await previewAck(env, String(b.id || ''), b.result));
  if (access === 'off') return json({ok: false, errors: ['机器人修改权限已关闭（admin:access=off）']}, 403);
  const meta = {request: b.request, summary: b.summary};
  if (b.action === 'request_preview') return json(await previewRequest(env, {source: b.source, date: b.date || 'today', request: b.request}));
  if (!CONFIG_KEYS.includes(b.key)) return json({ok: false, errors: ['key 必须是 ' + CONFIG_KEYS.join('/')]}, 400);
  switch (b.action) {
    case 'update': return json(await cfgUpdate(env, b.key, b.patch, meta));
    case 'undo': return json(await cfgUndo(env, b.key, meta));
    case 'reset': return json(await cfgReset(env, b.key, meta));
    case 'restore': return json(await cfgRestore(env, b.key, b.version, meta));
    default: return json({ok: false, errors: ['未知 action']}, 400);
  }
}
