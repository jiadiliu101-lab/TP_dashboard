#!/bin/bash
# Detached 10-minute refresh + Pages deploy loop. Survives this shell exiting.
# Also installed as cron @reboot and */10 (see install-cron.sh).
cd /workspace/tp-dashboard
mkdir -p data
# Prefer the Pages-capable token; the default token often lacks Pages write.
if [ -n "$CLOUDFLARE_API_TOKEN_2" ]; then
  export CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_TOKEN_2"
fi
# kill previous updater only (not the API server)
if [ -f data/updater.pid ]; then
  old=$(cat data/updater.pid)
  if [ -n "$old" ] && ps -p "$old" -o args= 2>/dev/null | grep -q start-pages-updater; then
    kill "$old" 2>/dev/null || true
  fi
fi
exec setsid nohup bash -c '
  echo $$ > data/updater.pid
  while true; do
    flock -n data/refresh.lock node publish.mjs >> data/publish.log 2>&1 || true
    sleep 600
  done
' >> data/updater-loop.log 2>&1 < /dev/null &
echo "pages updater started, pid $!"
