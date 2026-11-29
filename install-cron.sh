#!/bin/bash
# Install crontab entries so updates resume after the box restarts.
cd /workspace/tp-dashboard
tmp=$(mktemp)
crontab -l 2>/dev/null | grep -v /workspace/tp-dashboard/ > "$tmp" || true
cat >> "$tmp" <<'CRON'
@reboot /workspace/tp-dashboard/start.sh >> /workspace/tp-dashboard/data/cron.log 2>&1
@reboot /workspace/tp-dashboard/start-pages-updater.sh >> /workspace/tp-dashboard/data/cron.log 2>&1
*/10 * * * * flock -n /workspace/tp-dashboard/data/refresh.lock /usr/bin/node /workspace/tp-dashboard/publish.mjs >> /workspace/tp-dashboard/data/publish.log 2>&1
CRON
crontab "$tmp"
rm -f "$tmp"
echo "crontab installed:"
crontab -l
