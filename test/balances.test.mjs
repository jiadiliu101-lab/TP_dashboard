import test from 'node:test';
import assert from 'node:assert/strict';
import {balancesDue, queryBalances, bjDate} from '../lib/balances.mjs';

test('balances: due once per Beijing day, never in 00:00-00:59', () => {
  const at = (s) => Date.parse(s);
  assert.equal(balancesDue(null, at('2026-12-06T16:30:00Z')), false); // 北京 00:30
  assert.equal(balancesDue(null, at('2026-12-06T17:05:00Z')), true);  // 北京 01:05
  assert.equal(balancesDue({date: '2026-12-07'}, at('2026-12-07T03:00:00Z')), false);
  assert.equal(balancesDue({date: '2026-12-06'}, at('2026-12-07T03:00:00Z')), true);
  assert.equal(bjDate(at('2026-12-06T16:00:00Z')), '2026-12-07');
});

test('balances: batch query, skip failing node, drop all-zero addresses', async () => {
  const one = '0x' + (10n ** 18n * 5n).toString(16).padStart(64, '0');
  let badHits = 0;
  const fetchFn = async (url, {body}) => {
    if (url === 'bad') { badHits++; return {ok: false, status: 429}; }
    const reqs = JSON.parse(body);
    return {ok: true, json: async () => reqs.map(r => ({id: r.id, result: r.method === 'eth_blockNumber' ? '0x10' :
      (r.params[0].data.endsWith('a'.repeat(40)) && r.params[0].to.startsWith('0x55') ? one : '0x' + '0'.repeat(64))}))};
  };
  const pool = [{url: 'bad', maxBatch: 80}, {url: 'good', maxBatch: 2}];
  const r = await queryBalances(['0x' + 'a'.repeat(40), '0x' + 'b'.repeat(40), 'junk'], {pool, fetchFn, nowMs: Date.parse('2026-12-07T03:00:00Z')});
  assert.equal(r.block, 16);
  assert.equal(r.queried, 2);
  assert.deepEqual(r.byAddress, {['0x' + 'a'.repeat(40)]: [5, 0, 0]});
  assert.ok(badHits >= 1);
});
