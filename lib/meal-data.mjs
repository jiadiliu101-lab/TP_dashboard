// 餐补客服机器人用的精简数据（只在「全部」视图生成：site/all/meal.json）。
// 只含股东（购买 1000U 股东的地址）：
//   sh[地址] = [上级股东, 所在直推线, 有效认购地址数, 认购金额U, 购买时间]
//   - 上级股东：沿推荐关系往上最近的股东（没有为 null）
//   - 所在直推线：上级股东的直推里，这个股东所在的那一条（就是上级股东的那个直推地址）
//   - 有效认购地址数 / 认购金额：每笔认购只算给「离它最近的股东」（本人是股东就算本人），去重不重复
// up[地址] = 推荐人：股东及其往上整条推荐链上的地址（含非股东）。
// 考核、锁定、报销都在机器人里按这份数据计算，本文件只做链上数据整理。

const MAX_DEPTH = 100000;

export function buildMealData(rows, tx, {root = null, generatedAt = null, cut = null} = {}) {
  const ref = new Map();
  for (const r of rows || []) {
    const a = String(r.address || '').toLowerCase();
    if (a) ref.set(a, r.referrer ? String(r.referrer).toLowerCase() : null);
  }
  const shTime = new Map();
  for (const t of tx || []) {
    if (t.type !== 'node') continue;
    const a = String(t.address || '').toLowerCase();
    if (!a) continue;
    if (!shTime.has(a) || t.time < shTime.get(a)) shTime.set(a, t.time || 0);
  }
  const isSh = (a) => shTime.has(a);

  // 最近的股东（含本人），带缓存，防环
  const near = new Map();
  const nearestSh = (start) => {
    const path = [];
    let x = start, hit = null, g = 0;
    while (x && g++ < MAX_DEPTH) {
      if (near.has(x)) { hit = near.get(x); break; }
      if (isSh(x)) { hit = x; break; }
      path.push(x);
      x = ref.get(x);
      if (path.length > 1 && x === start) break;
    }
    for (const p of path) near.set(p, hit);
    return hit;
  };

  const zAddr = new Map(), zAmt = new Map();
  for (const t of tx || []) {
    if (t.type !== 'subscribe') continue;
    const a = String(t.address || '').toLowerCase();
    const o = a && nearestSh(a);
    if (!o) continue;
    (zAddr.get(o) || zAddr.set(o, new Set()).get(o)).add(a);
    zAmt.set(o, (zAmt.get(o) || 0) + (Number(t.amount) || 0));
  }

  const sh = {};
  for (const s of shTime.keys()) {
    let prev = s, x = ref.get(s), g = 0, parent = null;
    const seen = new Set([s]);
    while (x && g++ < MAX_DEPTH && !seen.has(x)) {
      if (isSh(x)) { parent = x; break; }
      seen.add(x);
      prev = x;
      x = ref.get(x);
    }
    sh[s] = [parent, parent ? prev : null, zAddr.get(s)?.size || 0, Math.round((zAmt.get(s) || 0) * 100) / 100, shTime.get(s)];
  }
  // 股东往上的整条推荐链（含非股东地址）：机器人按看板一级名单去重时要用
  const up = {};
  for (const s of shTime.keys()) {
    let x = s, g = 0;
    while (x && g++ < MAX_DEPTH && !(x in up)) {
      const p = ref.get(x) || null;
      up[x] = p;
      x = p;
    }
  }
  return {generatedAt, cut, root: root ? String(root).toLowerCase() : null, fields: ['parent', 'via', 'subAddrs', 'subUsdt', 'nodeTime'], sh, up};
}
