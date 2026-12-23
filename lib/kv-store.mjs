// KV-backed, versioned stores for /api/config and /api/admin (Pages Functions).
// KV binding: env.NOTES (shared namespace; keys prefixed config:/src:/preview:/admin:).
// Auth: header X-Admin-Token must equal Pages secret ADMIN_EDIT_TOKEN.
import {CONFIG_KEYS, DEFAULTS, SCHEMA_HELP, applyPatch, effectiveConfig, diffConfig} from './config-schema.mjs';
import {ACCESS_LEVELS, LAYOUT_PATH, MAX_FILES, fileKind, lintFile, sha256, EDITABLE_HELP} from './admin-policy.mjs';

export const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Content-Type, X-Admin-Token',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {status, headers: {...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'}});
}
export function authed(request, env) {
  const tok = request.headers.get('X-Admin-Token') || '';
  const want = env.ADMIN_EDIT_TOKEN || '';
  if (!want || !tok || tok.length !== want.length) return false;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= tok.charCodeAt(i) ^ want.charCodeAt(i);
  return d === 0;
}
const now = () => Math.floor(Date.now() / 1000);
const clip = (s, n) => String(s ?? '').slice(0, n);
const kvGet = (env, k) => env.NOTES.get(k, {type: 'json'});
const kvPut = (env, k, v) => env.NOTES.put(k, JSON.stringify(v));

// ---------- access level (single kill switch) ----------
export async function getAccess(env) {
  const v = await env.NOTES.get('admin:access');
  return ACCESS_LEVELS.includes(v) ? v : 'off'; // fail-closed：KV 未配置时默认关闭
}
export async function setAccess(env, level, by) {
  if (!ACCESS_LEVELS.includes(level)) return {error: 'level 必须是 ' + ACCESS_LEVELS.join('/')};
  await env.NOTES.put('admin:access', level);
  await appendLog(env, {ts: now(), kind: 'access', level, by: clip(by, 40)});
  return {ok: true, access: level};
}
async function appendLog(env, entry) {
  const log = (await kvGet(env, 'admin:log')) || [];
  log.push(entry);
  await kvPut(env, 'admin:log', log.slice(-300));
}

// ---------- config (report / regions / site) ----------
async function maxSeq(env) {
  try {
    if (!env.ASSETS) return null;
    const r = await env.ASSETS.fetch(new Request('https://assets.local/regions.json'));
    if (!r.ok) return null;
    const j = await r.json();
    return Math.max(...(j.rows || []).map(x => Number(x.id) || 0)) || null;
  } catch { return null; }
}
async function loadCfg(env, key) {
  return (await kvGet(env, 'config:' + key)) || {version: 0, updatedAt: null, config: null};
}
async function loadHist(env, key) {
  const h = await kvGet(env, `config:${key}:history`);
  return h && h.length ? h : [{version: 0, ts: null, kind: 'default', config: DEFAULTS[key], summary: '默认配置'}];
}
async function commitCfg(env, key, config, meta) {
  const cur = await loadCfg(env, key);
  const hist = await loadHist(env, key);
  const version = Math.max(cur.version || 0, hist[hist.length - 1].version || 0) + 1;
  const entry = {version, ts: now(), kind: meta.kind, config, request: clip(meta.request, 500), summary: clip(meta.summary, 200), undoOf: meta.undoOf ?? null};
  hist.push(entry);
  await kvPut(env, `config:${key}:history`, hist.slice(-50));
  await kvPut(env, 'config:' + key, {version, updatedAt: entry.ts, config});
  await appendLog(env, {ts: entry.ts, kind: 'config', key, version, action: meta.kind, request: entry.request, summary: entry.summary});
  return version;
}
export async function cfgGet(env, key) {
  const cur = await loadCfg(env, key);
  return {key, version: cur.version, updatedAt: cur.updatedAt, config: effectiveConfig(key, cur.config)};
}
export async function cfgHistory(env, key) {
  const h = await loadHist(env, key);
  return {key, versions: h.map(e => ({version: e.version, ts: e.ts, kind: e.kind, summary: e.summary, request: e.request, undone: !!e.undone}))};
}
export async function cfgUpdate(env, key, patch, meta = {}) {
  const cur = await cfgGet(env, key);
  const v = applyPatch(key, cur.config, patch, key === 'regions' ? {maxSeq: await maxSeq(env)} : {});
  if (!v.ok) return {ok: false, errors: v.errors, help: SCHEMA_HELP[key]};
  const changes = diffConfig(cur.config, v.config);
  if (!changes.length) return {ok: true, unchanged: true, version: cur.version, config: v.config, changes};
  const version = await commitCfg(env, key, v.config, {...meta, kind: 'update'});
  return {ok: true, version, changes, config: v.config};
}
export async function cfgReset(env, key, meta = {}) {
  const cur = await cfgGet(env, key);
  const changes = diffConfig(cur.config, DEFAULTS[key]);
  if (!changes.length) return {ok: true, unchanged: true, version: cur.version};
  const version = await commitCfg(env, key, DEFAULTS[key], {...meta, kind: 'reset', summary: meta.summary || '恢复默认'});
  return {ok: true, version, changes, config: DEFAULTS[key]};
}
export async function cfgRestore(env, key, toVersion, meta = {}) {
  const hist = await loadHist(env, key);
  const e = hist.find(x => x.version === Number(toVersion));
  if (!e) return {ok: false, errors: [`没有版本 ${toVersion}（可用：${hist.map(x => x.version).join(', ')}）`]};
  const cur = await cfgGet(env, key);
  const cfg = effectiveConfig(key, e.config);
  const changes = diffConfig(cur.config, cfg);
  const version = await commitCfg(env, key, cfg, {...meta, kind: 'restore', summary: meta.summary || `恢复到版本 ${e.version}`});
  return {ok: true, version, changes, restoredFrom: e.version, config: cfg};
}
export async function cfgUndo(env, key, meta = {}) {
  const hist = await loadHist(env, key);
  let idx = -1;
  for (let i = hist.length - 1; i >= 1; i--) if (['update', 'reset', 'restore'].includes(hist[i].kind) && !hist[i].undone) { idx = i; break; }
  if (idx < 1) return {ok: false, errors: ['没有可撤销的修改']};
  const target = hist[idx];
  const prev = effectiveConfig(key, hist[idx - 1].config);
  const cur = await cfgGet(env, key);
  const changes = diffConfig(cur.config, prev);
  target.undone = true;
  await kvPut(env, `config:${key}:history`, hist.slice(-50));
  const version = await commitCfg(env, key, prev, {...meta, kind: 'undo', undoOf: target.version, summary: `撤销版本 ${target.version}（${target.summary || ''}）`});
  return {ok: true, version, undid: {version: target.version, summary: target.summary}, changes, config: prev};
}

// ---------- report preview queue ----------
export async function previewRequest(env, {source = 'active', date = 'today', request} = {}) {
  if (!['active', 'draft', 'builtin'].includes(source)) return {ok: false, errors: ['source 必须是 active/draft/builtin']};
  if (date !== 'today' && !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return {ok: false, errors: ['date 必须是 today 或 YYYY-MM-DD']};
  const q = (await kvGet(env, 'preview:queue')) || [];
  if (q.length >= 5) return {ok: false, errors: ['已有 5 个预览在排队，请稍等']};
  const id = now().toString(36) + Math.random().toString(36).slice(2, 6);
  q.push({id, ts: now(), source, date, request: clip(request, 300)});
  await kvPut(env, 'preview:queue', q);
  return {ok: true, id, queued: q.length, note: '预览已排队，服务器约 30 秒内生成并发到 Telegram。'};
}
export async function previewQueue(env) { return {queue: (await kvGet(env, 'preview:queue')) || []}; }
export async function previewAck(env, id, result) {
  const q = ((await kvGet(env, 'preview:queue')) || []).filter(x => x.id !== id);
  await kvPut(env, 'preview:queue', q);
  await appendLog(env, {ts: now(), kind: 'preview', id: clip(id, 20), result: clip(result, 200)});
  return {ok: true};
}

// ---------- source files (full access) ----------
const IDX = 'src:index';
async function loadIndex(env) {
  return (await kvGet(env, IDX)) || {files: {}, head: 0, applied: 0, reportActive: null, deployUrl: null};
}
async function loadVersions(env) { return (await kvGet(env, 'src:versions')) || []; }
async function getBlob(env, sha) { return sha ? env.NOTES.get('src:blob:' + sha) : null; }
async function putBlob(env, content) {
  const sha = await sha256(content);
  if (!(await env.NOTES.get('src:blob:' + sha, {type: 'text'}))) await env.NOTES.put('src:blob:' + sha, content);
  return sha;
}
/** Commit a set of file changes {path: content|null}. null = delete. */
async function commitFiles(env, changes, meta) {
  const idx = await loadIndex(env);
  const list = [];
  for (const [path, content] of Object.entries(changes)) {
    const before = idx.files[path]?.sha || null;
    if (content == null) {
      if (!before) continue;
      if (path === LAYOUT_PATH || path === 'public/index.html') return {ok: false, errors: [path + ' 不能删除']};
      delete idx.files[path];
      list.push({path, before, after: null});
      continue;
    }
    const errs = lintFile(path, content);
    if (errs.length) return {ok: false, errors: errs.map(e => `${path}: ${e}`)};
    const after = await putBlob(env, content);
    if (after === before) continue;
    idx.files[path] = {sha: after, size: content.length, updatedAt: now()};
    list.push({path, before, after});
  }
  if (Object.keys(idx.files).length > MAX_FILES) return {ok: false, errors: [`文件数超过上限 ${MAX_FILES}`]};
  if (!list.length) return {ok: true, unchanged: true, head: idx.head};
  const v = (idx.head || 0) + 1;
  idx.head = v;
  if (meta.kind === 'seed' || meta.kind === 'local') idx.applied = v; // already on disk
  const layoutTouched = list.some(c => c.path === LAYOUT_PATH);
  const siteTouched = list.some(c => fileKind(c.path) !== 'layout');
  if (meta.kind === 'seed') idx.reportActive = idx.files[LAYOUT_PATH]?.sha || null;
  const entry = {
    v, ts: now(), kind: meta.kind, request: clip(meta.request, 500), summary: clip(meta.summary, 300),
    changes: list, status: siteTouched && !['seed', 'local'].includes(meta.kind) ? 'pending' : (layoutTouched && meta.kind !== 'seed' ? 'draft' : 'live'),
    undoOf: meta.undoOf ?? null, rollbackTo: meta.rollbackTo ?? null,
  };
  const vers = await loadVersions(env);
  vers.push(entry);
  await kvPut(env, 'src:versions', vers.slice(-300));
  await kvPut(env, IDX, idx);
  await appendLog(env, {ts: entry.ts, kind: 'source', v, action: meta.kind, request: entry.request, summary: entry.summary, files: list.map(c => c.path)});
  return {ok: true, version: v, status: entry.status, files: list.map(c => ({path: c.path, change: c.before ? (c.after ? '修改' : '删除') : '新增'})),
    layoutDraft: layoutTouched, note: siteTouched ? '网站改动已排队，服务器约 1 分钟内校验并发布，完成后会单独发消息确认。' : (layoutTouched ? '日报排版已保存为草稿：需要 preview_report(source=draft) 预览，用户确认后 activate_report_layout 才会用于 00:00 推送。' : '')};
}
export async function srcList(env) {
  const idx = await loadIndex(env);
  return {head: idx.head, applied: idx.applied, deployUrl: idx.deployUrl, reportActive: idx.reportActive,
    layoutDraftDiffers: !!(idx.files[LAYOUT_PATH] && idx.files[LAYOUT_PATH].sha !== idx.reportActive),
    files: Object.entries(idx.files).map(([path, f]) => ({path, size: f.size, updatedAt: f.updatedAt})), editable: EDITABLE_HELP};
}
async function readText(env, path) {
  const idx = await loadIndex(env);
  const f = idx.files[path];
  if (!f) return null;
  return await getBlob(env, f.sha);
}
export async function srcRead(env, path, start = 1, end = null) {
  if (!fileKind(path)) return {ok: false, errors: ['不可读取：' + path + '。' + EDITABLE_HELP]};
  const text = await readText(env, path);
  if (text == null) return {ok: false, errors: ['文件不存在：' + path]};
  const lines = text.split('\n');
  const s = Math.max(1, Number(start) || 1);
  let e = Math.min(lines.length, Number(end) || s + 149);
  let out = [], size = 0;
  for (let i = s; i <= e; i++) {
    const l = `${i}|${lines[i - 1]}`;
    if (size + l.length > 14000) { e = i - 1; break; }
    out.push(l); size += l.length + 1;
  }
  return {ok: true, path, totalLines: lines.length, start: s, end: e, text: out.join('\n'), more: e < lines.length};
}
export async function srcSearch(env, path, query) {
  const q = String(query || '');
  if (!q) return {ok: false, errors: ['query 不能为空']};
  const idx = await loadIndex(env);
  const paths = path ? [path] : Object.keys(idx.files);
  const hits = [];
  for (const p of paths) {
    if (!fileKind(p)) continue;
    const text = await readText(env, p);
    if (text == null) continue;
    text.split('\n').forEach((l, i) => {
      if (hits.length < 60 && l.includes(q)) hits.push({path: p, line: i + 1, text: l.length > 240 ? l.slice(Math.max(0, l.indexOf(q) - 100), l.indexOf(q) + 140) : l});
    });
  }
  return {ok: true, query: q, hits};
}
export async function srcEdit(env, path, edits, meta) {
  if (!fileKind(path)) return {ok: false, errors: ['不可编辑：' + path + '。' + EDITABLE_HELP]};
  let text = await readText(env, path);
  if (text == null) return {ok: false, errors: ['文件不存在：' + path + '（新文件请用 write）']};
  if (!Array.isArray(edits) || !edits.length || edits.length > 20) return {ok: false, errors: ['edits 需为 1-20 条 {old_text,new_text}']};
  for (const [i, ed] of edits.entries()) {
    const o = String(ed?.old_text ?? ''), n = String(ed?.new_text ?? '');
    if (!o) return {ok: false, errors: [`edits[${i}].old_text 不能为空`]};
    const count = text.split(o).length - 1;
    if (count !== 1) return {ok: false, errors: [`edits[${i}].old_text 在文件中出现 ${count} 次，必须恰好 1 次（先用 search/read 取准确原文，多带几个字符）`]};
    text = text.replace(o, () => n);
  }
  return commitFiles(env, {[path]: text}, {...meta, kind: 'edit'});
}
export async function srcWrite(env, path, content, meta) {
  if (!fileKind(path)) return {ok: false, errors: ['不可写入：' + path + '。' + EDITABLE_HELP]};
  return commitFiles(env, {[path]: String(content ?? '')}, {...meta, kind: 'edit'});
}
export async function srcDelete(env, path, meta) {
  if (!fileKind(path)) return {ok: false, errors: ['不可删除：' + path]};
  return commitFiles(env, {[path]: null}, {...meta, kind: 'edit'});
}
export async function srcVersions(env, limit = 20) {
  const vers = await loadVersions(env);
  return {versions: vers.slice(-Math.min(100, Number(limit) || 20)).reverse().map(e => ({v: e.v, ts: e.ts, kind: e.kind, status: e.status, summary: e.summary, request: e.request, files: e.changes.map(c => c.path), undone: !!e.undone, error: e.error || undefined}))};
}
/** File shas as of version v (replay). */
async function stateAt(env, v) {
  const vers = await loadVersions(env);
  if (!vers.length || vers[0].v > v && vers[0].kind !== 'seed') return null;
  const files = {};
  for (const e of vers) {
    if (e.v > v) break;
    for (const c of e.changes) { if (c.after) files[c.path] = c.after; else delete files[c.path]; }
  }
  return files;
}
export async function srcRollback(env, toV, meta) {
  const vers = await loadVersions(env);
  const target = vers.find(e => e.v === Number(toV));
  if (!target) return {ok: false, errors: [`没有版本 ${toV}（可用最早 ${vers[0]?.v}）`]};
  const want = await stateAt(env, target.v);
  const idx = await loadIndex(env);
  const changes = {};
  for (const p of new Set([...Object.keys(want), ...Object.keys(idx.files)])) {
    if (want[p] === idx.files[p]?.sha) continue;
    changes[p] = want[p] ? await getBlob(env, want[p]) : null;
  }
  if (!Object.keys(changes).length) return {ok: true, unchanged: true, note: '当前内容已与该版本一致'};
  return commitFiles(env, changes, {...meta, kind: 'rollback', rollbackTo: target.v, summary: meta.summary || `回滚到版本 ${target.v}`});
}
export async function srcUndo(env, meta) {
  const vers = await loadVersions(env);
  const e = [...vers].reverse().find(x => ['edit', 'rollback', 'local', 'auto-revert'].includes(x.kind) && !x.undone);
  if (!e) return {ok: false, errors: ['没有可撤销的修改']};
  const changes = {};
  for (const c of e.changes) changes[c.path] = c.before ? await getBlob(env, c.before) : null;
  const r = await commitFiles(env, changes, {...meta, kind: 'undo', undoOf: e.v, summary: `撤销版本 ${e.v}（${e.summary || ''}）`});
  if (r.ok) {
    const all = await loadVersions(env);
    const t = all.find(x => x.v === e.v); if (t) t.undone = true;
    await kvPut(env, 'src:versions', all);
    r.undid = {v: e.v, summary: e.summary};
  }
  return r;
}
export async function srcActivateLayout(env, meta) {
  const idx = await loadIndex(env);
  const f = idx.files[LAYOUT_PATH];
  if (!f) return {ok: false, errors: ['没有日报排版文件']};
  if (f.sha === idx.reportActive) return {ok: true, unchanged: true, note: '当前草稿已是启用版本'};
  const prev = idx.reportActive;
  idx.reportActive = f.sha;
  idx.layoutActivatedAt = now();
  await kvPut(env, IDX, idx);
  const vers = await loadVersions(env);
  const v = (idx.head || 0);
  await appendLog(env, {ts: now(), kind: 'activate-layout', from: prev, to: f.sha, request: clip(meta.request, 300)});
  return {ok: true, active: f.sha, basedOnVersion: v, note: '已启用：之后的 00:00:01 日报和预览(active)都用这版排版。'};
}
export async function srcDeactivateToBuiltin(env, meta) {
  const idx = await loadIndex(env);
  idx.reportActive = 'builtin';
  await kvPut(env, IDX, idx);
  await appendLog(env, {ts: now(), kind: 'activate-layout', to: 'builtin', request: clip(meta.request, 300)});
  return {ok: true, note: '日报排版已切回内置默认版本'};
}

// Box-only ops
export async function srcSeed(env, files) {
  const idx = await loadIndex(env);
  if (idx.head) return {ok: false, errors: ['已初始化']};
  return commitFiles(env, files, {kind: 'seed', summary: '初始版本（服务器现有文件）'});
}
export async function srcLocal(env, files, summary) {
  return commitFiles(env, files, {kind: 'local', summary: summary || '服务器本地修改'});
}
export async function srcPending(env) {
  const idx = await loadIndex(env);
  const vers = await loadVersions(env);
  return {index: idx, recent: vers.slice(-5).map(e => ({v: e.v, ts: e.ts, kind: e.kind, status: e.status, summary: e.summary, request: e.request, files: e.changes.map(c => c.path)}))};
}
export async function srcBlob(env, sha) { return getBlob(env, sha); }
export async function srcAck(env, v, {ok, url, error}) {
  const idx = await loadIndex(env);
  const vers = await loadVersions(env);
  for (const e of vers) if (e.v <= v && e.status === 'pending') { e.status = ok ? 'live' : 'failed'; if (!ok) e.error = clip(error, 400); }
  if (ok) { idx.applied = Math.max(idx.applied || 0, v); if (url) idx.deployUrl = url; idx.appliedAt = now(); }
  await kvPut(env, 'src:versions', vers);
  await kvPut(env, IDX, idx);
  if (ok) return {ok: true};
  // Failed validation/deploy: revert everything after the last applied version.
  const r = await srcRollback(env, idx.applied || 1, {summary: `自动回滚：版本 ${v} 校验或发布失败（${clip(error, 120)}）`});
  const all = await loadVersions(env);
  const last = all[all.length - 1];
  if (r.ok && !r.unchanged && last) { last.kind = 'auto-revert'; await kvPut(env, 'src:versions', all); }
  return {ok: true, reverted: r};
}
export {CONFIG_KEYS, SCHEMA_HELP};
