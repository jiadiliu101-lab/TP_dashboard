// 刷新心跳（2026-12-09 用户要求「刷新连续失败必须提醒」）：
// 刷新任务每轮结束时 POST 结果（X-Pipeline-Token = RPC_PIPELINE_TOKEN，只能写这一个键），
// 机器人 cf-tgagnes 每 10 分钟 GET 一次，连续 2 次失败或太久没有成功刷新就私聊主人。
// GET 公开：只有时间和成功 / 失败，没有业务数据。
import {pipelineRead} from './notes-auth.mjs';

export const KEY = 'sys:refresh';
const H = {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex'};
const json = (d, s = 200) => new Response(JSON.stringify(d), {status: s, headers: H});

export function nextState(cur, status, url, now) {
  const s = {lastRunAt: 0, lastOkAt: 0, lastFailAt: 0, failStreak: 0, lastStatus: '', lastUrl: '', ...(cur || {})};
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
  const s = nextState(await env.NOTES.get(KEY, {type: 'json'}), status, String(b.url || ''), Math.floor(Date.now() / 1000));
  await env.NOTES.put(KEY, JSON.stringify(s));
  return json({ok: true, failStreak: s.failStreak});
}
