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

export function writeDashboardSplit(dir, db) {
  const parts = splitDashboard(db);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(db));
  fs.writeFileSync(path.join(dir, 'data-core.json'), JSON.stringify(parts.core));
  fs.writeFileSync(path.join(dir, 'rows.json'), JSON.stringify(parts.rows));
  fs.writeFileSync(path.join(dir, 'tx.json'), JSON.stringify(parts.tx));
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
