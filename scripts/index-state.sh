#!/usr/bin/env bash
# Move the incremental index between data/ and index-state/ for Actions cache
# and artifacts. Only the named index files are copied. Tokens, logs, locks,
# and pid files are refused.
set -euo pipefail

write_output() {
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    printf '%s\n' "$1" >> "$GITHUB_OUTPUT"
  fi
  printf '%s\n' "$1"
}

refuse_secret_names() {
  local root=$1
  [ -d "$root" ] || return 0
  local hit
  hit=$(find "$root" -type f \( -iname '*token*' -o -iname '*secret*' -o -name '.env' -o -name '.env.*' \) -print | head -n 1 || true)
  if [ -n "$hit" ]; then
    echo "Refusing to persist a secret-like filename under ${root}/." >&2
    exit 1
  fi
}

validate_core() {
  python3 - "$1" <<'PY'
import json, sys
from pathlib import Path
root = Path(sys.argv[1])

def load(name):
    try:
        return json.loads((root / name).read_text())
    except Exception:
        raise SystemExit(f"invalid {name}")

state, logs, times = load("state.json"), load("raw_logs.json"), load("block_times.json")
if not isinstance(state, dict) or "last" not in state:
    raise SystemExit("state.json missing last")
if not isinstance(logs, list):
    raise SystemExit("raw_logs.json is not a list")
if not isinstance(times, dict):
    raise SystemExit("block_times.json is not an object")
print(state["last"])
PY
}

copy_pages_state() {
  local src=$1 dest=$2
  if [ ! -s "$src/pages_state.json" ]; then
    return 0
  fi
  if python3 -c 'import json,sys
try:
    p=json.load(open(sys.argv[1]))
except Exception:
    sys.exit(1)
sys.exit(0 if isinstance(p, dict) else 1)' "$src/pages_state.json"; then
    cp -a "$src/pages_state.json" "$dest/pages_state.json"
  else
    echo "Skipping unreadable pages_state.json" >&2
  fi
}


copy_optional_json() {
  local src=$1 dest=$2
  if [ ! -s "$src" ]; then
    return 0
  fi
  if python3 -c 'import json,sys
try:
    json.load(open(sys.argv[1]))
except Exception:
    sys.exit(1)
' "$src"; then
    mkdir -p "$(dirname "$dest")"
    cp -a "$src" "$dest"
  else
    echo "Skipping unreadable JSON $src" >&2
  fi
}

copy_valid_json_tree() {
  local src=$1 dest=$2
  [ -d "$src" ] || return 0
  python3 - "$src" "$dest" <<'PY'
import json, shutil, sys
from pathlib import Path
src, dest = Path(sys.argv[1]), Path(sys.argv[2])
copied = 0
for path in src.rglob("*.json"):
    if not path.is_file():
        continue
    try:
        json.loads(path.read_text())
    except Exception:
        print(f"Skipping unreadable JSON {path.relative_to(src)}", file=sys.stderr)
        continue
    target = dest / path.relative_to(src)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, target)
    copied += 1
print(f"copied {copied} json files from {src} to {dest}")
PY
}

# New-contract (v2/) index lives in index-state/v2/ beside the old-contract index.
stage_v2() {
  local src=v2/data dest=index-state/v2
  if [ ! -s "$src/state.json" ] || [ ! -s "$src/raw_logs.json" ] || [ ! -s "$src/block_times.json" ]; then
    echo "No v2 index state to persist."
    return 0
  fi
  refuse_secret_names "$src"
  local last
  if ! last=$(validate_core "$src"); then
    echo "v2 index state failed validation; not persisted." >&2
    return 0
  fi
  rm -rf "$dest"
  mkdir -p "$dest"
  cp -a "$src/raw_logs.json" "$src/block_times.json" "$src/state.json" "$dest/"
  copy_optional_json "$src/pending_live.json" "$dest/pending_live.json"
  copy_optional_json "$src/refresh_meta.json" "$dest/refresh_meta.json"
  copy_valid_json_tree "$src/pending_start" "$dest/pending_start"
  copy_valid_json_tree "$src/snapshots" "$dest/snapshots"
  echo "Staged v2 index through block ${last}"
}

restore_v2() {
  local src=index-state/v2 dest=v2/data
  if [ ! -s "$src/state.json" ] || [ ! -s "$src/raw_logs.json" ] || [ ! -s "$src/block_times.json" ]; then
    echo "No v2 index state to restore. v2 indexes from its start block."
    return 0
  fi
  refuse_secret_names "$src"
  if ! validate_core "$src" >/dev/null; then
    echo "Cached v2 index state is invalid. v2 indexes from its start block."
    return 0
  fi
  mkdir -p "$dest"
  cp -a "$src/raw_logs.json" "$src/block_times.json" "$src/state.json" "$dest/"
  copy_optional_json "$src/pending_live.json" "$dest/pending_live.json"
  copy_optional_json "$src/refresh_meta.json" "$dest/refresh_meta.json"
  if [ -d "$src/pending_start" ]; then rm -rf "$dest/pending_start"; copy_valid_json_tree "$src/pending_start" "$dest/pending_start"; fi
  if [ -d "$src/snapshots" ]; then rm -rf "$dest/snapshots"; copy_valid_json_tree "$src/snapshots" "$dest/snapshots"; fi
  echo "Restored v2 index through block $(validate_core "$dest")"
}

install_bundle() {
  local src=$1
  if [ ! -s "$src/state.json" ] || [ ! -s "$src/raw_logs.json" ] || [ ! -s "$src/block_times.json" ]; then
    return 1
  fi
  refuse_secret_names "$src"
  if ! validate_core "$src" >/dev/null; then
    return 1
  fi
  mkdir -p data
  cp -a "$src/raw_logs.json" "$src/block_times.json" "$src/state.json" data/
  copy_pages_state "$src" data
  copy_optional_json "$src/pending_live.json" data/pending_live.json
  copy_optional_json "$src/balances.json" data/balances.json
  copy_optional_json "$src/refresh_meta.json" data/refresh_meta.json
  if [ -d "$src/pending_start" ]; then
    rm -rf data/pending_start
    copy_valid_json_tree "$src/pending_start" data/pending_start
  fi
  if [ -d "$src/snapshots" ]; then
    rm -rf data/snapshots
    copy_valid_json_tree "$src/snapshots" data/snapshots
  fi
  return 0
}

cmd_restore() {
  restore_v2
  if [ ! -s index-state/state.json ] || [ ! -s index-state/raw_logs.json ] || [ ! -s index-state/block_times.json ]; then
    echo "No index state to restore. This run indexes from the start block."
    exit 0
  fi
  if ! install_bundle index-state; then
    echo "Cached index state could not be installed. This run indexes from the start block."
    exit 0
  fi
  echo "Restored index through block $(validate_core data)"
}

cmd_fetch() {
  if [ -s index-state/state.json ]; then
    echo "Index cache is already present."
    exit 0
  fi
  if [ -z "${GITHUB_REPOSITORY:-}" ]; then
    echo "GITHUB_REPOSITORY is unset. Skipping artifact restore."
    exit 0
  fi
  export GH_TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
  if [ -z "${GH_TOKEN}" ]; then
    echo "No GitHub token. Skipping artifact restore."
    exit 0
  fi
  local id
  if ! id=$(gh api "repos/${GITHUB_REPOSITORY}/actions/artifacts?per_page=100&name=tp-index-state" \
      --jq '[.artifacts[] | select(.name=="tp-index-state" and .expired==false)] | sort_by(.created_at) | last | .id // empty'); then
    echo "Could not list index artifacts. Continuing without them."
    exit 0
  fi
  if [ -z "$id" ]; then
    echo "No previous index artifact. This run indexes from the start block."
    exit 0
  fi
  INDEX_FETCH_TMP=$(mktemp -d)
  trap 'rm -rf "${INDEX_FETCH_TMP:-}"' EXIT
  if ! curl -fsSL \
      -H "Authorization: Bearer ${GH_TOKEN}" \
      -H "Accept: application/vnd.github+json" \
      -H "X-GitHub-Api-Version: 2022-11-28" \
      -o "$INDEX_FETCH_TMP/state.zip" \
      "https://api.github.com/repos/${GITHUB_REPOSITORY}/actions/artifacts/${id}/zip"; then
    echo "Could not download index artifact ${id}. Continuing with a full index if needed."
    exit 0
  fi
  if ! python3 -c 'import zipfile,sys; zipfile.ZipFile(sys.argv[1])' "$INDEX_FETCH_TMP/state.zip"; then
    echo "Index artifact ${id} was not a zip. Continuing without it."
    exit 0
  fi
  python3 - "$INDEX_FETCH_TMP/state.zip" "$INDEX_FETCH_TMP/out" <<'PY'
import sys, zipfile
from pathlib import Path
dest = Path(sys.argv[2])
dest.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(sys.argv[1]) as zf:
    for info in zf.infolist():
        name = info.filename
        if name.startswith("/") or ".." in Path(name).parts:
            raise SystemExit(f"unsafe path in artifact: {name}")
    zf.extractall(dest)
PY
  local src=""
  if [ -s "$INDEX_FETCH_TMP/out/index-state/state.json" ]; then
    src="$INDEX_FETCH_TMP/out/index-state"
  elif [ -s "$INDEX_FETCH_TMP/out/state.json" ]; then
    src="$INDEX_FETCH_TMP/out"
  else
    local found
    found=$(find "$INDEX_FETCH_TMP/out" -type f -name state.json -print | head -n 1 || true)
    if [ -n "$found" ]; then
      src=$(dirname "$found")
    fi
  fi
  if [ -z "$src" ] || [ ! -s "$src/state.json" ] || [ ! -s "$src/raw_logs.json" ] || [ ! -s "$src/block_times.json" ]; then
    echo "Index artifact ${id} did not contain a complete index."
    exit 0
  fi
  rm -rf index-state
  mkdir -p index-state
  cp -a "$src/state.json" "$src/raw_logs.json" "$src/block_times.json" index-state/
  copy_pages_state "$src" index-state
  copy_optional_json "$src/pending_live.json" index-state/pending_live.json
  copy_optional_json "$src/balances.json" index-state/balances.json
  copy_optional_json "$src/refresh_meta.json" index-state/refresh_meta.json
  if [ -d "$src/pending_start" ]; then
    copy_valid_json_tree "$src/pending_start" index-state/pending_start
  fi
  if [ -d "$src/snapshots" ]; then
    copy_valid_json_tree "$src/snapshots" index-state/snapshots
  fi
  if [ -s "$src/v2/state.json" ]; then
    mkdir -p index-state/v2
    cp -a "$src/v2/state.json" "$src/v2/raw_logs.json" "$src/v2/block_times.json" index-state/v2/ 2>/dev/null || true
    copy_optional_json "$src/v2/pending_live.json" index-state/v2/pending_live.json
    copy_optional_json "$src/v2/refresh_meta.json" index-state/v2/refresh_meta.json
    if [ -d "$src/v2/pending_start" ]; then copy_valid_json_tree "$src/v2/pending_start" index-state/v2/pending_start; fi
    if [ -d "$src/v2/snapshots" ]; then copy_valid_json_tree "$src/v2/snapshots" index-state/v2/snapshots; fi
  fi
  refuse_secret_names index-state
  echo "Downloaded index artifact ${id} through block $(validate_core index-state)"
}

cmd_stage() {
  if [ ! -s data/state.json ] || [ ! -s data/raw_logs.json ] || [ ! -s data/block_times.json ]; then
    write_output "ready=false"
    echo "Index state files are absent. Nothing new to persist."
    exit 0
  fi
  refuse_secret_names data
  local last
  if ! last=$(validate_core data); then
    write_output "ready=false"
    echo "Index state failed validation. Previous cache is left unchanged." >&2
    exit 1
  fi
  rm -rf index-state
  mkdir -p index-state
  cp -a data/raw_logs.json data/block_times.json data/state.json index-state/
  copy_pages_state data index-state
  copy_optional_json data/pending_live.json index-state/pending_live.json
  copy_optional_json data/balances.json index-state/balances.json
  copy_optional_json data/refresh_meta.json index-state/refresh_meta.json
  copy_valid_json_tree data/pending_start index-state/pending_start
  copy_valid_json_tree data/snapshots index-state/snapshots
  stage_v2
  refuse_secret_names index-state
  write_output "ready=true"
  echo "Staged index through block ${last}"
}

cmd_prune() {
  if [ -z "${GITHUB_REPOSITORY:-}" ]; then
    echo "GITHUB_REPOSITORY is unset. Skipping artifact prune."
    exit 0
  fi
  export GH_TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
  if [ -z "${GH_TOKEN}" ]; then
    echo "No GitHub token. Skipping artifact prune."
    exit 0
  fi
  local ids
  if ! ids=$(gh api "repos/${GITHUB_REPOSITORY}/actions/artifacts?per_page=100&name=tp-index-state" \
      --jq '[.artifacts[] | select(.name=="tp-index-state")] | sort_by(.created_at) | reverse | .[3:] | .[].id'); then
    echo "Could not list artifacts to prune."
    exit 0
  fi
  if [ -z "$ids" ]; then
    echo "No old index artifacts to prune."
    exit 0
  fi
  local id
  for id in $ids; do
    echo "Deleting old index artifact ${id}"
    gh api --method DELETE "repos/${GITHUB_REPOSITORY}/actions/artifacts/${id}" >/dev/null || echo "Could not delete artifact ${id}"
  done
}

case "${1:-}" in
  restore) cmd_restore ;;
  fetch) cmd_fetch ;;
  stage) cmd_stage ;;
  prune) cmd_prune ;;
  *)
    echo "usage: index-state.sh restore|fetch|stage|prune" >&2
    exit 2
    ;;
esac
