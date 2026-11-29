#!/usr/bin/env bash
# Start the bot-change poller (previews / regions / source versions), every 30s.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd /workspace/tp-dashboard
PIDFILE="$DIR/agent-sync.pid"
if [[ -f "$PIDFILE" ]]; then
  pid="$(cat "$PIDFILE" 2>/dev/null || true)"
  if [[ -n "$pid" ]] && ps -p "$pid" -o args= 2>/dev/null | grep -q 'admin/agent-sync.mjs'; then echo "agent-sync already running (pid $pid)"; exit 0; fi
fi
setsid nohup node "$DIR/agent-sync.mjs" >> "$DIR/agent-sync.out" 2>&1 < /dev/null &
echo $! > "$PIDFILE"
echo "started agent-sync pid $(cat "$PIDFILE") log=$DIR/agent-sync.log"
