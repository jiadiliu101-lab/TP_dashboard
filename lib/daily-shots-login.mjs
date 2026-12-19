// 每日截图进面板（2026-12-18 起面板要谷歌验证器验证码）：带刷新密码 X-Pipeline-Token 的 GET /api/session 换 1 小时 cookie
// （cookie 存在 ctx 里，之后页面自动带上）。不用验证码密钥。没配置密码、或面板不认，返回原因，调用方直接发提醒。
export async function loginPanel(ctx, base, token) {
  const hdr = {Origin: base, Referer: base + '/', 'Sec-Fetch-Site': 'same-origin'};
  if (token) hdr['X-Pipeline-Token'] = token;
  const r = await ctx.request.get(base + '/api/session', {headers: hdr});
  if (r.ok()) return {ok: true};
  if (r.status() === 401) return {ok: false, why: token ? '面板不认刷新密码（RPC_PIPELINE_TOKEN 对不上，或面板没设置）' : '面板需要登录，截图任务没有配置 RPC_PIPELINE_TOKEN'};
  return {ok: false, why: `会话接口异常（${r.status()}）`};
}
