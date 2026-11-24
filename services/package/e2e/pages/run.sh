#!/bin/bash
# Runs the page operation tests against a combination that deploy.sh has brought up on the VM (D219). See README.md.
# usage: run.sh <combination> [arguments of playwright test]
# The accounts file is fetched to a folder outside the repository and removed afterwards; passwords are never printed.
set -eu
CONFIG=${1:?usage: run.sh <combination> [playwright arguments]}
shift
VM=${PT_VM:-gslab@192.168.200.63}
PORT=${PT_PORT:-18090}
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${PT_OUT:-${TMPDIR:-/tmp}/page-tests}
win() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
mkdir -p "$OUT"
ACCOUNTS=$OUT/accounts-$CONFIG.json

ssh -o BatchMode=yes "$VM" "cat ~/pt-$CONFIG/private/browser-accounts.json" > "$ACCOUNTS" || { echo "no accounts file on the VM: is pt-$CONFIG up? (deploy.sh up $CONFIG)" >&2; rm -f "$ACCOUNTS"; exit 1; }
chmod 600 "$ACCOUNTS"
ssh -o BatchMode=yes -o ExitOnForwardFailure=yes -N -L "127.0.0.1:$PORT:127.0.0.1:$PORT" "$VM" &
TUNNEL=$!
# The forward and the accounts file never outlive the run, whatever the result.
trap 'kill $TUNNEL 2>/dev/null || true; rm -f "$ACCOUNTS"' EXIT
for _ in $(seq 1 20); do
  if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then break; fi
  kill -0 $TUNNEL 2>/dev/null || { echo "the port forward to $VM could not be opened (is 127.0.0.1:$PORT already in use?)" >&2; exit 1; }
  sleep 0.5
done

cd "$HERE"
status=0
PT_CONFIG=$CONFIG PT_BASE_URL=http://127.0.0.1:$PORT PT_ACCOUNTS=$(win "$ACCOUNTS") PT_OUT=$(win "$OUT") \
  npx playwright test "$@" || status=$?
exit $status
