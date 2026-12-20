// node --test test/buy-order-live-refresh.test.mjs
// 校验「求购订单状态」浏览器端免费 RPC 增量刷新按钮（2026-12-20, Antigravity）与 v2/buy-orders.mjs 状态规则一致。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('public/index.html', 'utf8');

function extractFn(src, sig) {
  const start = src.indexOf(sig);
  assert.ok(start >= 0, `missing function signature: ${sig}`);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed function: ${sig}`);
}

function makeCtx() {
  const ctx = {Map, Set, Number, String, Object, Array, Math, Date, BigInt, parseInt, isFinite};
  vm.createContext(ctx);
  for (const name of ['BO_BUY_ADDR', 'BO_TOKEN_NAMES', 'BO_TOPICS', 'BO_TOPIC_LIST']) {
    const m = html.match(new RegExp(`const ${name}=[\\s\\S]*?;`));
    assert.ok(m, `missing const ${name}`);
    vm.runInContext(m[0], ctx);
  }
  ctx.topics = vm.runInContext('BO_TOPICS', ctx);
  vm.runInContext(extractFn(html, 'function applyBuyOrderLogs(db, logs, blockTimes, headBlock){'), ctx);
  return ctx;
}

const padTopicAddr = a => '0x' + a.slice(2).toLowerCase().padStart(64, '0');
const wordHex = v => BigInt(v).toString(16).padStart(64, '0');

test('button is rendered hidden by default and only enabled on DS === all non-offline', () => {
  assert.match(html, /id="boRefreshBtn"[^>]*onclick="boLiveRefresh\(\)"[^>]*style="display:none"/);
  assert.match(html, /rb\.style\.display=\(DS==='all'&&!window\.__DB__\)\?'':'none'/);
  assert.match(html, /BO_COOLDOWN_MS=15000/);
});

test('applyBuyOrderLogs handles create, partial trade, full fill, cancel, and deduplication', () => {
  const ctx = makeCtx();
  const TP = '0x85302fedc4a4da4acd2b006425fbbf4cd1b53449';
  const buyer1 = '0x1111111111111111111111111111111111111111';
  const buyer2 = '0x2222222222222222222222222222222222222222';
  const seller1 = '0x3333333333333333333333333333333333333333';
  const seller2 = '0x4444444444444444444444444444444444444444';

  const db = {
    summary: {buyOrderStats: {total: 1, open: 1, partial: 0, filled: 0, cancelled: 0, filledAmount: 0}},
    buyOrders: [{
      orderId: '10', address: buyer1, token: 'TP', amount: 100,
      amountRaw: String(100n * 10n ** 18n), priceRaw: String(2n * 10n ** 18n),
      createdAt: 1000, createdBlock: 500, createdTx: '0xaaa',
      filledAmount: 0, filledUsdt: 0, tradeCount: 0, cancelled: false, refundUsdt: 0,
      status: 'open', statusCn: '未成交（挂单中）', cs: 'new', csCn: '新合约',
    }],
    tx: [{
      block: 500, time: 1000, tx: '0xaaa', logIndex: 1, type: 'buy_order', typeCn: '新合约·求购订单创建',
      address: buyer1, amount: 100, amountRaw: String(100n * 10n ** 18n), priceRaw: String(2n * 10n ** 18n),
      token: 'TP', orderId: '10', from: 'BUY', cs: 'new', csCn: '新合约',
    }],
  };

  const logs = [
    // New order #11: buyer2 wants 50 TP @ 3 U
    {
      blockNumber: '0x200', logIndex: '0x0', transactionHash: '0xbbb',
      topics: [ctx.topics.created, padTopicAddr(buyer2), padTopicAddr(TP)],
      data: '0x' + wordHex(11) + wordHex(3n * 10n ** 18n) + wordHex(50n * 10n ** 18n) + wordHex(1100),
    },
    // Partial trade on order #10: seller1 sells 40 TP for 80 U
    {
      blockNumber: '0x201', logIndex: '0x2', transactionHash: '0xccc',
      topics: [ctx.topics.traded, padTopicAddr(seller1)],
      data: '0x' + wordHex(1) + wordHex(10) + wordHex(40n * 10n ** 18n) + wordHex(80n * 10n ** 18n) + wordHex(0) + wordHex(1110),
    },
    // Duplicate of order #10 creation log (must be ignored)
    {
      blockNumber: '0x1f4', logIndex: '0x1', transactionHash: '0xaaa',
      topics: [ctx.topics.created, padTopicAddr(buyer1), padTopicAddr(TP)],
      data: '0x' + wordHex(10) + wordHex(2n * 10n ** 18n) + wordHex(100n * 10n ** 18n) + wordHex(1000),
    },
    // Cancel order #11 with 150 U refund
    {
      blockNumber: '0x202', logIndex: '0x0', transactionHash: '0xddd',
      topics: [ctx.topics.cancelled],
      data: '0x' + wordHex(11) + wordHex(150n * 10n ** 18n) + wordHex(0),
    },
  ];

  const r1 = ctx.applyBuyOrderLogs(db, logs, {0x200: 1100, 0x201: 1110, 0x202: 1120}, 0x205);
  assert.equal(r1.added, 3);
  assert.equal(r1.createdN, 1);
  assert.equal(r1.tradedN, 1);
  assert.equal(r1.cancelledN, 1);
  assert.equal(db._boLiveBlock, 0x205);

  const o10 = db.buyOrders.find(o => o.orderId === '10');
  const o11 = db.buyOrders.find(o => o.orderId === '11');
  assert.equal(o10.status, 'partial');
  assert.equal(o10.filledAmount, 40);
  assert.equal(o10.filledUsdt, 80);
  assert.equal(o10.tradeCount, 1);
  assert.equal(o11.status, 'cancelled');
  assert.equal(o11.refundUsdt, 150);
  assert.equal(db.summary.buyOrderStats.total, 2);
  assert.equal(db.summary.buyOrderStats.partial, 1);
  assert.equal(db.summary.buyOrderStats.cancelled, 1);
  assert.equal(db.summary.buyOrderStats.filledAmount, 40);

  // Check seller/buyer linkage and descending tx order
  assert.equal(db.tx[0].block, 0x202);
  assert.equal(db.tx[0].address, buyer2);
  const tr1 = db.tx.find(t => t.tx === '0xccc');
  assert.equal(tr1.address, buyer1);
  assert.equal(tr1.seller, seller1);
  assert.equal(tr1.counterparty, seller1);

  // Re-applying identical logs must add nothing and change no numbers
  const rDup = ctx.applyBuyOrderLogs(db, logs, {0x200: 1100, 0x201: 1110, 0x202: 1120}, 0x206);
  assert.equal(rDup.added, 0);
  assert.equal(db.tx.length, 4);

  // Remaining 60 TP fills order #10 completely
  const fillRest = [{
    blockNumber: '0x208', logIndex: '0x1', transactionHash: '0xeee',
    topics: [ctx.topics.traded, padTopicAddr(seller2)],
    data: '0x' + wordHex(2) + wordHex(10) + wordHex(60n * 10n ** 18n) + wordHex(120n * 10n ** 18n) + wordHex(0) + wordHex(1200),
  }];
  const r2 = ctx.applyBuyOrderLogs(db, fillRest, {0x208: 1200}, 0x208);
  assert.equal(r2.added, 1);
  assert.equal(o10.status, 'filled');
  assert.equal(o10.statusCn, '已成交');
  assert.equal(o10.filledAmount, 100);
  assert.equal(o10.filledUsdt, 200);
  assert.equal(o10.tradeCount, 2);
  assert.equal(db.summary.buyOrderStats.filled, 1);
  assert.equal(db.summary.buyOrderStats.partial, 0);
  assert.equal(db.summary.buyOrderStats.filledAmount, 100);
});
