// Integration test against `wrangler pages dev site --kv NOTES` (local KV).
// BASE=http://localhost:8811 TOKEN=testtoken123 node --test test/api.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
const BASE = process.env.BASE || 'http://localhost:8811';
const TOKEN = process.env.TOKEN || 'testtoken123';
const H = {'content-type': 'application/json', 'X-Admin-Token': TOKEN};
const post = async (p, b, h = H) => (await fetch(BASE + p, {method: 'POST', headers: h, body: JSON.stringify(b)})).json();
const get = async (p, h = H) => (await fetch(BASE + p, {headers: h})).json();

test('config: unauth write rejected, public read ok', async () => {
  const r = await fetch(BASE + '/api/config', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'});
  assert.equal(r.status, 401);
  const g = await get('/api/config?key=site', {});
  assert.equal(g.config.defaultView, 'home');
});

test('config: update / validation / undo / reset', async () => {
  await post('/api/admin', {op: 'set_access', level: 'full'});
  await post('/api/config', {action: 'reset', key: 'report'});
  const bad = await post('/api/config', {action: 'update', key: 'report', patch: {nope: 1}});
  assert.equal(bad.ok, false); assert.match(bad.errors[0], /不是可配置项/);
  const u = await post('/api/config', {action: 'update', key: 'report', patch: {hiddenLines: {overview: ['cumTp', 'dayTp'], region: ['cumRegs', 'cumTp', 'dayTp']}}, request: '日报去掉TP到账那行'});
  assert.equal(u.ok, true); assert.ok(u.changes.length >= 2, JSON.stringify(u));
  const u2 = await post('/api/config', {action: 'update', key: 'report', patch: {sections: {order: ['overview', 'tracked', 'tp', 'moore', 'company', 'analysis']}}, request: '把重点地址放到总览后面'});
  assert.equal(u2.ok, true);
  const und = await post('/api/config', {action: 'undo', key: 'report', request: '撤销上次修改'});
  assert.equal(und.ok, true); assert.equal(und.undid.version, u2.version);
  const cur = await get('/api/config?key=report', {});
  assert.deepEqual(cur.config.sections.order, ['overview', 'tp', 'moore', 'company', 'tracked', 'analysis']);
  assert.deepEqual(cur.config.hiddenLines.overview, ['cumTp', 'dayTp']);
  const und2 = await post('/api/config', {action: 'undo', key: 'report'});
  assert.equal(und2.undid.version, u.version);
  const hist = await get('/api/config?key=report&history=1');
  assert.ok(hist.versions.length >= 4);
  const rs = await post('/api/config', {action: 'reset', key: 'report'});
  assert.equal(rs.ok, true);
});

test('config: regions bounds', async () => {
  const bad = await post('/api/config', {action: 'update', key: 'regions', patch: {segments: [{id: 'tp', name: 'TP团队', start: 2}, {id: 'moore', name: 'Moore团队', start: 300}, {id: 'company', name: '公司账号', start: 400}]}});
  assert.equal(bad.ok, false, JSON.stringify(bad));
  const ok = await post('/api/config', {action: 'update', key: 'regions', patch: {segments: [{id: 'tp', name: 'TP团队', start: 2}, {id: 'moore', name: 'Moore团队', start: 102}, {id: 'company', name: '公司', start: 210}]}});
  assert.equal(ok.ok, true); assert.ok(ok.changes.some(c => c.includes('公司')));
  await post('/api/config', {action: 'reset', key: 'regions'});
});

test('config: site text is plain, html stripped', async () => {
  const r = await post('/api/config', {action: 'update', key: 'site', patch: {announcement: '<script>alert(1)</script>今晚维护', homeCards: {hidden: ['foundation']}}});
  assert.equal(r.ok, true);
  assert.equal(r.config.announcement, 'alert(1)今晚维护');
  await post('/api/config', {action: 'reset', key: 'site'});
});

test('preview queue', async () => {
  const q = await post('/api/config', {action: 'request_preview', source: 'draft'});
  assert.equal(q.ok, true);
  const l = await get('/api/config?op=preview_queue');
  assert.ok(l.queue.find(x => x.id === q.id));
  await post('/api/config', {action: 'ack_preview', id: q.id, result: 'sent'});
  const l2 = await get('/api/config?op=preview_queue');
  assert.ok(!l2.queue.find(x => x.id === q.id));
});

test('admin: seed, edit, versions, rollback, undo, policy, kill switch', async () => {
  const html = '<html><body><h1>T</h1><p>a</p></body></html>';
  const layout = fs.readFileSync(new URL('../daily-report/layout-default.mjs', import.meta.url), 'utf8');
  let s = await get('/api/admin?op=status');
  if (!s.head) {
    const seed = await post('/api/admin', {op: 'seed', files: {'public/index.html': html, 'daily-report/layout.mjs': layout}});
    assert.equal(seed.ok, true, JSON.stringify(seed));
  }
  s = await get('/api/admin?op=status');
  const base = s.head;
  const rd = await post('/api/admin', {op: 'read', path: 'public/index.html', start: 1});
  assert.equal(rd.ok, true);
  const no = await post('/api/admin', {op: 'read', path: 'functions/api/notes.js'});
  assert.equal(no.ok, false);
  const amb = await post('/api/admin', {op: 'edit', path: 'public/index.html', edits: [{old_text: '<', new_text: 'x'}]});
  assert.equal(amb.ok, false);
  const e1 = await post('/api/admin', {op: 'edit', path: 'public/index.html', edits: [{old_text: '<p>a</p>', new_text: '<p>b</p>'}], request: '改成b', summary: 'a→b'});
  assert.equal(e1.ok, true, JSON.stringify(e1)); assert.equal(e1.status, 'pending');
  const fn = await post('/api/admin', {op: 'write', path: 'functions/ext/x.js', content: 'export async function onRequest({env}){return new Response(env.ADMIN_EDIT_TOKEN)}'});
  assert.equal(fn.ok, false);
  const fn2 = await post('/api/admin', {op: 'write', path: 'functions/ext/hello.js', content: 'export async function onRequestGet(){return new Response("hi")}'});
  assert.equal(fn2.ok, true);
  // 改日报模板里真实存在的一行（模板里没有 RULE 分隔线常量，原测试找不到要改的行）
  const lay = await post('/api/admin', {op: 'edit', path: 'daily-report/layout.mjs', edits: [{old_text: 'function padEndW(s, w) {', new_text: 'function padEndW(s, w) { // 测试草稿'}]});
  assert.equal(lay.ok, true, JSON.stringify(lay)); assert.equal(lay.status, 'draft');
  const evil = await post('/api/admin', {op: 'edit', path: 'daily-report/layout.mjs', edits: [{old_text: 'function padEndW(s, w) { // 测试草稿', new_text: 'function padEndW(s, w) { const k = process.env.X;'}]});
  assert.equal(evil.ok, false);
  const st = await get('/api/admin?op=status');
  assert.equal(st.layoutDraftDiffers, true);
  const und = await post('/api/admin', {op: 'undo', request: '撤销上次修改'});
  assert.equal(und.ok, true); assert.equal(und.undid.v, lay.version);
  const rb = await post('/api/admin', {op: 'rollback', version: base});
  assert.equal(rb.ok, true, JSON.stringify(rb));
  const rd2 = await post('/api/admin', {op: 'search', path: 'public/index.html', query: '<p>a</p>'});
  assert.equal(rd2.hits.length, 1);
  const files = (await get('/api/admin?op=status')).files.map(f => f.path);
  assert.ok(!files.includes('functions/ext/hello.js'));
  const vs = await post('/api/admin', {op: 'versions', limit: 10});
  assert.ok(vs.versions.length >= 5);
  // ack failure → auto revert
  const e2 = await post('/api/admin', {op: 'edit', path: 'public/index.html', edits: [{old_text: '<p>a</p>', new_text: '<p>broken</p>'}]});
  const pend = await get('/api/admin?op=pending');
  const ack = await post('/api/admin', {op: 'ack', v: e2.version, ok: false, error: 'syntax'});
  assert.ok(ack.reverted?.ok, JSON.stringify(ack));
  const rd3 = await post('/api/admin', {op: 'search', path: 'public/index.html', query: '<p>a</p>'});
  assert.equal(rd3.hits.length, 1);
  // kill switch
  await post('/api/admin', {op: 'set_access', level: 'config'});
  const blocked = await post('/api/admin', {op: 'read', path: 'public/index.html'});
  assert.equal(blocked.ok, false);
  await post('/api/admin', {op: 'set_access', level: 'off'});
  const cb = await post('/api/config', {action: 'update', key: 'site', patch: {announcement: 'x'}});
  assert.equal(cb.ok, false);
  await post('/api/admin', {op: 'set_access', level: 'full'});
  const head = (await get('/api/admin?op=status')).head;
  await post('/api/admin', {op: 'ack', v: head, ok: true});
});
