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
failed=0
# A stack this run brought up is taken down when the run is interrupted, too.
current=
trap 'if [ -n "$current" ]; then bash "$HERE/deploy.sh" down "$current" >> "$OUT/deploy-$current.log" 2>&1 || echo "$current: down after interruption failed" | tee -a "$summary"; fi; exit 130' INT TERM
for config in "$@"; do
  start=$SECONDS
  # A stack of this name that is already there is not this run's: it is neither replaced nor taken down.
  if ssh -o BatchMode=yes "${PT_VM:-gslab@192.168.200.63}" "test -e \$HOME/pt-$config"; then
    echo "$config: skipped, ~/pt-$config is already on the machine and was left as it is" | tee -a "$summary"; failed=1; continue
  fi
  rm -f "$OUT/report-$config.json"
  current=$config
  if bash "$HERE/deploy.sh" up "$config" > "$OUT/deploy-$config.log" 2>&1; then
    up=$((SECONDS - start))
    bash "$HERE/run.sh" "$config" > "$OUT/run-$config.log" 2>&1; status=$?
    counts=$(node "$HERE/summary.mjs" "$(cygpath -m "$OUT/report-$config.json" 2>/dev/null || echo "$OUT/report-$config.json")" 2>/dev/null | tail -1)
    echo "$config: up ${up}s, tests exit $status, $counts" | tee -a "$summary"
    [ "$status" -eq 0 ] || failed=1
  else
    echo "$config: deploy failed after $((SECONDS - start))s (see deploy-$config.log)" | tee -a "$summary"; failed=1
  fi
  bash "$HERE/deploy.sh" down "$config" >> "$OUT/deploy-$config.log" 2>&1 || { echo "$config: down failed (see deploy-$config.log)" | tee -a "$summary"; failed=1; }
  current=
done
exit $failed
