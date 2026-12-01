# TP 链上业绩看板 (BSC)

公开地址：**https://tp-dashboard-aeg.pages.dev**

这是 Cloudflare Pages 静态站（项目名 `tp-dashboard`），首页读 `data.json`，定格数据读 `snapshots/`。备注读写走 Pages Function + KV（`NOTES`），写入需密钥 `NOTES_EDIT_TOKEN`。

## 页面
- 实时数据（首页）：链上最新刷新，显示北京时间（UTC+8）截止时间；「今日」卡片、每日统计与走势均按北京时间（UTC+8）00:00 切日（走势也可按小时）。首页同时展示 **USDT 已领取 / USDT 待领取** 和 **TP 已到账 / TP 待领取**：待领取是链上当前可领但尚未转出的存量（认购合约 `pendingUSDT` / `pendingTP`，以及绑定合约已释放未领的节点赠送）；另列赠送尚未释放数量。今日变动 = 当前可领 − 当日北京 00:00 可领。
- 定格数据：每个北京时间自然日 00:00 按区块时间戳切日，一旦生成即冻结。从 2026-11-27 起可回看，支持 CSV/Excel。
- 全局搜索覆盖地址、上级、备注；备注在表格中可编辑（全站共享）。
- 大区：按 `regions/regions.xlsx` 名单（自上而下一条推荐链）计算独立业绩，避免重复。分段由 `regions/segments.json` 按起始地址配置，当前为 **TP团队**（序号 2–101）、**Moore团队**（102–199）、**公司账号**（200 至末尾；该段合计等于 200 的个人+伞下）。独立业绩 =（个人 + 伞下）− 下一名单地址的（个人 + 伞下）。根地址个人业绩单独列出。支持实时累计、今日（北京 00:00 起）和定格日（当日增量 / 切日累计），可导出 CSV/Excel。
- 重点地址：任何带备注的地址自动出现在「重点地址」页。页面同时给出「个人+伞下」（不去重）和「团队独立」数据。独立口径只在重点地址之间互斥：独立业绩 = 本人的个人+伞下，减去其下最近一层备注地址各自的个人+伞下（不是大区名单按整份名单切段的独立业绩）。独立注册、提现、TP、待领取和今日增量用同一套减法。备注首次写入时间存于 KV（createdAt），用于「自备注起新增」。
- 也可作为 Telegram Mini App 打开（已接入 `telegram-web-app.js`，会 `ready()`/`expand()` 并跟随主题色）。
- 每日北京 00:00:01 的 Telegram 日报见 `daily-report/README.md`（默认 dry-run）。
- 新建求购订单会走同一 Telegram `sendMessage` 发送器；默认 dry-run，配置说明见下文。

## 求购订单 Telegram 通知

`publish.mjs` 和 `v2/publish.mjs` 只对本轮新索引到的 `OrderCreated` 记录尝试通知；首次全量索引不会补发历史订单。通知包含订单号、创建者、求购资产、数量、订单参数2、区块、事件时间和交易哈希。成功发送的事件以 `transactionHash:logIndex` 记录在各自数据目录的 `buy-order-notifications.json`，刷新重跑时跳过已成功发送的事件。

默认 `TP_BUY_ORDER_DRY_RUN=1`，不会请求 Telegram，也不会把演练记录为已送达。要在目标运行主机启用真实通知，沿用现有日报发送器配置：把 `TP_TG_BOT_TOKEN` 放在服务管理器的私密环境变量/密钥设置中；目标 chat id 通过同一服务的 `TP_TG_CHAT_ID`，或权限为 `600` 的 `/workspace/tp-dashboard/notifier/chat_id` 提供。不要把 token 写进仓库、命令行参数、日志或聊天。仅在确认目标主机和接收 chat 后，将服务环境中的 `TP_BUY_ORDER_DRY_RUN` 设为 `0` 并重启刷新服务。GitHub Actions 没有配置这些通知密钥，因此 Actions 构建保持 dry-run。

Telegram 请求超时后无法判断服务端是否已接收；程序只在收到成功响应后记入去重状态，后续刷新会重试未确认事件，因此极端网络故障下可能重复一条通知。

## 自动更新

GitHub Actions 在默认分支 `main` 上每 **5 分钟**刷新一次。工作流文件是 `.github/workflows/refresh-pages.yml`，cron 为 `*/5 * * * *`（UTC）。这是 GitHub Actions 允许的最短间隔。定时在该文件进入 `main` 之后才会开始，不依赖本机。

每次运行：

1. `npm ci`。依赖在 `package.json`：`ethers`，以及 SheetJS `xlsx` 的 tarball URL。
2. `node publish.mjs`。只读增量索引，口径与线上一致：业绩 = 认购 + 绑定 1000U；待领取 = `pendingUSDT` / `pendingTP` / `giftAccount`；大区为 TP团队（序号 2–101）、Moore团队（102–199）、公司账号（200 起）；重点地址单独计算独立业绩；定格切在北京时间 00:00。
3. 链上截止区块或新的定格日有变化时，用 `wrangler pages deploy` 发布构建出的 `site/` 到 Cloudflare Pages 项目 `tp-dashboard`（账号 `7561b56d30e5676bcb41c4ac059bcd55`，站点 https://tp-dashboard-aeg.pages.dev）。截止区块和定格日都没变则跳过部署。
4. Cloudflare 返回限流 `10429` 时，按 20 秒、45 秒、90 秒退避后再试。同一时间只允许一个工作流在跑。
5. 索引进度放在 Actions cache，并用名为 `tp-index-state` 的 artifact 做备份。包含 `data/raw_logs.json`、`data/block_times.json`、`data/state.json`、`data/pages_state.json`、`data/pending_start/`、`data/snapshots/`。这些文件留在 cache / artifact 里，不进 git。仓库没有历史索引，**第一次运行会从区块 136040000 做全量索引，可能要几分钟**。单次任务上限 30 分钟。之后每 5 分钟只补新区块。

公共 RPC 依次为 `https://bsc-rpc.publicnode.com`、`https://bsc-dataseed.bnbchain.org`、`https://1rpc.io/bnb`。调用失败时按现有顺序换下一个。链上只读。

### 三个视图（旧合约 / 新合约 / 全部）

Actions 每次运行一个 `node publish.mjs`：

1. 先刷新 `v2/`（新合约，独立索引，`v2/publish.mjs --no-deploy`，从不部署），输出 `v2/site`。
2. 再刷新旧合约索引，构建 `site/`，把 `v2/site` 复制到 `site/v2/`，`merge-all.mjs` 生成 `site/all/*`、`site/old/*`、根路径合并后的 `/summary.json` `/regions.json` `/snapshots/*` `/bot/*` 和 `site/404.html`（见 `ALL-VIEW.md`）。`TP_V2_SITE` 在 Actions 里自动指向 `v2/site`。
3. 旧合约或新合约截止区块变化时，只部署一次 Pages。缺少 `site/v2` 或 `site/all` 时拒绝部署，避免线上丢失视图。

`v2/` 的索引进度和旧合约一起放在 Actions cache / artifact（`index-state/v2/`）。`seed/` 只在缓存缺失时补齐（不会覆盖已有文件）。

RPC：`config.mjs` 会优先用环境变量 `BSC_RPC_PRIMARY`（付费节点，只放在 Actions secret `BSC_RPC_PRIMARY` 中），工作流需要把它传进环境：`BSC_RPC_PRIMARY: ${{ secrets.BSC_RPC_PRIMARY }}`。没有它时用公共节点；新合约不使用 publicnode。

### Actions secret

在 GitHub 仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加：

| 名字 | 用途 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token，需要对 Pages 项目 `tp-dashboard` 的写入权限（Account → Cloudflare Pages → Edit）。 |

把 token 的值只放在这个 secret 里。`CLOUDFLARE_ACCOUNT_ID` 写在工作流的普通环境变量里，值为账号 `7561b56d30e5676bcb41c4ac059bcd55`。

手动运行：GitHub → **Actions** → **Refresh TP dashboard** → **Run workflow** → 选择分支 `main` → **Run workflow**。需要无视“数据未变化”再部署一次时，勾选 `force_deploy`。本机已登录 GitHub CLI 时：

```bash
gh workflow run refresh-pages.yml --ref main
```

### 本机（可选）

盒子上的进程仍然可以单独跑。Actions 负责无人值守发布时，保持本机的 10 分钟循环停着，避免两处同时部署。

- 本地 API：`./start.sh`（默认端口 8899）
- 本机 10 分钟刷新+部署循环：`./start-pages-updater.sh`
- 手动刷新并部署：`node publish.mjs --force`
- 只重建、不部署：`node publish.mjs --no-deploy --no-index`

```bash
cd /workspace/tp-dashboard
./start.sh
./start-pages-updater.sh
```

本地 API 与 Pages 更新共用锁，不会并行跑两遍索引。

## 备注编辑密码
- Pages / Function 环境变量名：`NOTES_EDIT_TOKEN`（已写入该 Pages 项目的 production secret）
- 盒子上的副本（权限 600，不要提交、不要公开）：`/workspace/tp-dashboard/data/notes_edit_token`
- 在页面上编辑备注时会提示输入该密码，并暂存在当前浏览器 sessionStorage。

## 导出
`exports/tp_dashboard.xlsx`（含大区表）、`exports/*.csv`、`exports/regions*.csv`，以及 `exports/snapshots/YYYY-MM-DD.xlsx|csv` 和 `YYYY-MM-DD-regions.xlsx|csv`。站点上也提供同样的预生成文件。机器人可读 `https://tp-dashboard-aeg.pages.dev/bot/regions.json` 与 `/regions.json`。

## 链上只读
索引与刷新只调用 eth_getLogs / 区块头，不发送交易、不接触钱包。不要把本目录的 `wrangler.toml` 用于部署任何 Worker（尤其不要动 `cf-tgagnes`）。
