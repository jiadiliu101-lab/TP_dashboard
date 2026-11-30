import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindInflowByTx, nodePaidAmount, looksLikePricedNode, NODE_PRICE_USDT, TRANSFER, addrTopic} from '../lib/paid-amount.mjs';

const USDT = '0x55d398326f99059fF775485246999027B3197955';
const BIND = '0xaA9DAb319B719F660FD0564c56DD316c00005408';
const USER = '0x202b8476e675d8cb96a4bf28581464d4a54ef777';

function pad(addr) {
  return '0x' + addr.slice(2).toLowerCase().padStart(64, '0');
}
function amtData(human) {
  return '0x' + BigInt(Math.round(human * 1e18)).toString(16).padStart(64, '0');
}

test('bindInflowByTx sums USDT transfers into BIND by tx', () => {
  const tx = '0xabc';
  const raw = [
    {address: USDT, topics: [TRANSFER, pad(USER), pad(BIND)], data: amtData(1000), transactionHash: tx},
    {address: USDT, topics: [TRANSFER, pad(BIND), pad('0x8aa4000000000000000000000000000000000000')], data: amtData(100), transactionHash: tx},
    {address: USDT, topics: [TRANSFER, pad(USER), pad(BIND)], data: amtData(1000), transactionHash: '0xdef'},
  ];
  const by = bindInflowByTx(raw, {USDT, BIND});
  assert.equal(by[tx], 1000);
  assert.equal(by['0xdef'], 1000);
});

test('nodePaidAmount prefers actual USDT paid into BIND', () => {
  assert.equal(nodePaidAmount(990.09900990099, 1000), 1000);
  assert.equal(nodePaidAmount(970.873786, 1000), 1000);
  assert.equal(nodePaidAmount(1000, 1000), 1000);
});

test('nodePaidAmount falls back to the 1000U price when the event is a known discount and no transfer is on file', () => {
  assert.equal(nodePaidAmount(990.09900990099, undefined), NODE_PRICE_USDT);
  assert.equal(nodePaidAmount(970.873786407767, 0), NODE_PRICE_USDT);
  assert.ok(looksLikePricedNode(966.183574879227));
  assert.ok(looksLikePricedNode(961.538461538461));
});

test('nodePaidAmount leaves non-node event values alone when there is no inflow', () => {
  assert.equal(nodePaidAmount(10, undefined), 10);
  assert.equal(nodePaidAmount(100, 0), 100);
  assert.equal(looksLikePricedNode(10), false);
});

test('addrTopic matches log topic packing', () => {
  assert.equal(addrTopic(BIND), pad(BIND));
});
