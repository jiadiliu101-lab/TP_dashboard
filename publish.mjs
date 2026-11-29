// Incremental refresh + Cloudflare Pages snapshot deploy. Read-only on chain.
// Usage: node publish.mjs [--force] [--no-index] [--no-deploy]
// Deploys only when the cut block or frozen snapshot dates changed.
// Cloudflare error 10429 waits and retries; other errors do not retry.
import fs from 'fs';
import path from 'path';
import {spawnSync} from 'child_process';
import {fileURLToPath} from 'url';
import {runIndexer} from './indexer.mjs';
import {processAll} from './process.mjs';
import {writeAll} from './exporter.mjs';
import {buildStandalone} from './standalone.mjs';
import {generateSnapshots, attachPendingToNewSnapshots} from './snapshots.mjs';
import {writeSnapshotRegions} from './regions.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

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
  Cache-Control: public, max-age=60, must-revalidate
/data.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=60, must-revalidate
/summary.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=60, must-revalidate
/regions.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=60, must-revalidate
/bot/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=60, must-revalidate
/snapshots/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=300, must-revalidate
/exports/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=60, must-revalidate
`;

export function buildSite(db, snapInfo) {
  fs.mkdirSync('site/exports/snapshots', {recursive: true});
  fs.mkdirSync('site/snapshots', {recursive: true});
  fs.copyFileSync('public/index.html', 'site/index.html');
  // Bot-editable static assets (public/assets/*) → /assets/*. Stale files are removed.
  fs.rmSync('site/assets', {recursive: true, force: true});
  if (fs.existsSync('public/assets')) fs.cpSync('public/assets', 'site/assets', {recursive: true});
  fs.writeFileSync('site/data.json', JSON.stringify(db));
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
  const slim = r => r && ({address: r.address, referrer: r.referrer, directCount: r.directCount, teamCount: r.teamCount, personalUsdt: r.personalUsdt, teamUsdt: r.teamUsdt, personalWithdraw: r.personalWithdraw, teamWithdraw: r.teamWithdraw, personalPendingUsdt: r.personalPendingUsdt, teamPendingUsdt: r.teamPendingUsdt, tpReceived: r.tpReceived, teamTpReceived: r.teamTpReceived, personalPendingTp: r.personalPendingTp, teamPendingTp: r.teamPendingTp, personalLockedTp: r.personalLockedTp});
  for (const r of db.rows) {
    const up = []; let x = r.referrer;
    while (x && up.length < 10) { up.push(x); x = byA.get(x)?.referrer; }
    const directs = (db.children[r.address] || []).map(c => slim(byA.get(c))).sort((a, b) => (b.teamUsdt + b.personalUsdt) - (a.teamUsdt + a.personalUsdt));
    const days = Object.values(perDay[r.address] || {}).sort((a, b) => a.date < b.date ? -1 : 1).map(d => ({...d, usdt: +d.usdt.toFixed(6), usdtOut: +d.usdtOut.toFixed(6), tp: +d.tp.toFixed(6)}));
    const out = {...r, uplines: up, directsTotal: directs.length, directs: directs.slice(0, 50), daily: days,
      recentTx: (txBy[r.address] || []).slice(0, 15).map(t => ({time: t.time, type: t.type, typeCn: t.typeCn, amount: t.amount, token: t.token, tx: t.tx}))};
    fs.writeFileSync(`site/bot/a/${r.address}.json`, JSON.stringify(out));
  }
  const top = by => [...db.rows].sort((a, b) => b[by] - a[by]).slice(0, 30).map(slim);
  fs.writeFileSync('site/bot/top.json', JSON.stringify({generatedAt: db.generatedAt, dataCutTime: db.summary.dataCutTime, byTeamUsdt: top('teamUsdt'), byPersonalUsdt: top('personalUsdt'), byTeamCount: top('teamCount'), byDirectCount: top('directCount')}));
  fs.writeFileSync('site/bot/recent.json', JSON.stringify({dataCutTime: db.summary.dataCutTime, tx: db.tx.slice(0, 50).map(t => ({time: t.time, type: t.type, typeCn: t.typeCn, address: t.address, amount: t.amount, token: t.token, tx: t.tx}))}));
  fs.writeFileSync('site/bot/daily.json', JSON.stringify({timezone: 'UTC+8', days: db.dailyBeijing}));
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
  const token = process.env.CLOUDFLARE_API_TOKEN_2 || process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw new Error('CLOUDFLARE_API_TOKEN is not set; refusing to deploy');
  let lastOut = '';
  let lastStatus = null;
  for (let attempt = 1; attempt <= DEPLOY_ATTEMPTS; attempt++) {
    const r = spawnSync('npx', [
      'wrangler', 'pages', 'deploy',
      '--project-name', PROJECT,
      '--branch', 'main',
      '--commit-dirty=true',
      '--commit-message', message || 'tp snapshot update',
    ], {
      cwd: ROOT,
      env: {...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CI: 'true', CLOUDFLARE_API_TOKEN: token},
      encoding: 'utf8',
      timeout: 180000,
      maxBuffer: 20 * 1024 * 1024,
    });
    lastStatus = r.status;
    lastOut = redactSecrets((r.stdout || '') + (r.stderr || '') + (r.error ? `\n${r.error.message}` : ''));
    fs.mkdirSync('data', {recursive: true});
    fs.appendFileSync('data/publish.log', `\n===== ${new Date().toISOString()} attempt=${attempt} exit=${r.status} =====\n${lastOut}\n`);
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

export async function publish({force = false, noIndex = false, noDeploy = false} = {}) {
  if(!tryLock()){ console.log('refresh already running, skip'); const db=JSON.parse(fs.readFileSync('data/db.json')); return {db, deploy:null, changed:false, deployErr:null, skipped:true}; }
  try {
  if (!noIndex) await runIndexer();
  const db = await processAll();
  writeAll(db);
  buildStandalone(db);
  const snapInfo = generateSnapshots(db, {force: process.argv.includes('--force-snapshots')});
  if (snapInfo.created.length) {
    console.log('frozen snapshots', snapInfo.created.join(','));
    const bt = JSON.parse(fs.readFileSync('data/block_times.json'));
    await attachPendingToNewSnapshots(snapInfo.created, {blockTimes: bt});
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
    .then(r => { if (r.deployErr) process.exit(1); })
    .catch(e => { console.error(e); process.exit(1); });
}
