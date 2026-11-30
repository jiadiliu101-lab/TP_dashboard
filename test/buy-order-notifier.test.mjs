import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {formatBuyOrderMessage, notifyNewBuyOrders} from '../lib/buy-order-notifier.mjs';

const event = (changes = {}) => ({type: 'buy_order', orderId: '42', address: '0xabc', token: 'USDT', amount: 12.5,
  orderParam2: 9, block: 101, time: 1_700_000_000, tx: '0x' + 'a'.repeat(64), logIndex: 3, ...changes});

test('formats the order fields and escapes Telegram HTML', () => {
  const text = formatBuyOrderMessage(event({address: '<unsafe>&'}));
  assert.match(text, /订单号：42/);
  assert.match(text, /创建者：&lt;unsafe&gt;&amp;/);
  assert.match(text, /交易：0x[a]{64}/);
});

test('does not replay historical orders on a fresh index', async () => {
  const r = await notifyNewBuyOrders([event()], {hadPreviousIndex: false, fromBlock: 0, dryRun: false,
    send: async () => { throw new Error('must not send'); }});
  assert.equal(r.skipped, 'initial-index');
});

test('filters by the new block range and deduplicates successful sends across runs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buy-order-test-'));
  const stateFile = path.join(dir, 'state.json');
  const sent = [];
  const send = async (message, options) => { sent.push({message, options}); return {ok: true, dryRun: false}; };
  try {
    const first = await notifyNewBuyOrders([event({block: 100}), event()], {
      hadPreviousIndex: true, fromBlock: 100, stateFile, dryRun: false, send,
    });
    const second = await notifyNewBuyOrders([event()], {
      hadPreviousIndex: true, fromBlock: 100, stateFile, dryRun: false, send,
    });
    assert.equal(first.sent, 1);
    assert.equal(second.sent, 0);
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(stateFile, 'utf8')).sent, [`${event().tx}:3`]);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('dry-run never records an event as delivered', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buy-order-dry-'));
  const stateFile = path.join(dir, 'state.json');
  let args;
  try {
    const r = await notifyNewBuyOrders([event()], {hadPreviousIndex: true, fromBlock: 100, stateFile,
      dryRun: true, send: async (...a) => { args = a; return {ok: true, dryRun: true}; }});
    assert.equal(r.sent, 0);
    assert.equal(args[1].dryRun, true);
    assert.equal(fs.existsSync(stateFile), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
