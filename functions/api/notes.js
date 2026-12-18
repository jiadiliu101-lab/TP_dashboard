// Shared address notes (private). Reads need the dashboard session cookie (same-origin) or a bot token
// (X-Edit-Token / X-Notes-Key, see lib/notes-auth.mjs); writes require NOTES_EDIT_TOKEN. Binding: NOTES (KV).
import {authorized, deny, pipelineRead, sameOrigin} from '../../lib/notes-auth.mjs';
import {getCtl, isLocked, writeTokenOk} from '../../lib/notes-ctl.mjs';
// Each item: {note, createdAt, updatedAt}. createdAt is set once, on first save,
// and is never overwritten so "自备注起新增" can be computed.
const cors = {'x-robots-tag': 'noindex'}; // same-origin only: no CORS

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'},
  });
}

// 写入闸门：先看备注锁（423），再看密码（401）。页面请求（带 Sec-Fetch-Site / Origin）和机器人请求分开判断。
async function writeGate(request, env) {
  const ctl = await getCtl(env);
  if (isLocked(ctl)) return json({error: '备注已锁定，请先用验证码解锁'}, 423);
  const fromPage = sameOrigin(request) && (!!request.headers.get('Sec-Fetch-Site') || !!request.headers.get('Origin') || !!request.headers.get('Referer'));
  if (!(await writeTokenOk(request.headers.get('X-Edit-Token') || '', env, ctl, fromPage))) return json({error: '密码错误'}, 401);
  return null;
}

function normalizeItem(address, item) {
  if (!item || typeof item !== 'object') return item;
  const createdAt = item.createdAt || item.updatedAt || null;
  return {
    address,
    note: item.note || '',
    createdAt: createdAt ? Number(createdAt) : null,
    updatedAt: item.updatedAt ? Number(item.updatedAt) : createdAt,
  };
}

export async function onRequestOptions() {
  return new Response(null, {status: 204, headers: cors});
}

export async function onRequestGet({ request, env }) {
  if (!pipelineRead(request, env) && !(await authorized(request, env))) return deny();
  const all = (await env.NOTES.get('all', {type: 'json'})) || {};
  const notes = {};
  for (const [k, v] of Object.entries(all)) notes[k] = normalizeItem(k, v);
  return json({notes});
}

export async function onRequestPut({ request, env }) {
  { const g = await writeGate(request, env); if (g) return g; }
  let body;
  try { body = await request.json(); } catch { return json({error: '无效 JSON'}, 400); }
  const address = String(body.address || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address)) return json({error: '地址无效'}, 400);
  const note = String(body.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  const all = (await env.NOTES.get('all', {type: 'json'})) || {};
  const now = Math.floor(Date.now() / 1000);
  if (note) {
    const prev = all[address] || {};
    const createdAt = prev.createdAt || prev.updatedAt || now;
    all[address] = {note, createdAt, updatedAt: now};
  } else {
    delete all[address];
  }
  // Per-key JSON plus KV metadata on the bag (updated count / last write).
  await env.NOTES.put('all', JSON.stringify(all), {
    metadata: {updatedAt: now, count: Object.keys(all).length},
  });
  return json({ok: true, address, item: all[address] ? normalizeItem(address, all[address]) : null});
}

export async function onRequestDelete({ request, env }) {
  { const g = await writeGate(request, env); if (g) return g; }
  const url = new URL(request.url);
  const address = (url.searchParams.get('address') || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address)) return json({error: '地址无效'}, 400);
  const all = (await env.NOTES.get('all', {type: 'json'})) || {};
  delete all[address];
  const now = Math.floor(Date.now() / 1000);
  await env.NOTES.put('all', JSON.stringify(all), {
    metadata: {updatedAt: now, count: Object.keys(all).length},
  });
  return json({ok: true, address, item: null});
}
