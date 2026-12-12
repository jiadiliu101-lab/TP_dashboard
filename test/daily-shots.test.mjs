import test from 'node:test';
import assert from 'node:assert/strict';
import {shotDates, settleClips, airdropClip, bjDate} from '../lib/daily-shots.mjs';

test('结算日 = 北京昨天，空投日 = 北京今天', () => {
  // 北京 2026-12-13 00:12 = UTC 2026-12-12 16:12
  assert.deepEqual(shotDates(Date.parse('2026-12-12T16:12:00Z')), {settle: '2026-12-12', airdrop: '2026-12-13'});
  // 跨月：北京 2027-01-01 00:10
  assert.deepEqual(shotDates(Date.parse('2026-12-31T16:10:00Z')), {settle: '2026-12-31', airdrop: '2027-01-01'});
  assert.equal(bjDate(Date.parse('2026-12-12T15:59:59Z')), '2026-12-12');
});

test('结算卡片按大区切成 3 张，首张含标题，末张含合计', () => {
  const box = {x: 10, y: 100, width: 500, height: 900};
  const clips = settleClips(box, [180, 520, 880]);
  assert.equal(clips.length, 3);
  assert.deepEqual(clips.map((c) => [c.y, c.height]), [[100, 420], [520, 360], [880, 120]]);
  assert.equal(clips[0].y, 100);
  assert.equal(clips[2].y + clips[2].height, 1000);
});

test('只有一个大区或没有大区时不切', () => {
  const box = {x: 0, y: 50, width: 400, height: 300};
  assert.equal(settleClips(box, [120]).length, 1);
  assert.equal(settleClips(box, []).length, 1);
  assert.equal(settleClips(box, undefined).length, 1);
});

test('空投截图框：标题到卡片底部带边', () => {
  const c = airdropClip({x: 14, y: 18, width: 600, height: 24}, {x: 14, y: 120, width: 1070, height: 90}, 8);
  assert.deepEqual(c, {x: 6, y: 10, width: 1086, height: 208});
});
