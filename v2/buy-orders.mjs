const toAmount = raw => Number(BigInt(raw || 0)) / 1e18;

/** Build order state from the verified BuyOrder lifecycle events in transaction order. */
export function buildBuyOrders(tx) {
  const orders = new Map();
  const lifecycle = tx.filter(e => ['buy_order', 'buy_order_trade', 'buy_order_cancel'].includes(e.type))
    .sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
  for (const e of lifecycle) {
    if (e.type === 'buy_order') {
      orders.set(e.orderId, {
        orderId: e.orderId, address: e.address, token: e.token, amount: e.amount,
        amountRaw: e.amountRaw, priceRaw: e.priceRaw, createdAt: e.time,
        createdBlock: e.block, createdTx: e.tx, filledRaw: 0n, filledUsdt: 0,
        tradeCount: 0, cancelled: false, refundUsdt: 0, status: 'open',
      });
      continue;
    }
    const order = orders.get(e.orderId);
    if (!order) continue;
    // A lifecycle event's buyer is the original OrderCreated owner; seller remains separate.
    e.address = order.address;
    if (e.type === 'buy_order_trade') {
      e.counterparty = e.seller;
      order.filledRaw += BigInt(e.amountRaw || 0);
      order.filledUsdt += e.usdtAmount || 0;
      order.tradeCount++;
    } else {
      order.cancelled = true;
      order.refundUsdt += e.refundUsdt || 0;
      order.cancelledAt = e.time;
      order.cancelledBlock = e.block;
      order.cancelledByAdmin = e.byAdmin;
    }
  }
  const buyOrders = [...orders.values()];
  for (const o of buyOrders) {
    const fullyFilled = o.amountRaw && BigInt(o.amountRaw) > 0n && o.filledRaw >= BigInt(o.amountRaw);
    o.filledAmount = toAmount(o.filledRaw.toString());
    delete o.filledRaw;
    o.filledUsdt = +o.filledUsdt.toFixed(6);
    o.refundUsdt = +o.refundUsdt.toFixed(6);
    if (o.cancelled) { o.status = 'cancelled'; o.statusCn = '已取消'; }
    else if (fullyFilled) { o.status = 'filled'; o.statusCn = '已成交'; }
    else if (o.filledAmount > 0) { o.status = 'partial'; o.statusCn = '部分成交（仍挂单）'; }
    else { o.status = 'open'; o.statusCn = '未成交（挂单中）'; }
  }
  const buyOrderStats = {
    total: buyOrders.length,
    open: buyOrders.filter(o => o.status === 'open').length,
    partial: buyOrders.filter(o => o.status === 'partial').length,
    filled: buyOrders.filter(o => o.status === 'filled').length,
    cancelled: buyOrders.filter(o => o.status === 'cancelled').length,
    filledAmount: +buyOrders.reduce((s, o) => s + o.filledAmount, 0).toFixed(6),
  };
  return {buyOrders, buyOrderStats};
}
