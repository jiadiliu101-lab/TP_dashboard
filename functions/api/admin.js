// Full-access source editing for the bot's Gemini (owner-only via the Worker).
// Every change is a version in KV; the box poller validates, writes to disk and
// publishes (wrangler pages deploy), then acks. Failed versions auto-revert.
// Kill switch: KV admin:access = full | config | off (only 'full' allows source edits).
// All requests need X-Admin-Token == ADMIN_EDIT_TOKEN.
import {json, cors, authed, getAccess, setAccess, srcList, srcRead, srcSearch, srcEdit, srcWrite, srcDelete,
  srcVersions, srcRollback, srcUndo, srcActivateLayout, srcDeactivateToBuiltin, srcSeed, srcLocal, srcPending, srcBlob, srcAck} from '../../lib/kv-store.mjs';

export async function onRequestOptions() { return new Response(null, {status: 204, headers: cors}); }

export async function onRequestGet({request, env}) {
  if (!authed(request, env)) return json({error: 'unauthorized'}, 401);
  const u = new URL(request.url);
  const op = u.searchParams.get('op') || 'status';
  if (op === 'status') return json({access: await getAccess(env), ...(await srcList(env))});
  if (op === 'pending') return json({access: await getAccess(env), ...(await srcPending(env))});
  if (op === 'blob') {
    const t = await srcBlob(env, u.searchParams.get('sha'));
    return t == null ? json({error: 'not found'}, 404) : new Response(t, {headers: {'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store'}});
  }
  if (op === 'log') return json({log: ((await env.NOTES.get('admin:log', {type: 'json'})) || []).slice(-50)});
  return json({error: 'unknown op'}, 400);
}

const BOX_OPS = new Set(['seed', 'local', 'ack']);

export async function onRequestPost({request, env}) {
  if (!authed(request, env)) return json({error: 'unauthorized'}, 401);
  let b;
  try { b = await request.json(); } catch { return json({error: '无效 JSON'}, 400); }
  const op = String(b.op || '');
  const access = await getAccess(env);
  if (op === 'set_access') return json(await setAccess(env, b.level, b.by || 'api'));
  if (!BOX_OPS.has(op) && access !== 'full') return json({ok: false, errors: [`完整修改权限已关闭（当前权限：${access}）`]}, 403);
  const meta = {request: b.request, summary: b.summary};
  switch (op) {
    case 'list': return json(await srcList(env));
    case 'read': return json(await srcRead(env, b.path, b.start, b.end));
    case 'search': return json(await srcSearch(env, b.path, b.query));
    case 'versions': return json(await srcVersions(env, b.limit));
    case 'edit': return json(await srcEdit(env, b.path, b.edits, meta));
    case 'write': return json(await srcWrite(env, b.path, b.content, meta));
    case 'delete': return json(await srcDelete(env, b.path, meta));
    case 'rollback': return json(await srcRollback(env, b.version, meta));
    case 'undo': return json(await srcUndo(env, meta));
    case 'activate_layout': return b.builtin ? json(await srcDeactivateToBuiltin(env, meta)) : json(await srcActivateLayout(env, meta));
    case 'seed': return json(await srcSeed(env, b.files || {}));
    case 'local': return json(await srcLocal(env, b.files || {}, b.summary));
    case 'ack': return json(await srcAck(env, Number(b.v), {ok: !!b.ok, url: b.url, error: b.error}));
    default: return json({ok: false, errors: ['未知 op']}, 400);
  }
}
