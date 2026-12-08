import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import {SITE_CARDS} from '../lib/config-schema.mjs';

const html = fs.readFileSync('public/index.html', 'utf8');
const rateText = new Function(html.match(/function rateText\(withdraw, usdt\)\{[\s\S]*?\n\}/)[0] + '\nreturn rateText;')();

test('提现率 = 已领 U ÷ 业绩，2 位小数；业绩为 0 显示 —', () => {
  assert.equal(rateText(5156.378481, 14330), '35.98%');
  assert.equal(rateText(53895.020309, 378190), '14.25%');
  assert.equal(rateText(0, 100), '0.00%');
  assert.equal(rateText(150, 100), '150.00%');
  assert.equal(rateText(10, 0), '—');
  assert.equal(rateText(undefined, 100), '—');
});

test('两张提现率卡片只在「全部」页显示', () => {
  assert.match(html, /if\(DS==='all'\) C\.splice\([^\n]*'累计提现率',rateText\(s\.usdtWithdrawn,s\.totalUsdt\)/);
  assert.match(html, /\$\{DS==='all'\?`<div class="kv"><span class="mut">今日提现率<\/span><b>\$\{rateText\(t\.usdtOut,t\.totalUsdt\)\}/);
  assert.equal(SITE_CARDS.indexOf('withdrawRate'), SITE_CARDS.indexOf('withdraw') + 1);
});

test('大区卡片显示提现率（当日 + 累计，公司账号不显示，只在「全部」页）', () => {
  assert.match(html, /const wdRate=DS==='all'&&s\.id!=='company'\?`<br>提现率 当日 \$\{rateText\(s\.period\?\.indepWithdraw,s\.period\?\.indepUsdt\)\} · 累计 \$\{rateText\(s\.live\?\.indepWithdraw,s\.live\?\.indepUsdt\)\}`:'';/);
  assert.match(html, /TP\$\{wdRate\}\$\{extra\?/);
  assert.equal(rateText(2207.54, 1100), '200.69%');
  assert.equal(rateText(3085.78, 13230), '23.32%');
});
