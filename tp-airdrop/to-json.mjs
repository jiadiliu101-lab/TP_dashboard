#!/usr/bin/env node
// 把 airdrop-snapshot.mjs 生成的「TP空投清单_YYYY-MM-DD.csv」转成独立空投模块用的 JSON / CSV，写到 airdrop/。
// 用法：node tp-airdrop/to-json.mjs <TP空投清单_YYYY-MM-DD.csv> [输出目录=airdrop]
// 只含地址 + 持币 + 空投数量（链上公开数据），不含备注 / 层级（那些在页面里用登录会话现算）。
import fs from 'fs';
import path from 'path';

const [src, outArg] = process.argv.slice(2);
if (!src) { console.error('用法: node tp-airdrop/to-json.mjs <空投清单.csv> [输出目录]'); process.exit(2); }
const out = outArg || 'airdrop';
const date = (src.match(/(\d{4}-\d{2}-\d{2})/) || [])[1];
if (!date) { console.error('文件名里没有日期 YYYY-MM-DD'); process.exit(2); }

const milli = s => { const [i, f = ''] = String(s).trim().split('.'); return BigInt(i) * 1000n + BigInt((f + '000').slice(0, 3)); };
const fmt = m => `${m / 1000n}.${(m % 1000n).toString().padStart(3, '0')}`;

const rows = [];
for (const line of fs.readFileSync(src, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
  const c = line.split(',');
  if (!/^0x[0-9a-fA-F]{40}$/.test(c[1] || '')) continue;
  rows.push({ address: c[1].toLowerCase(), hold: c[2], amount: c[3] });
}
if (!rows.length) { console.error('没有读到任何地址'); process.exit(1); }
const total = rows.reduce((s, r) => s + milli(r.amount), 0n);

const doc = {
  date, token: 'TP', contract: '0x85302fedc4a4da4acd2b006425fbbf4cd1b53449', chain: 'BSC',
  snapshot: `北京时间 ${date} 00:00`, count: rows.length, total: fmt(total), rows,
};
fs.mkdirSync(path.join(out, 'days'), { recursive: true });
const json = JSON.stringify(doc, null, 1) + '\n';
fs.writeFileSync(path.join(out, 'days', `${date}.json`), json);
fs.writeFileSync(path.join(out, 'latest.json'), json);
const csv = 'address,amount\n' + rows.map(r => `${r.address},${r.amount}`).join('\n') + '\n';
fs.writeFileSync(path.join(out, 'latest.csv'), csv);
// 日期索引（页面用来选日期）
const idxFile = path.join(out, 'index.json');
let idx = { days: [] };
try { idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')); } catch {}
idx.days = [...new Set([...(idx.days || []), date])].sort();
idx.latest = idx.days[idx.days.length - 1];
fs.writeFileSync(idxFile, JSON.stringify(idx) + '\n');
console.log(`${date}: ${rows.length} 个地址，合计 ${fmt(total)} TP`);
