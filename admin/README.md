# Bot (Gemini) edit permissions for tp-dashboard

Owner-only (Telegram chat 6911005579 via @Chat_061bot, Worker cf-tgagnes `src/tp.js`).

## Levels (single kill switch, KV `admin:access`)
```bash
./admin/access.sh            # show
./admin/access.sh full       # config + full source edits (temporary, user asked 2026-11-29)
./admin/access.sh config     # config only
./admin/access.sh off        # no changes; Q&A + notes still work
```
Takes effect immediately (no deploy). The bot itself can only LOWER it (`revoke_full_access`).

## What the bot can change
| Layer | Store | Effect |
|---|---|---|
| Report config (`config:report`) | `/api/config` | next preview / 00:00:01 push |
| Regions (`config:regions`, 序号 starts) | `/api/config` | poller rewrites `regions/segments.json` + republishes (~1 min); frozen days unchanged |
| Site config (`config:site`) | `/api/config` | immediate on page reload (text only, textContent) |
| Source files (full only) | `/api/admin` (KV `src:*`) | poller validates → writes → `publish.mjs --force --no-index` → Telegram confirmation |

Editable files: `public/index.html`, `public/assets/*.{css,js,svg,txt,json}`, `functions/ext/*.js`
(no imports / env / secrets), `daily-report/layout.mjs` (sandboxed: empty env, `node --permission`,
no fs/child_process; draft → preview → owner says enable → `activate_report_layout`).
NOT editable: data pipeline, `functions/api/*`, `lib/*`, notifier, Worker, secrets.

Every change = a version with timestamp + the owner's request text (`/api/admin?op=log`, `op=versions`).
Undo / rollback via bot (`undo_last_site_change`, `rollback_site N`, `undo_config`, `restore_config`).
A version that fails lint / `node --check` / sandbox test / deploy is auto-reverted and reported.

## Box processes
```bash
./admin/start.sh | stop.sh | restart.sh     # poller, every 30s, log admin/agent-sync.log
```
Token: `data/admin_token` (600) = Pages secret `ADMIN_EDIT_TOKEN` = Worker secret `TP_ADMIN_TOKEN`.
Local edits to editable site files on the box are imported as a new version automatically.
After a box reboot: `./start.sh; ./start-pages-updater.sh; notifier/start.sh; daily-report/start.sh; admin/start.sh`.

## Tests
```bash
npx wrangler pages dev site --port 8811 --kv NOTES --persist-to /tmp/kv   # with .dev.vars ADMIN_EDIT_TOKEN=testtoken123
node --test test/api.test.mjs
(cd ../cf-tgagnes && DASH=http://localhost:8811 node --test test/admin.test.mjs)
```
