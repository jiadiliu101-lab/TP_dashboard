// public/_routes.json 必须和 functions/api/*.js 一一对应：少了接口会失效，多了会让乱猜的路径也算 Cloudflare 每日额度。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import {listPublicFiles} from '../lib/public-assets.mjs';

test('_routes.json 只包含真实存在的接口', () => {
  const routes = JSON.parse(fs.readFileSync('public/_routes.json', 'utf8'));
  assert.equal(routes.version, 1);
  const fns = fs.readdirSync('functions/api').filter((f) => f.endsWith('.js') && !f.startsWith('_')).map((f) => '/api/' + f.replace(/\.js$/, '')).sort();
  assert.deepEqual([...routes.include].sort(), fns);
  assert.ok(routes.include.length <= 100 && (routes.exclude || []).length <= 100);
  for (const r of routes.include) assert.ok(!r.includes('*'), r);
});

test('_routes.json 会被复制到部署目录', () => {
  assert.ok(listPublicFiles('public').some((p) => p.endsWith('_routes.json')));
});
