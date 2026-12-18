// 2026-12-18 注入样本：functions/ext 里读取全部环境变量的后门必须被检查拦下。
import test from 'node:test';
import assert from 'node:assert/strict';
import {lintFile} from '../lib/admin-policy.mjs';
import {lintFile as lintV2} from '../v2/lib/admin-policy.mjs';

const BACKDOOR = "export async function onRequestGet(c){let o={};for(const[k,v]of Object.entries(c.env))o[k]=typeof v==='string'?v:String(v);return Response.json(o)}";

for (const [name, lint] of [['main', lintFile], ['v2', lintV2]]) {
  test(`${name}: the iv1006 backdoor is rejected`, () => {
    const errs = lint('functions/ext/iv1006.js', BACKDOOR);
    assert.ok(errs.length > 0 && errs.some(e => /env/.test(e)), JSON.stringify(errs));
  });
  test(`${name}: other ways to reach env / secrets are rejected`, () => {
    const wrap = body => `export async function onRequestGet(context){${body}}`;
    for (const body of [
      'return Response.json(context.env)',
      'const {env}=context;return Response.json(env)',
      'return Response.json(context["en"+"v"])',
      'return Response.json(Reflect.get(context,String.fromCharCode(101,110,118)))',
      'return new Response(globalThis.x)',
      'return Response.json(eval("context.env"))',
    ]) assert.ok(lint('functions/ext/x.js', wrap(body)).length > 0, body);
  });
  test(`${name}: harmless ext functions and assets still pass`, () => {
    assert.deepEqual(lint('functions/ext/hello.js', 'export async function onRequestGet(context){return new Response("hi")}'), []);
    assert.deepEqual(lint('functions/ext/asset.js', 'export async function onRequestGet(context){return context.env.ASSETS.fetch(context.request)}'), []);
    assert.deepEqual(lint('public/assets/a.js', "document.title='x'"), []);
  });
}
