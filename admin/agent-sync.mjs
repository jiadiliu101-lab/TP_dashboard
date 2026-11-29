// Box-side poller (every 30s) that executes what the bot's Gemini queued in KV:
//  1. report previews  → render (config + active/draft/builtin layout) and send ONE
//     Telegram message to the owner, marked 预览 (sendMessage only)
//  2. regions config   → rewrite regions/segments.json, then republish
//  3. source versions  → fetch, re-lint, syntax-check / sandbox-test, write to disk,
//     `node publish.mjs --force --no-index` (under data/refresh.lock), ack; failures
//     are acked as failed and the API auto-reverts to the last good version
// Never touches chain writes, secrets, the bot Worker, or Telegram webhook APIs.
import fs from 'fs';
import os from 'os';
import path from 'path';
import {spawnSync} from 'child_process';
import {fileURLToPath} from 'url';
import {fileKind, lintFile, sha256, LAYOUT_PATH} from '../lib/admin-policy.mjs';
import {buildForDate} from '../daily-report/report.mjs';
import {fetchConfig, renderWith, analysisFor, LAYOUT_ACTIVE, LAYOUT_DRAFT} from '../daily-report/report-runtime.mjs';
import {renderSandboxed} from '../daily-report/sandbox-render.mjs';
import {sendTelegram} from '../daily-report/send.mjs';
import {loadRegionConfig} from '../regions.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = (process.env.TP_DASHBOARD_URL || 'https://tp-dashboard-aeg.pages.dev').replace(/\/+$/, '');
const LIVE_URL = 'https://tp-dashboard-aeg.pages.dev';
// Test overrides: AGENT_SYNC_FILES_ROOT (scratch tree for writes), AGENT_SYNC_NO_PUBLISH=1.
const FR = process.env.AGENT_SYNC_FILES_ROOT || ROOT;
const NO_PUBLISH = process.env.AGENT_SYNC_NO_PUBLISH === '1';
const STATE = path.join(FR, 'admin', 'state.json');
const LOG = path.join(FR, 'admin', 'agent-sync.log');
const BACKUP = path.join(FR, 'admin', 'backups');
const INTERVAL = Number(process.env.AGENT_SYNC_INTERVAL || 30) * 1000;
const NOTIFY = process.env.AGENT_SYNC_NOTIFY !== '0';
fs.mkdirSync(path.join(FR, 'admin'), {recursive: true});
const TOKEN = (process.env.TP_ADMIN_TOKEN || (() => { try { return fs.readFileSync(path.join(ROOT, 'data', 'admin_token'), 'utf8').trim(); } catch { return ''; } })());

const log = (m) => { const l = `[${new Date().toISOString()}] ${m}`; try { fs.appendFileSync(LOG, l + '\n'); } catch {} console.log(l); };
const loadState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {applied: 0, files: {}, previewsDone: [], activeSha: null}; } };
const saveState = (s) => { fs.writeFileSync(STATE + '.tmp', JSON.stringify(s, null, 2)); fs.renameSync(STATE + '.tmp', STATE); };
const esc = (s) => String(s ?? '').replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]));
const H = () => ({'content-type': 'application/json', 'X-Admin-Token': TOKEN});

async function api(method, p, body) {
  const r = await fetch(SITE + p, {method, headers: H(), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000)});
  const t = await r.text();
  if (!r.ok && r.status !== 403) throw new Error(`${p} http ${r.status} ${t.slice(0, 120)}`);
  return p.includes('op=blob') ? t : JSON.parse(t);
}
async function notify(html) {
  if (!NOTIFY) { log('notify (disabled): ' + html.replace(/\s+/g, ' ').slice(0, 200)); return; }
  const r = await sendTelegram(html, {dryRun: false});
  if (!r.ok) log('notify failed ' + (r.description || r.skipped || ''));
}

// ---------- 1. previews ----------
async function doPreviews(st) {
  const {queue = []} = await api('GET', '/api/config?op=preview_queue');
  for (const req of queue) {
    if ((st.previewsDone || []).includes(req.id)) { await api('POST', '/api/config', {action: 'ack_preview', id: req.id, result: 'dup'}); continue; }
    let result;
    try {
      const today = req.date === 'today';
      const {model} = await buildForDate(today ? 'today' : req.date, {previewToday: today});
      if (!today) model.previewTag = '预览';
      const cfg = await fetchConfig('report', {log});
      const g = await analysisFor(model, cfg.config, {log});
      const r = renderWith(model, {analysis: g.text || null, config: cfg.config, layout: req.source || 'active', log});
      let text = r.text;
      if (!text.includes('预览')) text = '<b>（预览）</b>\n' + text;
      if (r.layoutError) text = `<b>（预览）草稿排版运行失败，以下为内置排版。</b>\n错误：${esc(r.layoutError.slice(0, 200))}\n\n` + text;
      const s = await sendTelegram(text.slice(0, 4096), {dryRun: false});
      result = s.ok ? `sent layout=${r.layout} cfg=v${cfg.version ?? '-'}` : 'send failed ' + (s.description || s.skipped);
    } catch (e) {
      result = 'error ' + (e.message || e);
      await notify(`预览生成失败：${esc(String(e.message || e).slice(0, 300))}`);
    }
    log(`preview ${req.id} ${req.source}/${req.date}: ${result}`);
    st.previewsDone = [...(st.previewsDone || []), req.id].slice(-50);
    saveState(st);
    await api('POST', '/api/config', {action: 'ack_preview', id: req.id, result});
  }
}

// ---------- 2. regions ----------
function regionsChanged(remote) {
  const file = path.join(FR, 'regions', 'segments.json');
  const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
  const {list} = loadRegionConfig(ROOT);
  const byId = new Map(list.map(x => [Number(x.id), x.address]));
  const want = remote.segments.map((s, i) => {
    const addr = byId.get(s.start);
    if (!addr) throw new Error(`序号 ${s.start} 不在名单中`);
    const prev = cur.segments.find(x => x.id === s.id) || {};
    return {...prev, id: s.id, name: s.name, startAddress: addr};
  });
  const same = JSON.stringify(cur.segments.map(s => [s.id, s.name, s.startAddress.toLowerCase()])) === JSON.stringify(want.map(s => [s.id, s.name, s.startAddress.toLowerCase()]));
  return same ? null : {file, cur, next: {...cur, segments: want}};
}
async function doRegions(st) {
  const {config, version} = await fetchConfig('regions', {log});
  let ch;
  try { ch = regionsChanged(config); } catch (e) { log('regions config rejected: ' + e.message); return false; }
  if (!ch) return false;
  fs.mkdirSync(BACKUP, {recursive: true});
  fs.copyFileSync(ch.file, path.join(BACKUP, `segments.${Date.now()}.json`));
  fs.writeFileSync(ch.file, JSON.stringify(ch.next, null, 2) + '\n');
  log(`regions v${version}: segments.json updated`);
  st.regionsPending = {version, text: config.segments.map(s => `${s.name} 从序号 ${s.start}`).join('，')};
  saveState(st);
  return true;
}

// ---------- 3. source ----------
function listLocalSite() {
  const out = [path.join('public', 'index.html')];
  for (const d of ['public/assets', 'functions/ext']) {
    const abs = path.join(FR, d);
    if (fs.existsSync(abs)) for (const f of fs.readdirSync(abs)) out.push(`${d}/${f}`);
  }
  return out.filter(p => fileKind(p) && fileKind(p) !== 'layout');
}
function checkSyntax(p, content) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tpchk-'));
  try {
    const chunks = [];
    if (p.endsWith('.html')) {
      const re = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
      let m;
      while ((m = re.exec(content))) if (!/type=["']?(application\/json|text\/template)/i.test(m[1]) && m[2].trim()) {
        const offset = content.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length - 1;
        chunks.push({ext: /type=["']?module/i.test(m[1]) ? '.mjs' : '.js', code: m[2], offset});
      }
    } else if (p.endsWith('.js')) chunks.push({ext: p.startsWith('functions/') ? '.mjs' : '.js', code: content, offset: 0});
    else if (p.endsWith('.json')) { JSON.parse(content); }
    for (const [i, c] of chunks.entries()) {
      const f = path.join(tmp, `c${i}${c.ext}`);
      fs.writeFileSync(f, c.code);
      const r = spawnSync(process.execPath, ['--check', f], {encoding: 'utf8', env: {}});
      if (r.status !== 0) {
        const err = r.stderr || '';
        const ln = Number((err.match(/c\d+\.m?js:(\d+)/) || [])[1] || 0);
        const msg = (err.match(/^(SyntaxError|ReferenceError|TypeError)[^\n]*/m) || [err.split('\n')[0]])[0];
        return `${p} 第 ${ln + c.offset} 行附近语法错误：${msg}`.slice(0, 300);
      }
    }
    return null;
  } catch (e) {
    return `${p}: ${e.message}`;
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
}
async function testLayout(code) {
  const {model} = await buildForDate('today', {previewToday: true, notes: {}});
  const {config} = await fetchConfig('report');
  const r = renderSandboxed(code, model, {analysis: '测试分析。', config});
  return r.ok ? null : '日报排版测试运行失败：' + r.error;
}
function publish() {
  if (NO_PUBLISH) { log('publish skipped (AGENT_SYNC_NO_PUBLISH)'); return 'https://test.local'; }
  const r = spawnSync('flock', ['-w', '300', path.join(ROOT, 'data/refresh.lock'), process.execPath, 'publish.mjs', '--force', '--no-index'], {cwd: ROOT, encoding: 'utf8', timeout: 420000, env: process.env});
  const out = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('publish exit ' + r.status + ': ' + out.slice(-400));
  let url = null;
  try { url = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/pages_state.json'), 'utf8')).urls?.[0] || null; } catch {}
  return url;
}
async function blob(sha) {
  const t = await api('GET', '/api/admin?op=blob&sha=' + sha);
  if ((await sha256(t)) !== sha) throw new Error('blob sha mismatch ' + sha);
  return t;
}

async function doSource(st, {regionsDirty}) {
  const p = await api('GET', '/api/admin?op=pending');
  const idx = p.index;
  if (!idx.head) {
    const files = {};
    for (const f of listLocalSite()) files[f] = fs.readFileSync(path.join(FR, f), 'utf8');
    files[LAYOUT_PATH] = fs.readFileSync(path.join(ROOT, 'daily-report', 'layout-default.mjs'), 'utf8');
    const r = await api('POST', '/api/admin', {op: 'seed', files});
    if (!r.ok) throw new Error('seed failed ' + JSON.stringify(r.errors));
    st.applied = r.version; st.files = {};
    for (const [k, v] of Object.entries(files)) st.files[k] = await sha256(v);
    st.activeSha = st.files[LAYOUT_PATH];
    fs.writeFileSync(LAYOUT_DRAFT, files[LAYOUT_PATH]); fs.writeFileSync(LAYOUT_ACTIVE, files[LAYOUT_PATH]);
    saveState(st);
    log(`seeded source v${r.version}`);
    return;
  }
  // Local edits made on the box (by an operator) become a version when nothing is pending.
  if (idx.head === st.applied) {
    const changed = {};
    for (const f of listLocalSite()) {
      const c = fs.readFileSync(path.join(FR, f), 'utf8');
      if ((await sha256(c)) !== st.files[f]) changed[f] = c;
    }
    for (const f of Object.keys(st.files)) if (fileKind(f) !== 'layout' && !fs.existsSync(path.join(FR, f))) changed[f] = null;
    if (Object.keys(changed).length) {
      const r = await api('POST', '/api/admin', {op: 'local', files: changed, summary: '服务器本地修改：' + Object.keys(changed).join(', ')});
      if (r.ok && r.version) {
        st.applied = r.version;
        for (const [k, v] of Object.entries(changed)) { if (v == null) delete st.files[k]; else st.files[k] = await sha256(v); }
        saveState(st);
        log(`imported local edits as v${r.version}`);
      }
    }
  }
  // Active layout pointer (owner-confirmed) → layout.mjs
  if (idx.reportActive && idx.reportActive !== st.activeSha) {
    if (idx.reportActive === 'builtin') { fs.rmSync(LAYOUT_ACTIVE, {force: true}); st.activeSha = 'builtin'; saveState(st); log('layout: builtin'); }
    else {
      const code = await blob(idx.reportActive);
      const err = lintFile(LAYOUT_PATH, code).join('；') || await testLayout(code);
      if (err) { log('active layout rejected: ' + err); await notify(`日报排版启用失败（仍用之前版本）：${esc(err.slice(0, 300))}`); st.activeSha = idx.reportActive; saveState(st); }
      else { fs.writeFileSync(LAYOUT_ACTIVE, code); st.activeSha = idx.reportActive; saveState(st); log('layout activated ' + idx.reportActive); await notify('日报排版新版本已启用，下一次北京 00:00:01 推送将使用此排版。'); }
    }
  }
  const last = p.recent?.[p.recent.length - 1];
  const settled = !last || (Date.now() / 1000 - last.ts) >= 10;
  if ((idx.head > st.applied && settled) || regionsDirty) {
    const target = idx.head;
    const staged = {}, removed = [];
    for (const [f, meta] of Object.entries(idx.files)) if (meta.sha !== st.files[f]) staged[f] = await blob(meta.sha);
    for (const f of Object.keys(st.files)) if (!idx.files[f]) removed.push(f);
    let err = null;
    for (const [f, c] of Object.entries(staged)) {
      err = lintFile(f, c).join('；') || null;
      if (!err && fileKind(f) === 'layout') err = await testLayout(c);
      else if (!err) err = checkSyntax(f, c);
      if (err) { err = `${f}: ${err}`; break; }
    }
    const recent = (p.recent || []).filter(v => v.v > st.applied);
    const desc = recent.map(v => `v${v.v} ${v.summary || v.request || ''}`).join('\n');
    if (err) {
      log(`v${target} rejected: ${err}`);
      await api('POST', '/api/admin', {op: 'ack', v: target, ok: false, error: err});
      await notify(`<b>网站/日报修改未通过校验，已自动回滚</b>\n${esc(desc)}\n原因：${esc(err.slice(0, 400))}`);
      return;
    }
    fs.mkdirSync(BACKUP, {recursive: true});
    let siteChanged = regionsDirty;
    for (const [f, c] of Object.entries(staged)) {
      if (fileKind(f) === 'layout') { fs.writeFileSync(LAYOUT_DRAFT, c); continue; }
      const abs = path.join(FR, f);
      if (fs.existsSync(abs)) fs.copyFileSync(abs, path.join(BACKUP, f.replace(/\//g, '__') + '.' + Date.now()));
      fs.mkdirSync(path.dirname(abs), {recursive: true});
      fs.writeFileSync(abs, c);
      siteChanged = true;
    }
    for (const f of removed) {
      if (fileKind(f) === 'layout') continue;
      const abs = path.join(FR, f);
      if (fs.existsSync(abs)) { fs.copyFileSync(abs, path.join(BACKUP, f.replace(/\//g, '__') + '.' + Date.now())); fs.rmSync(abs); }
      siteChanged = true;
    }
    let url = null;
    if (siteChanged) {
      try { url = publish(); }
      catch (e) {
        log('publish failed: ' + e.message);
        // restore previous disk files from KV-applied state on next loop via auto-revert
        await api('POST', '/api/admin', {op: 'ack', v: target, ok: false, error: '发布失败 ' + e.message.slice(0, 200)});
        await notify(`<b>发布失败，已自动回滚</b>\n${esc(desc)}\n${esc(e.message.slice(0, 300))}`);
        st.files = {...st.files, ...Object.fromEntries(await Promise.all(Object.entries(staged).map(async ([f, c]) => [f, await sha256(c)])))};
        for (const f of removed) delete st.files[f];
        saveState(st);
        return;
      }
    }
    for (const [f, c] of Object.entries(staged)) st.files[f] = await sha256(c);
    for (const f of removed) delete st.files[f];
    st.applied = target;
    const rp = st.regionsPending; delete st.regionsPending;
    saveState(st);
    if (idx.head > 0) await api('POST', '/api/admin', {op: 'ack', v: target, ok: true, url});
    log(`applied v${target} site=${siteChanged} url=${url}`);
    const onlyLayout = !siteChanged && Object.keys(staged).every(f => fileKind(f) === 'layout');
    if (siteChanged) {
      const lines = [];
      if (desc) lines.push(`<b>网站已更新（版本 ${target}）</b>`, esc(desc));
      if (rp) lines.push(`<b>大区划分已更新</b>（配置 v${rp.version}）：${esc(rp.text)}`);
      lines.push(`线上地址：${LIVE_URL}`);
      if (url) lines.push(`本次部署：${esc(url)}`);
      lines.push('如需撤销，回复「撤销上次网站修改」或「回滚到版本 N」。');
      await notify(lines.join('\n'));
    } else if (!onlyLayout) log('nothing to publish');
  }
}

async function tick() {
  const st = loadState();
  try { await doPreviews(st); } catch (e) { log('previews: ' + e.message); }
  let regionsDirty = false;
  try { regionsDirty = await doRegions(st); } catch (e) { log('regions: ' + e.message); }
  try { await doSource(loadState(), {regionsDirty: regionsDirty || !!loadState().regionsPending}); } catch (e) { log('source: ' + e.message); }
}

if (!TOKEN) { console.error('missing admin token (data/admin_token or TP_ADMIN_TOKEN)'); process.exit(1); }
log(`agent-sync start site=${SITE} interval=${INTERVAL / 1000}s notify=${NOTIFY}`);
if (process.argv.includes('--once')) { await tick(); process.exit(0); }
while (true) {
  await tick();
  await new Promise(r => setTimeout(r, INTERVAL));
}
