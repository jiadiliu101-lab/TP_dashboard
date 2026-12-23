import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('结算页有重锁结算按钮，绑定 relockSettle', () => {
  assert.match(html, /id="settleRelockBtn"[^>]*onclick="relockSettle\(\)">重锁结算<\/button>/);
});

test('relockSettle：解锁检查、确认弹窗、带编辑令牌 POST relock、成功刷新', () => {
  const fn = html.slice(html.indexOf('async function relockSettle()'));
  assert.match(fn, /apiFetch\('\/api\/notes-ctl'/);
  assert.match(fn, /j\.locked/);
  assert.match(fn, /confirm\('重锁 '/);
  assert.match(fn, /fetch\('\/api\/settle'/);
  assert.match(fn, /'X-Edit-Token':token/);
  assert.match(fn, /JSON\.stringify\(\{op:'relock',date,confirm:'relock:'\+date\}\)/);
  assert.match(fn, /await loadSettle\(\)/);
});
