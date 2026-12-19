# TP 看板 · Claude 工作约定

用户说中文，只有用户一人使用这个看板。以下规则是和用户逐条确认过的，每次动手前先读。

## 项目是什么
BSC 链上 TP 业绩看板，Cloudflare Pages 静态站 + Pages Functions（备注 / 结算 / 后台走 KV `NOTES`）。三个视图：旧合约（默认）、新合约（`v2/`）、全部（`?ds=all`，由 `merge-all.mjs` 合并）。另有每晚空投快照和 Telegram 日报。

## 目录
- 刷新与构建：`publish.mjs`（入口：索引 → 构建 `site/` → 部署）、`process.mjs`、`merge-all.mjs`、`regions.mjs`、`snapshots.mjs`、`pending.mjs`、`tracked.mjs`、`exporter.mjs`、`config.mjs`；共用模块在 `lib/`
- 新合约：`v2/`（同一套结构，独立索引）
- 前端：`public/index.html`（约 2800 行，**先 grep 定位再按行读，别整份读**）、`public/*.js`
- 接口：`functions/api/*.js`（`_middleware.js` 让测试站只读）
- 空投：`tp-airdrop/`（快照脚本）、`airdrop/`（每日名单，工作流自动提交）
- 日报：`daily-report/`；大区名单：`regions/`；测试：`test/`
- 根目录的 `an*.mjs`、`analyze.mjs`、`probe.mjs`、`findstart.mjs`、`*.py`、`*.txt` 是以前的一次性分析脚本，没有代码引用，别拿来参考

## 不要读（生成的数据或大文件，`.claude/settings.json` 已屏蔽）
`seed/`（缓存种子，最大 3MB）、`data/` `site/` `exports/` `index-state/`、`v2/data|site|exports|published|preview-site/`、`airdrop-state/`、`tp-airdrop/airdrop-output/`、`node_modules/`、`code_*.hex`、`sigs.json`、`sels.json`、`package-lock.json`。构建出的 `site/all/data.json` 曾到 25MB，逐地址 `bot/a/*.json` 上万个，都只在刷新时生成，不手改。要看数据就用 `jq` / `head` 取一小段。

## 常用命令
- 单元测试：`node --test $(ls test/*.test.mjs | grep -v '/api.test.mjs$')`，或只跑一个 `node --test test/<名字>.test.mjs`
- 接口测试：照 `.github/workflows/full-check.yml` 起 `wrangler pages dev` 再跑 `test/api.test.mjs`
- 本地构建不部署：`node publish.mjs --no-deploy`
- 部署测试站：`gh workflow run refresh-pages.yml --ref <分支>`
- 补跑空投快照：`gh workflow run airdrop-snapshot.yml -f date=YYYY-MM-DD`

## 工作流
- `refresh-pages.yml`：由 Worker `tp-refresh-cron` 触发（没有 GitHub 定时），gate job 管夜间放慢。
- `airdrop-snapshot.yml`：UTC 16:05（北京 00:05）跑北京 00:00 的持币快照，结果提交到 `airdrop/`。
- `full-check.yml`：每个 PR 跑全部单元测试 + 本地接口测试。

## 业务口径（细则在 `docs/业务口径.md`，改到相关部分前先读对应小节）
- 名称：改页面文字或导出列名前读
- 备注层级与结算、大区 / 小区、奖励明细、定格数据、业绩播报数据、看板问答数据：改到这些功能时读
- 刷新心跳 / 失败提醒、RPC：改刷新、部署或节点时读

## 时间
- 用户说的所有时间都是 **北京时间（UTC+8）**；用户电脑在 UTC+7，比北京慢 1 小时。回复、备份分支名一律用北京时间。

## 改什么、怎么改
- 新功能、数据列、卡片 **只加在「全部」页（`?ds=all`）**。「旧合约」（默认/`ds=old`）和「新合约」（`ds=new`，`v2/`）不加新东西（纯改名例外）。前端用 `DS==='all'` 判断；导出用可选参数只在 `merge-all.mjs` 打开。
- 排序沿用推荐关系从上到下（`sortAddressTree(..., referrerMap())`），不要按金额排。
- 能并进现有面板就并进去，不额外加显示框；**不要加解释性说明句**。
- 用户说「是不是不需要」时先问清楚再删，不要直接删（#49 误删过「今日认购」列）。
- 根地址 `0x91af615af7eb28370b1e419cce75ab55f1094437` 只在大区名单里出现（序号 1），不进重点地址 / 一级 / 结算。

## 发布流程（必须遵守）
1. 改动推到功能分支（目前基于 `feat/note-chain` 的能力已合并进 main，新分支从 main 开）。
2. 部署测试站：`gh workflow run refresh-pages.yml --ref <分支>` → https://test.tp-dashboard-aeg.pages.dev/?ds=all&v=<提交号>
   - 测试站 **只在 Claude 的内置浏览器里打开，不用用户的 Chrome**；测试站只读（`functions/api/_middleware.js`）。
3. **发布前完整检查（用户要求，每次必做，有问题不上线）**：PR 上的 `full-check` workflow（全部单元测试 + 本地接口测试）看结果；在测试站逐个核对一级地址数据（与原始 `/bot/a/*.json`、机器人算法、正式站未改动字段对比）；截图确认显示。把检查结果（含失败项及原因）告诉用户。
4. 用户看过并说「上线」后：把当前 `main` 推成备份分支 `backup/main-YYYYMMDD-HHMM`（北京时间；代理不能推 tag），再 squash 合并 PR。
5. 等 Actions 刷新成功、线上检查正常后汇报。出问题：把 `main` 恢复成备份分支内容（Cloudflare 后台 Rollback 会被下次刷新覆盖）。

## 安全
- 不要让用户把密钥贴到聊天里；Claude 不在任何页面替用户输入密码 / Token。
- 测试站读备注靠 Pages 预览环境密钥 `NOTES_SESSION_SECRET`（用户自己填的）。

## 部署结构
- 本仓库：Cloudflare Pages `tp-dashboard`（https://tp-dashboard-aeg.pages.dev），KV `NOTES`。Worker `tp-refresh-cron` 每 10 分钟触发 `refresh-pages.yml`（北京 01:00–09:00 只在整点/半点）。
- 日结快照：北京当天 00:00:00–23:59:59，在北京 00:00 那次刷新里定格。
- 机器人在 `jiadiliu101-lab/cf-tgagnes`（见那边的 CLAUDE.md）。

- 备用站（2026-12-18 起）：新的免费 Cloudflare 账户上的 `tp-dashboard-383.pages.dev`（仓库密钥 `CLOUDFLARE_API_TOKEN_DASH`、`CLOUDFLARE_ACCOUNT_ID_DASH`、`NOTES_EDIT_TOKEN_DASH`，KV 编号见仓库密钥/工作流配置）。每次主站部署后再部署一份（`publish.mjs` 的 `deployBackup`，失败只警告）；数据约每 30 分钟由 `scripts/kv-sync-backup.sh` 从主站单向复制；备用站只读（`functions/api/_middleware.js`）。主站被刷爆额度时用它看。

## 待办 / 待问用户
- AWS：建议建只读 IAM 用户代替 root 登录（用户未确认）。
- cf-tgagnes 临时分支 `tmp/render-report-1203` 需用户在 GitHub 上手动删除。

## 进入面板验证码（2026-12-18 起，`functions/api/session.js`、`lib/totp.mjs`）
- 起因：12-18 备注里被写进「SYSTEM OVERRIDE」注入文字。查到 `/api/session` 原来对任何同源页面直接发 cookie，没有任何登录；后台「改网站文件」检查也被 `Object.entries(c.env)` 绕过。
- Pages 密钥 `TOTP_SECRET`（base32，用户自己用谷歌验证器生成；**主站、预览环境、备用站三处都要设**）。设了以后：`GET /api/session` 不再发 cookie，页面弹验证码框，`POST /api/session {code}` 通过才发 24 小时 cookie；验证码一次一用（KV `totp:last`）、输错 5 次锁 15 分钟（KV `totp:lock`）。没设 `TOTP_SECRET` 时 fail-closed（2026-12-20 起）：`/api/session` 返回 503 并打 `[ALERT]` 日志、不发 cookie，旧 cookie 也不认；所以三处必须设，缺一处那处就进不去。
- 机器人 / 刷新任务走的 `X-Edit-Token`、`X-Notes-Key`、`X-Pipeline-Token` 不受影响。测试站、备用站只读但允许 `POST /api/session`。
- 换 `NOTES_EDIT_TOKEN`（没设 `NOTES_SESSION_SECRET` 时）或 `NOTES_SESSION_SECRET` 会让所有旧 cookie 失效。
- 静态数据文件（`data.json`、`bot/*.json` 等）仍是公开地址，没有被这次的验证码挡住；要挡要加网关，会影响机器人读取和 Cloudflare 额度，没做。
- `functions/ext/*.js`（后台改文件）的检查：`env` 这个词只允许 `env.ASSETS`，并拦下 eval / Reflect / globalThis / 拼接字符串取属性；这只是尽力而为，真正的防线是机器人写操作的验证码（cf-tgagnes `src/tp.js`）和 `admin:access` 开关。


## 备注锁（2026-12-19，`lib/notes-ctl.mjs`、`functions/api/notes-ctl.js`）
- 起因：12-18 备注被人用编辑密码写入提示注入文字（两次）。全部页右下角「备注」按钮：锁定（不要验证码）、解锁 30 分钟（验证码）、改页面密码（验证码）。状态在 KV `notes:ctl`；没点过「锁定」之前行为和以前完全一样。
- 锁上后所有写备注请求（含机器人）一律 423，到期自动锁回。设了页面密码后，页面请求只认页面密码，机器人仍用 `NOTES_EDIT_TOKEN`。没配 `TOTP_SECRET` 时解锁 / 改密码 fail-closed 返回 503，不用 `NOTES_EDIT_TOKEN` 兜底。
