// Which tp-dashboard source files Gemini may edit (full-access mode), and
// static guards. Shared by functions/api/admin.js (authoritative) and the box
// poller (re-checked before anything is written to disk or published).
// NOT editable: functions/api/* (notes/config/admin auth), lib/*, data
// pipelines (indexer/process/publish), notifier, secrets, the bot Worker.

export const ACCESS_LEVELS = ['off', 'config', 'full'];
export const LAYOUT_PATH = 'daily-report/layout.mjs';
export const MAX_FILE_BYTES = 400_000;
export const MAX_FILES = 40;

const RULES = [
  {re: /^public\/index\.html$/, kind: 'site'},
  {re: /^public\/assets\/[a-z0-9][a-z0-9_-]{0,40}\.(css|js|svg|txt|json)$/, kind: 'site'},
  {re: /^functions\/ext\/[a-z0-9][a-z0-9_-]{0,40}\.js$/, kind: 'function'},
  {re: /^daily-report\/layout\.mjs$/, kind: 'layout'},
];

export function fileKind(path) {
  const p = String(path || '');
  if (p.includes('..') || p.includes('\\') || p.startsWith('/')) return null;
  for (const r of RULES) if (r.re.test(p)) return r.kind;
  return null;
}

export const EDITABLE_HELP = '可编辑：public/index.html（网站页面，含 CSS/JS）、public/assets/<名>.css|js|svg|txt|json（新增静态文件，网址 /assets/<名>）、functions/ext/<名>.js（新增 Pages Function，网址 /ext/<名>）、daily-report/layout.mjs（日报排版代码，改后为草稿，需预览并确认启用后才用于 00:00 推送）。其它文件（数据管道、备注/配置接口、机器人、密钥）不可改。';

// Server-side Function guard: no secrets/env, no imports (cannot reach lib/ or other code).
const FN_FORBIDDEN = [
  [/\bimport\b/, '不允许 import'],
  [/\brequire\s*\(/, '不允许 require'],
  [/\bprocess\b/, '不允许访问 process'],
  [/\benv\s*\[/, '不允许动态读取 env'],
  [/\benv\s*\.\s*(?!ASSETS\b)[A-Za-z_]/, '只允许使用 env.ASSETS，不允许读取其他绑定或密钥'],
  // 2026-12-18：注入样本用 Object.entries(c.env) 绕过了上面的 env.xxx / env[...] 规则。
  // 现在 env 这个词只允许以 env.ASSETS 的形式出现（c.env、context.env、{env}、Object.entries(c.env) 都不行）。
  [/\benv\b(?!\s*\.\s*ASSETS\b)/, '不允许使用 env（包括 c.env / context.env / 解构），只允许 env.ASSETS'],
  [/\bcontext\s*\[|\bc\s*\[\s*['"`]/, '不允许用字符串下标访问 context'],
  [/\b(eval|Function|Reflect|Proxy|globalThis|constructor|__proto__|fromCharCode|atob|btoa)\b|\bwith\s*\(/, '不允许 eval / Function / Reflect / Proxy / globalThis / constructor / __proto__ / 拼接字符串取属性'],
  [/TOKEN|SECRET|API_KEY|NOTES\b/, '不允许出现 TOKEN / SECRET / API_KEY / NOTES'],
];
// Report layout runs in a sandbox, but also refuse obvious escapes up front.
const LAYOUT_FORBIDDEN = [
  [/\bimport\b/, '不允许 import'],
  [/\brequire\b/, '不允许 require'],
  [/\b(process|globalThis|global|fetch|eval|Function|WebAssembly|XMLHttpRequest|WebSocket|Deno|Bun|setTimeout|setInterval|queueMicrotask|SharedArrayBuffer|Atomics)\b/, '不允许使用 process/globalThis/fetch/eval 等运行时能力'],
];

export function lintFile(path, content) {
  const kind = fileKind(path);
  if (!kind) return ['路径不在可编辑范围：' + path + '。' + EDITABLE_HELP];
  if (typeof content !== 'string') return ['内容必须是文字'];
  const bytes = new TextEncoder().encode(content).length;
  if (bytes > MAX_FILE_BYTES) return [`文件太大（${bytes} 字节，上限 ${MAX_FILE_BYTES}）`];
  const errs = [];
  if (kind === 'function') {
    for (const [re, msg] of FN_FORBIDDEN) if (re.test(content)) errs.push(msg);
    if (!/export\s+(async\s+)?function\s+onRequest/.test(content)) errs.push('Pages Function 需要 export function onRequest / onRequestGet 等');
  }
  if (kind === 'layout') {
    const code = content.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ''); // comments may mention words
    for (const [re, msg] of LAYOUT_FORBIDDEN) if (re.test(code)) errs.push(msg);
    if (!/export\s+function\s+render\s*\(/.test(content)) errs.push('layout.mjs 必须 export function render(model, {analysis, config})');
  }
  if (kind === 'site' && path === 'public/index.html' && !/<\/html>\s*$/i.test(content.trim())) errs.push('index.html 结构不完整（缺少 </html>）');
  return errs;
}

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
