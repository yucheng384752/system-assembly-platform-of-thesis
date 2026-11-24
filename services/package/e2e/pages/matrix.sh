#!/bin/bash
# Every combination of configs.json, one after another: deploy.sh up, run.sh, deploy.sh down (D219). See README.md.
# usage: matrix.sh [combination ...]      (no argument: all of them)
# A combination whose stack does not come up is reported and the next one is tried; its stack is taken down either way.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${PT_OUT:-${TMPDIR:-/tmp}/page-tests}
export PT_OUT=$OUT
mkdir -p "$OUT"
[ $# -gt 0 ] || set -- $(node -e "console.log(Object.keys(require(process.argv[1]).configs).join(' '))" "$(cygpath -m "$HERE/configs.json" 2>/dev/null || echo "$HERE/configs.json")")
summary=$OUT/matrix-summary.txt
: > "$summary"
for config in "$@"; do
  start=$SECONDS
  if bash "$HERE/deploy.sh" up "$config" > "$OUT/deploy-$config.log" 2>&1; then
    up=$((SECONDS - start))
    bash "$HERE/run.sh" "$config" > "$OUT/run-$config.log" 2>&1; status=$?
    counts=$(node "$HERE/summary.mjs" "$(cygpath -m "$OUT/report-$config.json" 2>/dev/null || echo "$OUT/report-$config.json")" 2>/dev/null | tail -1)
    echo "$config: up ${up}s, tests exit $status, $counts" | tee -a "$summary"
  else
    echo "$config: deploy failed after $((SECONDS - start))s (see deploy-$config.log)" | tee -a "$summary"
  fi
  bash "$HERE/deploy.sh" down "$config" >> "$OUT/deploy-$config.log" 2>&1 || echo "$config: down failed (see deploy-$config.log)" | tee -a "$summary"
done
