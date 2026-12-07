// 后台录入股东（2026-12-07 用户定）：资金一次性直接打到基金会地址，后台只在合约里补录股东，
// 链上只有 NODE_A 事件、没有 USDT 入金。名单里的地址按正常「购买股东」1000U 计入业绩 / 日报 / 结算，标「后台录入」。
// 名单在仓库根目录 manual-nodes.json：[{address, count, date:'YYYY-MM-DD'(北京，录入日，可选), note}]
// 只认 MANUAL_FROM 之后的录入事件（11-30 的迁移导入不受影响），每个地址最多认 count 个。
import fs from 'fs';
import {fileURLToPath} from 'url';

// v2 的处理在 v2/ 目录下运行，名单按仓库根目录找
const DEFAULT_FILE = fileURLToPath(new URL('../manual-nodes.json', import.meta.url));

export const MANUAL_FROM = Date.parse('2026-12-07T00:00:00+08:00') / 1000;
export const NODE_PRICE = 1000;

export function loadManualNodes(file = DEFAULT_FILE) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (Array.isArray(j) ? j : []).filter((x) => x && /^0x[0-9a-fA-F]{40}$/.test(x.address || ''));
  } catch { return []; }
}

/** 返回 match(address, time) → 名单条目或 null；每个地址按 count 依次消耗。 */
export function manualMatcher(list) {
  const left = new Map();
  for (const x of list) {
    const a = x.address.toLowerCase();
    const from = Math.max(MANUAL_FROM, x.date ? Date.parse(x.date + 'T00:00:00+08:00') / 1000 : 0);
    const e = left.get(a) || {n: 0, from, note: x.note || ''};
    e.n += Math.max(1, Math.floor(Number(x.count) || 1));
    e.from = Math.min(e.from, from);
    left.set(a, e);
  }
  const used = new Map();
  const match = (address, time) => {
    const a = String(address).toLowerCase(), e = left.get(a);
    if (!e || e.n <= 0 || Number(time) < e.from) return null;
    e.n--; used.set(a, (used.get(a) || 0) + 1);
    return {note: e.note};
  };
  match.unmatched = () => [...left].filter(([, e]) => e.n > 0).map(([a, e]) => ({address: a, left: e.n}));
  match.used = used;
  return match;
}
