#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/daily-report.pid"
if [[ -f "$PIDFILE" ]]; then
  pid="$(tr -d ' \n' < "$PIDFILE" || true)"
  if [[ -n "${pid:-}" ]] && ps -p "$pid" -o args= 2>/dev/null | grep -q 'daily-report/scheduler.mjs'; then
    kill "$pid" 2>/dev/null || true
    sleep 0.3
    echo "stopped $pid"
  else
    echo "no running scheduler for pid ${pid:-none}"
  fi
  rm -f "$PIDFILE"
else
  echo "no pid file"
fi
