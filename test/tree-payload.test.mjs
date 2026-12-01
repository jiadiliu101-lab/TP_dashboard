// node --test test/tree-payload.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {slimTree, expandTree, withTimeout, treeLoadMessage, TREE_TIMEOUT_MS} from '../lib/tree-payload.mjs';
import {writeDashboardSplit} from '../lib/split-payload.mjs';
import {findRoots, uplinePath, findSearchHits, referrerMapFromRows} from '../lib/network-tree.mjs';

const db = {
  generatedAt: 1796137237,
  summary: {totalUsdt: 1},
  rows: [
    {address: '0xRoot', referrer: '', personalUsdt: 1000, teamUsdt: 5000, teamCount: 3, directCount: 1, bindTime: 10, personalPendingUsdt: 99},
    {address: '0xAa11aa11aa11aa11aa11aa11aa11aa11aa11aa11', referrer: '0xRoot', personalUsdt: 100, teamUsdt: 50, teamCount: 2, directCount: 2, bindTime: 11},
    {address: '0xBb22bb22bb22bb22bb22bb22bb22bb22bb22bb22', referrer: '0xAa11aa11aa11aa11aa11aa11aa11aa11aa11aa11', personalUsdt: 10, teamUsdt: 0, teamCount: 0, directCount: 0, bindTime: 12},
  ],
  children: {},
  contracts: {}, buyOrders: [], tx: [], daily: [], hourly: [], todayBeijing: {}, dailyBeijing: [],
};

test('slimTree packs only tree fields and expandTree restores them for search and upline', () => {
  const packed = slimTree(db);
  assert.equal(packed.generatedAt, 1796137237);
  assert.ok(Array.isArray(packed.rows[0]));
  const json = JSON.stringify(packed);
  assert.equal(json.includes('personalPendingUsdt'), false);
  const {rows} = expandTree(packed);
  assert.equal(rows[1].address, '0xaa11aa11aa11aa11aa11aa11aa11aa11aa11aa11');
  assert.equal(rows[1].personalUsdt, 100);
  assert.equal(rows[1].teamUsdt, 50);
  const ref = referrerMapFromRows(rows);
  assert.deepEqual(findRoots(rows, ref), ['0xroot']);
  const leaf = '0xbb22bb22bb22bb22bb22bb22bb22bb22bb22bb22';
  assert.deepEqual(uplinePath(leaf, ref, new Set(rows.map(r => r.address))), [
    '0xroot',
    '0xaa11aa11aa11aa11aa11aa11aa11aa11aa11aa11',
    leaf,
  ]);
  assert.deepEqual(findSearchHits(leaf, rows), [leaf]);
});

test('writeDashboardSplit emits tree.json much smaller than rows.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-tree-'));
  writeDashboardSplit(dir, db);
  const tree = JSON.parse(fs.readFileSync(path.join(dir, 'tree.json')));
  const rows = fs.statSync(path.join(dir, 'rows.json')).size;
  const slim = fs.statSync(path.join(dir, 'tree.json')).size;
  assert.ok(slim < rows, `${slim} should be < ${rows}`);
  assert.equal(expandTree(tree).rows.length, 3);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('withTimeout rejects after the limit and treeLoadMessage is Chinese, not a spinner', async () => {
  assert.equal(TREE_TIMEOUT_MS, 20000);
  const start = Date.now();
  await assert.rejects(() => withTimeout(new Promise(() => {}), 30), err => {
    assert.equal(err.code, 'TREE_TIMEOUT');
    assert.match(err.message, /超时/);
    return true;
  });
  assert.ok(Date.now() - start < 1000);
  const msg = treeLoadMessage({code: 'TREE_TIMEOUT', message: '网体图加载超时（20 秒）'});
  assert.match(msg, /重试/);
  assert.equal(msg.includes('加载中'), false);
});
