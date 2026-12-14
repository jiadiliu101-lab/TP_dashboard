/** 确认后通知 GitHub 启动「空投面板截图」（2026-12-14 用户要求：点确认就自动截图推送到 Telegram）。
 * 需要 Pages 密钥 GH_DISPATCH_TOKEN（只授权本仓库 Actions 读写的细粒度令牌，由用户自己填）；没设 / 失败都不影响确认本身。 */
export async function dispatchShots(env, date, fetchImpl = fetch) {
  const token = env && env.GH_DISPATCH_TOKEN;
  if (!token) return 'no-token';
  try {
    const r = await fetchImpl('https://api.github.com/repos/jiadiliu101-lab/TP_dashboard/actions/workflows/daily-shots.yml/dispatches', {
      method: 'POST',
      headers: {authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'tp-dashboard-airdrop', 'content-type': 'application/json'},
      body: JSON.stringify({ref: 'main', inputs: {only: 'airdrop', airdrop_date: date, require_confirmed: '1'}}),
    });
    return r.status === 204 ? 'sent' : 'failed';
  } catch { return 'failed'; }
}
