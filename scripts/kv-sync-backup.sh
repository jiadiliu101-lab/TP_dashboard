#!/usr/bin/env bash
# 把主站（旧账户）的看板数据 KV 复制到备用站（新账户），2026-12-18 起。
# 只在主站接口正常时复制（主站被刷爆时不复制，备用站保留最后一份）。备用站只读，所以单向复制即可。
# 不打印任何键的值。跳过 rpc:fail:*（错误计数，几分钟就过期）。
set -uo pipefail
API=https://api.cloudflare.com/client/v4
: "${OLD_TOKEN:?}" "${OLD_ID:?}" "${OLD_KV:?}"
if [ -z "${NEW_TOKEN:-}" ] || [ -z "${NEW_ID:-}" ] || [ -z "${NEW_KV:-}" ]; then echo "backup not configured, skip"; exit 0; fi
code=$(curl -s -o /tmp/hs -w '%{http_code}' -m 20 "${PRIMARY_URL:-https://tp-dashboard-aeg.pages.dev}/api/refresh-status")
if [ "$code" != "200" ] || ! jq -e . /tmp/hs >/dev/null 2>&1; then echo "primary api not healthy ($code), skip sync"; exit 0; fi
old() { curl -sS -m 60 -H "Authorization: Bearer $OLD_TOKEN" "$@"; }
new() { curl -sS -m 60 -H "Authorization: Bearer $NEW_TOKEN" "$@"; }
listkeys() { # $1=old|new $2=account $3=ns
  local cursor="" r
  for i in $(seq 1 20); do
    r=$($1 "$API/accounts/$2/storage/kv/namespaces/$3/keys?limit=1000${cursor:+&cursor=$cursor}")
    echo "$r" | jq -e '.success' >/dev/null || { echo "LISTFAIL"; return 1; }
    echo "$r" | jq -c '.result[]'
    cursor=$(echo "$r" | jq -r '.result_info.cursor // ""'); [ -z "$cursor" ] && break
  done
}
listkeys old "$OLD_ID" "$OLD_KV" > /tmp/ok.jsonl || { echo "list primary failed"; exit 0; }
listkeys new "$NEW_ID" "$NEW_KV" > /tmp/nk.jsonl || { echo "list backup failed"; exit 0; }
same=0; put=0; del=0; bad=0
while IFS= read -r line; do
  name=$(echo "$line" | jq -r .name); case "$name" in rpc:fail:*) continue;; esac
  meta=$(echo "$line" | jq -c '.metadata // empty')
  enc=$(jq -rn --arg n "$name" '$n|@uri')
  c1=$(old -o /tmp/v1 -w '%{http_code}' "$API/accounts/$OLD_ID/storage/kv/namespaces/$OLD_KV/values/$enc")
  [ "$c1" = "200" ] || { bad=$((bad+1)); continue; }
  c2=$(new -o /tmp/v2 -w '%{http_code}' "$API/accounts/$NEW_ID/storage/kv/namespaces/$NEW_KV/values/$enc")
  if [ "$c2" = "200" ] && cmp -s /tmp/v1 /tmp/v2; then same=$((same+1)); continue; fi
  args=(-F "value=@/tmp/v1"); [ -n "$meta" ] && args+=(--form-string "metadata=$meta")
  [ "$(new -X PUT "$API/accounts/$NEW_ID/storage/kv/namespaces/$NEW_KV/values/$enc" "${args[@]}" | jq -r .success)" = "true" ] && put=$((put+1)) || bad=$((bad+1))
done < /tmp/ok.jsonl
jq -r .name /tmp/ok.jsonl | sort > /tmp/on; jq -r .name /tmp/nk.jsonl | sort > /tmp/nn
while IFS= read -r name; do
  case "$name" in rpc:fail:*) continue;; esac
  enc=$(jq -rn --arg n "$name" '$n|@uri')
  [ "$(new -X DELETE "$API/accounts/$NEW_ID/storage/kv/namespaces/$NEW_KV/values/$enc" | jq -r .success)" = "true" ] && del=$((del+1)) || bad=$((bad+1))
done < <(comm -13 /tmp/on /tmp/nn)
echo "kv sync: same=$same updated=$put deleted=$del failed=$bad"
