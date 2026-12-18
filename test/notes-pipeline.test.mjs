import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {pipelineRead} from '../lib/notes-auth.mjs';

const req = (h, method = 'GET', body) => new Request('https://tp-dashboard-aeg.pages.dev/api/notes', {method, headers: h, body});

test('X-Pipeline-Token 校验', () => {
  const env = {RPC_PIPELINE_TOKEN: 'pipe-secret'};
  assert.equal(pipelineRead(req({'X-Pipeline-Token': 'pipe-secret'}), env), true);
  assert.equal(pipelineRead(req({'X-Pipeline-Token': 'pipe-secreT'}), env), false);
  assert.equal(pipelineRead(req({}), env), false);
  assert.equal(pipelineRead(req({'X-Pipeline-Token': ''}), {RPC_PIPELINE_TOKEN: ''}), false);
});

test('/api/notes：刷新任务只能读，不能写', async () => {
  // functions/ 是 Pages 的 ESM 文件，复制成 .mjs 再加载
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'np-'));
  const src = fs.readFileSync(new URL('../functions/api/notes.js', import.meta.url), 'utf8')
    .replace("'../../lib/notes-auth.mjs'", JSON.stringify(new URL('../lib/notes-auth.mjs', import.meta.url).href))
    .replace("'../../lib/notes-ctl.mjs'", JSON.stringify(new URL('../lib/notes-ctl.mjs', import.meta.url).href));
  fs.writeFileSync(path.join(dir, 'notes.mjs'), src);
  const {onRequestGet, onRequestPut} = await import(path.join(dir, 'notes.mjs'));
  const env = {NOTES: {get: async () => ({'0xabc': {note: 'x'}}), put: async () => { throw new Error('should not write'); }}, RPC_PIPELINE_TOKEN: 'pipe-secret', NOTES_EDIT_TOKEN: 'edit-secret'};
  assert.equal((await onRequestGet({request: req({'X-Pipeline-Token': 'pipe-secret'}), env})).status, 200);
  assert.equal((await onRequestGet({request: req({'X-Pipeline-Token': 'nope'}), env})).status, 401);
  const put = await onRequestPut({request: req({'X-Pipeline-Token': 'pipe-secret', 'content-type': 'application/json'}, 'PUT', JSON.stringify({address: '0x' + '1'.repeat(40), note: 'hack'})), env});
  assert.equal(put.status, 401);
});
