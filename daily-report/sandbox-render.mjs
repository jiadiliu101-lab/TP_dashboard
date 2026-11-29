// Render the report with an untrusted (Gemini-edited) layout in a sandboxed child.
import {spawnSync} from 'child_process';
import path from 'path';
import {fileURLToPath} from 'url';
import {lintFile, LAYOUT_PATH} from '../lib/admin-policy.mjs';

const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sandbox-child.mjs');

export function renderSandboxed(code, model, {analysis = null, config}) {
  const lint = lintFile(LAYOUT_PATH, code);
  if (lint.length) return {ok: false, error: lint.join('；')};
  const r = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${CHILD}`, '--max-old-space-size=64', CHILD], {
    input: JSON.stringify({code, model, analysis, config}),
    env: {}, encoding: 'utf8', timeout: 5000, maxBuffer: 1 << 20,
  });
  if (r.error) return {ok: false, error: 'sandbox ' + (r.error.code || r.error.message)};
  try {
    const o = JSON.parse(r.stdout || '{}');
    return o.ok ? o : {ok: false, error: o.error || ('exit ' + r.status + ' ' + (r.stderr || '').slice(0, 300))};
  } catch {
    return {ok: false, error: 'sandbox bad output ' + (r.stderr || '').slice(0, 300)};
  }
}
