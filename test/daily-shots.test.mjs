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

import {waitSentMarks} from '../lib/daily-shots.mjs';

test('结算截图等内部汇总+结算文字标记齐了才发', async () => {
  let t = 0; const seq = [{report: false, settle: false}, {report: true, settle: false}, {report: true, settle: true}];
  const r = await waitSentMarks({fetchStatus: async () => seq.shift(), timeoutMs: 600e3, pollMs: 20e3, sleepFn: async (ms) => { t += ms; }, nowFn: () => t});
  assert.equal(r.ready, true);
  assert.equal(r.waitedMs, 40e3);
});

test('标记一直不齐时超时兜底照发，不无限等', async () => {
  let t = 0;
  const r = await waitSentMarks({fetchStatus: async () => ({report: true, settle: false}), timeoutMs: 60e3, pollMs: 20e3, sleepFn: async (ms) => { t += ms; }, nowFn: () => t});
  assert.equal(r.ready, false);
  assert.equal(r.waitedMs, 60e3);
});

test('查标记失败不崩，超时后兜底', async () => {
  let t = 0;
  const r = await waitSentMarks({fetchStatus: async () => { throw new Error('down'); }, timeoutMs: 40e3, pollMs: 20e3, sleepFn: async (ms) => { t += ms; }, nowFn: () => t});
  assert.equal(r.ready, false);
});

import {waitAirdropConfirm} from '../lib/daily-shots.mjs';

test('空投等待：检查/刷新抛错继续等，确认后返回', async () => {
  let t = 0, checks = 0;
  const r = await waitAirdropConfirm({
    timeoutMs: 600e3, pollMs: 30e3, sleepFn: async (ms) => { t += ms; }, nowFn: () => t,
    check: async () => { checks++; if (checks === 1) throw new Error('nav'); return checks >= 4; },
    reload: async () => { if (checks === 2) throw new Error('reload fail'); },
  });
  assert.equal(r.confirmed, true);
  assert.equal(r.errors, 2);
  assert.equal(r.waitedMs, 90e3);
});

test('空投等待：一直未确认到截止返回未确认，不抛错', async () => {
  let t = 0;
  const r = await waitAirdropConfirm({
    timeoutMs: 90e3, pollMs: 30e3, sleepFn: async (ms) => { t += ms; }, nowFn: () => t,
    check: async () => false, reload: async () => {},
  });
  assert.equal(r.confirmed, false);
  assert.equal(r.waitedMs, 90e3);
});

import {airdropState} from '../lib/daily-shots.mjs';

test('空投状态：确认与已发标记按日期读，缺字段不误报', () => {
  const j = {days: {'2026-12-29': {at: 1}}, shots: {'2026-12-28': 2}};
  assert.deepEqual(airdropState(j, '2026-12-29'), {confirmed: true, shotSent: false});
  assert.deepEqual(airdropState(j, '2026-12-28'), {confirmed: false, shotSent: true});
  assert.deepEqual(airdropState({}, '2026-12-29'), {confirmed: false, shotSent: false});
  assert.deepEqual(airdropState(null, '2026-12-29'), {confirmed: false, shotSent: false});
});

import {presaleAppendixEnabled} from '../lib/daily-shots.mjs';

test('理财结算附页默认停发，只有 PRESALE_APPENDIX=1 才启用', () => {
  assert.equal(presaleAppendixEnabled({}), false);
  assert.equal(presaleAppendixEnabled({PRESALE_APPENDIX: ''}), false);
  assert.equal(presaleAppendixEnabled({PRESALE_APPENDIX: '0'}), false);
  assert.equal(presaleAppendixEnabled({PRESALE_APPENDIX: 'true'}), false);
  assert.equal(presaleAppendixEnabled({PRESALE_APPENDIX: '1'}), true);
});
