// Detached loop: at Beijing 00:00:01 render (and optionally send) the report
// for the day that just ended. No catch-up mid-day. Default dry-run: never
// calls Telegram unless TP_DAILY_DRY_RUN=0.
import fs from 'fs';
import path from 'path';
import {spawnSync} from 'child_process';
import {fileURLToPath} from 'url';
import {beijingDate, beijingDayStart, fmtBJ} from '../snapshots.mjs';
import {buildForDate} from './report.mjs';
import {fetchConfig, renderWith, analysisFor} from './report-runtime.mjs';
import {isDryRun, sendTelegram, tokenStatus, readChatId} from './send.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const STATE = path.join(__dirname, 'state.json');
const LOG = path.join(__dirname, 'daily-report.log');
const OUT_DIR = path.join(__dirname, 'out');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  try { fs.appendFileSync(LOG, line + '\n'); } catch {}
  console.log(msg);
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; }
}
function saveState(st) {
  const tmp = STATE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(st, null, 2));
  fs.renameSync(tmp, STATE);
}

function nextFireSec(nowSec = Math.floor(Date.now() / 1000)) {
  const today = beijingDate(nowSec);
  const fire = beijingDayStart(today) + 1; // 00:00:01 Beijing today
  if (nowSec < fire) return fire;
  return fire + 86400;
}

function reportDateAt(fireSec) {
  // The fire is 00:00:01 of Beijing day D; the report covers D-1.
  return beijingDate(fireSec - 2); // 2 seconds before fire is still D-1
}

async function runOnce(date, {finalize = true} = {}) {
  process.chdir(ROOT);
  fs.mkdirSync(OUT_DIR, {recursive: true});
  const st = loadState();
  if (st.lastSentDate === date) {
    log(`${date} already sent, skip`);
    return {skipped: 'already-sent'};
  }
  if (isDryRun() && st.lastRenderedDate === date && !process.argv.includes('--force')) {
    log(`${date} already rendered in dry-run, skip (use --force to redo)`);
    return {skipped: 'already-rendered'};
  }

  if (finalize) {
    const flock = spawnSync('flock', ['-w', '90', path.join(ROOT, 'data/refresh.lock'),
      'node', path.join(__dirname, 'finalize.mjs'), '--date', date], {
      cwd: ROOT, encoding: 'utf8', timeout: 180_000,
    });
    const out = (flock.stdout || '') + (flock.stderr || '');
    if (out.trim()) log('finalize: ' + out.trim().replace(/\s+/g, ' ').slice(0, 500));
    if (flock.status !== 0) log(`finalize exited ${flock.status}, will render with whatever snapshot is present`);
  }

  const {model} = await buildForDate(date);
  const cfg = await fetchConfig('report', {log});
  const g = await analysisFor(model, cfg.config, {log});
  const analysis = g.text || null;
  const geminiMeta = {model: g.model || null, skipped: g.skipped || null};
  if (!g.text) log(`gemini skipped: ${g.skipped || 'unknown'}`);
  const rendered = renderWith(model, {analysis, config: cfg.config, layout: 'active', log});
  const text = rendered.text;
  log(`config report v${cfg.version ?? '-'} (${cfg.source}), layout=${rendered.layout}${rendered.layoutError ? ' (active failed)' : ''}`);
  const outFile = path.join(OUT_DIR, `${date}.txt`);
  fs.writeFileSync(outFile, text);
  log(`rendered ${date} chars=${text.length} file=${outFile} gemini=${geminiMeta?.model || geminiMeta?.skipped || 'none'}`);

  const dry = isDryRun();
  const sent = await sendTelegram(text, {dryRun: dry});
  if (dry) {
    log(`dry-run: not sending (token=${tokenStatus()} chat=${readChatId() ? 'set' : 'missing'})`);
    saveState({...st, lastRenderedDate: date, lastRenderedAt: Math.floor(Date.now() / 1000), lastFile: outFile, dryRun: true});
    return {ok: true, dryRun: true, file: outFile, text};
  }
  if (sent.ok && !sent.dryRun) {
    log('sent Telegram daily report');
    saveState({...st, lastSentDate: date, lastSentAt: Math.floor(Date.now() / 1000), lastRenderedDate: date, lastFile: outFile, dryRun: false});
    return {ok: true, dryRun: false, file: outFile};
  }
  log(`send failed: ${sent.skipped || sent.description || 'unknown'} — will retry next loop if still unsaved`);
  saveState({...st, lastRenderedDate: date, lastRenderedAt: Math.floor(Date.now() / 1000), lastFile: outFile, lastSendError: sent.skipped || sent.description || 'fail'});
  return {ok: false, sent, file: outFile};
}

async function loop() {
  log(`scheduler start dry-run=${isDryRun()} token=${tokenStatus()} chat=${readChatId() ? 'set' : 'missing'}`);
  if (process.argv.includes('--once')) {
    const i = process.argv.indexOf('--date');
    const date = i >= 0 ? process.argv[i + 1] : beijingDate(beijingDayStart(beijingDate(Math.floor(Date.now() / 1000))) - 1);
    await runOnce(date, {finalize: !process.argv.includes('--no-finalize')});
    return;
  }
  while (true) {
    const now = Math.floor(Date.now() / 1000);
    const fire = nextFireSec(now);
    const sleepSec = Math.max(1, fire - now);
    log(`next fire Beijing ${fmtBJ(fire)} (in ${sleepSec}s) for report ${reportDateAt(fire)}`);
    // Sleep in <=60s slices so SIGTERM can exit soon.
    const end = fire;
    while (Math.floor(Date.now() / 1000) < end) {
      const left = end - Math.floor(Date.now() / 1000);
      await new Promise(r => setTimeout(r, Math.min(60, Math.max(1, left)) * 1000));
    }
    const date = reportDateAt(end);
    try {
      await runOnce(date, {finalize: true});
    } catch (e) {
      log('run error: ' + (e.stack || e.message || e));
    }
    // Avoid a tight re-fire in the same second.
    await new Promise(r => setTimeout(r, 2000));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  loop().catch(e => { console.error(e); process.exit(1); });
}

export {runOnce, nextFireSec, reportDateAt};
