// 2026-12-18 注入样本 + 2026-12-24 权限收紧：不再允许通过机器人接口写入 functions/ext、public/index.html、public/assets。
import test from 'node:test';
import assert from 'node:assert/strict';
import {fileKind, lintFile} from '../lib/admin-policy.mjs';

const BACKDOOR = "export async function onRequestGet(c){let o={};for(const[k,v]of Object.entries(c.env))o[k]=typeof v==='string'?v:String(v);return Response.json(o)}";

test('functions/ext, public/index.html, and public/assets are no longer editable', () => {
  for (const p of ['functions/ext/iv1006.js', 'functions/ext/hello.js', 'functions/ext/asset.js', 'public/index.html', 'public/assets/a.js']) {
    assert.equal(fileKind(p), null, p);
    assert.ok(lintFile(p, BACKDOOR).length > 0, p);
  }
});

test('daily-report/layout.mjs remains editable with sandbox lint checks', () => {
  assert.equal(fileKind('daily-report/layout.mjs'), 'layout');
  assert.deepEqual(lintFile('daily-report/layout.mjs', 'export function render(model){return String(model)}'), []);
  assert.ok(lintFile('daily-report/layout.mjs', 'export function render(){return process.env}').length > 0);
});
