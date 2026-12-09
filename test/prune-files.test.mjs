import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {pruneDuplicateAddressFiles} from '../publish.mjs';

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
