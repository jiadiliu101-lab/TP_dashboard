import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchShots} from '../functions/api/airdrop.js';

test('确认后启动空投截图：带令牌才发，发往 daily-shots 只截空投', async () => {
  assert.equal(await dispatchShots({}, '2026-12-15'), 'no-token');
  let seen;
  const ok = async (u, o) => { seen = {u, o}; return {status: 204}; };
  assert.equal(await dispatchShots({GH_DISPATCH_TOKEN: 't'}, '2026-12-15', ok), 'sent');
  assert.match(seen.u, /workflows\/daily-shots\.yml\/dispatches$/);
  const b = JSON.parse(seen.o.body);
  assert.deepEqual(b, {ref: 'main', inputs: {only: 'airdrop', airdrop_date: '2026-12-15', require_confirmed: '1'}});
  assert.equal(await dispatchShots({GH_DISPATCH_TOKEN: 't'}, '2026-12-15', async () => ({status: 403})), 'failed');
  assert.equal(await dispatchShots({GH_DISPATCH_TOKEN: 't'}, '2026-12-15', async () => { throw new Error('x'); }), 'failed');
});
