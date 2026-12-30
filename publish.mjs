// Incremental refresh + Cloudflare Pages snapshot deploy. Read-only on chain.
// Usage: node publish.mjs [--force] [--no-index] [--no-deploy]
// Deploys when new logs, pending figures, or frozen snapshots change — not when only the cut block advances.
// Cloudflare error 10429 waits and retries; other errors do not retry.
import fs from 'fs';
import path from 'path';
import {spawnSync} from 'child_process';
import {fileURLToPath} from 'url';
import {runIndexer} from './indexer.mjs';
import {processAll} from './process.mjs';
import {notifyNewBuyOrders} from './lib/buy-order-notifier.mjs';
import {writeAll} from './exporter.mjs';
import {buildStandalone} from './standalone.mjs';
import {generateSnapshots, attachPendingToNewSnapshots} from './snapshots.mjs';
import {writeSnapshotRegions} from './regions.mjs';
import {todayUmbrellaByAddress, buildTodayUmbrellaJson} from './lib/today-umbrella.mjs';
import {writePendingSidecars} from './lib/pending-sidecar.mjs';
import {correctPendingDeltas} from './lib/correct-pending-deltas.mjs';
import {buildAllView} from './merge-all.mjs';
import {writeQaStats} from './lib/qa-stats.mjs'; // Agnes 看板问答数据 site/all/bot/qa-stats.json
import {writeContractBalances} from './lib/contract-balances.mjs'; // 合约留存余额 site/all/bot/contract-balances.json
import {writeTeamReport} from './lib/team-report.mjs'; // 业绩播报机器人数据 site/all/bot/teams.json // 全部数据 view -> site/all (see ALL-VIEW.md)
import {writeDashboardSplit, writeSnapshotSidecarsInDir} from './lib/split-payload.mjs';
import {copyPublicAssets} from './lib/public-assets.mjs';
import {siteFigures, deployNeeded, writeRefreshMeta, readRefreshMeta} from './lib/pending-refresh.mjs';
import {resetRpcStats, logRpcStats} from './lib/rpc-stats.mjs';
import {applyRpcMode, reportRpcRun} from './lib/rpc-mode-client.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// New-contract dataset (isolated index in v2/) is published under /v2/ of the same site.
// Old and new are separate files; the page's 旧合约/新合约 switch loads exactly one of them. Totals are never mixed.
// GitHub Actions (or TP_BUILD_V2=1): publish.mjs first refreshes v2/ (index + build, never deploys) and then
// reads v2/site. On the box the separate v2 loop hands off /workspace/tp-dashboard-v2/published/current.
const IN_ACTIONS = process.env.GITHUB_ACTIONS === 'true';
export const BUILD_V2 = IN_ACTIONS || process.env.TP_BUILD_V2 === '1';
export const V2_DIR = path.join(ROOT, 'v2');
export const V2_SITE = process.env.TP_V2_SITE || (BUILD_V2 ? path.join(V2_DIR, 'site') : '/workspace/tp-dashboard-v2/published/current');
// Deploying without /v2 would wipe the 新合约 view from the live site, so Actions refuses to deploy without it.
process.env.TP_V2_SITE = V2_SITE; // merge-all.mjs standalone/children read the same v2 dir
export const REQUIRE_V2 = BUILD_V2 || process.env.TP_REQUIRE_V2 === '1';
function v2Summary(){ try{ return JSON.parse(fs.readFileSync(path.join(V2_SITE, 'summary.json'))); }catch{ return null; } }

// Copies committed seed files into data/ when the restored index lacks them, so a cold Actions run
// does not recompute frozen days or pending starts from history. Never overwrites existing files.
export function installSeeds(seedDir = path.join(ROOT, 'seed'), dataDir = path.join(ROOT, 'data')) {
  let n = 0;
  // Core index (state + logs + block times) only when there is no index at all; the indexer then reads the tail.
  const core = ['state.json', 'raw_logs.json', 'block_times.json'];
  if (core.every(f => fs.existsSync(path.join(seedDir, f))) && !fs.existsSync(path.join(dataDir, 'state.json'))) {
    fs.mkdirSync(dataDir, {recursive: true});
    for (const f of core) fs.copyFileSync(path.join(seedDir, f), path.join(dataDir, f));
    n += core.length;
  }
  for (const sub of ['pending_start', 'snapshots']) {
    const src = path.join(seedDir, sub);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(dataDir, sub);
    fs.mkdirSync(dest, {recursive: true});
    const files = fs.readdirSync(src).filter(f => f.endsWith('.json') && f !== 'index.json');
    for (const f of files) {
      if (fs.existsSync(path.join(dest, f))) continue;
      fs.copyFileSync(path.join(src, f), path.join(dest, f)); n++;
    }
    // snapshots/index.json: take the seed index only when it lists at least as many days as the local one.
    const si = path.join(src, 'index.json'), di = path.join(dest, 'index.json');
    if (fs.existsSync(si)) {
      let local = null; try { local = JSON.parse(fs.readFileSync(di)); } catch {}
      const seed = JSON.parse(fs.readFileSync(si));
      if (!local || (seed.days || []).length > (local.days || []).length) { fs.copyFileSync(si, di); n++; }
    }
  }
  if (n) console.log(`installed ${n} seed file(s) from ${path.relative(ROOT, seedDir) || seedDir}`);
  return n;
}

// Refresh the v2 dataset (index tail + process + build v2/site). v2/publish.mjs refuses to deploy.
export function refreshV2({noIndex = false} = {}) {
  installSeeds(path.join(ROOT, 'seed', 'v2'), path.join(V2_DIR, 'data'));
  for (const d of ['data', 'exports/snapshots']) fs.mkdirSync(path.join(V2_DIR, d), {recursive: true});
  const args = ['publish.mjs', '--no-deploy'];
  if (noIndex) args.push('--no-index');
  console.log('v2: refreshing new-contract dataset');
  const r = spawnSync(process.execPath, args, {cwd: V2_DIR, stdio: 'inherit', env: process.env, timeout: 45 * 60 * 1000});
  if (r.status !== 0) throw new Error(`v2 refresh failed (exit ${r.status}${r.error ? ', ' + r.error.message : ''})`);
  if (!fs.existsSync(path.join(V2_SITE, 'data.json'))) throw new Error('v2 refresh finished but ' + V2_SITE + '/data.json is missing');
  const s = v2Summary();
  console.log('v2: built, cut block', s?.dataCutBlock, 'cut time', s?.dataCutTime);
}

export const PROJECT = 'tp-dashboard';
export const ACCOUNT = '7561b56d30e5676bcb41c4ac059bcd55';
export const DEPLOY_ATTEMPTS = 4;

export function isCloudflareRateLimit(text) {
  return /\b10429\b/.test(String(text || ''));
}

// Milliseconds to wait before another attempt, or null when the caller should stop.
export function rateLimitBackoffMs(output, attempt, maxAttempts = DEPLOY_ATTEMPTS) {
  if (!isCloudflareRateLimit(output) || attempt >= maxAttempts) return null;
  return [20_000, 45_000, 90_000][Math.min(attempt - 1, 2)];
}

export function redactSecrets(text) {
  return String(text || '')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(authorization:\s*)\S+/gi, '$1[redacted]')
    .replace(/(CLOUDFLARE_API_TOKEN[_A-Z0-9]*\s*[=:]\s*)\S+/gi, '$1[redacted]')
    .replace(/((?:api[_-]?token|access[_-]?token)["']?\s*[=:]\s*["']?)\S+/gi, '$1[redacted]');
}

function sleepSync(ms) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const r = spawnSync('sleep', [String(seconds)], {stdio: 'ignore'});
  if (r.status !== 0) throw new Error('sleep failed');
}
const STATE = 'data/pages_state.json';
const HEADERS = `/*
  X-Content-Type-Options: nosniff
/index.html
  Cache-Control: public, max-age=60, stale-while-revalidate=300
/data.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/data-core.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/rows.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/tree.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/tx.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/tx-*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/summary.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/regions.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/bot/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
/snapshots/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=300, stale-while-revalidate=86400
/exports/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=60, stale-while-revalidate=300
/v2/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=30, stale-while-revalidate=300
`;

export function buildSite(db, snapInfo) {
  fs.mkdirSync('site/exports/snapshots', {recursive: true});
  fs.mkdirSync('site/snapshots', {recursive: true});
  // index.html + public/*.js (note-level.js, network-tree.js, …) + assets
  copyPublicAssets('site');
  writeDashboardSplit('site', db);
  fs.writeFileSync('site/summary.json', JSON.stringify({...db.summary, generatedAt: db.generatedAt, todayBeijing: db.todayBeijing, contracts: db.contracts}, null, 2));
  for (const f of ['addresses.csv', 'transactions.csv', 'daily.csv', 'tp_dashboard.xlsx', 'regions.csv', 'regions-today.csv', 'regions-segments.csv']) {
    if (fs.existsSync('exports/' + f)) fs.copyFileSync('exports/' + f, 'site/exports/' + f);
  }
  if (db.regions) {
    const slim = {
      generatedAt: db.regions.generatedAt, todayLabel: db.regions.todayLabel, root: db.regions.root,
      rootLive: db.regions.rootLive, segments: db.regions.segments, listed: db.regions.listed,
      listedPeriod: db.regions.listedPeriod, outside: db.regions.outside, outsideSum: db.regions.outsideSum,
      outsidePeriod: db.regions.outsidePeriod, checksum: db.regions.checksum, periodChecksum: db.regions.periodChecksum,
      integrity: db.regions.integrity, rows: db.regions.rows,
    };
    fs.writeFileSync('site/regions.json', JSON.stringify(slim));
  }
  if (fs.existsSync('data/snapshots/index.json')) {
    fs.copyFileSync('data/snapshots/index.json', 'site/snapshots/index.json');
    for (const f of fs.readdirSync('data/snapshots').filter(x => x.endsWith('.json') && x !== 'index.json')) {
      fs.copyFileSync('data/snapshots/' + f, 'site/snapshots/' + f);
    }
  }
  if (fs.existsSync('exports/snapshots')) {
    for (const f of fs.readdirSync('exports/snapshots')) {
      fs.copyFileSync('exports/snapshots/' + f, 'site/snapshots/' + f);
      fs.copyFileSync('exports/snapshots/' + f, 'site/exports/snapshots/' + f);
    }
  }
  writeSnapshotSidecarsInDir('site/snapshots');
  buildBotFiles(db);
  fs.rmSync('site/v2', {recursive: true, force: true});
  if (fs.existsSync(path.join(V2_SITE, 'data.json'))) {
    fs.cpSync(fs.realpathSync(V2_SITE), 'site/v2', {recursive: true, dereference: true});
    fs.writeFileSync('site/v2/index.html', '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=../?ds=new"><a href="../?ds=new">新合约看板</a>');
  } else console.error('WARN: v2 site missing at ' + V2_SITE + ' — /v2 not included');
  fs.writeFileSync('site/_headers', HEADERS);
  buildAllView({v2Dir: V2_SITE}); // 全部数据 (旧合约 + 新合约真实新增) -> site/all/*, never throws
  try { const w = writePendingSidecars('site'); console.log('pending sidecars', JSON.stringify(w)); } catch (e) { console.error('WARN pending sidecars failed (定格 待领取 shows —):', e?.message || e); }
  try {
    const rep = correctPendingDeltas({dataDir: null, v2DataDir: null, v2SiteDir: null, siteDir: 'site'});
    console.log('pending deltas corrected', rep.map(r => `${r.date}:${r.before?.pendingUsdtDelta}->${r.after?.pendingUsdtDelta}`).slice(0, 30).join(', ') || 'none');
  } catch (e) { console.error('WARN pending delta correction failed:', e?.message || e); }
}


// Compact per-address / summary files for the Telegram bot (small JSON, cheap to parse in a Worker).
export function buildBotFiles(db) {
  const BJ = 8 * 3600;
  const bjDate = ts => new Date((ts + BJ) * 1000).toISOString().slice(0, 10);
  fs.rmSync('site/bot', {recursive: true, force: true});
  fs.mkdirSync('site/bot/a', {recursive: true});
  const byA = new Map(db.rows.map(r => [r.address, r]));
  const perDay = {};
  const txBy = {};
  for (const t of db.tx) {
    (txBy[t.address] ??= []).push(t);
    if (t.type === 'foundation') continue;
    const d = bjDate(t.time);
    const m = (perDay[t.address] ??= {});
    const x = (m[d] ??= {date: d, usdt: 0, usdtOut: 0, tp: 0, bind: 0});
    if (t.type === 'subscribe' || t.type === 'node') x.usdt += t.amount;
    else if (t.type === 'usdt_out') x.usdtOut += t.amount;
    else if (t.type === 'tp_out') x.tp += t.amount;
    else if (t.type === 'bind') x.bind++;
  }
  const umbrella = todayUmbrellaByAddress(db);
  const slim = r => r && ({address: r.address, referrer: r.referrer, directCount: r.directCount, teamCount: r.teamCount, personalUsdt: r.personalUsdt, teamUsdt: r.teamUsdt, personalNodeUsdt: r.personalNodeUsdt, teamNodeUsdt: r.teamNodeUsdt, personalNodeCount: r.personalNodeCount, selfNodeCount: r.selfNodeCount ?? r.personalNodeCount, teamNodeCount: r.teamNodeCount, umbrellaNodeCount: r.umbrellaNodeCount, personalWithdraw: r.personalWithdraw, teamWithdraw: r.teamWithdraw, personalPendingUsdt: r.personalPendingUsdt, teamPendingUsdt: r.teamPendingUsdt, tpReceived: r.tpReceived, teamTpReceived: r.teamTpReceived, personalPendingTp: r.personalPendingTp, teamPendingTp: r.teamPendingTp, personalLockedTp: r.personalLockedTp});
  for (const r of db.rows) {
    const up = []; let x = r.referrer;
    while (x && up.length < 10) { up.push(x); x = byA.get(x)?.referrer; }
    const directs = (db.children[r.address] || []).map(c => slim(byA.get(c))).sort((a, b) => (b.teamUsdt + b.personalUsdt) - (a.teamUsdt + a.personalUsdt));
    const days = Object.values(perDay[r.address] || {}).sort((a, b) => a.date < b.date ? -1 : 1).map(d => ({...d, usdt: +d.usdt.toFixed(6), usdtOut: +d.usdtOut.toFixed(6), tp: +d.tp.toFixed(6)}));
    const dayU = umbrella[r.address] || {todayUmbrellaUsdt: 0, todayUmbrellaReg: 0};
    const out = {...r, ...dayU, uplines: up, directsTotal: directs.length, directs: directs.slice(0, 50), daily: days,
      recentTx: (txBy[r.address] || []).slice(0, 15).map(t => ({time: t.time, type: t.type, typeCn: t.typeCn, amount: t.amount, token: t.token, tx: t.tx}))};
    fs.writeFileSync(`site/bot/a/${r.address}.json`, JSON.stringify(out));
  }
  const top = by => [...db.rows].sort((a, b) => b[by] - a[by]).slice(0, 30).map(slim);
  fs.writeFileSync('site/bot/top.json', JSON.stringify({generatedAt: db.generatedAt, dataCutTime: db.summary.dataCutTime, byTeamUsdt: top('teamUsdt'), byPersonalUsdt: top('personalUsdt'), byTeamCount: top('teamCount'), byDirectCount: top('directCount')}));
  fs.writeFileSync('site/bot/recent.json', JSON.stringify({dataCutTime: db.summary.dataCutTime, tx: db.tx.slice(0, 50).map(t => ({time: t.time, type: t.type, typeCn: t.typeCn, address: t.address, amount: t.amount, token: t.token, tx: t.tx}))}));
  fs.writeFileSync('site/bot/daily.json', JSON.stringify({timezone: 'UTC+8', days: db.dailyBeijing}));
  fs.writeFileSync('site/bot/today.json', JSON.stringify(buildTodayUmbrellaJson(db)));
  if (db.regions) {
    const slimSeg = s => ({id:s.id,name:s.name,startId:s.startId,endId:s.endId,rows:s.rows,live:s.live,period:s.period});
    fs.writeFileSync('site/bot/regions.json', JSON.stringify({
      generatedAt: db.regions.generatedAt, todayLabel: db.regions.todayLabel, root: db.regions.rootLive,
      segments: (db.regions.segments||[]).map(slimSeg), listed: db.regions.listed, listedPeriod: db.regions.listedPeriod,
      checksum: db.regions.checksum, periodChecksum: db.regions.periodChecksum, integrity: db.regions.integrity,
      outside: db.regions.outside, outsideSum: db.regions.outsideSum,
      topIndep: [...(db.regions.rows||[])].sort((a,b)=>b.indepUsdt-a.indepUsdt).slice(0,20).map(r=>({id:r.id,address:r.address,segmentName:r.segmentName,label:r.label,personalUsdt:r.personalUsdt,teamUsdt:r.teamUsdt,indepUsdt:r.indepUsdt,indepRegs:r.indepRegs,indepWithdraw:r.indepWithdraw,indepTp:r.indepTp,indepPendingUsdt:r.indepPendingUsdt,indepPendingTp:r.indepPendingTp})),
    }));
  }
  if (fs.existsSync('data/snapshots')) {
    for (const f of fs.readdirSync('data/snapshots').filter(x => /^\d{4}-\d{2}-\d{2}\.json$/.test(x))) {
      const s = JSON.parse(fs.readFileSync('data/snapshots/' + f));
      fs.writeFileSync(`site/bot/snap-${s.date}.json`, JSON.stringify({date: s.date, cutLabel: s.cutLabel, lastBlock: s.lastBlock, lastTime: s.lastTime, frozenAt: s.frozenAt, day: s.day, cumulative: s.cumulative, topDayRows: s.dayRows.slice(0, 30), dayAddressCount: s.dayRows.length}));
    }
  }
}

// Cloudflare Pages 免费套餐每次部署最多 20,000 个文件（12-09 地址数增长后超限，部署全部失败）。
// 每个地址一份的机器人文件只需要根目录 bot/a（机器人、查询服务器都读根目录）；all / old / v2 下的同名副本没人读，部署前删掉。
export function pruneDuplicateAddressFiles(siteDir = path.join(ROOT, 'site')) {
  let removed = 0;
  for (const d of ['all/bot/a', 'old/bot/a', 'v2/bot/a']) {
    const p = path.join(siteDir, d);
    if (!fs.existsSync(p)) continue;
    removed += fs.readdirSync(p).length;
    fs.rmSync(p, {recursive: true, force: true});
  }
  let count = 0;
  const walk = (p) => { for (const e of fs.readdirSync(p, {withFileTypes: true})) { if (e.isDirectory()) walk(path.join(p, e.name)); else count++; } };
  if (fs.existsSync(siteDir)) walk(siteDir);
  console.log(`site files=${count} (removed duplicate address files=${removed}, Pages limit 20000)`);
  if (count > 19000) console.error(`WARN site files ${count} close to Cloudflare Pages 20000-file limit`);
  const big = pruneOversizeFiles(siteDir);
  const files = count - big.dropped.length;
  const warn = limitWarning(files, big.near);
  if (warn) console.error('WARN deploy limits: ' + warn);
  // 给刷新心跳用（workflow 最后一步读它，机器人据此提前私聊主人）；'' = 量过、没有接近限额。
  try { fs.writeFileSync(LIMITS_FILE, JSON.stringify({files, warn})); } catch {}
  return {count: files, removed, ...big};
}

// 提前报警（2026-12-11 用户要求「预防再撞上限」）：文件数 ≥ 18,000，或有不会被自动去掉的单个文件 ≥ 20 MiB，
// 就把一句话写进刷新心跳，机器人私聊主人。部署前就知道，不用等到真正失败。
export const LIMITS_FILE = path.join(ROOT, 'deploy-limits.json');
export const WARN_FILES_AT = 18000;
export const WARN_FILE_BYTES = 20 * 1024 * 1024;
export function limitWarning(files, near = []) {
  const parts = [];
  if (files >= WARN_FILES_AT) parts.push(`文件数 ${files}（上限 20000）`);
  for (const [f, n] of near.slice(0, 3)) parts.push(`${f} ${(n / 1048576).toFixed(1)}M（单个文件上限 25M）`);
  return parts.join('；');
}

// Cloudflare Pages 单个文件最大 25 MiB（12-10 00:20 起 all/data.json 达到 25 MiB，部署全部失败）。
// 完整 data.json 只是兼容用：页面先读 data-core.json + rows.json + tx 分片（tx-index.json + tx-N.json，tx.json 只是存根），只有这些读失败才退回 data.json，
// 机器人 / 查询服务器都不读它。所以超限时，有拆分文件的目录就不部署它的 data.json。
export const PAGES_FILE_LIMIT = 25 * 1024 * 1024;
export const DROP_FULL_JSON_AT = 24 * 1024 * 1024;
export function pruneOversizeFiles(siteDir = path.join(ROOT, 'site')) {
  const sizes = [];
  const walk = (p) => { for (const e of fs.readdirSync(p, {withFileTypes: true})) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else sizes.push([path.relative(siteDir, f), fs.statSync(f).size]); } };
  if (fs.existsSync(siteDir)) walk(siteDir);
  sizes.sort((a, b) => b[1] - a[1]);
  const mb = (n) => (n / 1048576).toFixed(1) + 'M';
  console.log('site largest ' + sizes.slice(0, 5).map(([f, n]) => `${f}=${mb(n)}`).join(' ') + ' (Pages file limit 25M)');
  const dropped = [];
  for (const [rel, n] of sizes) {
    if (n < DROP_FULL_JSON_AT || path.basename(rel) !== 'data.json') continue;
    const dir = path.join(siteDir, path.dirname(rel));
    if (!['data-core.json', 'rows.json', 'tx.json'].every(x => fs.existsSync(path.join(dir, x)))) continue;
    fs.rmSync(path.join(siteDir, rel));
    dropped.push(rel);
    console.log(`dropped ${rel} (${mb(n)}) before deploy: page uses data-core/rows/tx`);
  }
  const over = sizes.filter(([f, n]) => n >= PAGES_FILE_LIMIT && !dropped.includes(f));
  if (over.length) console.error('WARN files over Pages 25M limit: ' + over.map(([f, n]) => `${f}=${mb(n)}`).join(' '));
  else for (const [f, n] of sizes) if (n >= 20 * 1048576 && !dropped.includes(f)) console.error(`WARN ${f} ${mb(n)} close to Pages 25M file limit`);
  // 接近 25M、又不会被上面自动去掉的文件（有拆分文件的 data.json 到 24M 会自动去掉，不算）
  const droppable = (rel) => path.basename(rel) === 'data.json' && ['data-core.json', 'rows.json', 'tx.json'].every(x => fs.existsSync(path.join(siteDir, path.dirname(rel), x)));
  const near = sizes.filter(([f, n]) => n >= WARN_FILE_BYTES && !dropped.includes(f) && !droppable(f));
  return {dropped, over: over.map(([f]) => f), near};
}

// 主站：旧 Cloudflare 账户（和机器人同一个账户）。
// 备用站（2026-12-18 起）：新的免费账户 tp-dashboard-383.pages.dev，每次部署主站后再部署一份。
// 备用站只读，数据由 scripts/kv-sync-backup.sh 从主站复制；备用站部署失败只警告，不影响主站。
function wranglerPagesDeploy({account, token, message}) {
  let lastOut = '';
  let lastStatus = null;
  for (let attempt = 1; attempt <= DEPLOY_ATTEMPTS; attempt++) {
    const r = spawnSync('npx', [
      'wrangler', 'pages', 'deploy',
      '--project-name', PROJECT,
      // 预览：非 main 分支的手动运行部署到 Pages 预览别名（PAGES_BRANCH=test → test.tp-dashboard-aeg.pages.dev），不动正式站。
      '--branch', process.env.PAGES_BRANCH || 'main',
      '--commit-dirty=true',
      '--commit-message', message || 'tp snapshot update',
    ], {
      cwd: ROOT,
      env: {...process.env, CLOUDFLARE_ACCOUNT_ID: account, CI: 'true', CLOUDFLARE_API_TOKEN: token},
      encoding: 'utf8',
      timeout: 180000,
      maxBuffer: 20 * 1024 * 1024,
    });
    lastStatus = r.status;
    lastOut = redactSecrets((r.stdout || '') + (r.stderr || '') + (r.error ? `\n${r.error.message}` : ''));
    fs.mkdirSync('data', {recursive: true});
    fs.appendFileSync('data/publish.log', `\n===== ${new Date().toISOString()} account=${account.slice(0, 6)} attempt=${attempt} exit=${r.status} =====\n${lastOut}\n`);
    if (r.status === 0) {
      const m = lastOut.match(/https:\/\/[a-z0-9.-]+\.pages\.dev[^\s]*/g) || [];
      return {out: lastOut, urls: [...new Set(m)]};
    }
    const wait = rateLimitBackoffMs(lastOut, attempt);
    if (wait == null) break;
    console.error(`Cloudflare rate limit 10429; waiting ${Math.round(wait / 1000)}s before retry ${attempt + 1}/${DEPLOY_ATTEMPTS}`);
    sleepSync(wait);
  }
  throw new Error('wrangler pages deploy failed (exit ' + lastStatus + '): ' + lastOut.slice(-2000));
}

// wrangler.toml 里 KV 编号换成备用账户的，部署完马上改回（同一进程内，不提交）。
export function withKvId(toml, kvId) {
  return toml.replace(/^id = "[0-9a-f]+"/m, `id = "${kvId}"`);
}

export function deployBackup(message) {
  const account = process.env.TP_BACKUP_ACCOUNT_ID || '';
  const token = process.env.TP_BACKUP_TOKEN || '';
  const kvId = process.env.TP_BACKUP_KV_ID || '';
  if (!account || !token || !/^[0-9a-f]{32}$/.test(kvId)) {
    console.log('backup deploy skipped: TP_BACKUP_* not set');
    return null;
  }
  const tomlPath = path.join(ROOT, 'wrangler.toml');
  const orig = fs.readFileSync(tomlPath, 'utf8');
  try {
    fs.writeFileSync(tomlPath, withKvId(orig, kvId));
    const r = wranglerPagesDeploy({account, token, message});
    console.log('backup deployed', r.urls);
    return r;
  } catch (e) {
    console.error('WARN backup deploy failed (primary unaffected):', String(e.message || e).slice(-800));
    return null;
  } finally {
    fs.writeFileSync(tomlPath, orig);
  }
}

export function deployPages(message) {
  pruneDuplicateAddressFiles();
  const token = process.env.CLOUDFLARE_API_TOKEN_2 || process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw new Error('CLOUDFLARE_API_TOKEN is not set; refusing to deploy');
  const r = wranglerPagesDeploy({account: ACCOUNT, token, message});
  deployBackup(message);
  return r;
}

const LOCK_DIR = 'data/refresh.lock.dir';
export const LOCK_ATTEMPTS = 5;

function pidIsAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch { return false; }
}

function lockHeldByLiveProcess(lockDir, isAlive) {
  try {
    const pid = Number(fs.readFileSync(path.join(lockDir, 'pid'), 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) return false;
    return isAlive(pid);
  } catch {
    return false;
  }
}

// Directory lock so the local API and the on-box updater cannot index at once.
// Actions sets CI=true and already serializes runs, so the directory lock is skipped there.
// Recovery is a bounded loop: a missing data/ directory or a lock that cannot be
// removed must not recurse.
export function tryLock({
  lockDir = LOCK_DIR,
  pid = process.pid,
  maxAttempts = LOCK_ATTEMPTS,
  ci = process.env.CI === 'true',
  isAlive = pidIsAlive,
  removeLock = (dir) => fs.rmSync(dir, {recursive: true, force: true}),
} = {}) {
  fs.mkdirSync(path.dirname(lockDir), {recursive: true});
  if (ci) return true;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('tryLock maxAttempts must be a positive integer');
  }
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let created = false;
    try {
      fs.mkdirSync(lockDir);
      created = true;
      fs.writeFileSync(path.join(lockDir, 'pid'), String(pid));
      return true;
    } catch {
      if (!created && lockHeldByLiveProcess(lockDir, isAlive)) return false;
      try {
        removeLock(lockDir);
      } catch {
        if (attempt === maxAttempts) {
          throw new Error(`could not acquire refresh lock at ${lockDir} after ${maxAttempts} attempts`);
        }
      }
    }
  }
  throw new Error(`could not acquire refresh lock at ${lockDir} after ${maxAttempts} attempts`);
}

function unlock(){ try{ fs.rmSync(LOCK_DIR,{recursive:true,force:true}); }catch{} }

// Lock any newly frozen settlement days (結算) right after a deploy. The API writes each day once into KV
// (settle:day:<date>) and never overwrites; nothing settlement-related goes into static files.
async function lockSettlements() {
  if (process.env.TP_SETTLE_TICK === '0') return;
  const url = (process.env.TP_SETTLE_URL || 'https://tp-dashboard-aeg.pages.dev') + '/api/settle';
  try {
    for (let i = 0; i < 4; i++) {
      const headers = {'content-type': 'application/json'};
      if (process.env.RPC_PIPELINE_TOKEN) headers['X-Pipeline-Token'] = process.env.RPC_PIPELINE_TOKEN;
      const r = await fetch(url, {method: 'POST', headers, body: JSON.stringify({op: 'tick'}), signal: AbortSignal.timeout(60000)});
      const j = await r.json().catch(() => ({}));
      console.log('settle tick', r.status, JSON.stringify(j));
      if (!r.ok || !j.remaining) break;
    }
  } catch (e) { console.log('settle tick failed (will retry next run):', e.message); }
}

export async function publish({force = false, noIndex = false, noDeploy = false} = {}) {
  if(!tryLock()){ console.log('refresh already running, skip'); const db=JSON.parse(fs.readFileSync('data/db.json')); return {db, deploy:null, changed:false, deployErr:null, skipped:true}; }
  let rpcRes = null, rpcOk = true;
  try {
  rpcRes = await applyRpcMode({force});
  resetRpcStats();
  if (BUILD_V2) refreshV2({noIndex});
  if (IN_ACTIONS || process.env.TP_INSTALL_SEEDS === '1') installSeeds();
  for (const d of ['data', 'exports/snapshots']) fs.mkdirSync(d, {recursive: true});
  const hadPreviousIndex = fs.existsSync('data/state.json');
  const previousIndex = hadPreviousIndex ? JSON.parse(fs.readFileSync('data/state.json', 'utf8')) : null;
  const oldIndex = !noIndex ? await runIndexer() : {added: 0};
  const db = await processAll();
  if (!noIndex && previousIndex) {
    const notifications = await notifyNewBuyOrders(db.tx, {fromBlock: Number(previousIndex.last), hadPreviousIndex});
    if (notifications.candidates) console.log('buy-order notifications', notifications);
  }
  writeAll(db);
  buildStandalone(db);
  const snapInfo = generateSnapshots(db, {force: process.argv.includes('--force-snapshots')});
  if (snapInfo.created.length) {
    console.log('frozen snapshots', snapInfo.created.join(','));
    const bt = JSON.parse(fs.readFileSync('data/block_times.json'));
    // 定格文件已落盘；待领取附着是全量扫描，超时不拖部署，下一轮 sidecar 补。
    try {
      const {withDeadline} = await import('./lib/pending-refresh.mjs').catch(() => import('../lib/pending-refresh.mjs'));
      await withDeadline(attachPendingToNewSnapshots(snapInfo.created, {blockTimes: bt}), 10 * 60 * 1000, 'attach pending');
    } catch (e) { console.error('WARN attach pending 未完成，定格先行:', e?.message || e); }
  }
  const regionSnaps = writeSnapshotRegions();
  if (regionSnaps.length) console.log('region snapshots', regionSnaps.join(','));
  try {
    const src = correctPendingDeltas({siteDir: null});
    if (src.length) console.log('pending deltas (source snaps)', src.map(r => `${r.date}:${r.before?.pendingUsdtDelta}->${r.after?.pendingUsdtDelta}`).join(', '));
  } catch (e) { console.error('WARN source pending delta correction failed:', e?.message || e); }
  buildSite(db, snapInfo);
  writeQaStats('site'); // 按天统计（不需要备注），失败只记日志，不影响看板
  await writeContractBalances('site'); // 链上余额，读失败只记日志，不影响看板
  await writeTeamReport('site'); // 需要备注（RPC_PIPELINE_TOKEN 只读），失败只记日志，不影响看板
  const prev = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE)) : {};
  const v2cut = v2Summary()?.dataCutBlock ?? null;
  const snapDates = (snapInfo.index||[]).map(d=>d.date);
  const figures = siteFigures(db, snapInfo, v2Summary());
  const v2Meta = readRefreshMeta(path.join(V2_DIR, 'data', 'refresh_meta.json'));
  const oldAdded = Number(oldIndex?.added || 0);
  const v2Added = Number(v2Meta?.addedLogs || 0);
  writeRefreshMeta(path.join(ROOT, 'data', 'refresh_meta.json'), {
    addedLogs: oldAdded,
    pendingMode: db.summary.pendingMode,
    pendingReason: db.summary.pendingReason,
    pendingQueried: db.summary.pendingQueried,
    pendingUsdt: db.summary.pendingUsdt,
    pendingTp: db.summary.pendingTp,
    dataCutBlock: db.summary.dataCutBlock,
    v2AddedLogs: v2Added,
    v2PendingReason: v2Meta?.pendingReason,
    v2PendingQueried: v2Meta?.pendingQueried,
  });
  logRpcStats('old');
  const decision = deployNeeded({force, oldAdded, v2Added, prev, snapDates, figures});
  const changed = decision.needed;
  console.log(`refresh meta oldAdded=${oldAdded} v2Added=${v2Added} old pending=${db.summary.pendingReason}/${db.summary.pendingQueried} v2 pending=${v2Meta?.pendingReason}/${v2Meta?.pendingQueried} deploy=${decision.reason}`);
  let deploy = null;
  let deployErr = null;
  if (!noDeploy && changed && REQUIRE_V2 && !fs.existsSync('site/v2/data.json')) {
    const e = new Error('refusing to deploy: site/v2 is missing and the live site would lose the 新合约 view');
    console.error(e.message);
    return {db, deploy: null, changed: true, deployErr: e};
  }
  if (!noDeploy && changed && REQUIRE_V2 && !fs.existsSync('site/all/data.json')) {
    const e = new Error('refusing to deploy: site/all is missing and the live site would lose the 全部数据 view');
    console.error(e.message);
    return {db, deploy: null, changed: true, deployErr: e};
  }
  if (!noDeploy && changed) {
    const msg = `block ${db.summary.dataCutBlock} cut ${db.summary.dataCutTime}`;
    try {
      deploy = deployPages(msg);
      const st = {
        dataCutBlock: db.summary.dataCutBlock,
        dataCutTime: db.summary.dataCutTime,
        v2DataCutBlock: v2cut,
        generatedAt: db.generatedAt,
        deployedAt: Math.floor(Date.now() / 1000),
        urls: deploy.urls,
        snapshotDates: snapDates,
        figures,
      };
      fs.writeFileSync(STATE, JSON.stringify(st, null, 2));
      console.log('deployed', st);
      await lockSettlements();
    } catch (e) {
      deployErr = e;
      console.error(e);
    }
  } else {
    console.log(noDeploy ? 'site built, deploy skipped' : `skip deploy: ${decision.reason} (cut block ${db.summary.dataCutBlock})`);
  }
  return {db, deploy, changed: !noDeploy && changed, deployErr};
  } catch (e) { rpcOk = false; throw e; }
  finally {
    await reportRpcRun(rpcRes, {ok: rpcOk, files: [path.join(ROOT, 'data', 'rpc_stats_old.json'), path.join(V2_DIR, 'data', 'rpc_stats_v2.json')]});
    unlock();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = new Set(process.argv.slice(2));
  publish({force: args.has('--force'), noIndex: args.has('--no-index'), noDeploy: args.has('--no-deploy')})
    .then(r => { if (r.deployErr) process.exit(1); })
    .catch(e => { console.error(e); process.exit(1); });
}
