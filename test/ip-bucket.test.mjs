import test from 'node:test';
import assert from 'node:assert/strict';
import {ipBucket} from '../lib/ip-bucket.mjs';

test('IPv6 按 /64 前缀计桶：同网段不同主机、不同写法同桶', () => {
  assert.equal(ipBucket('2606:54c1:1:230::501:1c'), '2606:54c1:1:230::/64');
  assert.equal(ipBucket('2606:54c1:0001:0230:ffff:ffff:ffff:ffff'), '2606:54c1:1:230::/64');
  assert.equal(ipBucket('2606:54C1:1:230::ABCD'), '2606:54c1:1:230::/64');
  assert.equal(ipBucket('2606::1'), ipBucket('2606:0:0:0::2'));
  assert.equal(ipBucket('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.notEqual(ipBucket('2606:54c1:1:230::1'), ipBucket('2606:54c1:1:231::1'));
});

test('IPv4 按完整地址不变；IPv4-mapped IPv6 归对应 IPv4 同桶', () => {
  assert.equal(ipBucket('1.2.3.4'), '1.2.3.4');
  assert.equal(ipBucket('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(ipBucket('0:0:0:0:0:ffff:102:304'), '1.2.3.4');
});

test('缺失/非法值原样返回，不抛错', () => {
  assert.equal(ipBucket(null), 'na');
  assert.equal(ipBucket(undefined), 'na');
  assert.equal(ipBucket('garbage::zz'), 'garbage::zz');
  assert.equal(ipBucket('1:2:3'), '1:2:3');
});
