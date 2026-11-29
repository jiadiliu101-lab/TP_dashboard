// Telegram sendMessage only. Never getUpdates / setWebhook / deleteWebhook.
// Default is dry-run. Real send requires TP_TG_DRY_RUN=0 AND a token + chat id.
// Token is never logged.
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const NOTIFIER_CHAT = path.join(ROOT, 'notifier', 'chat_id');
const TG_API = 'https://api.telegram.org';
const FORBIDDEN_TG = /\/(getUpdates|setWebhook|deleteWebhook)\b/i;

// Independent of the deposit notifier's TP_TG_DRY_RUN. Default is dry-run.
// Real send only when TP_DAILY_DRY_RUN=0.
export function isDryRun() {
  return process.env.TP_DAILY_DRY_RUN !== '0';
}

export function readToken() {
  return (process.env.TP_TG_BOT_TOKEN || '').trim();
}
export function tokenStatus() {
  return readToken() ? 'set' : 'missing';
}
export function readChatId() {
  const env = (process.env.TP_TG_CHAT_ID || '').trim();
  if (env) return env;
  try {
    const s = fs.readFileSync(NOTIFIER_CHAT, 'utf8').trim().split(/\r?\n/).filter(l => l && !l.startsWith('#'))[0] || '';
    return s.trim();
  } catch {
    return '';
  }
}

export async function sendTelegram(text, {dryRun = isDryRun(), parseMode = 'HTML'} = {}) {
  const token = readToken();
  const chatId = readChatId();
  if (dryRun) {
    return {ok: true, dryRun: true, skipped: 'dry-run', token: tokenStatus(), chat: chatId ? 'set' : 'missing'};
  }
  if (!token || !chatId) {
    return {ok: false, dryRun: true, skipped: 'missing-credentials', token: tokenStatus(), chat: chatId ? 'set' : 'missing'};
  }
  const url = `${TG_API}/bot${token}/sendMessage`;
  if (FORBIDDEN_TG.test(url) || !url.endsWith('/sendMessage')) {
    throw new Error('refusing to call a non-sendMessage Telegram endpoint');
  }
  const r = await fetch(url, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: parseMode,
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body.ok === false) {
    return {ok: false, status: r.status, description: body.description || r.statusText};
  }
  return {ok: true, dryRun: false};
}
