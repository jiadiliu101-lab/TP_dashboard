import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchContractBalances, GROUPS} from '../lib/contract-balances.mjs';
import {FOUNDATIONS} from '../v2/config.mjs';

const wei = (n) => '0x' + (BigInt(Math.round(n * 1e6)) * 10n ** 12n).toString(16).padStart(64, '0');

test('新合约基金会地址：旧 + 12-20 起的新地址都算', () => {
  assert.ok(FOUNDATIONS.has('0xb17e0b4134d83bec947c18281489ce31e16e8d1b'));
  assert.ok(FOUNDATIONS.has('0x80f86c4bf24f9fe252a00280e6745c158031355b'));
});

test('合约留存余额：按合约 / 币种取数，合计正确', async () => {
  const subAddr = GROUPS[0].holders[0][1].toLowerCase().replace(/^0x/, '');
  const batch = async (reqs) => reqs.map((r) => {
    if (r.method === 'eth_blockNumber') return {id: r.id, result: '0x10'};
    if (r.method === 'eth_getBalance') return {id: r.id, result: '0x0'};
    const data = r.params[0].data, tok = r.params[0].to.toLowerCase();
    if (data.endsWith(subAddr) && tok === '0x55d398326f99059ff775485246999027b3197955') return {id: r.id, result: wei(3238.81)};
    if (data.endsWith(subAddr) && tok === '0x4ce320f72eeb64949aa6d94bf5c677ce652d5e00') return {id: r.id, result: wei(976408.89)};
    return {id: r.id, result: '0x0'};
  });
  const j = await fetchContractBalances(batch, 1000);
  assert.equal(j.block, 16);
  const old = j.groups[0];
  assert.deepEqual(old.rows[0].v, [3238.81, 976408.89, 0, 0]);
  assert.deepEqual(old.total, [3238.81, 976408.89, 0, 0]);
  assert.equal(old.rows.length, 9);
  assert.equal(j.groups[1].rows.length, 2);
});

test('合约留存余额：任何一个读取出错就整体失败（不写半截数据）', async () => {
  const batch = async (reqs) => reqs.map((r) => ({id: r.id, error: {code: -1}}));
  await assert.rejects(() => fetchContractBalances(batch, 1));
});
