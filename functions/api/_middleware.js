// 测试站只读：正式域名之外（如 test.tp-dashboard-aeg.pages.dev）一律拒绝写入，
// 因为测试站和正式站共用同一份备注 / 结算数据（KV NOTES）。读取不受影响。
// 备用站（新账户 tp-dashboard-383.pages.dev，2026-12-18 起）也只读：它的数据定时从主站复制，
// 在备用站上改了也会被下一次复制盖掉。登录（GET /api/session）不受影响。
const PROD_HOSTS = new Set(['tp-dashboard-aeg.pages.dev']);
const BACKUP_DOMAIN = 'tp-dashboard-383.pages.dev';
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function readonlyReason(host) {
  if (host === BACKUP_DOMAIN || host.endsWith('.' + BACKUP_DOMAIN)) return '备用站只读：请到主站修改（tp-dashboard-aeg.pages.dev）';
  if (host.endsWith('.tp-dashboard-aeg.pages.dev') && !PROD_HOSTS.has(host)) return '测试站只读：请到正式站修改（tp-dashboard-aeg.pages.dev）';
  return '';
}

export async function onRequest(context) {
  const {request, next} = context;
  const host = new URL(request.url).hostname;
  const reason = readonlyReason(host);
  const login = request.method === 'POST' && new URL(request.url).pathname === '/api/session'; // 验证码登录只发 cookie，不写数据
  if (reason && WRITE.has(request.method) && !login) {
    return new Response(JSON.stringify({error: reason}), {
      status: 403,
      headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex'},
    });
  }
  return next();
}
