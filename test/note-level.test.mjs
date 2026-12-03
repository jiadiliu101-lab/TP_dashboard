import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseNoteLabel, isLowerLevelLabel, isFirstLevelLabel, formatNoteDisplay,
  noteBaseName, parentMismatchWarning, nearestFirstLevelAncestor, firstLevelRegionOf, noteParentWarning,
} from '../lib/note-level.mjs';

test('structured 二级/三级 notes parse parent and name; colon and paren variants', () => {
  const cases = [
    ['二级（谦哥）：张三', { level: 2, claimedParent: '谦哥', name: '张三' }],
    ['二级(谦哥):张三', { level: 2, claimedParent: '谦哥', name: '张三' }],
    ['二级（谦哥）: 张三', { level: 2, claimedParent: '谦哥', name: '张三' }],
    ['二级(谦哥)：张三', { level: 2, claimedParent: '谦哥', name: '张三' }],
    ['二级（谦哥）-张三', { level: 2, claimedParent: '谦哥', name: '张三' }],
    ['三级（薛总股东号）：李四', { level: 3, claimedParent: '薛总股东号', name: '李四' }],
    ['L2（谦哥）：张三', { level: 2, claimedParent: '谦哥', name: '张三' }],
    ['l3(Owen): Bob', { level: 3, claimedParent: 'Owen', name: 'Bob' }],
    ['  二级（ 谦哥 ）： 张三  ', { level: 2, claimedParent: '谦哥', name: '张三' }],
    ['二级（谦哥）', { level: 2, claimedParent: '谦哥', name: '' }],
  ];
  for (const [raw, exp] of cases) {
    const p = parseNoteLabel(raw);
    assert.equal(p.level, exp.level, raw);
    assert.equal(p.claimedParent, exp.claimedParent, raw);
    assert.equal(p.name, exp.name, raw);
    assert.equal(isLowerLevelLabel(raw), true, raw);
    assert.equal(isFirstLevelLabel(raw), false, raw);
  }
});

test('unstructured lower-level and first-level notes', () => {
  for (const n of ['二级人', '二级：船长', '二级-船长', '三级赵姐', 'L2 owen', 'L3']) {
    const p = parseNoteLabel(n);
    assert.ok(p.level >= 2, n);
    assert.equal(p.claimedParent, null, n);
    assert.equal(formatNoteDisplay(n), n.trim());
  }
  for (const n of ['谦哥', '薛总股东号', '顶号老杨', 'L1', 'L20']) {
    assert.equal(isFirstLevelLabel(n), true, n);
    assert.equal(formatNoteDisplay(n), n);
  }
  assert.equal(parseNoteLabel(''), null);
  assert.equal(isFirstLevelLabel(''), false);
});

test('display form is 张三（谦哥·二级）', () => {
  assert.equal(formatNoteDisplay('二级（谦哥）：张三'), '张三（谦哥·二级）');
  assert.equal(formatNoteDisplay('三级（薛总股东号）：李四'), '李四（薛总股东号·三级）');
  assert.equal(formatNoteDisplay('二级（谦哥）'), '（谦哥·二级）');
  assert.equal(noteBaseName('二级（谦哥）：张三'), '张三');
  assert.equal(noteBaseName('谦哥'), '谦哥');
});

test('parent mismatch warning uses nearest first-level ancestor on the referral tree', () => {
  const notes = {
    '0xa': '谦哥',
    '0xb': '二级（薛总股东号）：张三',
    '0xc': '二级（谦哥）：李四',
    '0xd': '二级人',
    '0xe': '三级（谦哥）：王五',
  };
  // root 0x0 (unlabelled) -> 0xa 谦哥 -> 0xb, 0xc, 0xd; 0xd -> 0xe
  const ref = { '0xa': '0x0', '0xb': '0xa', '0xc': '0xa', '0xd': '0xa', '0xe': '0xd', '0x0': null };
  const noteOf = (a) => notes[a] || '';
  const referrerOf = (a) => ref[a] || '';
  assert.deepEqual(nearestFirstLevelAncestor('0xb', noteOf, referrerOf), { address: '0xa', note: '谦哥' });
  assert.deepEqual(nearestFirstLevelAncestor('0xe', noteOf, referrerOf), { address: '0xa', note: '谦哥' }); // skip lower-level 0xd
  assert.equal(noteParentWarning('0xb', notes['0xb'], noteOf, referrerOf), '大区不符：实际属于 谦哥');
  assert.equal(noteParentWarning('0xc', notes['0xc'], noteOf, referrerOf), '');
  assert.equal(noteParentWarning('0xd', notes['0xd'], noteOf, referrerOf), ''); // no claimed parent
  assert.equal(noteParentWarning('0xe', notes['0xe'], noteOf, referrerOf), '');
  assert.equal(parentMismatchWarning('谦哥', ''), '大区不符：未找到一级上级');
  const orphanNotes = { '0xz': '二级（谦哥）：孤' };
  assert.equal(noteParentWarning('0xz', orphanNotes['0xz'], (a) => orphanNotes[a] || '', () => ''), '大区不符：未找到一级上级');
});

test('firstLevelRegionOf is self when the address is a 一级 label, else the nearest 一级 ancestor', () => {
  const notes = {
    '0xa': '谦哥',
    '0xb': '二级（谦哥）：张三',
    '0xc': '',
    '0xd': '薛总股东号',
  };
  const ref = { '0xa': '0x0', '0xb': '0xa', '0xc': '0xb', '0xd': '0x0', '0x0': null };
  const noteOf = (a) => notes[a] || '';
  const referrerOf = (a) => ref[a] || '';
  assert.deepEqual(firstLevelRegionOf('0xa', noteOf, referrerOf), { address: '0xa', note: '谦哥' });
  assert.deepEqual(firstLevelRegionOf('0xb', noteOf, referrerOf), { address: '0xa', note: '谦哥' });
  assert.deepEqual(firstLevelRegionOf('0xc', noteOf, referrerOf), { address: '0xa', note: '谦哥' });
  assert.deepEqual(firstLevelRegionOf('0xd', noteOf, referrerOf), { address: '0xd', note: '薛总股东号' });
  assert.equal(firstLevelRegionOf('0x0', noteOf, referrerOf), null);
  assert.equal(firstLevelRegionOf('0xorphan', noteOf, referrerOf), null);
});

// ---- 「全部」页：自动上级链 ----
import { noteShortName, noteAncestorsOf, noteChainInfo, noteChainDisplay, composeNote } from '../lib/note-level.mjs';

function tree() {
  // 根 R → 薛总(一级) → x1 → CK(二级, 旧写法「二级（CK）」) → Steve(三级, 旧写法「三级（CK-Steve）」) → New(三级 新写法)
  //                    → 朱总(二级「二级（薛总）：朱总」)
  // 另一支：R → 孤儿二级（上面没有一级）
  const ref = { xue: 'r', x1: 'xue', ck: 'x1', steve: 'ck', neo: 'steve', zhu: 'xue', orphan: 'r', bad: 'ck' };
  const notes = { xue: '薛总', ck: '二级（CK）', steve: '三级（CK-Steve）', neo: '三级：Neo', zhu: '二级（薛总）：朱总', orphan: '二级 小王', bad: '二级（谦哥）：老李' };
  return { noteOf: (a) => notes[a] || '', referrerOf: (a) => ref[a] || '' };
}

test('noteShortName：去掉级别前缀；没写名字时用括号里的字', () => {
  assert.equal(noteShortName('二级（CK）'), 'CK');
  assert.equal(noteShortName('二级（谦哥）：张三'), '张三');
  assert.equal(noteShortName('二级：船长'), '船长');
  assert.equal(noteShortName('三级 Steve'), 'Steve');
  assert.equal(noteShortName('薛总'), '薛总');
});

test('自动上级链：三级同时带出一级和二级，名字里重复的上级自动去掉', () => {
  const { noteOf, referrerOf } = tree();
  const s = noteChainInfo('steve', noteOf('steve'), noteOf, referrerOf);
  assert.equal(s.name, 'Steve');
  assert.deepEqual(s.chain, ['薛总', 'CK']);
  assert.equal(s.warning, '');
  assert.equal(noteChainDisplay('steve', noteOf('steve'), noteOf, referrerOf), 'Steve（薛总 › CK·三级）');
  // 新写法：只写「三级：Neo」，上级自动带出（最近的二级是 CK，不是三级 Steve）
  assert.equal(noteChainDisplay('neo', noteOf('neo'), noteOf, referrerOf), 'Neo（薛总 › CK·三级）');
  // 二级：只带一级
  assert.equal(noteChainDisplay('ck', noteOf('ck'), noteOf, referrerOf), 'CK（薛总·二级）');
  assert.equal(noteChainInfo('ck', noteOf('ck'), noteOf, referrerOf).warning, '');
  assert.equal(noteChainDisplay('zhu', noteOf('zhu'), noteOf, referrerOf), '朱总（薛总·二级）');
  assert.equal(noteChainDisplay('xue', noteOf('xue'), noteOf, referrerOf), '薛总');
});

test('提示只在结构真的不对时出现', () => {
  const { noteOf, referrerOf } = tree();
  assert.equal(noteChainInfo('orphan', noteOf('orphan'), noteOf, referrerOf).warning, '未找到一级上级');
  assert.match(noteChainInfo('bad', noteOf('bad'), noteOf, referrerOf).warning, /谦哥.*薛总/);
  const anc = noteAncestorsOf('neo', noteOf, referrerOf);
  assert.equal(anc.l1.name, '薛总');
  assert.equal(anc.l2.name, 'CK');
});

test('composeNote：编辑框保存的写法', () => {
  assert.equal(composeNote(1, ' 薛总 '), '薛总');
  assert.equal(composeNote(2, 'CK'), '二级：CK');
  assert.equal(composeNote(3, 'Steve'), '三级：Steve');
  assert.equal(composeNote(3, ''), '');
  assert.equal(parseNoteLabel(composeNote(3, 'Steve')).level, 3);
});
