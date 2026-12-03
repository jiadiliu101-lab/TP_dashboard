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

## 奖励明细（全部页「🎁 奖励明细」）
- 推荐奖励逐笔来自合约 `ReferralReward(address user, address referrer, uint8 level, uint256 amount)` 事件，`process.mjs` / `v2/process.mjs` 输出 `refRewards`，`merge-all.mjs` 合并（去掉新合约迁移导入副本），写到 `refrewards.json`。
- 直推奖励 100U 与下级 `node`（购买股东）在同一笔交易里。
- SUB 合约另有事件 `0x9695…(address indexed 得奖人, uint256 金额)` = 认购额 5%，同交易认购人即下级；收进 `refRewards`（`level:0, kind:'extra'`），页面标「额外 5%」。顶号老杨的 12.5 就是这个。
- 合格节点（`qualified`）的待领取还含节点池分红，没有逐笔事件，页面标「合格节点额外」。基金会地址（新 `0xb17e…`、旧 `0x3a2b…`）的事件金额直接转走，不进待领取。

## 发布流程（必须遵守）
1. 改动推到功能分支（目前基于 `feat/note-chain` 的能力已合并进 main，新分支从 main 开）。
2. 部署测试站：`gh workflow run refresh-pages.yml --ref <分支>` → https://test.tp-dashboard-aeg.pages.dev/?ds=all&v=<提交号>
   - 测试站 **只在 Claude 的内置浏览器里打开，不用用户的 Chrome**；测试站只读（`functions/api/_middleware.js`）。
3. 用户看过并说「上线」后：把当前 `main` 推成备份分支 `backup/main-YYYYMMDD-HHMM`（北京时间；代理不能推 tag），再 squash 合并 PR。
4. 等 Actions 刷新成功、线上检查正常后汇报。出问题：把 `main` 恢复成备份分支内容（Cloudflare 后台 Rollback 会被下次刷新覆盖）。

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
