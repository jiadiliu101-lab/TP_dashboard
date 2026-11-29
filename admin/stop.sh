#!/usr/bin/env bash
DIR="$(cd "$(dirname "$0")" && pwd)"
pid="$(cat "$DIR/agent-sync.pid" 2>/dev/null || true)"
if [[ -n "$pid" ]] && ps -p "$pid" -o args= 2>/dev/null | grep -q 'admin/agent-sync.mjs'; then kill "$pid"; echo "stopped $pid"; else echo "not running"; fi
rm -f "$DIR/agent-sync.pid"
