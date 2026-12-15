// 重新锁定某一天的结算（只在已锁定记录与定格快照对不上时手动用，要登录）：
// 旧记录先备份到 settle:bak:<日期>:<时间>，再按当前快照重新生成；失败就还原。发放状态 settle:pay:<日期> 不动。
const sums = (rec) => ({
  rows: (rec.rows || []).length,
  indep: (rec.rows || []).reduce((s, r) => s + (Number(r.indep) || 0), 0),
  pay: (rec.rows || []).reduce((s, r) => s + (Number(r.pay) || 0), 0),
});

export async function relockDay(kv, date, regen, now = Math.floor(Date.now() / 1000)) {
  const key = 'settle:day:' + date;
  const old = await kv.get(key, {type: 'json'});
  if (!old) throw new Error('这一天还没有锁定记录，不用重锁');
  const days = (await kv.get('settle:days', {type: 'json'})) || [];
  const bak = `settle:bak:${date}:${now}`;
  await kv.put(bak, JSON.stringify(old));
  await kv.put('settle:days', JSON.stringify(days.filter((d) => d !== date)));
  await kv.delete(key);
  let fresh = null;
  try { await regen(date); fresh = await kv.get(key, {type: 'json'}); } catch { fresh = null; }
  if (!fresh) {
    await kv.put(key, JSON.stringify(old));
    await kv.put('settle:days', JSON.stringify(days));
    throw new Error('重新生成失败，已还原旧记录');
  }
  return {backup: bak, before: sums(old), after: sums(fresh)};
}
