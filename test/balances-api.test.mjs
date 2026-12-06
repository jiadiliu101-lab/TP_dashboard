import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequestPost, onRequestGet} from '../lib/balances-api.mjs';

const kv = () => { const m = new Map(); return {get: async (k, o) => m.has(k) ? (o?.type === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null, put: async (k, v) => m.set(k, v)}; };
const post = (env, body, tok = 'secret123') => onRequestPost({env, request: new Request('https://x/api/balances', {method: 'POST', headers: {'X-Edit-Token': tok}, body: JSON.stringify(body)})});
const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40);

test('balances api: token required, full replace, partial merge, zero removes', async () => {
  const env = {NOTES: kv(), NOTES_EDIT_TOKEN: 'secret123'};
  assert.equal((await post(env, {full: true, time: 1, block: 1, byAddress: {}}, 'wrong12345')).status, 401);
  assert.equal((await post(env, {full: true, time: 1, block: 1, byAddress: {[A]: [1, 2, 3], [B]: [5, 0, 0]}})).status, 200);
  assert.equal((await post(env, {full: false, time: 2, block: 2, byAddress: {[A]: [9, 0, 0], [B]: [0, 0, 0]}})).status, 200);
  const rec = JSON.parse(await env.NOTES.get('fin:balances'));
  assert.deepEqual(rec.byAddress, {[A]: [9, 0, 0]});
  assert.equal(rec.full, 1); assert.equal(rec.time, 2);
  assert.equal((await post(env, {time: 3, block: 3, byAddress: {bad: [1, 1, 1]}})).status, 400);
  assert.equal((await onRequestGet({env, request: new Request('https://x/api/balances')})).status, 401);
});
