// One-off: render today's unfrozen preview and optionally send it.
// Does not change the scheduler dry-run flag.
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {buildForDate, renderReport, factsForGemini} from './report.mjs';
import {writeAnalysis} from './gemini.mjs';
import {sendTelegram, tokenStatus, readChatId} from './send.mjs';
import {effectiveConfig} from '../lib/config-schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const doSend = process.argv.includes('--send');

const {model} = await buildForDate('today', {previewToday: true});
let analysis = null, geminiMeta = {};
try {
  const cfg = effectiveConfig('report');
  const g = await writeAnalysis(factsForGemini(model), {sentences: cfg.analysis.sentences, tone: cfg.analysis.tone});
  geminiMeta = {model: g.model || null, skipped: g.skipped || null};
  if (g.text) analysis = g.text;
} catch (e) {
  geminiMeta = {skipped: e.message || 'throw'};
}
const text = renderReport(model, {analysis});
const out = path.join(__dirname, 'previews', '2026-11-29-preview.txt');
fs.mkdirSync(path.dirname(out), {recursive: true});
fs.writeFileSync(out, text);
console.log('wrote', out, 'chars', text.length, 'gemini', geminiMeta.model || geminiMeta.skipped || 'none');

if (!doSend) process.exit(0);

const r = await sendTelegram(text, {dryRun: false});
if (r.dryRun) {
  console.log('send skipped', r.skipped || 'dry-run', 'token=' + tokenStatus(), 'chat=' + (readChatId() ? 'set' : 'missing'));
  process.exit(2);
}
if (!r.ok) {
  console.log('send failed', r.status || '', r.description || r.skipped || 'unknown');
  process.exit(1);
}
console.log('send ok');
