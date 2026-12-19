import test from 'node:test';
import assert from 'node:assert/strict';
import {loginPanel} from '../lib/daily-shots-login.mjs';

const resp = (status) => ({ok: () => status >= 200 && status < 300, status: () => status});
const fakeCtx = (status) => { const calls = []; return {calls, request: {get: async (url, o) => { calls.push({url, headers: o.headers}); return resp(status); }}}; };

test('sends the refresh token as a same-origin page request', async () => {
  const c = fakeCtx(200);
  assert.deepEqual(await loginPanel(c, 'https://x', 'pipe-1'), {ok: true});
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].url, 'https://x/api/session');
  assert.equal(c.calls[0].headers['X-Pipeline-Token'], 'pipe-1');
  assert.equal(c.calls[0].headers['Sec-Fetch-Site'], 'same-origin');
});

test('no token configured: no token header, clear reason', async () => {
  const c = fakeCtx(401);
  const r = await loginPanel(c, 'https://x', '');
  assert.equal(r.ok, false); assert.match(r.why, /RPC_PIPELINE_TOKEN/);
  assert.equal('X-Pipeline-Token' in c.calls[0].headers, false);
});

test('panel rejects the token / odd status: reason, no retry', async () => {
  const c = fakeCtx(401);
  assert.match((await loginPanel(c, 'https://x', 'bad')).why, /不认/);
  assert.equal(c.calls.length, 1);
  assert.match((await loginPanel(fakeCtx(500), 'https://x', 'bad')).why, /500/);
});
