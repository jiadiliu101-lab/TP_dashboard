import test from 'node:test';
import assert from 'node:assert/strict';
import {loadNotes, NOTES_URL, NOTES_FALLBACK_URL} from '../tracked.mjs';

const resp = (status, body) => ({ok: status === 200, status, json: async () => body});

test('主看板备注读不到时改读备用看板', async () => {
  const seen = [];
  const fetchImpl = async (u) => { seen.push(u); return u === NOTES_URL ? resp(404, null) : resp(200, {notes: {'0xAB': {note: '一级 测试'}}}); };
  const r = await loadNotes({fetchImpl});
  assert.deepEqual(seen, [NOTES_URL, NOTES_FALLBACK_URL]);
  assert.equal(r.error, null);
  assert.equal(r.fallback, true);
  assert.equal(r.notes['0xab'].note, '一级 测试');
});

test('主看板正常时不读备用', async () => {
  const seen = [];
  const r = await loadNotes({fetchImpl: async (u) => { seen.push(u); return resp(200, {notes: {'0xab': '一级'}}); }});
  assert.deepEqual(seen, [NOTES_URL]);
  assert.equal(r.fallback, undefined);
});

test('两边都读不到时报主看板的错', async () => {
  const r = await loadNotes({fetchImpl: async (u) => resp(u === NOTES_URL ? 404 : 500, null)});
  assert.equal(r.error, 'http 404');
});

test('指定了地址时不改读备用', async () => {
  const seen = [];
  const r = await loadNotes({url: 'https://x.test/api/notes', fetchImpl: async (u) => { seen.push(u); return resp(404, null); }});
  assert.deepEqual(seen, ['https://x.test/api/notes']);
  assert.equal(r.error, 'http 404');
});
