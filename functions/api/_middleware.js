// 测试站只读：正式域名之外（如 test.tp-dashboard-aeg.pages.dev）一律拒绝写入，
// 因为测试站和正式站共用同一份备注 / 结算数据（KV NOTES）。读取不受影响。
const PROD_HOSTS = new Set(['tp-dashboard-aeg.pages.dev']);
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function onRequest(context) {
  const {request, next} = context;
  const host = new URL(request.url).hostname;
  const isTestHost = host.endsWith('.tp-dashboard-aeg.pages.dev') && !PROD_HOSTS.has(host);
  if (isTestHost && WRITE.has(request.method)) {
    return new Response(JSON.stringify({error: '测试站只读：请到正式站修改（tp-dashboard-aeg.pages.dev）'}), {
      status: 403,
      headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex'},
    });
  }
  return next();
}
