import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {pruneDuplicateAddressFiles, pruneOversizeFiles, DROP_FULL_JSON_AT, limitWarning, WARN_FILE_BYTES} from '../publish.mjs';

test('pages file limit: keep root bot/a, drop all/old/v2 copies', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  for (const sub of ['bot/a', 'all/bot/a', 'old/bot/a', 'v2/bot/a']) {
    fs.mkdirSync(path.join(d, sub), {recursive: true});
    for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(d, sub, `0x${i}.json`), '{}');
  }
  fs.writeFileSync(path.join(d, 'all/bot/teams.json'), '{}');
  const r = pruneDuplicateAddressFiles(d);
  assert.equal(r.removed, 9);
  assert.equal(r.count, 4);
  assert.ok(fs.existsSync(path.join(d, 'bot/a/0x1.json')));
  assert.ok(fs.existsSync(path.join(d, 'all/bot/teams.json')));
  assert.ok(!fs.existsSync(path.join(d, 'all/bot/a')));
});

test('pages 25M file limit: drop oversize data.json only when split files exist', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  const big = Buffer.alloc(DROP_FULL_JSON_AT + 1);
  for (const sub of ['all', 'v2']) {
    fs.mkdirSync(path.join(d, sub), {recursive: true});
    fs.writeFileSync(path.join(d, sub, 'data.json'), big);
  }
  for (const x of ['data-core.json', 'rows.json', 'tx.json']) fs.writeFileSync(path.join(d, 'all', x), '{}');
  fs.writeFileSync(path.join(d, 'data.json'), '{}');
  const r = pruneOversizeFiles(d);
  assert.deepEqual(r.dropped, ['all/data.json']);
  assert.ok(!fs.existsSync(path.join(d, 'all/data.json')));
  assert.ok(fs.existsSync(path.join(d, 'all/rows.json')));
  assert.ok(fs.existsSync(path.join(d, 'v2/data.json')), 'no split files -> keep');
  assert.ok(fs.existsSync(path.join(d, 'data.json')), 'small -> keep');
});

test('deploy limit warning: files near 20000 or a non-droppable file near 25M', () => {
  assert.equal(limitWarning(7307, []), '');
  assert.match(limitWarning(18000, []), /文件数 18000/);
  const w = limitWarning(100, [['all/exports/tp_dashboard.xlsx', 20.4 * 1048576]]);
  assert.match(w, /all\/exports\/tp_dashboard\.xlsx 20\.4M/);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  fs.mkdirSync(path.join(d, 'all/exports'), {recursive: true});
  fs.mkdirSync(path.join(d, 'v2'), {recursive: true});
  fs.writeFileSync(path.join(d, 'all/exports/tp_dashboard.xlsx'), Buffer.alloc(WARN_FILE_BYTES + 1));
  fs.writeFileSync(path.join(d, 'v2/data.json'), Buffer.alloc(WARN_FILE_BYTES + 1));
  for (const x of ['data-core.json', 'rows.json', 'tx.json']) fs.writeFileSync(path.join(d, 'v2', x), '{}');
  const r = pruneOversizeFiles(d);
  assert.deepEqual(r.near.map(([f]) => f), ['all/exports/tp_dashboard.xlsx'], 'v2/data.json is auto-dropped at 24M, not a warning');
});
