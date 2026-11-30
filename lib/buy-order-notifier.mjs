import fs from 'node:fs';
import path from 'node:path';
import { sendTelegram } from '../daily-report/send.mjs';

const STATE_FILE = path.join('data', 'buy-order-notifications.json');

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function orderEventKey(order) {
  return `${String(order.tx || '').toLowerCase()}:${Number(order.logIndex)}`;
}

export function formatBuyOrderMessage(order) {
  return [
    '<b>新建求购订单</b>',
    `订单号：${escapeHtml(order.orderId)}`,
    `创建者：${escapeHtml(order.address)}`,
    `求购资产：${escapeHtml(order.token)}`,
    `数量：${escapeHtml(order.amount)}`,
    `订单参数2：${escapeHtml(order.orderParam2)}`,
    `区块：${escapeHtml(order.block)}`,
    `时间：${escapeHtml(order.time ? new Date(order.time * 1000).toISOString() : '')}`,
    `交易：${escapeHtml(order.tx)}`,
  ].join('\n');
}

function readState(file) {
  if (!fs.existsSync(file)) return new Set();
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!state || !Array.isArray(state.sent)) throw new Error(`invalid buy-order notification state: ${file}`);
  return new Set(state.sent);
}

function writeState(file, sent) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({sent: [...sent]}, null, 2) + '\n', {mode: 0o600});
  fs.renameSync(temp, file);
}

/** Sends only orders from blocks indexed during this run. Successful event keys persist locally. */
export async function notifyNewBuyOrders(orders, {fromBlock, hadPreviousIndex, stateFile = STATE_FILE,
  dryRun = process.env.TP_BUY_ORDER_DRY_RUN !== '0', send = sendTelegram} = {}) {
  // A fresh install starts at the historical deployment block; never alert on that backfill.
  if (!hadPreviousIndex) return {sent: 0, skipped: 'initial-index'};
  const sent = readState(stateFile);
  const fresh = orders.filter((order) => order.type === 'buy_order' && Number(order.block) > fromBlock)
    .sort((a, b) => Number(a.block) - Number(b.block) || Number(a.logIndex) - Number(b.logIndex));
  let delivered = 0;
  for (const order of fresh) {
    const key = orderEventKey(order);
    if (sent.has(key)) continue;
    const result = await send(formatBuyOrderMessage(order), {dryRun, parseMode: 'HTML'});
    if (result?.ok && !result.dryRun) {
      sent.add(key);
      writeState(stateFile, sent);
      delivered++;
    } else if (!result?.ok) {
      console.error(`buy-order Telegram notification failed (${result?.skipped || result?.description || 'unknown error'})`);
    }
  }
  return {sent: delivered, candidates: fresh.length, dryRun};
}
