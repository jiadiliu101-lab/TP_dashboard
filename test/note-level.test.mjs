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
