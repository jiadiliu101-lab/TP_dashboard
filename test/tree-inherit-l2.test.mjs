import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import vm from 'vm';

function load(rows, notes) {
  const g = {console};
  g.window = g; g.document = {getElementById: () => null, addEventListener() {}, querySelectorAll: () => []}; g.addEventListener = () => {};
  g.byA = new Map(rows.map(r => [r.address, r]));
  g.NOTES = notes;
  vm.createContext(g);
  vm.runInContext(fs.readFileSync('public/note-level.js', 'utf8'), g);
  vm.runInContext(fs.readFileSync('public/network-tree.js', 'utf8'), g);
  return g.NetworkTree.whoHtml;
}
const A = n => '0x' + String(n).padStart(40, '0');

test('网体图：没有备注时显示最近的上级二级备注', () => {
  const rows = [{address: A(1), referrer: ''}, {address: A(2), referrer: A(1)}, {address: A(3), referrer: A(2)}, {address: A(4), referrer: A(3)}, {address: A(9), referrer: A(1)}];
  const who = load(rows, {[A(1)]: '老板', [A(2)]: '二级：薛总', [A(3)]: '三级：小王'});
  assert.match(who(A(4)), /二级：薛总/);
  assert.match(who(A(4)), /title="继承上级 /);
  assert.doesNotMatch(who(A(4)), /无备注/);
  assert.match(who(A(9)), /（无备注）/);      // 上面只有一级，没有二级
  assert.match(who(A(3)), /三级：小王/);      // 自己有备注照旧
});

test('网体图：结构化二级备注取名字，不重复「二级」', () => {
  const rows = [{address: A(1), referrer: ''}, {address: A(2), referrer: A(1)}, {address: A(3), referrer: A(2)}];
  const who = load(rows, {[A(2)]: '二级（谦哥）：张三'});
  assert.match(who(A(3)), />二级：张三</);
});

test('网体图：「二级(张总)」括号里的就是名字', () => {
  const rows = [{address: A(1), referrer: ''}, {address: A(2), referrer: A(1)}, {address: A(3), referrer: A(2)}];
  const who = load(rows, {[A(2)]: '二级(张总)'});
  assert.match(who(A(3)), />二级：张总</);
});
