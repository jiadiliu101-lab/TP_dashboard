// Make sure the frozen snapshot for a Beijing date exists, with chain indexed
// through the first block at or after the 00:00 cutoff. Waits/retries up to ~60s.
// Uses the same refresh.lock as the Pages updater; does not deploy.
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {beijingDayStart, generateSnapshots, attachPendingToNewSnapshots} from '../snapshots.mjs';
import {runIndexer} from '../indexer.mjs';
import {processAll} from '../process.mjs';
import {writeSnapshotRegions} from '../regions.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SNAP = (d) => path.join(ROOT, 'data', 'snapshots', `${d}.json`);

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

export async function ensureFrozen(date, {waitMs = 60_000, log = console.log} = {}) {
  const cutoff = beijingDayStart(date) + 86400; // 00:00 Beijing of the next day
  const deadline = Date.now() + waitMs;
  let last = null;
  while (true) {
    const st = fs.existsSync(path.join(ROOT, 'data/state.json'))
      ? JSON.parse(fs.readFileSync(path.join(ROOT, 'data/state.json')))
      : {};
    const lastTime = Number(st.lastTime) || 0;
    const snapExists = fs.existsSync(SNAP(date));
    const crossed = lastTime >= cutoff;
    last = {lastTime, lastBlock: st.last, crossed, snapExists, cutoff};
    if (crossed && snapExists) {
      // regions sidecar may still need a refresh if the list changed
      if (!fs.existsSync(path.join(ROOT, 'data', 'snapshots', `${date}.regions.json`))) {
        const db = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/db.json')));
        writeSnapshotRegions();
      }
      return {...last, ok: true};
    }
    log(`finalize ${date}: lastTime=${lastTime} cutoff=${cutoff} snap=${snapExists} → index`);
    await runIndexer();
    const db = await processAll();
    const snapInfo = generateSnapshots(db);
    if (snapInfo.created.length) {
      const bt = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/block_times.json')));
      await attachPendingToNewSnapshots(snapInfo.created, {blockTimes: bt});
    }
    writeSnapshotRegions();
    const st2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/state.json')));
    const crossed2 = Number(st2.lastTime) >= cutoff;
    const exists2 = fs.existsSync(SNAP(date));
    last = {lastTime: st2.lastTime, lastBlock: st2.last, crossed: crossed2, snapExists: exists2, cutoff, created: snapInfo.created};
    if (crossed2 && exists2) return {...last, ok: true};
    if (Date.now() >= deadline) {
      log(`finalize ${date}: 60s budget exhausted, proceeding with best available (crossed=${crossed2} snap=${exists2})`);
      return {...last, ok: exists2, timedOut: true};
    }
    await sleep(Math.min(5000, Math.max(1000, deadline - Date.now())));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--date');
  const date = i >= 0 ? process.argv[i + 1] : null;
  if (!date) { console.error('usage: node finalize.mjs --date YYYY-MM-DD'); process.exit(2); }
  process.chdir(ROOT);
  ensureFrozen(date).then(r => { console.log(JSON.stringify(r)); if (!r.ok) process.exit(1); })
    .catch(e => { console.error(e); process.exit(1); });
}
