import test from 'node:test';
import assert from 'node:assert/strict';
import {loginPanel} from '../lib/daily-shots-login.mjs';
import {totpAt} from '../lib/totp.mjs';

const SECRET = 'JBSWY3DPEHPK3PXP';
const resp = (status) => ({ok: () => status >= 200 && status < 300, status: () => status});
const fakeCtx = ({getStatus, postStatuses}) => {
  const posts = [];
  return {posts, request: {
    get: async () => resp(getStatus),
    post: async (url, o) => { posts.push(JSON.parse(o.data).code); return resp(postStatuses.shift() ?? 401); },
  }};
};

test('already signed in: no code is sent', async () => {
  const c = fakeCtx({getStatus: 200, postStatuses: []});
  assert.deepEqual(await loginPanel(c, 'https://x', SECRET), {ok: true});
  assert.equal(c.posts.length, 0);
});

test('needs code but no secret: clear reason, nothing sent', async () => {
  const c = fakeCtx({getStatus: 401, postStatuses: []});
  const r = await loginPanel(c, 'https://x', '');
  assert.equal(r.ok, false); assert.match(r.why, /TOTP_SECRET/); assert.equal(c.posts.length, 0);
});

test('sends the current-step code and stops when accepted', async () => {
  const now = Date.UTC(2026, 11, 20, 0, 5, 10);
  const c = fakeCtx({getStatus: 401, postStatuses: [200]});
  assert.deepEqual(await loginPanel(c, 'https://x', SECRET, now), {ok: true});
  assert.deepEqual(c.posts, [await totpAt(SECRET, Math.floor(now / 30000))]);
});

test('replay of the current step falls through to the next step; at most 2 tries', async () => {
  const now = Date.UTC(2026, 11, 20, 0, 5, 10);
  const c = fakeCtx({getStatus: 401, postStatuses: [401, 200]});
  assert.equal((await loginPanel(c, 'https://x', SECRET, now)).ok, true);
  assert.equal(c.posts.length, 2);
  const d = fakeCtx({getStatus: 401, postStatuses: [401, 401]});
  const r = await loginPanel(d, 'https://x', SECRET, now);
  assert.equal(r.ok, false); assert.equal(d.posts.length, 2);
});

test('locked or bad secret stops immediately', async () => {
  const c = fakeCtx({getStatus: 401, postStatuses: [429]});
  assert.match((await loginPanel(c, 'https://x', SECRET)).why, /锁定/);
  const e = fakeCtx({getStatus: 401, postStatuses: []});
  assert.match((await loginPanel(e, 'https://x', '!!!')).why, /格式/);
});
