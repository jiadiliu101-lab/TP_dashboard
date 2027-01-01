// Incremental refresh + Cloudflare Pages snapshot deploy. Read-only on chain.
// Usage: node publish.mjs [--force] [--no-index] [--no-deploy]
import fs from 'fs';
if(!process.argv.includes('--no-deploy')){console.error('V2 workspace: deploy disabled; run with --no-deploy only');process.exit(2);}
import {spawnSync} from 'child_process';
import {runIndexer} from './indexer.mjs';
import {processAll} from './process.mjs';
import {writeRefreshMeta} from '../lib/pending-refresh.mjs';
import {resetRpcStats, logRpcStats} from '../lib/rpc-stats.mjs';
import {notifyNewBuyOrders} from '../lib/buy-order-notifier.mjs';
import {writeAll} from './exporter.mjs';
import {buildStandalone} from './standalone.mjs';
import {generateSnapshots, attachPendingToNewSnapshots} from './snapshots.mjs';
import {writeSnapshotRegions} from './regions.mjs';
import {todayUmbrellaByAddress, buildTodayUmbrellaJson} from '../lib/today-umbrella.mjs';
import {writeDashboardSplit, writeSnapshotSidecarsInDir} from '../lib/split-payload.mjs';

export const PROJECT = 'tp-dashboard';
export const ACCOUNT = '7561b56d30e5676bcb41c4ac059bcd55';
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
/tx.json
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
`;

export function buildSite(db, snapInfo) {
  fs.mkdirSync('site/exports/snapshots', {recursive: true});
  fs.mkdirSync('site/snapshots', {recursive: true});
  fs.copyFileSync('public/index.html', 'site/index.html');
  // Bot-editable static assets (public/assets/*) → /assets/*. Stale files are removed.
  fs.rmSync('site/assets', {recursive: true, force: true});
  if (fs.existsSync('public/assets')) fs.cpSync('public/assets', 'site/assets', {recursive: true});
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
  fs.writeFileSync('site/_headers', HEADERS);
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

export function deployPages(message) {
  throw new Error('V2 workspace: deployPages disabled (isolated preview only)');
  const r = spawnSync('npx', [
    'wrangler', 'pages', 'deploy',
    '--project-name', PROJECT,
    '--branch', 'main',
    '--commit-dirty=true',
    '--commit-message', message || 'tp snapshot update',
  ], {
    cwd: '/workspace/tp-dashboard',
    env: {...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CI: 'true', CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN_2 || process.env.CLOUDFLARE_API_TOKEN},
    encoding: 'utf8',
    timeout: 180000,
  });
  const out = (r.stdout || '') + (r.stderr || '');
  fs.mkdirSync('data', {recursive: true});
  fs.appendFileSync('data/publish.log', `\n===== ${new Date().toISOString()} exit=${r.status} =====\n${out}\n`);
  if (r.status !== 0) throw new Error('wrangler pages deploy failed (exit ' + r.status + '): ' + out.slice(-2000));
  const m = out.match(/https:\/\/[a-z0-9.-]+\.pages\.dev[^\s]*/g) || [];
  return {out, urls: [...new Set(m)]};
}

function tryLock(){
  try{ fs.mkdirSync('data/refresh.lock.dir'); fs.writeFileSync('data/refresh.lock.dir/pid', String(process.pid)); return true; }
  catch{ try{ const pid=+fs.readFileSync('data/refresh.lock.dir/pid','utf8'); process.kill(pid,0); return false; }catch{ try{ fs.rmSync('data/refresh.lock.dir',{recursive:true}); }catch{} return tryLock(); } }
}
function unlock(){ try{ fs.rmSync('data/refresh.lock.dir',{recursive:true}); }catch{} }

export async function publish({force = false, noIndex = false, noDeploy = false} = {}) {
  if(!tryLock()){ console.log('refresh already running, skip'); const db=JSON.parse(fs.readFileSync('data/db.json')); return {db, deploy:null, changed:false, deployErr:null, skipped:true}; }
  try {
  resetRpcStats();
  const hadPreviousIndex = fs.existsSync('data/state.json');
  const previousIndex = hadPreviousIndex ? JSON.parse(fs.readFileSync('data/state.json', 'utf8')) : null;
  const indexSt = !noIndex ? await runIndexer() : {added: 0};
  const db = await processAll();
  writeRefreshMeta('data/refresh_meta.json', {
    addedLogs: Number(indexSt?.added || 0),
    pendingMode: db.summary.pendingMode,
    pendingReason: db.summary.pendingReason,
    pendingQueried: db.summary.pendingQueried,
    pendingUsdt: db.summary.pendingUsdt,
    pendingTp: db.summary.pendingTp,
    dataCutBlock: db.summary.dataCutBlock,
  });
  logRpcStats('v2');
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
  buildSite(db, snapInfo);
  const prev = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE)) : {};
  const changed = force || prev.dataCutBlock !== db.summary.dataCutBlock || JSON.stringify(prev.snapshotDates||[]) !== JSON.stringify((snapInfo.index||[]).map(d=>d.date));
  let deploy = null;
  let deployErr = null;
  if (!noDeploy && changed) {
    const msg = `block ${db.summary.dataCutBlock} cut ${db.summary.dataCutTime}`;
    try {
      deploy = deployPages(msg);
      const st = {
        dataCutBlock: db.summary.dataCutBlock,
        dataCutTime: db.summary.dataCutTime,
        generatedAt: db.generatedAt,
        deployedAt: Math.floor(Date.now() / 1000),
        urls: deploy.urls,
        snapshotDates: (snapInfo.index||[]).map(d=>d.date),
      };
      fs.writeFileSync(STATE, JSON.stringify(st, null, 2));
      console.log('deployed', st);
    } catch (e) {
      deployErr = e;
      console.error(e);
    }
  } else {
    console.log(noDeploy ? 'site built, deploy skipped' : `no on-chain change since block ${prev.dataCutBlock}, skip deploy`);
  }
  return {db, deploy, changed: !noDeploy && changed, deployErr};
  } finally { unlock(); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = new Set(process.argv.slice(2));
  publish({force: args.has('--force'), noIndex: args.has('--no-index'), noDeploy: args.has('--no-deploy')})
    // 做完就退出：超过预算被放弃的待领取扫描（withDeadline 只是不再等它）还会挂着网络请求，
    // 不主动退出的话子进程会一直跑到父进程 45 分钟超时，整轮刷新判失败（2026-12-31、2027-01-01 凌晨）。
    .then(r => process.exit(r.deployErr ? 1 : 0))
    .catch(e => { console.error(e); process.exit(1); });
}
