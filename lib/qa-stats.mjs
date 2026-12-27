// Agnes 机器人「看板问答」用的按天统计（只在「全部」视图生成：site/all/bot/qa-stats.json，根目录 bot/ 同一份）。
// 按北京日（UTC+8，00:00:00–23:59:59）、按合约（new 新合约 / old 旧合约）把 tx 汇总成小文件，Worker 不用解析几 MB 的 tx.json。
// 名称和看板一致：认购 / 购买股东 / 已领 U（直推奖励、推荐奖励领取、求购市场）/ 已领 TP（认购领取、赠送领取、求购市场）/ 求购挂单、成交、撤单。
// 「卖出 TP」= 求购市场成交的 TP（卖方卖给求购方，与 team-report 的「团队卖出 TP」同口径，不含手续费）。
import fs from 'fs';
import path from 'path';
import {readTxPayload} from './split-payload.mjs';

const DAY = 86400, BJ = 8 * 3600;
const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const num = (n) => Number(n) || 0;
export const bjDay = (ts) => new Date((Number(ts) + BJ) * 1000).toISOString().slice(0, 10);

export const QA_FIELDS = [
  'totalUsdt', 'subUsdt', 'subCount', 'nodeUsdt', 'nodeCount', 'binds',
  'usdtOut', 'usdtOutBind', 'usdtOutSub', 'usdtOutBuy',
  'tpOut', 'tpOutSub', 'tpOutGift', 'tpOutBuy',
  'buyMadeN', 'buyMadeTp', 'buyMadeU', 'buyFillN', 'buyFillTp', 'buyFillU', 'buyFeeTp', 'buyCancelN', 'buyRefundU',
  'foundationUsdt',
];

const blank = () => Object.fromEntries(QA_FIELDS.map((k) => [k, 0]));
const price = (o) => num(o.priceRaw) / 1e18;

/** tx（全部视图，每条带 cs）→ {days: {日期: {new, old}}, open: {new, old}}。cutTime 之后的不算。 */
export function computeQaStats({tx, cutTime = Infinity}) {
  const days = {};
  const cell = (t) => {
    const cs = t.cs === 'old' ? 'old' : 'new';
    const d = (days[bjDay(t.time)] ??= {new: blank(), old: blank()});
    return d[cs];
  };
  const orders = new Map(); // cs:orderId -> {amount, price, filled, cancelled}
  const key = (t) => (t.cs === 'old' ? 'old' : 'new') + ':' + t.orderId;
  for (const t of tx || []) {
    if (!t || t.time == null || t.time > cutTime) continue;
    const c = cell(t), a = num(t.amount);
    switch (t.type) {
      case 'subscribe': c.subUsdt += a; c.subCount++; c.totalUsdt += a; break;
      case 'node': c.nodeUsdt += a; c.nodeCount++; c.totalUsdt += a; break;
      case 'bind': c.binds++; break;
      case 'usdt_out':
        c.usdtOut += a;
        if (t.from === 'BIND') c.usdtOutBind += a; else if (t.from === 'SUB') c.usdtOutSub += a; else if (t.from === 'BUY') c.usdtOutBuy += a;
        break;
      case 'tp_out':
        c.tpOut += a;
        if (t.from === 'SUB') c.tpOutSub += a; else if (t.from === 'BIND') c.tpOutGift += a; else if (t.from === 'BUY') c.tpOutBuy += a;
        break;
      case 'foundation': if (t.token === 'USDT') c.foundationUsdt += a; break;
      case 'buy_order': {
        c.buyMadeN++; c.buyMadeTp += a; c.buyMadeU += a * price(t);
        const o = orders.get(key(t)) || {filled: 0};
        orders.set(key(t), {...o, amount: a, price: price(t)});
        break;
      }
      case 'buy_order_trade': {
        c.buyFillN++; c.buyFillTp += a; c.buyFillU += num(t.usdtAmount); c.buyFeeTp += num(t.fee);
        const o = orders.get(key(t)) || {filled: 0};
        o.filled = (o.filled || 0) + a; orders.set(key(t), o);
        break;
      }
      case 'buy_order_cancel': {
        c.buyCancelN++; c.buyRefundU += num(t.refundUsdt);
        const o = orders.get(key(t)) || {filled: 0};
        o.cancelled = true; orders.set(key(t), o);
        break;
      }
      default: break;
    }
  }
  for (const d of Object.values(days)) for (const cs of ['new', 'old']) for (const k of QA_FIELDS) d[cs][k] = r4(d[cs][k]);
  // 截至数据时刻仍在挂的求购单：挂单量 − 已成交，撤单的算 0
  const open = {new: {n: 0, tp: 0, u: 0}, old: {n: 0, tp: 0, u: 0}};
  for (const [k, o] of orders) {
    if (o.cancelled || o.amount == null) continue;
    const left = Math.max(0, o.amount - (o.filled || 0));
    if (left <= 1e-9) continue;
    const s = open[k.startsWith('old:') ? 'old' : 'new'];
    s.n++; s.tp += left; s.u += left * (o.price || 0);
  }
  for (const cs of ['new', 'old']) { open[cs].tp = r4(open[cs].tp); open[cs].u = r4(open[cs].u); }
  const sorted = Object.fromEntries(Object.keys(days).sort().map((d) => [d, days[d]]));
  return {fields: QA_FIELDS, days: sorted, open};
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** 读 site/all 下已生成的文件，写 site/all/bot/qa-stats.json 和 site/bot/qa-stats.json。不抛错。 */
export function writeQaStats(siteDir = 'site', {log = console} = {}) {
  try {
    const all = path.join(siteDir, 'all');
    if (!fs.existsSync(path.join(all, 'tx.json'))) { log.error('WARN qa-stats: site/all missing — skipped'); return null; }
    const txJ = readTxPayload(all); // tx 已分片（tx-index.json + tx-N.json），tx.json 只是存根
    const sum = readJson(path.join(all, 'summary.json'));
    const cutTime = sum.dataCutTime ?? null;
    const tb = sum.todayBeijing || {};
    const body = {
      generatedAt: sum.generatedAt || txJ.generatedAt || null,
      cutTime,
      today: tb.date || (cutTime != null ? bjDay(cutTime) : null),
      newDeployDate: '2026-11-30',
      pending: {usdt: r4(sum.pendingUsdt), tp: r4(sum.pendingTp), lockedTpGift: r4(sum.lockedTpGift)},
      ...computeQaStats({tx: txJ.tx || [], cutTime: cutTime ?? Infinity}),
    };
    const s = JSON.stringify(body);
    for (const d of [path.join(all, 'bot'), path.join(siteDir, 'bot')]) {
      if (!fs.existsSync(d)) continue;
      fs.writeFileSync(path.join(d, 'qa-stats.json'), s);
    }
    log.log(`qa-stats: ${Object.keys(body.days).length} days, ${s.length} bytes`);
    return body;
  } catch (e) {
    log.error('WARN qa-stats failed (dashboard unaffected):', e?.message || e);
    return null;
  }
}
