# 全部数据 view (?ds=all, /all/*)

Added 2026-11-30 (UTC+7). Rule shown on the page: 全部数据 = 旧合约 + 新合约真实新增，迁移导入不重复计算.

## Module
`merge-all.mjs` (self-contained). `buildAllView()` reads
- old dataset: `data/db.json` (built by this repo's process.mjs)
- new dataset: `$TP_V2_SITE/data.json` (default `/workspace/tp-dashboard-v2/published/current`; same dir that publish.mjs copies to site/v2)
and writes `site/all/`: `data.json`, `summary.json`, `regions.json`, `exports/{addresses,transactions,daily,regions,regions-today,regions-segments}.csv`, `exports/tp_dashboard.xlsx`, `snapshots/*`, `index.html` (redirect to `../?ds=all`). It appends an `/all/*` CORS/cache rule to `site/_headers`. It catches its own errors, so a failure never breaks the old/new views or the deploy.

Merge rules
- Personal per address (same wallet = one row): old + new REAL (v2 `personal*` already exclude migrated subs/nodes). Withdrawals, TP, pending likewise summed.
- Tree: new contract referrer (migrated tree == old tree, plus new binds); old referrer for the few old addresses not migrated. Team stats (directCount, directActive, teamCount, teamUsdt, ...) recomputed on merged personal totals.
- Transactions: old tx + new tx excluding `bind_migrated` / `sub_migrated` / `node_migrated`; each tagged `cs`=old|new, `typeCn` prefixed 旧合约· / 新合约·.
- Summary/today/daily/hourly/foundation recomputed from the merged tx; pending = old + new. `summary.check` asserts total == old total + new total.
- Regions: `attachRegions()` from regions.mjs on the merged rows (same segments config).
- Snapshots: Beijing days before 2026-11-30 = old snapshot files verbatim; later days rebuilt from merged tx once both datasets have frozen the day (pending = old + new snapshot pending).

## Telegram bot / daily report now read the merged data (added 2026-11-30 15:5x UTC+7, owner approved)
`buildAllView()` also writes `site/all/bot/*` (same shape as publish.mjs `buildBotFiles`: `a/<addr>.json`, `top.json`, `recent.json`, `daily.json`, `regions.json`, `snap-<date>.json`) and then promotes the merged files to the ROOT paths the cf-tgagnes Worker reads:
- `/summary.json`, `/regions.json`, `/snapshots/*`, `/bot/*` = 全部数据 (merged). `summary.contractSet === 'all'`.
- The old-only copies made by `buildSite()` are moved to `/old/summary.json`, `/old/regions.json`, `/old/snapshots/*`, `/old/bot/*`.
- The 旧合约 page view still loads root `/data.json` and `/exports/*` (old only) and reads frozen snapshots from `/old/snapshots/*` (`SNAPBASE` in index.html).
- Disable the promotion with env `TP_ALL_PROMOTE_ROOT=0` (then root stays old-only, /all/* still built).
- Standalone `node merge-all.mjs` is safe to re-run: if root already holds merged data it does not overwrite /old.
- No Worker change/redeploy was needed: the Worker reads the same paths and field names.

Daily report timing (cron 16:00 UTC = Beijing 00:00): at that moment the just-finished day is usually not frozen yet (snapshots freeze on the first refresh after 00:00, both loops every ~10 min), so the report uses the live path (`summary.todayBeijing.date === <date>` + `/regions.json`), exactly as before. Merged `todayBeijing` uses the EARLIER Beijing day while one dataset has rolled past 00:00 and the other has not, so that fallback keeps working in the mixed state. A merged snapshot for a day is built as soon as both the old snapshot and the v2 snapshot (in `$TP_V2_SITE/snapshots/`) exist.

Missing files: `buildAllView()` writes `site/404.html`. Before this, Pages served index.html with HTTP 200 for any missing path (SPA mode), so at 00:00 the cron's fetch of the not-yet-frozen `/snapshots/<date>.json` got HTML and the report aborted with `fetch-failed`. With 404.html those return 404 -> null -> live fallback.

## Hook (only change in publish.mjs)
- `import {buildAllView} from './merge-all.mjs';`
- last line of `buildSite()`: `buildAllView();`

GitHub Actions workflow: make sure `merge-all.mjs` is in the repo, and that the v2 dataset is available at the path given by `TP_V2_SITE` (or the default) before `buildSite()` runs. Standalone rebuild: `node merge-all.mjs`.

## Front end (public/index.html)
Third switch button 「全部」 (`?ds=all`, remembered in localStorage `tpDS`), BASE `all/`, banner with the rule and both cutoffs (北京时间 UTC+8). 旧合约 / 新合约 views unchanged.

Backup of the pre-change files: /workspace/tp-archive/pre-all-view-20261130-154432/
