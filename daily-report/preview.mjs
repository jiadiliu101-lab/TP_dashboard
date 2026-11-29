// Render preview files only. Never sends Telegram.
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {buildForDate, renderReport, factsForGemini} from './report.mjs';
import {writeAnalysis} from './gemini.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, 'previews');

async function withAnalysis(model) {
  try {
    const g = await writeAnalysis(factsForGemini(model));
    if (g.text) return {text: renderReport(model, {analysis: g.text}), analysis: true, skipped: null, model: g.model};
    return {text: renderReport(model), analysis: false, skipped: g.skipped || 'none'};
  } catch (e) {
    return {text: renderReport(model), analysis: false, skipped: e.message || 'throw'};
  }
}

const jobs = [
  {label: '2026-11-28 frozen', file: '2026-11-28.txt', args: {date: '2026-11-28', previewToday: false}},
  {label: '2026-11-29 preview-today', file: '2026-11-29-preview.txt', args: {date: 'today', previewToday: true}},
];

fs.mkdirSync(DIR, {recursive: true});
for (const job of jobs) {
  const {model} = await buildForDate(job.args.date, {previewToday: job.args.previewToday});
  const r = await withAnalysis(model);
  const p = path.join(DIR, job.file);
  fs.writeFileSync(p, r.text);
  console.log(`${job.label} -> ${p} chars=${r.text.length} analysis=${r.analysis}${r.skipped ? ' skipped=' + r.skipped : ''}${r.model ? ' model=' + r.model : ''}`);
}
