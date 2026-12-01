// node --test test/network-tree.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  referrerMapFromRows, childrenMapFrom, findRoots, uplinePath,
  directChildren, findSearchHits, isAddressQuery, nodeMetrics, selfTeam,
} from '../lib/network-tree.mjs';
import {copyPublicAssets, inlinePublicScripts} from '../lib/public-assets.mjs';

const rows = [
  {address: '0xRoot', referrer: '', personalUsdt: 1000, teamUsdt: 5000, teamCount: 4, directCount: 2},
  {address: '0xAa11aa11aa11aa11aa11aa11aa11aa11aa11aa11', referrer: '0xRoot', personalUsdt: 1000, teamUsdt: 3000, teamCount: 2, directCount: 2, note: '谦哥'},
  {address: '0xBb22bb22bb22bb22bb22bb22bb22bb22bb22bb22', referrer: '0xAa11aa11aa11aa11aa11aa11aa11aa11aa11aa11', personalUsdt: 100, teamUsdt: 0, teamCount: 0, directCount: 0},
  {address: '0xCc33cc33cc33cc33cc33cc33cc33cc33cc33cc33', referrer: '0xAa11aa11aa11aa11aa11aa11aa11aa11aa11aa11', personalUsdt: 50, teamUsdt: 200, teamCount: 1, directCount: 1, note: '二级（谦哥）：张三'},
  {address: '0xDd44dd44dd44dd44dd44dd44dd44dd44dd44dd44', referrer: '0xCc33cc33cc33cc33cc33cc33cc33cc33cc33cc33', personalUsdt: 10, teamUsdt: 0, teamCount: 0, directCount: 0},
];

test('roots are addresses with no known referrer; children follow the referral tree', () => {
  const ref = referrerMapFromRows(rows);
  const kids = childrenMapFrom(rows);
  const roots = findRoots(rows, ref);
  assert.deepEqual(roots, ['0xroot']);
  const underA = directChildren('0xAa11aa11aa11aa11aa11aa11aa11aa11aa11aa11', kids, new Map(rows.map(r => [r.address.toLowerCase(), r])));
  // siblings by 个人+伞下 desc: 0xaa has kids 0xcc (250) then 0xbb (100)
  assert.equal(underA.length, 2);
  assert.equal(underA[0], '0xcc33cc33cc33cc33cc33cc33cc33cc33cc33cc33');
  assert.equal(underA[1], '0xbb22bb22bb22bb22bb22bb22bb22bb22bb22bb22');
});

test('uplinePath walks to the root and includes the address itself', () => {
  const ref = referrerMapFromRows(rows);
  const known = new Set(rows.map(r => r.address.toLowerCase()));
  const leaf = '0xDd44dd44dd44dd44dd44dd44dd44dd44dd44dd44';
  assert.deepEqual(uplinePath(leaf, ref, known), [
    '0xroot',
    '0xaa11aa11aa11aa11aa11aa11aa11aa11aa11aa11',
    '0xcc33cc33cc33cc33cc33cc33cc33cc33cc33cc33',
    '0xdd44dd44dd44dd44dd44dd44dd44dd44dd44dd44',
  ]);
  assert.deepEqual(uplinePath('0xdead', ref, known), []);
});

test('search finds unlabelled downlines by address and labelled ones by note / display', () => {
  const noteOf = (a, r) => r.note || '';
  const formatNote = (n) => n === '二级（谦哥）：张三' ? '张三（谦哥·二级）' : n;
  const unlabelled = '0xBb22bb22bb22bb22bb22bb22bb22bb22bb22bb22';
  assert.equal(isAddressQuery(unlabelled), true);
  assert.deepEqual(findSearchHits(unlabelled, rows, noteOf, formatNote), [unlabelled.toLowerCase()]);
  assert.ok(findSearchHits('0xbb22', rows, noteOf, formatNote).includes(unlabelled.toLowerCase()));
  assert.deepEqual(findSearchHits('张三（谦哥·二级）', rows, noteOf, formatNote), ['0xcc33cc33cc33cc33cc33cc33cc33cc33cc33cc33']);
  assert.deepEqual(findSearchHits('谦哥', rows, noteOf, formatNote).sort(), [
    '0xaa11aa11aa11aa11aa11aa11aa11aa11aa11aa11',
    '0xcc33cc33cc33cc33cc33cc33cc33cc33cc33cc33',
  ].sort());
  assert.deepEqual(findSearchHits('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', rows, noteOf, formatNote), []);
});

test('node metrics use live row fields and do not invent settlement numbers', () => {
  const row = rows[1];
  const m = nodeMetrics(row);
  assert.equal(m.personalUsdt, 1000);
  assert.equal(m.teamUsdt, 3000);
  assert.equal(m.teamCount, 2);
  assert.equal(m.directCount, 2);
  assert.equal(selfTeam(row), 4000);
});

test('copyPublicAssets ships index.html and public JS, including note-level.js', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-public-'));
  const copied = copyPublicAssets(dir, 'public');
  assert.ok(copied.includes('index.html'));
  assert.ok(copied.includes('note-level.js'));
  assert.ok(copied.includes('network-tree.js'));
  assert.ok(fs.existsSync(path.join(dir, 'note-level.js')));
  assert.ok(fs.existsSync(path.join(dir, 'network-tree.js')));
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /id="nav-tree"/);
  assert.match(html, /id="view-tree"/);
  assert.match(html, /network-tree\.js/);
});

test('inlinePublicScripts embeds public JS so standalone HTML does not 404', () => {
  const html = '<script src="./note-level.js"></script>\n<script src="./network-tree.js"></script>';
  const out = inlinePublicScripts(html, 'public');
  assert.equal(out.includes('src="./note-level.js"'), false);
  assert.equal(out.includes('src="./network-tree.js"'), false);
  assert.match(out, /formatNoteDisplay/);
  assert.match(out, /NetworkTree/);
});

test('dashboard hides 网体图 except under 全部, loads tree.json, and keeps 大区 indepUsdt cards', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  const js = fs.readFileSync('public/network-tree.js', 'utf8');
  assert.match(html, /function applyTreeNav/);
  assert.match(html, /if\(v==='tree'&&DS!=='all'\) v='home'/);
  assert.match(html, /\(hash==='tree'\|\|hash==='wangti'\)&&DS==='all'\?'tree'/);
  assert.match(html, /wantTree=dest==='tree'&&DS==='all'/);
  assert.match(js, /tree\.json/);
  assert.match(js, /TREE_TIMEOUT_MS = 20000/);
  assert.match(js, /indexedDB/);
  assert.match(js, /请检查网络后点击重试/);
  assert.match(js, /currentDS/);
  assert.match(js, /location\.search/);
  assert.match(js, /currentDS\(\) === 'all'/);
  // 大区 restore from PR #25 must stay
  assert.match(html, /f\(x\.indepUsdt\)/);
  assert.match(html, /名单独立业绩/);
  assert.equal(html.includes('本段名单地址个人合计'), false);
});

test('deep tree layout caps indent, badges levels, and searches from the hit as root', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  const js = fs.readFileSync('public/network-tree.js', 'utf8');
  assert.match(html, /--vd/);
  assert.match(html, /min-width:560px/);
  assert.match(html, /white-space:nowrap/);
  assert.equal(/var\(--d,0\) \* 18px/.test(html.replace(/table[\s\S]*?tracked/, '')), false);
  assert.match(js, /MAX_INDENT = 8/);
  assert.match(js, /function paintFocus/);
  assert.match(js, /function visIndent/);
  assert.match(js, /tree-lv/);
  // 大区 / 重点地址 untouched by this layout fix
  assert.match(html, /f\(x\.indepUsdt\)/);
  assert.match(html, /xiaoquUsdt/);
});

test('tree nodes read live /api/notes (not tree.json) and share the ✎ editor', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  const js = fs.readFileSync('public/network-tree.js', 'utf8');
  const payload = fs.readFileSync('lib/tree-payload.mjs', 'utf8');
  // tree.json stays slim: no baked-in notes
  assert.match(payload, /TREE_FIELDS/);
  assert.equal(/\bnote\b/.test(payload.split('TREE_FIELDS')[1].split(']')[0]), false);
  // same NOTES source as 重点地址 / 标签
  assert.match(html, /function applyNotes/);
  assert.match(html, /window\.NOTES\s*=\s*NOTES/);
  assert.match(html, /function noteOf\(/);
  assert.match(html, /fetch\('\/api\/notes'/);
  assert.match(html, /NetworkTree\.refreshNotes/);
  assert.match(js, /function noteText/);
  assert.match(js, /function liveNotes/);
  assert.match(js, /g\.noteOf/);
  assert.match(js, /g\.NOTES/);
  assert.match(js, /function refreshNotes/);
  assert.match(js, /data-act="edit"/);
  assert.match(js, /g\.editNote/);
  // 大区 / 结算数字 not touched by this note-sync fix
  assert.match(html, /f\(x\.indepUsdt\)/);
  assert.match(html, /名单独立业绩/);
  assert.equal(html.includes('本段名单地址个人合计'), false);
});
