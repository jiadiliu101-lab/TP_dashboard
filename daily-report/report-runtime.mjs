// Shared by scheduler.mjs (00:00:01 push) and admin/agent-sync.mjs (previews):
//  - report config from the site's /api/config (fallback: last good cache, then defaults)
//  - layout: active = daily-report/layout.mjs (sandboxed, Gemini-editable, only after
//    the owner activated it), draft = layout.draft.mjs, builtin = layout-default.mjs.
//    Any sandbox failure falls back to builtin so the daily push never breaks.
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {effectiveConfig, validateConfig} from '../lib/config-schema.mjs';
import {renderReport, factsForGemini} from './report.mjs';
import {renderSandboxed} from './sandbox-render.mjs';
import {writeAnalysis} from './gemini.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
export const SITE = (process.env.TP_DASHBOARD_URL || 'https://tp-dashboard-aeg.pages.dev').replace(/\/+$/, '');
const CACHE = path.join(DIR, 'config-cache');
const LDIR = process.env.TP_LAYOUT_DIR || DIR; // test override
export const LAYOUT_ACTIVE = path.join(LDIR, 'layout.mjs');
export const LAYOUT_DRAFT = path.join(LDIR, 'layout.draft.mjs');

export async function fetchConfig(key, {log = () => {}} = {}) {
  fs.mkdirSync(CACHE, {recursive: true});
  const cacheFile = path.join(CACHE, key + '.json');
  try {
    const r = await fetch(`${SITE}/api/config?key=${key}`, {signal: AbortSignal.timeout(8000), headers: {'cache-control': 'no-cache'}});
    if (!r.ok) throw new Error('http ' + r.status);
    const j = await r.json();
    const v = validateConfig(key, j.config);
    if (!v.ok) throw new Error('invalid: ' + v.errors.join('; '));
    fs.writeFileSync(cacheFile, JSON.stringify({fetchedAt: Date.now(), version: j.version, config: v.config}, null, 2));
    return {config: v.config, version: j.version, source: 'api'};
  } catch (e) {
    log(`config ${key} fetch failed (${e.message}); using ${fs.existsSync(cacheFile) ? 'cache' : 'defaults'}`);
    try {
      const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      return {config: effectiveConfig(key, c.config), version: c.version, source: 'cache'};
    } catch {
      return {config: effectiveConfig(key, null), version: null, source: 'defaults'};
    }
  }
}

export function renderWith(model, {analysis = null, config, layout = 'active', log = () => {}}) {
  const file = layout === 'draft' ? LAYOUT_DRAFT : layout === 'active' ? LAYOUT_ACTIVE : null;
  if (file && fs.existsSync(file)) {
    const r = renderSandboxed(fs.readFileSync(file, 'utf8'), model, {analysis, config});
    if (r.ok) return {text: r.text, layout};
    log(`layout ${layout} failed: ${r.error}; falling back to builtin`);
    return {text: renderReport(model, {analysis, config}), layout: 'builtin', layoutError: r.error};
  }
  return {text: renderReport(model, {analysis, config}), layout: 'builtin'};
}

export async function analysisFor(model, config, {log = () => {}} = {}) {
  if (config.sections.hidden.includes('analysis')) return {text: null, skipped: 'hidden'};
  try {
    const g = await writeAnalysis(factsForGemini(model), {sentences: config.analysis.sentences, tone: config.analysis.tone});
    return g;
  } catch (e) {
    log('gemini error: ' + (e.message || e));
    return {text: null, skipped: 'throw'};
  }
}
