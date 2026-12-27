// Split the dashboard JSON so the page can paint cards before loading rows/tx.
// Full data.json and snapshot YYYY-MM-DD.json are still written for compatibility.
import fs from 'fs';
import path from 'path';
import {slimTree} from './tree-payload.mjs';

const SNAP_JSON = /^\d{4}-\d{2}-\d{2}\.json$/;

export function splitDashboard(db) {
  const regions = db.regions;
  const core = {
    generatedAt: db.generatedAt,
    summary: db.summary,
    contracts: db.contracts,
    buyOrders: db.buyOrders || [],
    daily: db.daily || [],
    hourly: db.hourly || [],
    todayBeijing: db.todayBeijing,
    dailyBeijing: db.dailyBeijing || [],
    regionMeta: regions && {
      todayLabel: regions.todayLabel,
      root: regions.root,
      segments: (regions.segments || []).map(s => ({
        id: s.id, name: s.name, startId: s.startId, endId: s.endId, rows: s.rows,
      })),
    },
  };
  return {
    core,
    rows: { generatedAt: db.generatedAt, rows: db.rows || [], children: db.children || {} },
    tx: { generatedAt: db.generatedAt, tx: db.tx || [] },
  };
}

// Cloudflare Pages 单个文件上限 25 MiB；all/tx.json 2026-12-27 已 20M，再涨部署会失败、数据停更。
// tx 改为分片：tx-0.json、tx-1.json…每片不超过约 8 MiB，tx-index.json 列出分片顺序，
// 页面并行下载后按序拼回（顺序和原来整包一致）。tx.json 只留小存根（tx 为空 + shards 清单），
// 还开着旧页面的人读到空明细而不是报错，强刷后走分片；构建期读者用 readTxPayload 读分片。
export const TX_SHARD_BYTES = 8 * 1024 * 1024;

export function writeTxShards(dir, generatedAt, tx, shardBytes = TX_SHARD_BYTES) {
  const shards = [];
  let items = [], bytes = 0;
  const flush = () => {
    const name = `tx-${shards.length}.json`;
    fs.writeFileSync(path.join(dir, name),
      `{"generatedAt":${JSON.stringify(generatedAt ?? null)},"tx":[${items.join(',')}]}`);
    shards.push(name);
    items = []; bytes = 0;
  };
  for (const t of tx || []) {
    const s = JSON.stringify(t);
    const n = Buffer.byteLength(s) + 1; // +1 逗号
    if (items.length && bytes + n > shardBytes) flush();
    items.push(s); bytes += n;
  }
  if (items.length || !shards.length) flush();
  const index = {generatedAt, count: (tx || []).length, shards};
  fs.writeFileSync(path.join(dir, 'tx-index.json'), JSON.stringify(index));
  fs.writeFileSync(path.join(dir, 'tx.json'), JSON.stringify({generatedAt, tx: [], ...index}));
  return index;
}

// 构建期读 tx：有分片索引就按序拼分片，没有就退回旧的整包 tx.json（测试/旧目录）。
export function readTxPayload(dir) {
  const idxP = path.join(dir, 'tx-index.json');
  if (fs.existsSync(idxP)) {
    const idx = JSON.parse(fs.readFileSync(idxP, 'utf8'));
    const tx = [];
    for (const name of idx.shards || []) {
      const j = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      for (const t of j.tx || []) tx.push(t);
    }
    return {generatedAt: idx.generatedAt, tx};
  }
  return JSON.parse(fs.readFileSync(path.join(dir, 'tx.json'), 'utf8'));
}

export function writeDashboardSplit(dir, db, {txShardBytes} = {}) {
  const parts = splitDashboard(db);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(db));
  fs.writeFileSync(path.join(dir, 'data-core.json'), JSON.stringify(parts.core));
  fs.writeFileSync(path.join(dir, 'rows.json'), JSON.stringify(parts.rows));
  writeTxShards(dir, db.generatedAt, parts.tx.tx, txShardBytes);
  // 推荐奖励逐笔（奖励明细查询用，按需加载）
  if (Array.isArray(db.refRewards)) {
    fs.writeFileSync(path.join(dir, 'refrewards.json'), JSON.stringify({generatedAt: db.generatedAt, refRewards: db.refRewards}));
    // 按推荐人地址的第一位十六进制字符拆成 16 份（查询只下载自己那一份，每份约 1/16）；refrewards.json 暂留给还开着旧页面的人。
    for (const [c, list] of Object.entries(shardRefRewards(db.refRewards))) fs.writeFileSync(path.join(dir, `refrewards-${c}.json`), JSON.stringify({generatedAt: db.generatedAt, refRewards: list}));
  }
  fs.writeFileSync(path.join(dir, 'tree.json'), JSON.stringify(slimTree(db)));
}

export function writeSnapshotSidecars(dir, snap) {
  if (!snap || !snap.date) return;
  const tx = snap.tx || [];
  const core = { ...snap };
  delete core.tx;
  fs.writeFileSync(path.join(dir, `${snap.date}.core.json`), JSON.stringify(core));
  fs.writeFileSync(path.join(dir, `${snap.date}.tx.json`), JSON.stringify({ date: snap.date, tx }));
}

export function writeSnapshotSidecarsInDir(dir) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!SNAP_JSON.test(f)) continue;
    const snap = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    writeSnapshotSidecars(dir, snap);
    n++;
  }
  return n;
}

export const JSON_CACHE = 'public, max-age=30, stale-while-revalidate=300';
export const SNAP_CACHE = 'public, max-age=300, stale-while-revalidate=86400';

// 推荐奖励按推荐人地址第一位（0-9a-f）分 16 份；没有记录的也写空文件，页面按地址取份时不会 404。
export function shardRefRewards(list) {
  const out = Object.fromEntries('0123456789abcdef'.split('').map((c) => [c, []]));
  for (const x of list || []) { const c = String(x.referrer || '')[2]; if (out[c]) out[c].push(x); }
  return out;
}
