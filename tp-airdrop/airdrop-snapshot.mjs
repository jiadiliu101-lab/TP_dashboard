#!/usr/bin/env node
// TP 新合约每日持币快照 + 空投清单
// 规则：每晚北京时间 00:00 的链上持仓快照；持币 >= 600 TP 才参与；空投 = 持币 / 600，
//       保留 3 位小数，第 4 位四舍五入；每天独立核算，不去重。
// 排除：项目方根地址、基金会地址、公司账号（TP看板大区名单「公司账号」分组）、所有合约地址（认购/绑定/质押/交易池等，链上有代码即视为合约）。
// 例外：INCLUDE 白名单地址（如智能钱包代理）即使链上有代码也放行参与；手动排除/公司账号仍优先。
//
// 用法：
//   BSC_RPC_PRIMARY=<付费节点URL> node airdrop-snapshot.mjs            # 快照 = 最近一次北京时间 00:00
//   node airdrop-snapshot.mjs --date 2026-12-10                         # 快照 = 该日北京时间 00:00
// 只依赖 Node 18+ 自带 fetch，无需安装任何包。

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 读取同目录 .env（不覆盖已有环境变量）
try {
  for (const line of fs.readFileSync(path.join(HERE, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}
const TOKEN = '0x85302fedc4a4da4acd2b006425fbbf4cd1b53449'; // TP 新合约
const DEPLOY_BLOCK = 136498500;                               // 新合约部署前一点（2026-11-30）
const DECIMALS = 18n;
const MIN_HOLD = 600n * 10n ** DECIMALS;                      // 600 TP 门槛
const PER = 600n;                                             // 每 600 TP 送 1 TP
const EXCLUDE = {                                              // 手动排除（小写）
  '0x91af615af7eb28370b1e419cce75ab55f1094437': '项目方根地址',
  '0xb17e0b4134d83bec947c18281489ce31e16e8d1b': '基金会地址',
  '0x80f86c4bf24f9fe252a00280e6745c158031355b': '基金会地址（2026-12-20 起新合约收款口）',
  '0x0000000000000000000000000000000000000000': '零地址',
  '0x000000000000000000000000000000000000dead': '销毁地址',
};
const INCLUDE = new Set([                                      // 手动放行（小写）：合约型钱包，And 2026-12-26 确认放出
  '0x2e3a8c713a551d2404fa8159a17e12b7d1e67ac1',
]);
// 公司账号：优先读取 TP 看板的大区名单（「公司账号」分组 = 起始地址到名单末尾），读不到就用本目录的 company-addresses.json
function loadCompany() {
  const dash = [process.env.TP_DASHBOARD_DIR, path.join(HERE, '..'), path.join(process.env.HOME || '', 'Projects', 'TP_dashboard')]
    .find(d => d && fs.existsSync(path.join(d, 'v2', 'regions', 'segments.json')));
  try {
    const seg = JSON.parse(fs.readFileSync(path.join(dash, 'v2', 'regions', 'segments.json'), 'utf8')).segments.find(x => x.id === 'company');
    const list = JSON.parse(fs.readFileSync(path.join(dash, 'v2', 'regions', 'list.json'), 'utf8')).list.map(r => r.address.toLowerCase());
    const i = list.indexOf(seg.startAddress.toLowerCase());
    if (i >= 0) {
      const out = list.slice(i);
      try { fs.writeFileSync(path.join(HERE, 'company-addresses.json'), JSON.stringify(out, null, 1)); } catch {}
      return { set: new Set(out), from: 'TP看板大区名单' };
    }
  } catch {}
  try { return { set: new Set(JSON.parse(fs.readFileSync(path.join(HERE, 'company-addresses.json'), 'utf8')).map(a => a.toLowerCase())), from: 'company-addresses.json' }; }
  catch { throw new Error('读不到公司账号名单（TP_dashboard/v2/regions 或 company-addresses.json）'); }
}
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

// 免费优先：工作流里第一个是免费核对节点，失败自动切付费备用保快照；每次运行都从免费开始。
const RPCS = [process.env.BSC_RPC_PRIMARY, process.env.BSC_RPC_SECONDARY].filter(Boolean);
const CHUNK = Number(process.env.LOG_CHUNK || 5000);           // 每次 eth_getLogs 的区块跨度
const OUT_ROOT = process.env.OUT_DIR || path.join(HERE, 'airdrop-output');
const CACHE = path.join(OUT_ROOT, 'transfer-cache.json');     // 增量缓存：已扫描到的区块 + 原始转账

let ri = 0;
async function rpc(method, params) {
  let lastErr;
  for (let i = 0; i < 8; i++) {
    const url = RPCS[(ri + i) % RPCS.length];
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const j = await r.json();
      if (j.error) throw new Error(JSON.stringify(j.error));
      return j.result;
    } catch (e) { lastErr = e; await new Promise(s => setTimeout(s, 700 * (i + 1))); }
  }
  throw lastErr;
}
const hex = n => '0x' + n.toString(16);
const blockTime = async n => parseInt((await rpc('eth_getBlockByNumber', [hex(n), false])).timestamp, 16);

// 北京时间某日 00:00 对应的 unix 秒
function beijingMidnight(dateStr) {
  if (dateStr) return Math.floor(Date.parse(dateStr + 'T00:00:00+08:00') / 1000);
  const nowBJ = new Date(Date.now() + 8 * 3600e3);
  const d = nowBJ.toISOString().slice(0, 10);
  return Math.floor(Date.parse(d + 'T00:00:00+08:00') / 1000);
}
const bjDate = ts => new Date((ts + 8 * 3600) * 1000).toISOString().slice(0, 10);
const bjTime = ts => new Date((ts + 8 * 3600) * 1000).toISOString().replace('T', ' ').slice(0, 19);

// 时间戳 < cutoff 的最后一个区块
async function lastBlockBefore(cutoff, head) {
  let lo = DEPLOY_BLOCK, hi = head;
  if (await blockTime(hi) < cutoff) return hi;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (await blockTime(mid) < cutoff) lo = mid; else hi = mid - 1;
  }
  return lo;
}

async function scanLogs(toBlock) {
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE)) : { last: DEPLOY_BLOCK - 1, logs: [] };
  const seen = new Set(cache.logs.map(l => l.k));
  for (let from = cache.last + 1; from <= toBlock; ) {
    const to = Math.min(toBlock, from + CHUNK - 1);
    const logs = await rpc('eth_getLogs', [{ address: TOKEN, topics: [TRANSFER], fromBlock: hex(from), toBlock: hex(to) }]);
    for (const l of logs) {
      const k = l.transactionHash + ':' + parseInt(l.logIndex, 16);
      if (seen.has(k)) continue; seen.add(k);
      cache.logs.push({ k, b: parseInt(l.blockNumber, 16), f: '0x' + l.topics[1].slice(26), t: '0x' + l.topics[2].slice(26), v: BigInt(l.data).toString() });
    }
    cache.last = to;
    process.stdout.write(`\r扫描区块 ${from}-${to}，累计转账 ${cache.logs.length}   `);
    from = to + 1;
  }
  process.stdout.write('\n');
  fs.writeFileSync(CACHE, JSON.stringify(cache));
  return cache.logs;
}

// 空投数量（单位 0.001 TP），持币/600 后第 4 位小数四舍五入
export function airdropMilli(balWei) {
  const num = balWei * 1000n, den = PER * 10n ** DECIMALS;
  return (num * 2n + den) / (2n * den);
}
const fmtMilli = m => `${m / 1000n}.${(m % 1000n).toString().padStart(3, '0')}`;
const fmtWei = (w, dp = 6) => {
  const s = w.toString().padStart(Number(DECIMALS) + 1, '0');
  const i = s.slice(0, -Number(DECIMALS)), f = s.slice(-Number(DECIMALS)).slice(0, dp);
  return `${i}.${f}`;
};
const csv = rows => '﻿' + rows.map(r => r.map(c => { const s = String(c); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n') + '\n';

async function main() {
  if (!RPCS.length) throw new Error('缺少 BSC_RPC_PRIMARY（需要能查完整历史日志的节点；免费公共节点只保留最近约 1.5 天）');
  const COMPANY = loadCompany();
  console.log(`公司账号 ${COMPANY.set.size} 个（来源：${COMPANY.from}）`);
  const dArg = process.argv.indexOf('--date');
  const cutoff = beijingMidnight(dArg > -1 ? process.argv[dArg + 1] : null);
  const head = parseInt(await rpc('eth_blockNumber', []), 16) - 3;
  if (await blockTime(head) < cutoff) throw new Error('链上还没到该快照时间');
  const snapBlock = await lastBlockBefore(cutoff, head);
  const snapTs = await blockTime(snapBlock);
  const dayName = bjDate(cutoff);
  console.log(`快照：北京时间 ${dayName} 00:00，区块 ${snapBlock}（${bjTime(snapTs)}）`);

  const logs = (await scanLogs(snapBlock)).filter(l => l.b <= snapBlock);
  const bal = new Map();
  for (const l of logs) {
    const v = BigInt(l.v);
    bal.set(l.f, (bal.get(l.f) || 0n) - v);
    bal.set(l.t, (bal.get(l.t) || 0n) + v);
  }
  const zero = '0x0000000000000000000000000000000000000000';
  const minted = -(bal.get(zero) || 0n);
  const supply = BigInt(await rpc('eth_call', [{ to: TOKEN, data: '0x18160ddd' }, 'latest']));
  const holders = [...bal].filter(([a, v]) => a !== zero && v > 0n);
  const sum = holders.reduce((s, [, v]) => s + v, 0n);
  if (holders.some(([, v]) => v < 0n) || [...bal].some(([a, v]) => a !== zero && v < 0n)) throw new Error('出现负余额：转账日志不完整，节点可能缺历史数据');
  if (sum !== minted || minted !== supply) throw new Error(`核对失败：持仓合计 ${fmtWei(sum)} / 铸造 ${fmtWei(minted)} / 总量 ${fmtWei(supply)}。日志不完整，名单不可用`);

  // 识别合约地址
  // EIP-7702 委托钱包（代码以 0xef0100 开头）是普通用户钱包，不算合约
  const isContract = new Map(), is7702 = new Map(); let i = 0;
  const list = holders.map(([a]) => a);
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < list.length) { const a = list[i++]; const c = await rpc('eth_getCode', [a, hex(snapBlock)]).catch(() => rpc('eth_getCode', [a, 'latest'])); isContract.set(a, !!c && c !== '0x' && !c.toLowerCase().startsWith('0xef0100')); is7702.set(a, !!c && c.toLowerCase().startsWith('0xef0100')); }
  }));

  holders.sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0));
  const snapRows = [['排名', '地址', '持币TP', '地址类型', '是否参与空投', '说明']];
  const dropRows = [['序号', '地址', '快照持币TP', '空投TP']];
  let total = 0n, n = 0, rank = 0;
  for (const [a, v] of holders) {
    rank++;
    const ex = EXCLUDE[a] || (COMPANY.set.has(a) ? '公司账号' : '') || (!INCLUDE.has(a) && isContract.get(a) ? '合约地址' : '');
    const ok = !ex && v >= MIN_HOLD;
    const note = ex ? `排除：${ex}` : ok ? (INCLUDE.has(a) ? '白名单放行（合约型钱包）' : '') : '不满 600 TP';
    snapRows.push([rank, a, fmtWei(v), isContract.get(a) ? '合约' : is7702.get(a) ? '钱包(7702智能钱包)' : '钱包', ok ? '是' : '否', note]);
    if (ok) { const m = airdropMilli(v); total += m; dropRows.push([++n, a, fmtWei(v), fmtMilli(m)]); }
  }
  dropRows.push([], ['合计', `${n} 个地址`, '', fmtMilli(total)]);

  const dir = path.join(OUT_ROOT, dayName);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `TP持币快照_${dayName}.csv`), csv(snapRows));
  fs.writeFileSync(path.join(dir, `TP空投清单_${dayName}.csv`), csv(dropRows));
  const summary = { 快照: `北京时间 ${dayName} 00:00`, 区块: snapBlock, 区块时间北京: bjTime(snapTs), 持币地址数: holders.length,
    参与空投地址数: n, 空投合计TP: fmtMilli(total), 规则: '持币>=600TP；空投=持币/600，保留3位小数，第4位四舍五入；排除项目方/基金会/公司账号/合约地址', 核对: '持仓合计=总量 通过' };
  fs.writeFileSync(path.join(dir, `汇总_${dayName}.json`), JSON.stringify(summary, null, 2));
  console.log(summary);
  console.log('输出目录：' + dir);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(e => { console.error('失败：' + e.message); process.exit(1); });
}
