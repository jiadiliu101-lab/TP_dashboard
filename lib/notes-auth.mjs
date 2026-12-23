// Access control for /api/notes and /api/settle (notes are private).
//  - Bots / workers / box scripts: header X-Edit-Token = NOTES_EDIT_TOKEN, or X-Notes-Key = NOTES_READ_TOKEN (optional secret).
//  - Dashboard page (no passcode): GET /api/session from the page itself (same-origin fetch) returns an HttpOnly,
//    Secure, SameSite=Strict cookie signed with HMAC (key derived from NOTES_SESSION_SECRET or NOTES_EDIT_TOKEN).
//    API calls then need that cookie AND same-origin request headers. Plain curl gets 401.
export const COOKIE = 'tpn_s';
const SESSION_TTL = 7 * 24 * 3600;

const enc = new TextEncoder();
export function eq(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
async function hmac(keyStr, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(keyStr), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function sessionKey(env) {
  const base = env.NOTES_SESSION_SECRET || env.NOTES_EDIT_TOKEN || '';
  return base ? 'tp-notes-session-v1|' + base : '';
}
/** 编辑令牌（可写）：X-Edit-Token = NOTES_EDIT_TOKEN。结算 / 空投等写操作只认它。 */
export function hasEditToken(request, env) {
  return !!env.NOTES_EDIT_TOKEN && eq(request.headers.get('X-Edit-Token') || '', env.NOTES_EDIT_TOKEN);
}
/** 只读令牌（只能读）：X-Notes-Key = NOTES_READ_TOKEN。拿它写一律 403。 */
export function hasReadToken(request, env) {
  return !!env.NOTES_READ_TOKEN && eq(request.headers.get('X-Notes-Key') || '', env.NOTES_READ_TOKEN);
}
/** 任一令牌（只用于读）。写操作禁止用它判断，改用 writeGate。 */
export function hasToken(request, env) {
  return hasEditToken(request, env) || hasReadToken(request, env);
}
/**
 * 写操作闸门（结算发钱标记 / 重锁 / 改起始日 / 空投确认等）：只认编辑令牌。
 * 看板会话 cookie、只读令牌、刷新令牌都不能写。返回 null=放行，否则是拒绝 Response：
 * 只读令牌 403（身份有效但无写权限），其余 401。
 */
export function writeGate(request, env) {
  if (hasEditToken(request, env)) return null;
  if (hasReadToken(request, env)) {
    return new Response(JSON.stringify({error: '只读令牌不能写入：写操作需要编辑令牌'}), {status: 403, headers: DENY_HEADERS});
  }
  return deny();
}
/** Browser request from this site: Sec-Fetch-Site same-origin (or Origin/Referer on our host). */
export function sameOrigin(request) {
  const host = new URL(request.url).host;
  const sfs = request.headers.get('Sec-Fetch-Site');
  if (sfs && sfs !== 'same-origin') return false;
  const o = request.headers.get('Origin');
  if (o) { try { return new URL(o).host === host; } catch { return false; } }
  const r = request.headers.get('Referer');
  if (r) { try { return new URL(r).host === host; } catch { return false; } }
  return sfs === 'same-origin';
}
function getCookie(request, name) {
  const c = request.headers.get('Cookie') || '';
  for (const p of c.split(/;\s*/)) { const i = p.indexOf('='); if (i > 0 && p.slice(0, i) === name) return p.slice(i + 1); }
  return '';
}
export async function validSession(request, env) {
  const key = sessionKey(env); if (!key) return false;
  const v = getCookie(request, COOKIE);
  const m = v.match(/^(\d{10})\.([a-f0-9]{64})$/); if (!m) return false;
  if (Number(m[1]) < Math.floor(Date.now() / 1000)) return false;
  return eq(m[2], await hmac(key, 'session|' + m[1]));
}
export async function sessionCookie(env, ttl = SESSION_TTL) {
  const key = sessionKey(env); if (!key) return null;
  const exp = Math.floor(Date.now() / 1000) + ttl;
  return `${COOKIE}=${exp}.${await hmac(key, 'session|' + exp)}; Path=/api; Max-Age=${ttl}; HttpOnly; Secure; SameSite=Strict`;
}
/** Refresh job (GitHub Actions): header X-Pipeline-Token = RPC_PIPELINE_TOKEN. Only for GET /api/notes (read-only, never writes). */
export function pipelineRead(request, env) {
  return !!env.RPC_PIPELINE_TOKEN && eq(request.headers.get('X-Pipeline-Token') || '', env.RPC_PIPELINE_TOKEN);
}
/** true when the caller may read notes / settlement data. 会话 cookie 只在配了 TOTP_SECRET 时认（缺配 fail-closed，旧 cookie 也不放行）；令牌读不受影响。 */
export async function authorized(request, env) {
  if (hasToken(request, env)) return true;
  if (!env.TOTP_SECRET) return false;
  return sameOrigin(request) && await validSession(request, env);
}
export const DENY_HEADERS = {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex'};
export const deny = () => new Response(JSON.stringify({error: 'unauthorized'}), {status: 401, headers: DENY_HEADERS});
