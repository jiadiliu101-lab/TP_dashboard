// Dashboard notes session. 配了 TOTP_SECRET（2026-12-18 起）：必须先 POST {code} 通过谷歌验证器验证码才发 cookie；GET 只确认现有 cookie 有效。
// 没配 TOTP_SECRET：fail-closed，拒绝发 cookie 并告警（503 + console.error），绝不静默放行。主站/预览/备用站三处都要配。
import {sameOrigin, sessionCookie, validSession, pipelineRead, deny, DENY_HEADERS} from '../../lib/notes-auth.mjs';
import {totpVerify} from '../../lib/totp.mjs';
import {ipBucket} from '../../lib/ip-bucket.mjs'; // IPv6 按 /64 计桶，防换地址轮换绕锁定

const SESSION_TTL_TOTP = 24 * 3600; // 通过验证码后 cookie 24 小时有效
const SESSION_TTL_PIPELINE = 3600; // 每日截图任务：带刷新密码 X-Pipeline-Token 换 1 小时 cookie（2026-12-19 起，不用验证码密钥）
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60000;
const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), {status, headers: {...DENY_HEADERS, ...extra}});
const fromPage = (request) => sameOrigin(request) && (!!request.headers.get('Sec-Fetch-Site') || !!request.headers.get('Referer') || !!request.headers.get('Origin'));
const kvJson = async (env, k) => { try { return await env.NOTES.get(k, {type: 'json'}); } catch { return null; } };

const totpMissing = () => {
  console.error('[ALERT] TOTP_SECRET not configured: refusing dashboard session (fail-closed). Set TOTP_SECRET in Pages secrets (production + preview + backup).');
  return json({error: 'totp not configured: 服务器未配置验证码密钥，已拒绝访问', need: 'config'}, 503);
};

export async function onRequestGet({request, env}) {
  if (!fromPage(request)) return deny();
  if (!env.TOTP_SECRET) return totpMissing(); // 缺配一律拒绝（含刷新令牌换 cookie），先补密钥
  if (pipelineRead(request, env)) {
    const c = await sessionCookie(env, SESSION_TTL_PIPELINE);
    if (!c) return json({error: 'not configured'}, 500);
    return json({ok: true}, 200, {'set-cookie': c});
  }
  if (await validSession(request, env)) return json({ok: true});
  return json({error: 'totp required', need: 'totp'}, 401);
}

export async function onRequestPost({request, env}) {
  if (!fromPage(request)) return deny();
  if (!env.TOTP_SECRET) return totpMissing();
  let body; try { body = await request.json(); } catch { return json({error: 'bad json'}, 400); }
  const now = Date.now();
  const ip = ipBucket(request.headers.get('CF-Connecting-IP'));
  const lockKey = 'totp:lock:' + ip;
  const lock = (await kvJson(env, lockKey)) || {};
  if (lock.until && lock.until > now) return json({error: '输错次数过多，已锁定', retryAfterSec: Math.ceil((lock.until - now) / 1000)}, 429);
  const step = await totpVerify(env.TOTP_SECRET, body && body.code, now);
  const last = await kvJson(env, 'totp:last');
  if (step === null || (last && Number(last.step) >= step)) {
    const fails = (Number(lock.fails) || 0) + 1;
    await env.NOTES.put(lockKey, JSON.stringify(fails >= MAX_FAILS ? {fails: 0, until: now + LOCK_MS} : {fails}));
    return json({error: '验证码不对'}, 401);
  }
  await env.NOTES.put('totp:last', JSON.stringify({step}));
  await env.NOTES.put(lockKey, JSON.stringify({fails: 0}));
  const c = await sessionCookie(env, SESSION_TTL_TOTP);
  if (!c) return json({error: 'not configured'}, 500);
  return json({ok: true}, 200, {'set-cookie': c});
}
