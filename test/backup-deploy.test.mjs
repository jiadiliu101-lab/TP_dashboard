import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {withKvId, deployBackup} from '../publish.mjs';

test('备用站部署只换 KV 编号，其他不变', () => {
  const toml = fs.readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const out = withKvId(toml, '9526532d07fa4cb78763adf8c9e3c045');
  assert.match(out, /^id = "9526532d07fa4cb78763adf8c9e3c045"$/m);
  assert.equal(out.replace('9526532d07fa4cb78763adf8c9e3c045', ''), toml.replace(/6fa9f6c3affb4e499fe6302c3d7caa6b/, ''));
});

test('没配置备用账户时不部署备用站，也不报错', () => {
  const saved = {...process.env};
  delete process.env.TP_BACKUP_ACCOUNT_ID; delete process.env.TP_BACKUP_TOKEN; delete process.env.TP_BACKUP_KV_ID;
  try { assert.equal(deployBackup('x'), null); } finally { Object.assign(process.env, saved); }
});
