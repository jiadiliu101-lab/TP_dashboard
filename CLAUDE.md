# TP 看板 · Claude 工作约定

用户说中文，只有用户一人使用这个看板。以下规则是和用户逐条确认过的，每次动手前先读。

## 时间
- 用户说的所有时间都是 **北京时间（UTC+8）**；用户电脑在 UTC+7，比北京慢 1 小时。回复、备份分支名一律用北京时间。

## 改什么、怎么改
- 新功能、数据列、卡片 **只加在「全部」页（`?ds=all`）**。「旧合约」（默认/`ds=old`）和「新合约」（`ds=new`，`v2/`）不加新东西（纯改名例外）。前端用 `DS==='all'` 判断；导出用可选参数只在 `merge-all.mjs` 打开。
- 排序沿用推荐关系从上到下（`sortAddressTree(..., referrerMap())`），不要按金额排。
- 能并进现有面板就并进去，不额外加显示框；**不要加解释性说明句**。
- 用户说「是不是不需要」时先问清楚再删，不要直接删（#49 误删过「今日认购」列）。
- 根地址 `0x91af615af7eb28370b1e419cce75ab55f1094437` 只在大区名单里出现（序号 1），不进重点地址 / 一级 / 结算。

## 名称（全站统一，含页面和服务器导出的 Excel）
- 购买 1000U = **购买股东**，个数 = **股东 N 个**。
- **已领 U**（原「提现」）分三类：**直推奖励**（usdt_out from=BIND）、**推荐奖励领取**（from=SUB）、**求购市场**（from=BUY）。
- **已领 TP**（原「TP 到账」）分：认购领取 / 赠送领取 / 求购市场。
- 个人 / 伞下 / 小区；大区页用 A 方案（个人、小区分列，小区 = 伞下 − 下一名单地址的个人+伞下），不用「独立」。
- 求购成交 / 撤单事件没有买方，按（合约 + 订单号）从「求购订单创建」补买方。

## 备注层级与结算
- 公司 **只和一级结算**（机器人每日结算推送也只推一级），与备注添加时间无关。二级 / 三级并入所属一级，一级行可展开「账单」（按推荐关系计算结算期内伞下购买股东）。锁定的结算记录不改。
- 重点地址表默认只列一级，「显示二级/三级」开关默认关。一级的去重包含其二级 / 三级，只扣嵌套的其他一级。
- 备注自动显示上级链（「Steve（薛总 › CK·三级）」）；新备注保存为「二级：名字」/「三级：名字」，旧备注不改。

## 大区 / 小区（全部页，2026-12-05 起，用户定的规则）
- 重点地址表、定格数据一级表（含导出）：大区、小区都显示「股东 · 认购」小字并在导出里分列。大区 = 业绩最大的一条直推线（直推本人+其伞下），随业绩自动切换；小区 = 伞下 − 大区；只有 1 个直推时整个伞下是大区、小区 0（没有分支）；没有直推时都为 0（`bigLegOf` / `l2-frozen.js`）。
- **去重业绩不变**，仍按备注去重（个人 + 伞下 − 其下最近一层重点地址的个人+伞下），结算不受影响。
- 旧合约 / 新合约页的重点地址表仍是旧口径（按下级重点）；大区页（区域名单 A 方案）不变。机器人查询卡片同规则（cf-tgagnes `bigLegSplit`）。

## 奖励明细（全部页「🎁 奖励明细」）
- 推荐奖励逐笔来自合约 `ReferralReward(address user, address referrer, uint8 level, uint256 amount)` 事件，`process.mjs` / `v2/process.mjs` 输出 `refRewards`，`merge-all.mjs` 合并（去掉新合约迁移导入副本），写到 `refrewards.json`。
- 直推奖励 100U 与下级 `node`（购买股东）在同一笔交易里。
- SUB 合约另有事件 `0x9695…(address indexed 得奖人, uint256 金额)` = 认购额 5%，同交易认购人即下级；收进 `refRewards`（`level:0, kind:'extra'`），页面标「额外 5%」。顶号老杨的 12.5 就是这个。
- 合格节点（`qualified`）的待领取还含节点池分红，没有逐笔事件，页面标「合格节点额外」。基金会地址（新 `0xb17e…`、旧 `0x3a2b…`）的事件金额直接转走，不进待领取。

## 定格数据（全部页）子标签「业绩 / 求购挂单」（2026-12-04 起）
- 日期下拉第一项「总览 · 开始至现在」（含今日未定格）；业绩：合计卡片 + 每日表 + 一级地址业绩（同团队流水·全部一级口径）。
- 求购挂单：公司账号 = 备注为「公司」的一级 `0x2227…21ec` 及伞下（遇别的一级停）。卡片：公司挂求购 U（出价×数量，按挂单时间）/ 求购成交 / 到账 TP / 未成交，均分新旧合约。
- 求购总账（按一级，新合约 / 旧合约 / 新旧合计）：团队挂单（笔数/TP/U）、已成交（按成交时间）、未成交（截至定格时刻，撤单不算）、卖给公司 TP / 收到 U。用户口中的「认购挂单」= 求购挂单，和 10/50/100U 认购是两回事。
- 求购订单表（全部页）：有「卖方」列，按挂单时间倒序。

## 业绩播报数据（2026-12-09 起，全部页数据，给 cf-tgagnes 的 `tp-report-bot` 用）
- `lib/team-report.mjs`：每次刷新（publish.mjs 在 buildSite 之后）写 `all/bot/teams.json`（根目录 `bot/` 同一份）：每个有备注的地址（根除外）= [总业绩, 今日新增, 伞下已领, 团队卖出 TP]。范围 = 本人 + 伞下，遇到伞下另一个**一级**备注整条切掉（二级 / 三级不切）；伞下已领不含本人；卖出 TP 按卖方算、新旧合约都算。
- 刷新任务读备注：请求头 `X-Pipeline-Token` = `RPC_PIPELINE_TOKEN`（`lib/notes-auth.mjs` `pipelineRead`），**只对 GET /api/notes 有效**，不能写备注、不能改结算。没读到备注时 `notesOk:false`、不给数字，机器人这一轮不发。
- 用户 12-09 核对过：0xD6eB… 扣掉 0xfb1a… 一级线后总业绩 144,610、伞下已领 19,958.35、团队卖出 TP 5,966.49。

## 刷新心跳 / 失败提醒（2026-12-09 起）
- 刷新任务（refresh job）最后一步在正式站 main 上 POST `/api/refresh-status`（`lib/refresh-status.mjs`，KV 键 `sys:refresh`，需 `X-Pipeline-Token` = `RPC_PIPELINE_TOKEN`，只能写这一个键）；GET 公开（只有时间和成功 / 失败）。cf-tgagnes `src/dash-watch.mjs` 读它，连续 2 次失败或太久没成功就私聊主人。
- Pages 免费套餐每次部署最多 20,000 个文件：`publish.mjs` `pruneDuplicateAddressFiles` 部署前删掉 all / old / v2 下重复的 `bot/a`，日志打印 `site files=`，超过 19,000 报警（12-09 超限停更近 4 小时）。

## RPC（2026-12-05 起）
- 用户最在意：**每天北京 00:00 的日结定格必须准确**。00:00–00:39 的刷新一律走付费节点（`isDailyCutWindow`，`lib/rpc-mode-client.mjs`）。
- 其余时间按面板开关（现为「免费」）：日志 publicnode 主拉、drpc 核对（100 块一段）；drpc 不可用时换备用核对节点 NodeReal（仓库密钥 `TP_FREE_CHECK2_URL`，免费档 1,000 万 CU/月、150 CUPS），都不行才只让那一笔走付费。48.club 已改为只给最近 250 块，不能再用。
- 读待领取 / 区块（eth_call 等）用免费节点池 `CALL_POOL`（2026-12-05，`lib/rpc-router.mjs`）：publicnode、bloXroute、blastapi（批量 80）+ bnbchain×2、defibit、ninicoin（批量 15）。一个节点失败就换下一个（限流 / 超时的歇 60 秒），全部失败才这一笔走付费，连续 3 笔全失败才整轮切付费。`rpc_stats` 里 `retry_*` = 换节点次数（不是付费）。日志这条线（区块号 / getLogs）出问题只让日志走付费（`logsFallback`），读待领取照样走免费节点池；取区块号时一个节点限流就用另一个。
- 旧合约停用：`TP_OLD_FROZEN=1`，不查旧合约待领取（沿用最后结果），日志仍增量拉。
- 夜间：北京 03:00–10:00 只在整点刷新（workflow 的 gate job），手动 force_deploy 不受限。
- 统计：Actions 日志里的 `rpc_stats` 行（paid/free/fallbacks）。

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

## 待办 / 待问用户
- AWS：建议建只读 IAM 用户代替 root 登录（用户未确认）。
- cf-tgagnes 临时分支 `tmp/render-report-1203` 需用户在 GitHub 上手动删除。

## 看板问答数据（2026-12-09 起，全部页数据，给 cf-tgagnes 问答机器人 @openclaw562_bot 用）
- `lib/qa-stats.mjs`：每次刷新（publish.mjs 在 buildSite 之后）写 `all/bot/qa-stats.json`（根目录 `bot/` 同一份，约 10KB）：按北京日、按合约（new / old）汇总 认购 / 购买股东 / 注册 / 已领 U 三类 / 已领 TP 三类 / 求购挂单·成交（卖出 TP、卖方收到 U、手续费 TP）·撤单 / 转入基金会，另有当前未成交求购单、待领取。不需要备注。
- 用户 12-09 核对口径：新合约卖出 TP 累计 = 看板 buyOrderStats.filledAmount；每日总业绩 = `bot/daily.json`。
