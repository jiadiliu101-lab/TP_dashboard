// Issues the dashboard page's notes session cookie (no passcode). Only for same-origin fetches from the page.
import {sameOrigin, sessionCookie, deny, DENY_HEADERS} from '../../lib/notes-auth.mjs';
export async function onRequestGet({request, env}) {
  if (!sameOrigin(request) || !request.headers.get('Sec-Fetch-Site') && !request.headers.get('Referer')) return deny();
  const c = await sessionCookie(env);
  if (!c) return new Response(JSON.stringify({error: 'not configured'}), {status: 500, headers: DENY_HEADERS});
  return new Response(JSON.stringify({ok: true}), {status: 200, headers: {...DENY_HEADERS, 'set-cookie': c}});
}
