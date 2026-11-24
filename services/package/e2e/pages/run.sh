#!/bin/bash
# Runs the page operation tests against a combination that deploy.sh has brought up on the VM (D219). See README.md.
# usage: run.sh <combination> [arguments of playwright test]
# The accounts are fetched to a private folder of this run outside the repository; the folder and the port forward
# are removed when the run ends, however it ends. Passwords are never printed.
set -eu -o pipefail
umask 077
CONFIG=${1:?usage: run.sh <combination> [playwright arguments]}
shift
VM=${PT_VM:-gslab@192.168.200.63}
PORT=${PT_PORT:-18090}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../../.." && pwd)
OUT=${PT_OUT:-${TMPDIR:-/tmp}/page-tests}
win() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
case "$OUT/" in "$REPO"/*) echo "PT_OUT must be outside the repository (got $OUT)" >&2; exit 2;; esac

# Registered before anything secret or in the background exists.
PRIVATE=
TUNNEL=
cleanup() {
  if [ -n "$TUNNEL" ]; then kill "$TUNNEL" 2>/dev/null || true; wait "$TUNNEL" 2>/dev/null || true; fi
  [ -z "$PRIVATE" ] || rm -rf "$PRIVATE"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
PRIVATE=$(mktemp -d "$OUT/private-XXXXXX")
ACCOUNTS=$PRIVATE/accounts.json
ssh -o BatchMode=yes "$VM" "cat ~/pt-$CONFIG/private/browser-accounts.json" > "$ACCOUNTS" \
  || { echo "no accounts file on the VM: is pt-$CONFIG up? (deploy.sh up $CONFIG)" >&2; exit 1; }

# The port must be free before the forward is opened: otherwise "the port answers" would say nothing about this run's
# forward, and the tests would run against whatever is listening there.
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then echo "127.0.0.1:$PORT is already in use; close what listens there or set PT_PORT" >&2; exit 1; fi
ssh -o BatchMode=yes -o ExitOnForwardFailure=yes -N -L "127.0.0.1:$PORT:127.0.0.1:$PORT" "$VM" &
TUNNEL=$!
ready=0
for _ in $(seq 1 40); do
  kill -0 "$TUNNEL" 2>/dev/null || { echo "the port forward to $VM ended before it was ready" >&2; exit 1; }
  if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then ready=1; break; fi
  sleep 0.5
done
[ "$ready" = 1 ] || { echo "the port forward to $VM was not ready after 20 seconds" >&2; exit 1; }

cd "$HERE"
# One run id for the whole run: a worker that restarts keeps the same form codes and lot numbers.
RUN=${PT_RUN:-$(date +%H%M%S)}
status=0
PT_RUN=$RUN PT_CONFIG=$CONFIG PT_BASE_URL=http://127.0.0.1:$PORT PT_ACCOUNTS=$(win "$ACCOUNTS") PT_OUT=$(win "$OUT") \
  npx playwright test "$@" || status=$?
exit $status
