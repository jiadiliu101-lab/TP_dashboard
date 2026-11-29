#!/bin/bash
# Cloudflare quick tunnel (no account). URL is random and changes on restart; written to data/tunnel_url.txt
cd /workspace/tp-dashboard
setsid nohup ./cloudflared-bin tunnel --no-autoupdate --url http://localhost:${PORT:-8899} > data/tunnel.log 2>&1 < /dev/null &
for i in $(seq 1 30); do u=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' data/tunnel.log | head -1); [ -n "$u" ] && { echo $u > data/tunnel_url.txt; echo $u; exit 0; }; sleep 1; done; echo "tunnel failed"; tail -5 data/tunnel.log
