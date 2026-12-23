// Private read-only proxy for 内排预售 (presale) records.
// - Auth: requires dashboard TOTP session cookie or read/edit token (lib/notes-auth.mjs).
// - Upstream location & token live ONLY in Cloudflare Pages encrypted secrets:
//   PRESALE_SOURCE_URL, PRESALE_SOURCE_TOKEN (never committed, never logged, never returned).
// - Fails closed (503) if unconfigured; never writes presale data to static files or KV.
import {authorized, deny, DENY_HEADERS} from '../../lib/notes-auth.mjs';

const TIMEOUT_MS = 8000;
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: DENY_HEADERS});

export async function onRequestGet({request, env}) {
  if (!(await authorized(request, env))) return deny();

  const baseUrl = String(env.PRESALE_SOURCE_URL || '').trim();
  const token = String(env.PRESALE_SOURCE_TOKEN || '').trim();
  if (!baseUrl || !token) {
    return json({ok: false, need: 'config', error: '未配置内排预售数据源'}, 503);
  }

  let target;
  try {
    target = new URL('/api/deposits?all=1', baseUrl).toString();
  } catch {
    return json({ok: false, need: 'config', error: '数据源配置格式无效'}, 503);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let resp;
  try {
    resp = await globalThis.fetch(target, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Finance-Bot-Token': token,
      },
      signal: ctrl.signal,
    });
  } catch {
    return json({ok: false, error: '内排预售数据源暂不可用'}, 502);
  } finally {
    clearTimeout(timer);
  }

  if (!resp || !resp.ok) {
    return json({ok: false, error: '内排预售数据源暂不可用'}, 502);
  }

  let data;
  try {
    data = await resp.json();
  } catch {
    return json({ok: false, error: '内排预售数据格式异常'}, 502);
  }

  const rawSum = data && data.summary && typeof data.summary === 'object' ? data.summary : {};
  const rawItems = Array.isArray(data && data.items) ? data.items : [];
  const items = rawItems.map((it) => ({
    orderId: String(it.orderId || it.id || ''),
    address: String(it.address || ''),
    amountUsd: String(it.amountUsd || '0'),
    time: String(it.time || ''),
    date: String(it.date || ''),
    source: String(it.source || ''),
    status: String(it.status || ''),
  }));

  return json({
    ok: true,
    updatedAt: data && data.updatedAt ? String(data.updatedAt) : null,
    summary: {
      validOrders: Number(rawSum.validOrders || items.length) || 0,
      totalAmountUsd: String(rawSum.totalAmountUsd || '0'),
      uniqueAddresses: Number(rawSum.uniqueAddresses || 0) || 0,
      todayOrders: Number(rawSum.todayOrders || 0) || 0,
      todayAmountUsd: String(rawSum.todayAmountUsd || '0'),
    },
    items,
  });
}
