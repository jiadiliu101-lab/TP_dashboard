// node --test test/qday-list.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';

const html = fs.readFileSync('public/index.html', 'utf8');
const qDayTxList = new Function(
  html.match(/function qDayTxList\(tx, members, date\)\{[\s\S]*?\n\}/)[0] + '\nreturn qDayTxList;'
)();

// 北京时间 2026-12-17 00:00:00 的秒级时间戳
const FROM = Math.floor(Date.parse('2026-12-17T00:00:00+08:00') / 1000);

test('某日伞下新增名单：只列伞下成员当天购买股东/认购，按时间排序', () => {
  const members = ['0xb', '0xc']; // 调用方传 subtreeOf(a).slice(1)，不含本人 0xa
  const tx = [
    {address: '0xc', type: 'node', amount: 1000, time: FROM + 3600},
    {address: '0xb', type: 'subscribe', amount: 100, time: FROM}, // 当天 00:00 含
    {address: '0xa', type: 'node', amount: 1000, time: FROM + 10}, // 本人不算伞下
    {address: '0xd', type: 'node', amount: 1000, time: FROM + 20}, // 不在伞下
    {address: '0xb', type: 'bind', amount: 0, time: FROM + 30}, // 注册不列
    {address: '0xb', type: 'usdt_out', amount: 50, time: FROM + 40},
    {address: '0xc', type: 'node', amount: 1000, time: FROM - 1}, // 前一天
    {address: '0xc', type: 'node', amount: 1000, time: FROM + 86400}, // 次日 00:00 不含
    {address: '0xC', type: 'node', amount: 1000, time: FROM + 7200, manual: true}, // 后台录入也算购买股东
  ];
  const list = qDayTxList(tx, members, '2026-12-17');
  assert.deepEqual(list.map((t) => [t.time - FROM, t.type, t.amount]), [
    [0, 'subscribe', 100],
    [3600, 'node', 1000],
    [7200, 'node', 1000],
  ]);
});

test('某日伞下新增名单：无交易或空数据返回空数组', () => {
  assert.deepEqual(qDayTxList([], ['0xb'], '2026-12-17'), []);
  assert.deepEqual(qDayTxList(undefined, ['0xb'], '2026-12-17'), []);
  assert.deepEqual(qDayTxList([{address: '0xb', type: 'node', amount: 1000, time: FROM}], [], '2026-12-17'), []);
});

test('页面渲染具体地址表和复制按钮，汇总口径不变', () => {
  assert.match(html, /具体地址（\$\{list\.length\} 笔，北京时间）/);
  assert.match(html, /onclick="copyQDayAddrs\(this\)">复制全部地址</);
  assert.match(html, /class="qday-addr"[^>]*user-select:all/);
  assert.match(html, /qDayTxList\(DB\.tx, subtreeOf\(a\)\.slice\(1\), date\)/);
  assert.match(html, /股东 \$\{f\(teamNodeN\(c\)-teamNodeN\(p\),0\)\} 个 · 业绩 \$\{f\(d\('teamUsdt'\)\)\} U（认购 \$\{f\(d\('teamSubUsdt'\)\)\} \/ 购买股东 \$\{f\(d\('teamNodeUsdt'\)\)\}）· 注册 \$\{f\(d\('teamCount'\),0\)\} 人/);
});
