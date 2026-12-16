#!/bin/bash
# 把当天的空投清单发到 Telegram（GitHub Actions 用）。
# 需要环境变量：TG_BOT_TOKEN、TG_CHAT_ID（可逗号分隔多个）、OUT_DIR；第 1 个参数为 airdrop-snapshot.mjs 的退出码。
# 不在日志里打印地址、数量或密钥。
set -u
CODE=${1:-1}
if [ -z "${TG_BOT_TOKEN:-}" ] || [ -z "${TG_CHAT_ID:-}" ]; then
  echo "没有配置 Telegram（TG_AIRDROP_BOT_TOKEN / TG_AIRDROP_CHAT_ID），跳过通知"; exit 0
fi
API="https://api.telegram.org/bot${TG_BOT_TOKEN}"
# 发送失败自动重试 3 次，仍失败就在日志里写明是哪一项（不打印地址 / 数量）。
tg() { local label="$1"; shift; local i; for i in 1 2 3; do curl -sf -m 60 -o /dev/null "$@" && return 0; sleep 3; done; echo "Telegram 发送失败：$label"; return 1; }
ONLY=${SEND_ONLY:-all}   # all = 文字 + 两个 CSV；drop = 只发空投清单 CSV；snap = 只发持币快照 CSV
DIR=$(ls -d "${OUT_DIR}"/20??-??-?? 2>/dev/null | sort | tail -1)
sent=0
for ID in ${TG_CHAT_ID//,/ }; do
  if [ "$CODE" = "0" ] && [ -n "$DIR" ]; then
    DAY=$(basename "$DIR")
    SUM=$(python3 -c "import json,sys;d=json.load(open(sys.argv[1]));print(f\"TP 空投清单 {d['快照']}\n快照区块 {d['区块']}\n参与地址 {d['参与空投地址数']} 个\n空投合计 {d['空投合计TP']} TP\n{d['核对']}\")" "$DIR/汇总_$DAY.json")
    if [ "$ONLY" = "all" ]; then tg "文字清单" "$API/sendMessage" --data-urlencode "chat_id=$ID" --data-urlencode "text=$SUM" && sent=$((sent+1)); fi
    if [ "$ONLY" = "all" ] || [ "$ONLY" = "drop" ]; then tg "空投清单CSV" "$API/sendDocument" -F "chat_id=$ID" -F "document=@$DIR/TP空投清单_$DAY.csv" && sent=$((sent+1)); fi
    if [ "$ONLY" = "all" ] || [ "$ONLY" = "snap" ]; then tg "持币快照CSV" "$API/sendDocument" -F "chat_id=$ID" -F "document=@$DIR/TP持币快照_$DAY.csv" && sent=$((sent+1)); fi
  else
    curl -sf -o /dev/null "$API/sendMessage" --data-urlencode "chat_id=$ID" \
      --data-urlencode "text=⚠️ TP 空投清单今天没有生成，名单未发出。请到 GitHub Actions 的「TP airdrop snapshot」查看原因。" && sent=$((sent+1))
  fi
done
echo "Telegram 通知已发送：$sent 个接收人"
