#!/bin/bash
# Start/restart the local JSON API server on PORT (default 8899).
cd /workspace/tp-dashboard
mkdir -p data
if pgrep -f "node server.mjs" >/dev/null; then
  pkill -f "node server.mjs" || true
  sleep 0.5
fi
setsid nohup node server.mjs >> data/server.log 2>&1 < /dev/null &
echo $! > data/server.pid
echo "server on :${PORT:-8899} pid $!"
