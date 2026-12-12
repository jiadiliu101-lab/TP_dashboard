// 入金通知数据源：最近的入金（认购 + 1000U 股东，含后台录入股东），新的在前。
// 机器人 cf-tgagnes 每 10 分钟读 /bot/deposits.json，把上次之后的新入金私聊给主人。
// 只放机器人需要的字段，文件保持很小（Worker 免费套餐 CPU 很少）。
export const DEPOSIT_TYPES = new Set(['subscribe', 'node']);
export const DEPOSIT_FEED_MAX = 500;

export function buildDepositFeed(db, max = DEPOSIT_FEED_MAX) {
  const out = [];
  for (const t of db.tx || []) {
    if (!DEPOSIT_TYPES.has(t.type)) continue;
    out.push({block: t.block, logIndex: t.logIndex, time: t.time, type: t.type, typeCn: t.typeCn,
      address: t.address, amount: t.amount, tx: t.tx, ...(t.manual ? {manual: true} : {}), ...(t.cs ? {cs: t.cs} : {})});
  }
  out.sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);
  return {generatedAt: db.generatedAt, dataCutTime: db.summary && db.summary.dataCutTime, count: Math.min(out.length, max), tx: out.slice(0, max)};
}
