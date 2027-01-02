// Private read-only proxy for 预售理财 (presale) records & per-address line performance.
// - Auth: requires dashboard TOTP session cookie or read/edit token (lib/notes-auth.mjs).
// - Upstream location & token live ONLY in Cloudflare Pages encrypted secrets:
//   PRESALE_SOURCE_URL, PRESALE_SOURCE_TOKEN (never committed, never logged, never returned).
// - Fails closed (503) if unconfigured; presale orders/addresses never written to static
//   files or KV. Only day-start system/team aggregate baselines (no addresses) are kept
//   in KV so the settlement appendix can diff by finance-tree caliber.
import {authorized, deny, DENY_HEADERS} from '../../lib/notes-auth.mjs';
import {summarizePresale, presaleBaselineFromSummary} from '../../lib/presale-summary.mjs';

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

  const payload = {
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
    baseline: null,
  };

  // 日初基线：北京时间 00:20 前首次调用时捕获当日体系累计（理财网体口径）存 KV，
  // 供次日结算附页差分；?day=YYYY-MM-DD 返回该日基线（无则 null，附页明说暂未取到）。
  // 捕获/读取失败不影响主数据返回。基线只含体系/大区合计，不含地址。
  try {
    const kv = env.NOTES;
    if (kv && typeof kv.get === 'function') {
      const bj = new Date(Date.now() + 8 * 3600 * 1000);
      const today = bj.toISOString().slice(0, 10);
      const minutes = bj.getUTCHours() * 60 + bj.getUTCMinutes();
      const key = (d) => `presale:baseline:${d}`;
      if (minutes < 20 && !(await kv.get(key(today)))) {
        const regRes = await fetch(new URL('/all/regions.json', request.url));
        if (regRes.ok) {
          const reg = await regRes.json();
          const summary = summarizePresale({presale: payload, regionRows: reg.rows, allRows: []});
          const baseline = presaleBaselineFromSummary(summary, today);
          await kv.put(key(today), JSON.stringify(baseline), {expirationTtl: 40 * 24 * 3600});
        }
      }
      const day = new URL(request.url).searchParams.get('day') || '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        const raw = await kv.get(key(day));
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && parsed.date === day) payload.baseline = parsed;
      }
    }
  } catch {
    // 基线失败保持 null，不编数、不挡主数据
  }
  return json(payload);
}
