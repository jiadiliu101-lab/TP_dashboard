// Private read-only proxy for 预售理财 (presale) records & per-address line performance.
// - Auth: requires dashboard TOTP session cookie or read/edit token (lib/notes-auth.mjs).
// - Upstream location & token live ONLY in Cloudflare Pages encrypted secrets:
//   PRESALE_SOURCE_URL, PRESALE_SOURCE_TOKEN (never committed, never logged, never returned).
// - Fails closed (503) if unconfigured; never writes presale data to static files or KV.
import {authorized, deny, DENY_HEADERS} from '../../lib/notes-auth.mjs';

const TIMEOUT_MS = 8000;
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: DENY_HEADERS});

async function fetchJson(targetUrl, token) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const resp = await globalThis.fetch(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Finance-Bot-Token': token,
      },
      signal: ctrl.signal,
    });
    if (!resp || !resp.ok) return {ok: false, status: resp ? resp.status : 0, data: null};
    const data = await resp.json();
    return {ok: true, status: resp.status, data};
  } catch {
    return {ok: false, status: 0, data: null};
  } finally {
    clearTimeout(timer);
  }
}

export async function onRequestGet({request, env}) {
  if (!(await authorized(request, env))) return deny();

  const baseUrl = String(env.PRESALE_SOURCE_URL || '').trim();
  const token = String(env.PRESALE_SOURCE_TOKEN || '').trim();
  if (!baseUrl || !token) {
    return json({ok: false, need: 'config', error: '未配置预售理财数据源'}, 503);
  }

  let depositsUrl;
  try {
    depositsUrl = new URL('/api/deposits?all=1', baseUrl).toString();
    // 校验 baseUrl 格式（member-areas 分页 URL 在 fetchMemberAreas 里拼）。
    new URL('/api/member-areas', baseUrl);
  } catch {
    return json({ok: false, need: 'config', error: '数据源配置格式无效'}, 503);
  }

  // member-areas 必须分页拉全：只拉第一页 500 条时，排在 500 名之后的一级地址
  // line 缺失，理财网体独立业绩会算错（资金图归属靠 byAddress）。
  // 任一页取不到就整边判失败（byAddress 为空，调用方抛错不发送），不给残缺数据。
  const fetchMemberAreas = async () => {
    const size = 500;
    const items = [];
    let first = null;
    for (let page = 1; page <= 20; page++) {
      const url = new URL(
        `/api/member-areas?page=${page}&size=${size}&only_with_perf=1&order_by=line_desc`, baseUrl).toString();
      const res = await fetchJson(url, token);
      if (!res.ok || !res.data || !Array.isArray(res.data.items)) return {ok: false, data: null};
      if (!first) first = res.data;
      items.push(...res.data.items);
      const total = Number(res.data.total ?? res.data.meta?.total ?? res.data.summary?.perf_members) || 0;
      if (total > 0 && items.length >= total) break;
      if (res.data.has_next === false || res.data.hasNext === false) break;
      const pageSize = Number(res.data.size ?? res.data.meta?.size ?? res.data.per_page) || size;
      if (res.data.items.length < pageSize && res.data.has_next !== true && res.data.hasNext !== true) break;
      if (page === 20) return {ok: false, data: null}; // 超过 10000 条仍没拉完：不完整
    }
    return {ok: true, data: {...first, items}};
  };

  const [depRes, areasRes] = await Promise.all([
    fetchJson(depositsUrl, token),
    fetchMemberAreas(),
  ]);

  if (!depRes.ok || !depRes.data) {
    return json({ok: false, error: '预售理财数据源暂不可用'}, 502);
  }

  const data = depRes.data;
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

  // Optional sanitized per-address line performance map for 大区 & 重点地址 merging.
  const byAddress = {};
  if (areasRes.ok && areasRes.data && Array.isArray(areasRes.data.items)) {
    for (const row of areasRes.data.items) {
      const a = String(row && row.address || '').trim().toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(a)) continue;
      byAddress[a] = {
        personalUsd: Number(row.personal_invest_usd || 0) || 0,
        teamUsd: Number(row.team_perf_usd || 0) || 0,
        lineUsd: Number(row.line_perf_usd || 0) || 0,
        bigAreaUsd: Number(row.big_area_perf_usd || 0) || 0,
        smallAreaUsd: Number(row.small_area_perf_usd || 0) || 0,
      };
    }
  }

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
    byAddress,
  });
}
