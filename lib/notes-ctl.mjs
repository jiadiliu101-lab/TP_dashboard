// 备注写入保护（2026-12-19）。状态存 KV `notes:ctl`：{guard, until, pw:{salt,hash}}。
//  - guard=false（默认）：和以前一样，带编辑密码就能写。
//  - guard=true：只有 until 之前（验证器解锁后的一段时间）能写，其余时间所有写备注请求（含机器人）一律 423。
//  - pw：页面专用密码（PBKDF2）。设置后，来自页面的请求只认这个密码；非页面请求（机器人）仍认 NOTES_EDIT_TOKEN。
const KEY = 'notes:ctl';
const enc = new TextEncoder();
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array((String(s).match(/../g) || []).map((h) => parseInt(h, 16)));
export function eq(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
export async function getCtl(env) {
  try { return (await env.NOTES.get(KEY, {type: 'json'})) || {}; } catch { return {}; }
}
export async function putCtl(env, ctl) { await env.NOTES.put(KEY, JSON.stringify(ctl)); }
export function isLocked(ctl, now = Date.now()) { return !!ctl.guard && !(Number(ctl.until) > now); }
async function derive(pw, saltHex) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations: 100000}, k, 256)));
}
export async function makePw(pw) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return {salt, hash: await derive(pw, salt)};
}
export async function checkPw(pw, rec) {
  if (!rec || !rec.salt || !rec.hash || !pw) return false;
  return eq(await derive(pw, rec.salt), rec.hash);
}
/** 写备注的密码检查。fromPage=true 且设了页面密码：只认页面密码；否则 NOTES_EDIT_TOKEN 或页面密码都行。 */
export async function writeTokenOk(token, env, ctl, fromPage) {
  const envOk = !!env.NOTES_EDIT_TOKEN && eq(token, env.NOTES_EDIT_TOKEN);
  const pwOk = ctl.pw ? await checkPw(token, ctl.pw) : false;
  if (fromPage && ctl.pw) return pwOk;
  return envOk || pwOk;
}
