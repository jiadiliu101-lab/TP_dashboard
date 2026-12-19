import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {withKvId, deployBackup} from '../publish.mjs';

test('备用站部署只换 KV 编号，其他不变', () => {
  const toml = fs.readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const fakeKvId = '0123456789abcdef0123456789abcdef'; // 假编号，只测替换逻辑
  const out = withKvId(toml, fakeKvId);
  assert.match(out, new RegExp(`^id = "${fakeKvId}"$`, 'm'));
  assert.equal(out.replace(fakeKvId, ''), toml.replace(/^id = "[0-9a-f]+"/m, 'id = ""'));
});

test('没配置备用账户时不部署备用站，也不报错', () => {
  const saved = {...process.env};
  delete process.env.TP_BACKUP_ACCOUNT_ID; delete process.env.TP_BACKUP_TOKEN; delete process.env.TP_BACKUP_KV_ID;
  try { assert.equal(deployBackup('x'), null); } finally { Object.assign(process.env, saved); }
});
