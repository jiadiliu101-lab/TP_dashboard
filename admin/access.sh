#!/usr/bin/env bash
# Kill switch for the bot's Gemini edit permissions (KV admin:access on tp-dashboard).
#   ./access.sh            show current level
#   ./access.sh full       config + full source editing (website / report code)
#   ./access.sh config     config only (report/site/regions settings), no source edits
#   ./access.sh off        no changes at all (read-only Q&A and notes still work)
set -euo pipefail
cd /workspace/tp-dashboard
B="${TP_DASHBOARD_URL:-https://tp-dashboard-aeg.pages.dev}"
TOK="$(cat data/admin_token)"
if [[ $# -eq 0 ]]; then curl -s "$B/api/admin?op=status" -H "X-Admin-Token: $TOK" | python3 -c "import json,sys;print('access =',json.load(sys.stdin).get('access'))"; exit 0; fi
curl -s "$B/api/admin" -H "X-Admin-Token: $TOK" -H 'content-type: application/json' -d "{\"op\":\"set_access\",\"level\":\"$1\",\"by\":\"box\"}"; echo
