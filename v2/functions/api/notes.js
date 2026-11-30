// Shared address notes. Reads are public; writes require NOTES_EDIT_TOKEN
// (Pages secret). Binding: NOTES (KV).
// Each item: {note, createdAt, updatedAt}. createdAt is set once, on first save,
// and is never overwritten so "自备注起新增" can be computed.
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Content-Type, X-Edit-Token',
  'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'},
  });
}

function checkToken(request, env) {
  const tok = request.headers.get('X-Edit-Token') || '';
  return !!(env.NOTES_EDIT_TOKEN && tok && tok === env.NOTES_EDIT_TOKEN);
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

export async function onRequestGet({ env }) {
  const all = (await env.NOTES.get('all', {type: 'json'})) || {};
  const notes = {};
  for (const [k, v] of Object.entries(all)) notes[k] = normalizeItem(k, v);
  return json({notes});
}

export async function onRequestPut({ request, env }) {
  if (!checkToken(request, env)) return json({error: '密码错误'}, 401);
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
  if (!checkToken(request, env)) return json({error: '密码错误'}, 401);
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
