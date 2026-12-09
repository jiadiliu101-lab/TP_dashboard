import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { airdropMilli } from '../tp-airdrop/airdrop-snapshot.mjs';

const E = 10n ** 18n;
const tp = s => { const [i, f = ''] = s.split('.'); return BigInt(i) * E + BigInt((f + '0'.repeat(18)).slice(0, 18)); };

test('空投 = 持币/600，保留 3 位小数，第 4 位四舍五入', () => {
  const cases = { '600': 1000n, '900': 1500n, '1200': 2000n, '1000.3': 1667n, '600.3': 1001n, '1234.567': 2058n, '600.29': 1000n };
  for (const [h, want] of Object.entries(cases)) assert.equal(airdropMilli(tp(h)), want, h);
});

test('公司账号名单与 v2/regions「公司账号」分组一致', () => {
  const seg = JSON.parse(fs.readFileSync('v2/regions/segments.json', 'utf8')).segments.find(s => s.id === 'company');
  const list = JSON.parse(fs.readFileSync('v2/regions/list.json', 'utf8')).list.map(r => r.address.toLowerCase());
  const want = list.slice(list.indexOf(seg.startAddress.toLowerCase()));
  const got = JSON.parse(fs.readFileSync('tp-airdrop/company-addresses.json', 'utf8'));
  assert.deepEqual(got, want);
  assert.ok(got.includes('0x222779ee8eb3ec00ff8be3dbd0ba5d092a1e21ec'));
});
