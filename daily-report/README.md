# TP 链上日报（Telegram）

锁定版式（用户已定稿）：纯文本，无 emoji、无花边、无「一、二、三」、无 Gemini 分析、不用「昨日」（用「今日」指报告日）。标题 `TP 链上日报 · YYYY-MM-DD`。第二时钟只标 `UTC+7`，不写「曼谷」。

- 盒子调度：北京 **00:00:01** 推刚定格日；预览第二行是 `截至北京 HH:MM（UTC+7 HH:MM），未定格`；正式推送是 `统计区间：北京时间 00:00 至 24:00（UTC+8），已定格`。若定格 dataCut 离 00:00 较远，正式稿仍写「已定格」，并补一行实际 `截至北京 HH:MM（UTC+7 HH:MM）`。
- 目标后续：由 Cloudflare Worker `cf-tgagnes` 的 cron（`0 16 * * *` = 北京 00:00）通过 `@Chat_061bot` 推送，不依赖本机。**Worker 上线后必须关掉本机调度，两边不可同时发送。** 在 Worker 部署之前，本机 `dry_run=0` 作为兜底。

数字取自看板定格快照 / 大区数据；USDT/TP 已领取与待领取按币种分行；待领取或待释放没有真实字段（或为 0）则整行省略。名单外仅在差额非零时出现。只调用 `sendMessage`，不碰 webhook。

## 结构
- 总览：今日新增/累计、今日注册/累计、认购（人数=独立认购地址 `subscribers`）、绑定（人数=`nodeCount`）、USDT/TP 已领取与待领取、TP待释放、净流入、基金会；名单外脚注
- 求购订单：读取 `summary.buyOrderStats` 的 `total/open/partial/filled/cancelled`，分别显示总数、未成交挂单、部分成交仍挂单、已成交和已取消；仅按状态字段统计，不按超时推断状态。冻结快照会保存该汇总供正式日报使用。
- 三大区：TP团队、Moore团队、公司账号（今日新增/累计、注册、已领取、待领取、净流入，标题旁占比）

## 预览（不发送）

```bash
cd /workspace/tp-dashboard
# 已定格日（正式「已定格」抬头）
node daily-report/report.mjs --date 2026-11-28 --out daily-report/previews/2026-11-28.txt
# 今日截至当前（未定格）
node daily-report/report.mjs --preview-today --out daily-report/previews/2026-11-29-preview.txt
```

## 调度（本机兜底）

`dry_run=0` 时会在北京 00:00:01 真正发送。改回演练：`echo 1 > daily-report/dry_run && ./restart.sh`。

```bash
/workspace/tp-dashboard/daily-report/start.sh
/workspace/tp-dashboard/daily-report/restart.sh
/workspace/tp-dashboard/daily-report/stop.sh
```

需要 `TP_TG_BOT_TOKEN`（与入金通知相同），chat id 读 `notifier/chat_id`。

## Cloudflare Worker cron（未部署）

代码在 `/workspace/cf-tgagnes`（`src/tp-daily-report.mjs`，`wrangler.toml` `crons = ["0 16 * * *"]`）。部署后请先把本机 `dry_run` 改回 1 或 `stop.sh`，避免重复发送。不要用 `deploy.sh`（会重设 webhook）；用 `CLOUDFLARE_API_TOKEN=$CLOUDFLARE_API_TOKEN_2 npx wrangler deploy`。详见 `cf-tgagnes/TP_FEATURES.md`。
