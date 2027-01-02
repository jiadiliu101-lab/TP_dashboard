// 备注锁 / 页面密码。全部要求：来自页面 + 有效会话。锁定不需要验证码；解锁、改页面密码需要谷歌验证器验证码。
// 没配 TOTP_SECRET 时 fail-closed：拒绝解锁/改密码并告警（503），不用编辑令牌兜底。
import {sameOrigin, validSession, deny, DENY_HEADERS} from '../../lib/notes-auth.mjs';
import {totpVerify} from '../../lib/totp.mjs';
import {ipBucket} from '../../lib/ip-bucket.mjs'; // IPv6 按 /64 计桶，防换地址轮换绕锁定
import {getCtl, putCtl, isLocked, makePw} from '../../lib/notes-ctl.mjs';

const MAX_FAILS = 5, LOCK_MS = 15 * 60000;
const UNLOCK_MIN = 30; // 解锁后可写的分钟数
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: DENY_HEADERS});
const fromPage = (r) => sameOrigin(r) && (!!r.headers.get('Sec-Fetch-Site') || !!r.headers.get('Referer') || !!r.headers.get('Origin'));
const kv = async (env, k) => { try { return await env.NOTES.get(k, {type: 'json'}); } catch { return null; } };

async function verify(env, request, body) {
  const now = Date.now();
  const ip = ipBucket(request.headers.get('CF-Connecting-IP'));
  const lockKey = 'ctl:lock:' + ip;
  const lock = (await kv(env, lockKey)) || {};
  if (lock.until && lock.until > now) return {err: json({error: '输错次数过多，已锁定', retryAfterSec: Math.ceil((lock.until - now) / 1000)}, 429)};
  if (!env.TOTP_SECRET) {
    console.error('[ALERT] TOTP_SECRET not configured: refusing notes unlock/setpw (fail-closed).');
    return {err: json({error: 'totp not configured: 服务器未配置验证码密钥，已拒绝访问', need: 'config'}, 503)};
  }
  let ok = false, step = null;
  step = await totpVerify(env.TOTP_SECRET, body.code, now);
  // 与 /api/session 共用 totp:last，防止同一时间步的验证码跨接口重放
  const last = await kv(env, 'totp:last');
  ok = step !== null && !(last && Number(last.step) >= step);
  if (!ok) {
    const fails = (Number(lock.fails) || 0) + 1;
    await env.NOTES.put(lockKey, JSON.stringify(fails >= MAX_FAILS ? {fails: 0, until: now + LOCK_MS} : {fails}));
    return {err: json({error: '验证码不对'}, 401)};
  }
  if (step !== null) await env.NOTES.put('totp:last', JSON.stringify({step}));
  await env.NOTES.put(lockKey, JSON.stringify({fails: 0}));
  return {ok: true};
}

const state = (ctl, env) => ({guard: !!ctl.guard, locked: isLocked(ctl), until: Number(ctl.until) || 0, hasPw: !!ctl.pw, totp: !!env.TOTP_SECRET});

export async function onRequestGet({request, env}) {
  if (!fromPage(request) || !(await validSession(request, env))) return deny();
  return json(state(await getCtl(env), env));
}

export async function onRequestPost({request, env}) {
  if (!fromPage(request) || !(await validSession(request, env))) return deny();
  let body; try { body = await request.json(); } catch { return json({error: 'bad json'}, 400); }
  const ctl = await getCtl(env);
  const act = body && body.action;
  if (act === 'lock') {
    await putCtl(env, {...ctl, guard: true, until: 0});
    return json(state({...ctl, guard: true, until: 0}, env));
  }
  if (act === 'unlock' || act === 'setpw') {
    if (act === 'setpw' && !(typeof body.pw === 'string' && body.pw.length >= 8 && body.pw.length <= 128)) return json({error: '新密码至少 8 位'}, 400);
    const v = await verify(env, request, body);
    if (v.err) return v.err;
    const next = {...ctl};
    if (act === 'unlock') { next.guard = true; next.until = Date.now() + UNLOCK_MIN * 60000; }
    else next.pw = await makePw(body.pw);
    await putCtl(env, next);
    return json(state(next, env));
  }
  return json({error: 'unknown action'}, 400);
}
