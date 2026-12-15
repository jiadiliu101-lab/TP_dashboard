import test from 'node:test';
import assert from 'node:assert/strict';
import {relockDay} from '../lib/settle-relock.mjs';

const fakeKv = (init = {}) => {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return {m, get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); }};
};
const rec = (indep) => ({date: '2026-12-15', rows: [{address: '0xa', indep, pay: indep * 0.2}]});

test('重锁：旧记录备份、按新数据重新生成、发放状态不动', async () => {
  const kv = fakeKv({'settle:day:2026-12-15': rec(19000), 'settle:days': ['2026-12-14', '2026-12-15'], 'settle:pay:2026-12-15': {'0xa': {status: '已发'}}});
  const r = await relockDay(kv, '2026-12-15', async (d) => { await kv.put('settle:day:' + d, JSON.stringify(rec(20000))); await kv.put('settle:days', JSON.stringify(['2026-12-14', d])); }, 1);
  assert.equal(r.before.indep, 19000); assert.equal(r.after.indep, 20000); assert.equal(r.backup, 'settle:bak:2026-12-15:1');
  assert.equal(JSON.parse(kv.m.get(r.backup)).rows[0].indep, 19000);
  assert.deepEqual(JSON.parse(kv.m.get('settle:days')), ['2026-12-14', '2026-12-15']);
  assert.ok(kv.m.get('settle:pay:2026-12-15'));
});
test('重新生成失败：还原旧记录和日期列表', async () => {
  const kv = fakeKv({'settle:day:2026-12-15': rec(19000), 'settle:days': ['2026-12-14', '2026-12-15']});
  await assert.rejects(relockDay(kv, '2026-12-15', async () => {}, 2), /已还原/);
  assert.equal(JSON.parse(kv.m.get('settle:day:2026-12-15')).rows[0].indep, 19000);
  assert.deepEqual(JSON.parse(kv.m.get('settle:days')), ['2026-12-14', '2026-12-15']);
});
test('没有锁定记录：直接拒绝，不改任何东西', async () => {
  const kv = fakeKv({'settle:days': []});
  await assert.rejects(relockDay(kv, '2026-12-15', async () => {}), /还没有锁定/);
  assert.equal(kv.m.size, 1);
});
