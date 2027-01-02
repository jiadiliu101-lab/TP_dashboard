import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// functions/ 是 Pages 的 ESM 文件，复制成 .mjs 再加载（把相对 import 改成绝对地址）
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'presale-'));
const href = (p) => JSON.stringify(new URL(p, import.meta.url).href);
const src = fs.readFileSync(new URL('../functions/api/presale.js', import.meta.url), 'utf8')
  .replace("'../../lib/notes-auth.mjs'", href('../lib/notes-auth.mjs'))
  .replace("'../../lib/presale-summary.mjs'", href('../lib/presale-summary.mjs'));
fs.writeFileSync(path.join(dir, 'presale.mjs'), src);
const {onRequestGet} = await import(path.join(dir, 'presale.mjs'));

const READ_KEY = 'test-read-token-123456';

test('presale proxy rejects anonymous requests with 401', async () => {
  const resp = await onRequestGet({
    request: new Request('https://dash.invalid/api/presale'),
    env: {NOTES_READ_TOKEN: READ_KEY, PRESALE_SOURCE_URL: 'https://upstream.invalid', PRESALE_SOURCE_TOKEN: 'secret-tok'},
  });
  assert.equal(resp.status, 401);
});

test('presale proxy fails closed (503) when secrets are missing', async () => {
  const resp = await onRequestGet({
    request: new Request('https://dash.invalid/api/presale', {headers: {'X-Notes-Key': READ_KEY}}),
    env: {NOTES_READ_TOKEN: READ_KEY},
  });
  assert.equal(resp.status, 503);
  const body = await resp.json();
  assert.equal(body.ok, false);
  assert.equal(body.need, 'config');
});

test('presale proxy returns sanitized records and never leaks upstream URL or token', async () => {
  const origFetch = globalThis.fetch;
  const secretUrl = 'https://private-upstream.invalid';
  const secretTok = 'super-secret-bot-token-xyz';
  try {
    globalThis.fetch = async (url, opts) => {
      assert.equal(opts.headers['X-Finance-Bot-Token'], secretTok);
      if (url === `${secretUrl}/api/deposits?all=1`) {
        return new Response(JSON.stringify({
          ok: true,
          updatedAt: '2026-12-24 01:17:00',
          summary: {validOrders: 1, totalAmountUsd: '100.0000', uniqueAddresses: 1, todayOrders: 0, todayAmountUsd: '0.0000'},
          items: [{orderId: 'DEP-64', address: '0x1111111111111111111111111111111111111111', amountUsd: '100.0000', time: '2026-12-23 23:11:13', date: '2026-12-23', source: '预售包·pkg_100', status: '释放中', internalDebug: 'should-be-dropped'}],
        }), {status: 200, headers: {'content-type': 'application/json'}});
      }
      if (url === `${secretUrl}/api/member-areas?page=1&size=500&only_with_perf=1&order_by=line_desc`) {
        return new Response(JSON.stringify({
          ok: true,
          items: [{address: '0x1111111111111111111111111111111111111111', personal_invest_usd: '100.0000', team_perf_usd: '0.0000', line_perf_usd: '100.0000', big_area_perf_usd: '0.0000', small_area_perf_usd: '0.0000'}],
        }), {status: 200, headers: {'content-type': 'application/json'}});
      }
      throw new Error('unexpected url');
    };
    const resp = await onRequestGet({
      request: new Request('https://dash.invalid/api/presale', {headers: {'X-Notes-Key': READ_KEY}}),
      env: {NOTES_READ_TOKEN: READ_KEY, PRESALE_SOURCE_URL: secretUrl, PRESALE_SOURCE_TOKEN: secretTok},
    });
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get('cache-control'), 'no-store');
    assert.equal(resp.headers.get('x-robots-tag'), 'noindex');
    const txt = await resp.text();
    assert.doesNotMatch(txt, /private-upstream/);
    assert.equal(txt.includes(secretTok), false);
    assert.equal(txt.includes('should-be-dropped'), false);
    const j = JSON.parse(txt);
    assert.equal(j.ok, true);
    assert.equal(j.summary.totalAmountUsd, '100.0000');
    assert.equal(j.items.length, 1);
    assert.equal(j.byAddress['0x1111111111111111111111111111111111111111'].lineUsd, 100);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('presale proxy sanitizes upstream errors without leaking upstream details', async () => {
  const origFetch = globalThis.fetch;
  const secretUrl = 'https://private-upstream.invalid';
  try {
    globalThis.fetch = async () => new Response(`bad secret from ${secretUrl}`, {status: 500});
    const resp = await onRequestGet({
      request: new Request('https://dash.invalid/api/presale', {headers: {'X-Notes-Key': READ_KEY}}),
      env: {NOTES_READ_TOKEN: READ_KEY, PRESALE_SOURCE_URL: secretUrl, PRESALE_SOURCE_TOKEN: 'tok'},
    });
    assert.equal(resp.status, 502);
    const txt = await resp.text();
    assert.doesNotMatch(txt, /private-upstream/);
    assert.equal(txt.includes('bad secret'), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('presale proxy paginates member-areas so byAddress is complete', async () => {
  const origFetch = globalThis.fetch;
  const secretUrl = 'https://private-upstream.invalid';
  const addr = (n) => '0x' + n.toString(16).padStart(40, '0');
  const seen = [];
  try {
    globalThis.fetch = async (url) => {
      seen.push(url);
      if (url === `${secretUrl}/api/deposits?all=1`) {
        return new Response(JSON.stringify({
          ok: true, summary: {validOrders: 1, totalAmountUsd: '16500', uniqueAddresses: 1, todayOrders: 0, todayAmountUsd: '0'},
          items: [],
        }), {status: 200, headers: {'content-type': 'application/json'}});
      }
      if (url.includes('/api/member-areas?page=1&')) {
        const items = Array.from({length: 500}, (_, i) => ({
          address: addr(i + 1), personal_invest_usd: '0', team_perf_usd: '0', line_perf_usd: '1',
          big_area_perf_usd: '0', small_area_perf_usd: '0',
        }));
        return new Response(JSON.stringify({ok: true, items, total: 501}),
          {status: 200, headers: {'content-type': 'application/json'}});
      }
      if (url.includes('/api/member-areas?page=2&')) {
        return new Response(JSON.stringify({
          ok: true, total: 501,
          items: [{address: addr(501), personal_invest_usd: '0', team_perf_usd: '0', line_perf_usd: '7200',
            big_area_perf_usd: '0', small_area_perf_usd: '0'}],
        }), {status: 200, headers: {'content-type': 'application/json'}});
      }
      throw new Error('unexpected url');
    };
    const resp = await onRequestGet({
      request: new Request('https://dash.invalid/api/presale', {headers: {'X-Notes-Key': READ_KEY}}),
      env: {NOTES_READ_TOKEN: READ_KEY, PRESALE_SOURCE_URL: secretUrl, PRESALE_SOURCE_TOKEN: 'tok'},
    });
    assert.equal(resp.status, 200);
    const j = await resp.json();
    assert.equal(Object.keys(j.byAddress).length, 501);
    assert.equal(j.byAddress[addr(501)].lineUsd, 7200);
    assert.ok(seen.some((u) => u.includes('page=2')));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('presale proxy returns empty byAddress when a later member-areas page fails', async () => {
  const origFetch = globalThis.fetch;
  const secretUrl = 'https://private-upstream.invalid';
  const addr = (n) => '0x' + n.toString(16).padStart(40, '0');
  try {
    globalThis.fetch = async (url) => {
      if (url === `${secretUrl}/api/deposits?all=1`) {
        return new Response(JSON.stringify({
          ok: true, summary: {validOrders: 1, totalAmountUsd: '16500', uniqueAddresses: 1, todayOrders: 0, todayAmountUsd: '0'},
          items: [],
        }), {status: 200, headers: {'content-type': 'application/json'}});
      }
      if (url.includes('/api/member-areas?page=1&')) {
        const items = Array.from({length: 500}, (_, i) => ({
          address: addr(i + 1), personal_invest_usd: '0', team_perf_usd: '0', line_perf_usd: '1',
          big_area_perf_usd: '0', small_area_perf_usd: '0',
        }));
        return new Response(JSON.stringify({ok: true, items, total: 501}),
          {status: 200, headers: {'content-type': 'application/json'}});
      }
      return new Response('boom', {status: 500});
    };
    const resp = await onRequestGet({
      request: new Request('https://dash.invalid/api/presale', {headers: {'X-Notes-Key': READ_KEY}}),
      env: {NOTES_READ_TOKEN: READ_KEY, PRESALE_SOURCE_URL: secretUrl, PRESALE_SOURCE_TOKEN: 'tok'},
    });
    assert.equal(resp.status, 200);
    const j = await resp.json();
    // 残缺 byAddress 会算错独立业绩：宁可为空，让资金图抛错不发送。
    assert.deepEqual(j.byAddress, {});
  } finally {
    globalThis.fetch = origFetch;
  }
});
