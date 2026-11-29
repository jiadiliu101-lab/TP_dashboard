#!/usr/bin/env bash
# Start the Beijing 00:00:01 daily-report loop. Default dry-run (does not send).
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd /workspace/tp-dashboard
PIDFILE="$DIR/daily-report.pid"
LOG="$DIR/daily-report.log"

if [[ -z "${TP_DAILY_DRY_RUN:-}" && -f "$DIR/dry_run" ]]; then
  TP_DAILY_DRY_RUN="$(tr -d ' \n' < "$DIR/dry_run" || true)"
fi
export TP_DAILY_DRY_RUN="${TP_DAILY_DRY_RUN:-1}"

if [[ -f "$PIDFILE" ]]; then
  pid="$(tr -d ' \n' < "$PIDFILE" || true)"
  if [[ -n "${pid:-}" ]] && kill -0 "$pid" 2>/dev/null; then
    if ps -p "$pid" -o args= 2>/dev/null | grep -q 'daily-report/scheduler.mjs'; then
      echo "daily-report already running (pid $pid)  dry-run=${TP_DAILY_DRY_RUN}"
      exit 0
    fi
  fi
  rm -f "$PIDFILE"
fi

setsid nohup node "$DIR/scheduler.mjs" >> "$LOG" 2>&1 < /dev/null &
echo $! > "$PIDFILE"
echo "started daily-report pid $(cat "$PIDFILE")  dry-run=${TP_DAILY_DRY_RUN}  log=$LOG"
