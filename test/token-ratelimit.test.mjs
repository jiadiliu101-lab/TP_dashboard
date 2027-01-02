import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// functions/ 是 Pages 的 ESM 文件，但仓库没有 "type":"module"，用 data URL 按 ESM 加载（同 test-host-readonly）。
const src = fs.readFileSync(new URL('../functions/api/_middleware.js', import.meta.url), 'utf8');
const {onRequest} = await import('data:text/javascript,' + encodeURIComponent(src));

// 内存 KV：记录 put 的 TTL，模拟 NOTES 绑定。
function fakeKv() {
  const m = new Map();
  const puts = [];
  return {
    puts,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v, opts) { puts.push({k, v, opts}); m.set(k, v); },
  };
}

// handler 按令牌值决定放行与否，模拟各接口的鉴权结果。
function ctx(env, {path = '/api/settle', method = 'POST', ip = '1.2.3.4', headers = {}, status} = {}) {
  const request = new Request('https://tp-dashboard-aeg.pages.dev' + path, {
    method,
    headers: {'CF-Connecting-IP': ip, ...headers},
  });
  let called = false;
  return {
    request, env,
    next: async () => { called = true; return new Response('{}', {status: status ?? 401}); },
    wasCalled: () => called,
  };
}

test('同一 IP 跨接口累计失败，8 次后 429 且不再进入接口', async () => {
  const env = {NOTES: fakeKv()};
  const attempts = [
    {path: '/api/settle', headers: {'X-Edit-Token': 'guess'}},
    {path: '/api/airdrop', headers: {'X-Edit-Token': 'guess'}},
    {path: '/api/balances', headers: {'X-Edit-Token': 'guess'}},
    {path: '/api/notes', method: 'GET', headers: {'X-Notes-Key': 'guess'}},
    {path: '/api/presale', method: 'GET', headers: {'X-Notes-Key': 'guess'}},
    {path: '/api/refresh-status', headers: {'X-Pipeline-Token': 'guess'}},
    {path: '/api/admin', headers: {'X-Admin-Token': 'guess'}},
    {path: '/api/config', headers: {'X-Admin-Token': 'guess'}},
  ];
  for (const a of attempts) {
    const c = ctx(env, a);
    assert.equal((await onRequest(c)).status, 401);
    assert.equal(c.wasCalled(), true);
  }
  // 第 9 次：换任何接口、任何令牌头都直接 429，handler 不执行（猜对了也不会写进去）。
  const ninth = ctx(env, {path: '/api/settle', headers: {'X-Edit-Token': 'even-if-correct'}, status: 200});
  const res = await onRequest(ninth);
  assert.equal(res.status, 429);
  assert.equal(ninth.wasCalled(), false);
  assert.equal(res.headers.get('retry-after'), '600');
  // 失败计数写 KV 时带 10 分钟 TTL。
  assert.ok(env.NOTES.puts.every((p) => p.opts && p.opts.expirationTtl === 600));
  assert.ok(env.NOTES.puts.every((p) => p.k === 'auth:fail:1.2.3.4'));
});

test('其他 IP 不受影响', async () => {
  const env = {NOTES: fakeKv()};
  for (let i = 0; i < 8; i++) await onRequest(ctx(env, {headers: {'X-Edit-Token': 'guess'}}));
  const other = ctx(env, {ip: '9.9.9.9', headers: {'X-Edit-Token': 'correct'}, status: 200});
  assert.equal((await onRequest(other)).status, 200);
  assert.equal(other.wasCalled(), true);
});

test('没带令牌的 401 不计数（页面会话过期不误锁）', async () => {
  const env = {NOTES: fakeKv()};
  for (let i = 0; i < 12; i++) {
    assert.equal((await onRequest(ctx(env, {path: '/api/notes', method: 'GET'}))).status, 401);
  }
  assert.equal(env.NOTES.puts.length, 0);
});

test('正确令牌成功不计数，公开接口 200 也不清零失败计数', async () => {
  const env = {NOTES: fakeKv()};
  for (let i = 0; i < 7; i++) await onRequest(ctx(env, {headers: {'X-Edit-Token': 'guess'}}));
  // 公开 config 忽略令牌返回 200：不能把失败计数刷掉。
  assert.equal((await onRequest(ctx(env, {path: '/api/config', method: 'GET', headers: {'X-Edit-Token': 'guess'}, status: 200}))).status, 200);
  assert.equal((await onRequest(ctx(env, {headers: {'X-Edit-Token': 'guess'}}))).status, 401); // 第 8 次失败
  const ninth = ctx(env, {headers: {'X-Edit-Token': 'guess'}});
  assert.equal((await onRequest(ninth)).status, 429);
  assert.equal(ninth.wasCalled(), false);
});

test('提权令牌不对的 403 计数；只读令牌写操作的 403 不计数', async () => {
  const env = {NOTES: fakeKv()};
  for (let i = 0; i < 8; i++) {
    assert.equal((await onRequest(ctx(env, {path: '/api/admin', headers: {'X-Admin-Token': 'bot', 'X-Access-Token': 'guess'}, status: 403}))).status, 403);
  }
  assert.equal((await onRequest(ctx(env, {path: '/api/admin', headers: {'X-Access-Token': 'guess'}, status: 403}))).status, 429);

  const env2 = {NOTES: fakeKv()};
  for (let i = 0; i < 12; i++) {
    assert.equal((await onRequest(ctx(env2, {headers: {'X-Notes-Key': 'read-only'}, status: 403}))).status, 403);
  }
  assert.equal(env2.NOTES.puts.length, 0);
});

test('KV 不可用或未绑定时放行，不拖垮接口', async () => {
  const noEnv = ctx(undefined, {headers: {'X-Edit-Token': 'x'}, status: 200});
  assert.equal((await onRequest(noEnv)).status, 200);
  const broken = {NOTES: {async get() { throw new Error('kv down'); }, async put() {}}};
  const c = ctx(broken, {headers: {'X-Edit-Token': 'x'}, status: 401});
  assert.equal((await onRequest(c)).status, 401);
  assert.equal(c.wasCalled(), true);
});

test('测试站只读 403 不算令牌失败', async () => {
  const env = {NOTES: fakeKv()};
  const request = new Request('https://test.tp-dashboard-aeg.pages.dev/api/settle', {
    method: 'POST',
    headers: {'CF-Connecting-IP': '1.2.3.4', 'X-Edit-Token': 'guess'},
  });
  const res = await onRequest({request, env, next: async () => new Response('ok')});
  assert.equal(res.status, 403);
  assert.equal(env.NOTES.puts.length, 0);
});

test('IPv6 同一 /64 换主机地址轮换也累计到同一桶，8 次后 429', async () => {
  const env = {NOTES: fakeKv()};
  // 同一 /64（2606:54c1:1:230::/64）内每次换不同主机地址，含压缩/展开/大写写法。
  const hosts = ['::501:1c', '::1', '::ffff:1', ':0:0:0:2', '::abcd', '::1234:5678', '::9', '::a'];
  for (const h of hosts) {
    const ip = h.startsWith(':0') ? '2606:54c1:1:230' + h : '2606:54c1:1:230' + h;
    assert.equal((await onRequest(ctx(env, {ip, headers: {'X-Edit-Token': 'guess'}}))).status, 401, ip);
  }
  assert.ok(env.NOTES.puts.every((p) => p.k === 'auth:fail:2606:54c1:1:230::/64'));
  const ninth = ctx(env, {ip: '2606:54C1:0001:0230::dead', headers: {'X-Edit-Token': 'even-if-correct'}, status: 200});
  assert.equal((await onRequest(ninth)).status, 429);
  assert.equal(ninth.wasCalled(), false);
  // 相邻 /64 不受影响。
  const other = ctx(env, {ip: '2606:54c1:1:231::1', headers: {'X-Edit-Token': 'correct'}, status: 200});
  assert.equal((await onRequest(other)).status, 200);
});
