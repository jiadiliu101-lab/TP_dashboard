#!/usr/bin/env bash
# 临时迁移脚本。不打印令牌/密钥值。
set -uo pipefail
STEP="${1:-probe}"
API=https://api.cloudflare.com/client/v4
old() { curl -sS -m 60 -H "Authorization: Bearer $OLD_TOKEN" "$@"; }
new() { curl -sS -m 60 -H "Authorization: Bearer $NEW_TOKEN" "$@"; }
echo "step=$STEP"
[ -n "$NEW_TOKEN" ] && echo "NEW_TOKEN set" || echo "NEW_TOKEN MISSING"
[ -n "$NEW_ID" ] && echo "NEW_ID set (len ${#NEW_ID})" || echo "NEW_ID MISSING"

probe() {
  echo "== new token verify (account) =="; new "$API/accounts/$NEW_ID/tokens/verify" | jq -c '{success,status:.result.status,errors}'
  echo "== new token verify (user) =="; new "$API/user/tokens/verify" | jq -c '{success,status:.result.status,errors}'
  echo "== new account name =="; new "$API/accounts/$NEW_ID" | jq -c '{success,name:.result.name,type:.result.type,errors}'
  echo "== new pages projects =="; new "$API/accounts/$NEW_ID/pages/projects" | jq -c '{success,projects:[.result[]?|{name,subdomain}],errors}'
  echo "== new kv namespaces =="; new "$API/accounts/$NEW_ID/storage/kv/namespaces" | jq -c '{success,ns:[.result[]?|{id,title}],errors}'
  echo "== new workers subdomain =="; new "$API/accounts/$NEW_ID/workers/subdomain" | jq -c '{success,sub:.result.subdomain,errors}'
  echo "== old project config (names/types only) =="
  old "$API/accounts/$OLD_ID/pages/projects/tp-dashboard" | jq -c '{success,subdomain:.result.subdomain,prod_branch:.result.production_branch,
    prod:(.result.deployment_configs.production|{compat:.compatibility_date,flags:.compatibility_flags,usage:.usage_model,kv:(.kv_namespaces|keys?),env:((.env_vars//{})|to_entries|map({k:.key,t:.value.type,len:((.value.value//"")|length)}))}),
    prev:(.result.deployment_configs.preview|{kv:(.kv_namespaces|keys?),env:((.env_vars//{})|to_entries|map({k:.key,t:.value.type}))}),errors}'
  echo "== old KV keys =="
  cursor=""; total=0; : > /tmp/keys.jsonl
  for i in $(seq 1 20); do
    r=$(old "$API/accounts/$OLD_ID/storage/kv/namespaces/$OLD_KV/keys?limit=1000${cursor:+&cursor=$cursor}")
    echo "$r" | jq -c '.success, .errors' | tr '\n' ' '; echo
    echo "$r" | jq -c '.result[]?' >> /tmp/keys.jsonl
    cursor=$(echo "$r" | jq -r '.result_info.cursor // ""')
    [ -z "$cursor" ] && break
  done
  echo "total keys: $(wc -l < /tmp/keys.jsonl)"
  echo "by prefix (text before first ':' or '/', or 'other'):"
  jq -r '.name | (capture("^(?<p>[^:/]+)[:/]").p // "noprefix")' /tmp/keys.jsonl | sort | uniq -c | sort -rn | head -40
  echo "with expiration: $(jq -r 'select(.expiration!=null)|.name' /tmp/keys.jsonl | wc -l)"
  echo "with metadata: $(jq -r 'select(.metadata!=null)|.name' /tmp/keys.jsonl | wc -l)"
}

case "$STEP" in
  probe) probe ;;
  *) echo "unknown step"; exit 1 ;;
esac
