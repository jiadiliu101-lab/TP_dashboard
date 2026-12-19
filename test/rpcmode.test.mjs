import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handle, roleOf} from '../lib/rpcmode-handler.mjs';
import {normalizeMode, resolveEffective, breakerTripped, sanitizeReport, pushHist} from '../lib/rpc-mode.mjs';

function kv() {
  const m = new Map();
  return {m, async get(k, o) { const v = m.get(k); if (v == null) return null; return o && o.type === 'json' ? JSON.parse(v) : v; }, async put(k, v) { m.set(k, String(v)); }};
}
const env = () => ({NOTES: kv(), NOTES_EDIT_TOKEN: 'owner-secret-1', RPC_PIPELINE_TOKEN: 'pipe-secret-2'});
const req = (method, headers = {}, body) => new Request('https://x.test/api/rpcmode', {method, headers: {'content-type': 'application/json', ...headers}, body: body ? JSON.stringify(body) : undefined});

test('anonymous and wrong tokens get 401 and no state', async () => {
  const e = env();
  for (const h of [{}, {'X-Edit-Token': 'nope'}, {'X-Pipeline-Token': 'nope'}, {'X-Edit-Token': 'pipe-secret-2'}]) {
    const r = await handle({request: req('GET', h), env: e});
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), {error: 'unauthorized'});
  }
});
test('owner can read and set mode; default is free (免费优先)', async () => {
  const e = env();
  const h = {'X-Edit-Token': 'owner-secret-1'};
  let j = await (await handle({request: req('GET', h), env: e})).json();
  assert.equal(j.mode, 'free');
  const r = await handle({request: req('POST', h, {mode: 'auto'}), env: e});
  assert.equal(r.status, 200);
  j = await r.json();
  assert.equal(j.mode, 'auto'); assert.ok(j.since > 0);
  assert.equal((await handle({request: req('POST', h, {mode: 'bogus'}), env: e})).status, 400);
});
test('pipeline token cannot set mode; owner cannot post a report', async () => {
  const e = env();
  assert.equal((await handle({request: req('POST', {'X-Pipeline-Token': 'pipe-secret-2'}, {mode: 'free'}), env: e})).status, 401);
  assert.equal((await handle({request: req('POST', {'X-Edit-Token': 'owner-secret-1'}, {report: {requested: 'auto'}}), env: e})).status, 401);
  const r = await handle({request: req('POST', {'X-Pipeline-Token': 'pipe-secret-2'}, {report: {requested: 'auto', effective: 'free', paidCalls: 3, freeCalls: 900, fallbacks: 1, reasons: {'429': 1}}}), env: e});
  assert.equal(r.status, 200);
  const j = await (await handle({request: req('GET', {'X-Pipeline-Token': 'pipe-secret-2'}), env: e})).json();
  assert.equal(j.last.effective, 'free'); assert.equal(j.hist.length, 1);
});
test('repeated bad tokens are throttled per IP', async () => {
  const e = env();
  const bad = () => new Request('https://x.test/api/rpcmode', {headers: {'X-Edit-Token': 'x', 'CF-Connecting-IP': '1.2.3.4'}});
  for (let i = 0; i < 8; i++) assert.equal((await handle({request: bad(), env: e})).status, 401);
  assert.equal((await handle({request: bad(), env: e})).status, 429);
  const other = new Request('https://x.test/api/rpcmode', {headers: {'X-Edit-Token': 'owner-secret-1', 'CF-Connecting-IP': '9.9.9.9'}});
  assert.equal((await handle({request: other, env: e})).status, 200);
});
test('missing secrets in env never authorize', async () => {
  const e = {NOTES: kv()};
  assert.equal(roleOf(req('GET', {'X-Edit-Token': '', 'X-Pipeline-Token': ''}), e), null);
});
test('resolveEffective: every run starts free (auto switch-back); paid only when manually set', () => {
  assert.equal(resolveEffective({mode: 'paid'}).effective, 'paid');
  assert.equal(resolveEffective({mode: 'free'}).effective, 'free');
  assert.equal(resolveEffective({mode: 'auto'}).effective, 'free');
  assert.equal(resolveEffective({mode: 'auto', force: true}).effective, 'free');
  const bad = [{requested: 'auto', effective: 'free', fallbacks: 2}, {requested: 'auto', effective: 'free', fallbacks: 1}];
  assert.equal(breakerTripped(bad), true);
  assert.equal(resolveEffective({mode: 'auto', hist: bad}).effective, 'free');
  assert.equal(resolveEffective({mode: 'free', hist: bad}).effective, 'free');
  assert.equal(breakerTripped([...bad, {requested: 'auto', effective: 'paid', fallbacks: 0}]), false);
  assert.equal(resolveEffective({mode: 'weird'}).effective, 'free');
  assert.equal(normalizeMode(' FREE '), 'free');
});
test('sanitizeReport clamps junk', () => {
  const r = sanitizeReport({requested: 'x', effective: 'free', paidCalls: -5, freeCalls: 'abc', note: 'a\nb', reasons: {a: 2}}, 100);
  assert.equal(r.requested, 'free'); assert.equal(r.paidCalls, 0); assert.equal(r.freeCalls, 0); assert.equal(r.note, 'a b'); assert.equal(r.at, 100);
  assert.equal(pushHist(null, r).length, 1);
});
