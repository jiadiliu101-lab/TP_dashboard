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

wprobe() {
  echo "== new workers subdomain =="; new "$API/accounts/$NEW_ID/workers/subdomain" | jq -c '{success,sub:.result.subdomain,errors}'
  echo "== new workers scripts =="; new "$API/accounts/$NEW_ID/workers/scripts" | jq -c '{success,scripts:[.result[]?|.id],errors}'
  echo "== new DO namespaces =="; new "$API/accounts/$NEW_ID/workers/durable_objects/namespaces" | jq -c '{success,n:(.result|length?),errors}'
  echo "== accounts visible to new token (count only) =="; new "$API/accounts" | jq -c '{success,count:(.result|length?),errors}'
}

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


NEW_PROJECT=tp-dashboard
setup() {
  echo "== kv namespace =="
  nsid=$(new "$API/accounts/$NEW_ID/storage/kv/namespaces" | jq -r '.result[]?|select(.title=="TP_DASHBOARD_NOTES")|.id')
  if [ -z "$nsid" ]; then
    nsid=$(new -X POST "$API/accounts/$NEW_ID/storage/kv/namespaces" -H 'content-type: application/json' -d '{"title":"TP_DASHBOARD_NOTES"}' | jq -r '.result.id // empty')
    echo "created ns: ${nsid:-FAILED}"
  else echo "exists ns: $nsid"; fi
  [ -n "$nsid" ] || exit 1
  echo "== copy KV (old -> new, old untouched) =="
  cursor=""; : > /tmp/keys.jsonl
  for i in $(seq 1 20); do
    r=$(old "$API/accounts/$OLD_ID/storage/kv/namespaces/$OLD_KV/keys?limit=1000${cursor:+&cursor=$cursor}")
    echo "$r" | jq -c '.result[]?' >> /tmp/keys.jsonl
    cursor=$(echo "$r" | jq -r '.result_info.cursor // ""'); [ -z "$cursor" ] && break
  done
  ok=0; bad=0
  while IFS= read -r line; do
    name=$(echo "$line" | jq -r .name); meta=$(echo "$line" | jq -c '.metadata // empty')
    enc=$(jq -rn --arg n "$name" '$n|@uri')
    code=$(old -o /tmp/val -w '%{http_code}' "$API/accounts/$OLD_ID/storage/kv/namespaces/$OLD_KV/values/$enc")
    if [ "$code" != "200" ]; then bad=$((bad+1)); echo "read fail $code"; continue; fi
    args=(-F "value=@/tmp/val")
    [ -n "$meta" ] && args+=(--form-string "metadata=$meta")
    res=$(new -X PUT "$API/accounts/$NEW_ID/storage/kv/namespaces/$nsid/values/$enc" "${args[@]}" | jq -r '.success')
    [ "$res" = "true" ] && ok=$((ok+1)) || { bad=$((bad+1)); echo "write fail"; }
  done < /tmp/keys.jsonl
  echo "copied ok=$ok bad=$bad of $(wc -l < /tmp/keys.jsonl)"
  echo "== pages project =="
  cfg=$(jq -nc --arg ns "$nsid" --arg rpt "$RPC_PIPELINE_TOKEN" '
    {compatibility_date:"2026-11-28", kv_namespaces:{NOTES:{namespace_id:$ns}},
     env_vars:({} + (if $rpt=="" then {} else {RPC_PIPELINE_TOKEN:{type:"secret_text",value:$rpt}} end))}')
  exists=$(new "$API/accounts/$NEW_ID/pages/projects/$NEW_PROJECT" | jq -r '.success')
  if [ "$exists" != "true" ]; then
    body=$(jq -nc --arg n "$NEW_PROJECT" --argjson c "$cfg" '{name:$n,production_branch:"main",deployment_configs:{production:$c,preview:$c}}')
    new -X POST "$API/accounts/$NEW_ID/pages/projects" -H 'content-type: application/json' -d "$body" | jq -c '{success,subdomain:.result.subdomain,errors}'
  else
    body=$(jq -nc --argjson c "$cfg" '{deployment_configs:{production:$c,preview:$c}}')
    new -X PATCH "$API/accounts/$NEW_ID/pages/projects/$NEW_PROJECT" -H 'content-type: application/json' -d "$body" | jq -c '{success,subdomain:.result.subdomain,errors}'
  fi
  new "$API/accounts/$NEW_ID/pages/projects/$NEW_PROJECT" | jq -c '{subdomain:.result.subdomain,prod:(.result.deployment_configs.production|{kv:(.kv_namespaces|keys?),env:((.env_vars//{})|keys)})}'
}

check() {
  for u in https://test.tp-dashboard-383.pages.dev/ https://test.tp-dashboard-383.pages.dev/api/zzz https://test.tp-dashboard-383.pages.dev/api/refresh-status https://test.tp-dashboard-383.pages.dev/api/config https://test.tp-dashboard-383.pages.dev/api/notes https://test.tp-dashboard-383.pages.dev/all/bot/teams.json https://test.tp-dashboard-383.pages.dev/all/meal.json https://tp-dashboard-383.pages.dev/; do
    r=$(curl -s -o /tmp/b -w '%{http_code} %{content_type} %{size_download}' -m 30 "$u"); echo "$u -> $r"
  done
  echo "notes with edit token: $(curl -s -o /dev/null -w '%{http_code}' -m 30 -H "X-Edit-Token: ${NOTES_EDIT_TOKEN_DASH:-x}" https://test.tp-dashboard-383.pages.dev/api/notes)"
  echo "teams.json teams: $(curl -s -m 30 https://test.tp-dashboard-383.pages.dev/all/bot/teams.json | jq -r '(.teams//.)|length' 2>/dev/null)"
  echo "== old token perms probe (read-only) =="
  old "$API/accounts/$OLD_ID/tokens/verify" | jq -c '{success,status:.result.status}'
  old "$API/user/tokens/verify" | jq -c '{success,status:.result.status}'
  old "$API/accounts/$OLD_ID/workers/scripts/cf-tgagnes/secrets" | jq -c '{success,names:[.result[]?.name],errors}'
}
secrets() {
  [ -n "${NOTES_EDIT_TOKEN_DASH:-}" ] || { echo "NOTES_EDIT_TOKEN_DASH not set yet; nothing done"; exit 0; }
  sess=$(openssl rand -hex 32)
  body=$(jq -nc --arg e "$NOTES_EDIT_TOKEN_DASH" --arg s "$sess" '{deployment_configs:{
    production:{env_vars:{NOTES_EDIT_TOKEN:{type:"secret_text",value:$e}}},
    preview:{env_vars:{NOTES_EDIT_TOKEN:{type:"secret_text",value:$e},NOTES_SESSION_SECRET:{type:"secret_text",value:$s}}}}}')
  new -X PATCH "$API/accounts/$NEW_ID/pages/projects/tp-dashboard" -H 'content-type: application/json' -d "$body" | jq -c '{success,errors}'
  new "$API/accounts/$NEW_ID/pages/projects/tp-dashboard" | jq -c '{prod:(.result.deployment_configs.production.env_vars|keys),prev:(.result.deployment_configs.preview.env_vars|keys)}'
}

case "$STEP" in
  probe) probe ;;
  wprobe) wprobe ;;
  setup) setup ;;
  check) check ;;
  secrets) secrets ;;
  check+secrets) secrets; check ;;
  *) echo "unknown step"; exit 1 ;;
esac
