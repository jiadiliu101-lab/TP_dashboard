# TP dashboard – NEW contracts (isolated, not live)

Created 2026-11-30 (UTC+7). Nothing here deploys: publish.mjs exits unless `--no-deploy`, deployPages() throws, wrangler.toml renamed.

New contracts (deployer/owner/root 0x91af…4437, unchanged), deployed 2026-11-30 04:59:09–04:59:27 UTC+7, blocks 136498552–136498591.
New foundation (SUB.foundation()): 0xb17e0b4134d83bec947c18281489ce31e16e8d1b. USDT unchanged.

Refresh (local only):  node publish.mjs --no-deploy      # index tail + process + site/ + exports/
Preview (old at /, new at /v2/, switcher index):  ./build-preview.sh ; serve preview-site/ (e.g. python3 -m http.server 8797 --bind 127.0.0.1)
Switch: ?ds=old | ?ds=new (also remembered in localStorage 'tpDS'). Each view fetches only its own data.json / snapshots / exports.

V2 processing differences (process.mjs):
- Admin migration 05:00–05:35 UTC+7 re-emitted BOUND (2110), SUBSCRIBED (1819 = 20,140U) and NODE_A (75 × 1000U) with no USDT paid.
  These are typed bind_migrated / sub_migrated / node_migrated, kept for the referral tree, and EXCLUDED from 业绩/今日 totals (summary.migration).
- Real deposits = SUBSCRIBED/NODE_A in a tx that moved USDT into a project contract.
- New NODE_A word0 is a discounted value (970.87 for a 1000U payment); node amount uses the USDT actually paid into BIND.
- FOUNDATION from config.mjs; pending-start before deployment = 0.
- RPC: BSC_RPC_PRIMARY (env only, never on disk) → 1rpc → dataseed. publicnode excluded (returned 0 logs for 136490000–136499999).
