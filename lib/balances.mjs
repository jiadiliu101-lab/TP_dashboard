// 链上余额（全部页「财务」用，2026-12-07）：每个地址的 USDT、新 TP、旧 TP 钱包余额。
// 北京时间每天查一次（01:00 以后的第一轮刷新；避开 00:00 日结定格窗口），只用免费节点池，
// 免费节点都失败就放弃这一轮、保留上一次结果，下一轮再试，从不走付费节点。
// 结果存 data/balances.json（随索引缓存保存），每轮复制到 site/all/balances.json。
import fs from 'fs';
import path from 'path';
import {CALL_POOL} from './rpc-router.mjs';
import {recordRpc} from './rpc-stats.mjs';

export const TOKENS = {
  usdt: '0x55d398326f99059fF775485246999027B3197955',
  tp: '0x85302FEdc4a4DA4acD2b006425fbbF4CD1b53449',    // 新合约 TP
  tpOld: '0x4ce320F72EEb64949aA6D94BF5c677cE652D5E00', // 旧合约 TP
};
const KEYS = Object.keys(TOKENS);
const FILE = 'data/balances.json';
const BJ = 8 * 3600 * 1000;

export const bjDate = (ms) => new Date(ms + BJ).toISOString().slice(0, 10);
export const bjHour = (ms) => new Date(ms + BJ).getUTCHours();
/** 今天（北京）还没查过、且已过北京 01:00 才查。 */
export function balancesDue(prev, nowMs = Date.now()) {
  if (bjHour(nowMs) < 1) return false;
  return !prev || prev.date !== bjDate(nowMs);
}

async function post(url, body, timeout, fetchFn) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetchFn(url, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), signal: ac.signal});
    if (!r.ok) throw new Error('http' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

// 一批请求：按节点池顺序试，整批结果齐全才算成功。
async function batch(reqs, pool, fetchFn, cool) {
  let last;
  for (const node of pool) {
    if ((cool.get(node.url) || 0) > Date.now()) continue;
    try {
      const out = [];
      for (let i = 0; i < reqs.length; i += node.maxBatch) {
        const part = reqs.slice(i, i + node.maxBatch);
        for (const r of part) recordRpc(r.method, node.url);
        const j = await post(node.url, part, 30000, fetchFn);
        if (!Array.isArray(j) || j.length !== part.length) throw new Error('batch_shape');
        for (const it of j) if (it.error || it.result == null) throw new Error(it.error ? JSON.stringify(it.error).slice(0, 120) : 'null_result');
        out.push(...j);
      }
      return out;
    } catch (e) { last = e; cool.set(node.url, Date.now() + 60_000); }
  }
  throw last || new Error('all nodes cooling');
}

const units = (hex) => {
  const v = BigInt(hex && hex !== '0x' ? hex.slice(0, 66) : '0x0');
  return Number(v / 10n ** 12n) / 1e6; // 18 位小数，保留 6 位
};

/** 查询 addresses 的余额。返回 {date,time,block,tokens,byAddress:{addr:[usdt,tp,tpOld]}}（全 0 的地址不写）。 */
export async function queryBalances(addresses, {pool = CALL_POOL, fetchFn = globalThis.fetch, nowMs = Date.now(), chunk = 240} = {}) {
  const cool = new Map();
  const [bn] = await batch([{jsonrpc: '2.0', id: 0, method: 'eth_blockNumber', params: []}], pool, fetchFn, cool);
  const block = bn.result;
  const byAddress = {};
  const list = [...new Set(addresses.map(a => String(a).toLowerCase()).filter(a => /^0x[0-9a-f]{40}$/.test(a)))];
  const per = Math.max(1, Math.floor(chunk / KEYS.length));
  for (let i = 0; i < list.length; i += per) {
    const part = list.slice(i, i + per);
    const reqs = [];
    part.forEach((a, k) => KEYS.forEach((t, j) => reqs.push({jsonrpc: '2.0', id: k * KEYS.length + j + 1, method: 'eth_call',
      params: [{to: TOKENS[t], data: '0x70a08231' + a.slice(2).padStart(64, '0')}, block]})));
    let res;
    for (let tries = 0; ; tries++) {
      try { res = await batch(reqs, pool, fetchFn, cool); break; }
      catch (e) { if (tries >= 2) throw e; cool.clear(); await new Promise(r => setTimeout(r, 3000)); }
    }
    const byId = new Map(res.map(x => [x.id, x.result]));
    part.forEach((a, k) => {
      const v = KEYS.map((t, j) => units(byId.get(k * KEYS.length + j + 1)));
      if (v.some(x => x > 0)) byAddress[a] = v;
    });
  }
  return {date: bjDate(nowMs), time: Math.floor(nowMs / 1000), block: parseInt(block, 16), tokens: KEYS, queried: list.length, byAddress};
}

/** 刷新流程里调用：到期就查（失败保留旧结果），然后把结果复制到 site/all/。永不抛错。返回 {queried:boolean,...} */
export async function refreshBalances({siteDir = 'site', addressesFile = path.join(siteDir, 'all', 'rows.json'), nowMs = Date.now()} = {}) {
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  let queried = false, why = 'not_due';
  if (balancesDue(prev, nowMs)) {
    try {
      const rows = JSON.parse(fs.readFileSync(addressesFile, 'utf8'));
      const list = (Array.isArray(rows) ? rows : rows.rows || []).map(r => r.address).filter(Boolean);
      const t0 = Date.now();
      const res = await queryBalances(list, {nowMs});
      fs.mkdirSync('data', {recursive: true});
      fs.writeFileSync(FILE, JSON.stringify(res));
      prev = res; queried = true; why = `ok ${res.queried} addrs ${Object.keys(res.byAddress).length} nonzero ${Math.round((Date.now() - t0) / 1000)}s`;
    } catch (e) { why = 'failed: ' + String(e?.message || e).slice(0, 160); }
  }
  console.log(`balances ${why}${prev ? ` (data ${prev.date} block ${prev.block})` : ''}`);
  if (prev) {
    try { fs.mkdirSync(path.join(siteDir, 'all'), {recursive: true}); fs.writeFileSync(path.join(siteDir, 'all', 'balances.json'), JSON.stringify(prev)); } catch {}
  }
  return {queried, why};
}
