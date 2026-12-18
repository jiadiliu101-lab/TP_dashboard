import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// functions/ 是 Pages 的 ESM 文件，但仓库没有 "type":"module"，用 data URL 按 ESM 加载。
const src = fs.readFileSync(new URL('../functions/api/_middleware.js', import.meta.url), 'utf8');
const {onRequest} = await import('data:text/javascript,' + encodeURIComponent(src));

const ctx = (url, method) => ({request: new Request(url, {method}), next: async () => new Response('ok')});

test('测试站拒绝写入，读取照常', async () => {
  assert.equal((await onRequest(ctx('https://test.tp-dashboard-aeg.pages.dev/api/notes', 'PUT'))).status, 403);
  assert.equal((await onRequest(ctx('https://abc123.tp-dashboard-aeg.pages.dev/api/settle', 'POST'))).status, 403);
  assert.equal(await (await onRequest(ctx('https://test.tp-dashboard-aeg.pages.dev/api/notes', 'GET'))).text(), 'ok');
});

test('正式站读写都不受影响', async () => {
  assert.equal(await (await onRequest(ctx('https://tp-dashboard-aeg.pages.dev/api/notes', 'PUT'))).text(), 'ok');
  assert.equal(await (await onRequest(ctx('https://tp-dashboard-aeg.pages.dev/api/settle', 'POST'))).text(), 'ok');
});

test('备用站（新账户）拒绝写入，读取和登录照常', async () => {
  assert.equal((await onRequest(ctx('https://tp-dashboard-383.pages.dev/api/notes', 'PUT'))).status, 403);
  assert.equal((await onRequest(ctx('https://test.tp-dashboard-383.pages.dev/api/settle', 'POST'))).status, 403);
  assert.equal(await (await onRequest(ctx('https://tp-dashboard-383.pages.dev/api/notes', 'GET'))).text(), 'ok');
  assert.equal(await (await onRequest(ctx('https://tp-dashboard-383.pages.dev/api/session', 'GET'))).text(), 'ok');
});
