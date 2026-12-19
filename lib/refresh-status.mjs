// 刷新心跳（2026-12-09 用户要求「刷新连续失败必须提醒」）：
// 刷新任务每轮结束时 POST 结果（X-Pipeline-Token = RPC_PIPELINE_TOKEN，只能写这一个键），
// 机器人 cf-tgagnes 每 10 分钟 GET 一次，连续 2 次失败或太久没有成功刷新就私聊主人。
// GET 公开：只有时间、成功 / 失败和「接近部署限额」提示（文件名 + 大小），没有业务数据。
import {pipelineRead} from './notes-auth.mjs';

export const KEY = 'sys:refresh';
const H = {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex'};
const json = (d, s = 200) => new Response(JSON.stringify(d), {status: s, headers: H});

// warn：部署前量到的「接近 Cloudflare Pages 限额」提示（publish.mjs limitWarning）。
// 字符串 = 本轮量过（'' = 没有接近限额）；undefined = 本轮没部署、没量，沿用上一次。
export function cleanWarn(w) {
  if (typeof w !== 'string') return undefined;
  return w.replace(/[\u0000-\u001f<>]/g, ' ').replace(/https?:\/\/\S+/gi, '').trim().slice(0, 300);
}

// cutAt：新合约数据截止时间（链上区块时间，UTC 秒）。机器人据此发现「刷新在跑但数据没前进」（2026-12-19 新合约停更 2.5 小时没人知道）。
export function cleanCut(v, now) {
  const n = Number(v);
  return Number.isInteger(n) && n > now - 30 * 86400 && n <= now + 600 ? n : undefined;
}

export function nextState(cur, status, url, now, warn, cutAt) {
  const s = {lastRunAt: 0, lastOkAt: 0, lastFailAt: 0, failStreak: 0, lastStatus: '', lastUrl: '', limitWarn: '', ...(cur || {})};
  if (warn !== undefined) { s.limitWarn = warn; s.limitCheckedAt = now; }
  if (cutAt !== undefined) s.dataCutAt = cutAt;
  s.lastRunAt = now; s.lastStatus = status;
  if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(url || '')) s.lastUrl = url;
  if (status === 'success') { s.lastOkAt = now; s.failStreak = 0; }
  else if (status === 'failure') { s.lastFailAt = now; s.failStreak += 1; }
  return s;
}

export async function handle({request, env}) {
  if (request.method === 'GET') return json((await env.NOTES.get(KEY, {type: 'json'})) || {});
  if (request.method !== 'POST') return json({error: 'method'}, 405);
  if (!pipelineRead(request, env)) return json({error: 'unauthorized'}, 401);
  let b; try { b = await request.json(); } catch { return json({error: 'bad json'}, 400); }
  const status = String(b && b.status || '');
  if (!['success', 'failure', 'cancelled'].includes(status)) return json({error: 'bad status'}, 400);
  const s = nextState(await env.NOTES.get(KEY, {type: 'json'}), status, String(b.url || ''), Math.floor(Date.now() / 1000), cleanWarn(b.warn), cleanCut(b.cutAt, Math.floor(Date.now() / 1000)));
  await env.NOTES.put(KEY, JSON.stringify(s));
  return json({ok: true, failStreak: s.failStreak});
}
