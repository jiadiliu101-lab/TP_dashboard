// 每日截图进面板（2026-12-18 起面板要谷歌验证器验证码）：会话已可用就直接进；
// 要验证码就用 secret 算码 POST /api/session 换 cookie（cookie 存在 ctx 里）。验证码一次一用，试当前步和下一步各一次，最多 2 次，不会把面板锁住（锁定是 5 次）。
import {totpAt} from './totp.mjs';

export async function loginPanel(ctx, base, secret, nowMs = Date.now()) {
  const hdr = {Origin: base, Referer: base + '/', 'Sec-Fetch-Site': 'same-origin'};
  let r = await ctx.request.get(base + '/api/session', {headers: hdr});
  if (r.ok()) return {ok: true};
  if (r.status() !== 401) return {ok: false, why: `会话接口异常（${r.status()}）`};
  if (!secret) return {ok: false, why: '面板需要验证码，截图任务没有配置 TOTP_SECRET'};
  const now = Math.floor(nowMs / 30000);
  for (const step of [now, now + 1]) {
    const code = await totpAt(secret, step);
    if (!code) return {ok: false, why: 'TOTP_SECRET 格式不对'};
    r = await ctx.request.post(base + '/api/session', {headers: {...hdr, 'content-type': 'application/json'}, data: JSON.stringify({code})});
    if (r.ok()) return {ok: true};
    if (r.status() === 429) return {ok: false, why: '验证码被锁定（输错太多次）'};
  }
  return {ok: false, why: '验证码没通过'};
}
