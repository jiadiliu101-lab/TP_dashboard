// 测试站只读：正式域名之外（如 test.tp-dashboard-aeg.pages.dev）一律拒绝写入，
// 因为测试站和正式站共用同一份备注 / 结算数据（KV NOTES）。读取不受影响。
// 备用站（新账户 tp-dashboard-383.pages.dev，2026-12-18 起）也只读：它的数据定时从主站复制，
// 在备用站上改了也会被下一次复制盖掉。登录（GET /api/session）不受影响。
//
// 令牌失败统一限流（2027-01-02）：所有 /api/* 接口共用一个按 IP 计数的失败桶，
// 编辑 / 只读 / 流水线 / 管理员 / 提权令牌猜错都累计到同一桶，换接口不能绕开。
// 同一 IP 10 分钟内累计 8 次鉴权失败后，后续带令牌的请求直接 429、不再进入接口
// （与 /api/rpcmode 原有 8 次 / 10 分钟口径一致；rpcmode、TOTP、备注锁各自的
// 限流保留，互不替代）。正确令牌不受影响：成功不计数、也不清零（公开接口
// 忽略令牌也返回 200，清零会被拿来刷掉失败计数），失败计数靠 10 分钟 TTL 消退。
// IPv6 按 /64 前缀计桶（2027-01-02）：同一网段换主机地址轮换也累计到同一桶，
// 堵实测到的出口 IPv6 每请求都变、错误令牌分落不同地址不触发锁定的绕过；
// IPv4 按完整地址不变。ipBucket 与 lib/ip-bucket.mjs 同一份实现（本文件被测试
// 以 data URL 单文件加载、不能 import），改一处同步另一处。
// 只统计「带了令牌头且被拒」的请求：没带令牌的 401（如页面会话过期）不计数，
// 免得共享 IP 下正常用户被误锁。KV 不可用时放行（不因限流组件故障拖垮全部接口），
// 此时各接口自身的鉴权照常生效。
const PROD_HOSTS = new Set(['tp-dashboard-aeg.pages.dev']);
const BACKUP_DOMAIN = 'tp-dashboard-383.pages.dev';
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const TOKEN_HEADERS = ['X-Edit-Token', 'X-Notes-Key', 'X-Pipeline-Token', 'X-Admin-Token', 'X-Access-Token'];
const MAX_FAILS = 8, FAIL_TTL = 600;

function readonlyReason(host) {
  if (host === BACKUP_DOMAIN || host.endsWith('.' + BACKUP_DOMAIN)) return '备用站只读：请到主站修改（tp-dashboard-aeg.pages.dev）';
  if (host.endsWith('.tp-dashboard-aeg.pages.dev') && !PROD_HOSTS.has(host)) return '测试站只读：请到正式站修改（tp-dashboard-aeg.pages.dev）';
  return '';
}

function ipBucket(raw) {
  const ip = String(raw || 'na').trim().toLowerCase().slice(0, 64);
  if (!ip.includes(':')) return ip; // IPv4 或 'na'
  const addr = ip.split('%')[0]; // 去 zone id（fe80::1%eth0）
  // 展开 :: 压缩与尾部内嵌 IPv4，得到 8 组 16 位数；非法返回原样。
  let head = addr, tail4 = null;
  const lastColon = addr.lastIndexOf(':');
  const lastPart = addr.slice(lastColon + 1);
  if (lastPart.includes('.')) {
    const o = lastPart.split('.').map(Number);
    if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return ip;
    tail4 = [(o[0] << 8) | o[1], (o[2] << 8) | o[3]];
    head = addr.slice(0, lastColon);
    if (head.endsWith(':')) head += ':'; // '::ffff:1.2.3.4' 截尾后剩 '::ffff'，补回压缩标记语义见下
  }
  const halves = head.split('::');
  if (halves.length > 2) return ip;
  const parse = (s) => (s === '' ? [] : s.split(':').map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)));
  const left = parse(halves[0]);
  const right = halves.length === 2 ? parse(halves[1]) : [];
  const tailLen = tail4 ? 2 : 0;
  if (left.some(Number.isNaN) || right.some(Number.isNaN)) return ip;
  let groups;
  if (halves.length === 2) {
    const missing = 8 - tailLen - left.length - right.length;
    if (missing < 1) return ip;
    groups = [...left, ...Array(missing).fill(0), ...right];
  } else {
    groups = left;
    if (groups.length + tailLen !== 8) return ip;
  }
  if (tail4) groups = [...groups, ...tail4];
  if (groups.length !== 8) return ip;
  // IPv4-mapped ::ffff:a.b.c.d 与对应 IPv4 同桶，免得双栈换表示法绕开。
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join('.');
  }
  return groups.slice(0, 4).map((g) => g.toString(16)).join(':') + '::/64';
}

const jsonRes = (data, status, extra = {}) => new Response(JSON.stringify(data), {
  status,
  headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', ...extra},
});

export async function onRequest(context) {
  const {request, env, next} = context;
  const url = new URL(request.url);
  const reason = readonlyReason(url.hostname);
  const login = request.method === 'POST' && url.pathname === '/api/session'; // 验证码登录只发 cookie，不写数据
  if (reason && WRITE.has(request.method) && !login) {
    return jsonRes({error: reason}, 403);
  }

  const presented = TOKEN_HEADERS.some((h) => request.headers.get(h));
  const kv = env && env.NOTES;
  if (!presented || request.method === 'OPTIONS' || !kv || typeof kv.get !== 'function') return next();

  const ip = ipBucket(request.headers.get('CF-Connecting-IP'));
  const failKey = 'auth:fail:' + ip;
  let fails = 0;
  try {
    fails = Number(await kv.get(failKey)) || 0;
  } catch {
    return next(); // KV 读失败不拖垮接口；鉴权本身仍在各接口内执行
  }
  if (fails >= MAX_FAILS) {
    return jsonRes({error: 'too many attempts', retryAfterSec: FAIL_TTL}, 429, {'retry-after': String(FAIL_TTL)});
  }

  const res = await next();
  // 401 = 令牌不对；提权令牌（X-Access-Token）不对时 /api/admin 返回 403，一并计数。
  // 只读令牌写操作也是 403，但那是身份有效、无写权限，不计数。
  const authFailed = res.status === 401 || (res.status === 403 && !!request.headers.get('X-Access-Token'));
  if (authFailed) {
    try { await kv.put(failKey, String(fails + 1), {expirationTtl: FAIL_TTL}); } catch { /* 计数失败不改变原响应 */ }
  }
  return res;
}
