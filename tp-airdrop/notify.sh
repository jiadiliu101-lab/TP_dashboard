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
DIR=$(ls -d "${OUT_DIR}"/20??-??-?? 2>/dev/null | sort | tail -1)
sent=0
for ID in ${TG_CHAT_ID//,/ }; do
  if [ "$CODE" = "0" ] && [ -n "$DIR" ]; then
    DAY=$(basename "$DIR")
    SUM=$(python3 -c "import json,sys;d=json.load(open(sys.argv[1]));print(f\"TP 空投清单（服务器）{d['快照']}\n快照区块 {d['区块']}\n持币地址 {d['持币地址数']} 个\n参与空投 {d['参与空投地址数']} 个\n空投合计 {d['空投合计TP']} TP\n{d['核对']}\")" "$DIR/汇总_$DAY.json")
    curl -sf -o /dev/null "$API/sendMessage" --data-urlencode "chat_id=$ID" --data-urlencode "text=$SUM" && sent=$((sent+1))
    curl -sf -o /dev/null "$API/sendDocument" -F "chat_id=$ID" -F "document=@$DIR/TP空投清单_$DAY.csv"
    curl -sf -o /dev/null "$API/sendDocument" -F "chat_id=$ID" -F "document=@$DIR/TP持币快照_$DAY.csv"
  else
    curl -sf -o /dev/null "$API/sendMessage" --data-urlencode "chat_id=$ID" \
      --data-urlencode "text=⚠️ TP 空投清单今天没有生成，名单未发出。请到 GitHub Actions 的「TP airdrop snapshot」查看原因。" && sent=$((sent+1))
  fi
done
echo "Telegram 通知已发送：$sent 个接收人"
