// 限流计桶键（2027-01-02）：IPv6 按 /64 前缀计桶，堵「同一网段换主机地址
// 轮换绕开按完整 IP 计数」的猜测（实测出口 IPv6 每请求都变、9 次错误令牌
// 分落不同地址未触发锁定）。IPv4 按完整地址计桶不变；IPv4-mapped IPv6
// （::ffff:1.2.3.4）归到对应 IPv4；解析不了的值原样返回（截断防超长键）。
// functions/api/_middleware.js 因测试以 data URL 单文件加载、不能 import，
// 内嵌同一份实现，改这里时两处同步。
export function ipBucket(raw) {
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
