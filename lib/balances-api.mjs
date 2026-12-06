// 财务页「链上余额」：页面上手动点「刷新余额」时，浏览器用免费节点查链，结果存这里（KV NOTES 的 fin:balances）。
// 读：和备注一样要看板会话；写：要编辑密码（X-Edit-Token = NOTES_EDIT_TOKEN）。测试站写入被 _middleware 拒绝。
import {authorized, deny} from './notes-auth.mjs';

const KEY = 'fin:balances';
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex'},
});
function eqTok(request, env) {
  const a = request.headers.get('X-Edit-Token') || '', b = env.NOTES_EDIT_TOKEN || '';
  if (!b || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
const ADDR = /^0x[0-9a-f]{40}$/;
const okVals = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 1e15);

export async function onRequestGet({request, env}) {
  if (!(await authorized(request, env))) return deny();
  return json((await env.NOTES.get(KEY, {type: 'json'})) || {});
}

// body: {full:boolean, time:number(秒), block:number, byAddress:{addr:[usdt,tp,tpOld]}}
// full=true：整份替换（全部重查）；否则只更新这次查过的地址（全 0 的删掉）。
export async function onRequestPost({request, env}) {
  if (!eqTok(request, env)) return json({error: '需要编辑密码'}, 401);
  let b; try { b = await request.json(); } catch { return json({error: 'bad json'}, 400); }
  const by = b && b.byAddress;
  if (!by || typeof by !== 'object' || Object.keys(by).length > 20000) return json({error: 'bad byAddress'}, 400);
  for (const [a, v] of Object.entries(by)) if (!ADDR.test(a) || !okVals(v)) return json({error: 'bad entry ' + a}, 400);
  const time = Number(b.time), block = Number(b.block);
  if (!Number.isFinite(time) || !Number.isFinite(block)) return json({error: 'bad time/block'}, 400);
  const cur = b.full ? {} : ((await env.NOTES.get(KEY, {type: 'json'})) || {});
  const out = b.full ? {} : {...(cur.byAddress || {})};
  for (const [a, v] of Object.entries(by)) { if (v.some((n) => n > 0)) out[a] = v; else delete out[a]; }
  const rec = {tokens: ['usdt', 'tp', 'tpOld'], time, block, full: b.full ? time : (cur.full || null), byAddress: out};
  await env.NOTES.put(KEY, JSON.stringify(rec));
  return json({ok: true, n: Object.keys(out).length});
}
