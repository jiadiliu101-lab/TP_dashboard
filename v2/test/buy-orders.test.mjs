import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBuyOrders} from '../buy-orders.mjs';

const E = 10n ** 18n;
const created = (id, block, amount = 10n * E) => ({type: 'buy_order', orderId: String(id), block, logIndex: 0, time: block, address: `buyer-${id}`, token: 'TP', amount: Number(amount) / 1e18, amountRaw: String(amount)});
const trade = (id, block, amount, logIndex = 0) => ({type: 'buy_order_trade', orderId: String(id), block, logIndex, time: block, amount: Number(amount) / 1e18, amountRaw: String(amount), usdtAmount: 2, seller: `seller-${id}`});
const cancel = (id, block) => ({type: 'buy_order_cancel', orderId: String(id), block, logIndex: 1, time: block, refundUsdt: 1, byAdmin: false});

test('classifies open, partial, filled and cancelled orders from lifecycle events', () => {
  const {buyOrders, buyOrderStats} = buildBuyOrders([
    trade(1, 11, 10n * E), created(1, 10),
    created(2, 20), trade(2, 21, 3n * E),
    created(3, 30),
    created(4, 40), trade(4, 41, 4n * E), cancel(4, 42),
  ]);
  assert.deepEqual(buyOrders.map(o => o.status), ['filled', 'partial', 'open', 'cancelled']);
  assert.deepEqual(buyOrderStats, {total: 4, open: 1, partial: 1, filled: 1, cancelled: 1, filledAmount: 17});
  const cancelledTrade = buyOrders.find(o => o.orderId === '4');
  assert.equal(cancelledTrade.filledAmount, 4);
  assert.equal(cancelledTrade.cancelled, true);
});
