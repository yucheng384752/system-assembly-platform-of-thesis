#!/bin/bash
# Against the stack pt-<name> that deploy.sh has brought up from the screen-made package (README.md): checks the forms,
# uploads the de-identified UT files (../system-forms-from-composer/upload_only.py: creates and changes no form), then
# looks at the system in a browser (look.mjs).
# usage: check.sh <name> <workflow.aov.json of the package> <folder of de-identified UT forms> [look]
#   look: only the browser part (the files are not uploaded a second time)
# The accounts are fetched to a private folder outside the repository; the folder and the port forward are removed
# when the run ends, however it ends. Passwords are never printed.
set -eu -o pipefail
umask 077
NAME=${1:?usage: check.sh <name> <workflow.aov.json> <data folder>}
WORKFLOW=${2:?usage: check.sh <name> <workflow.aov.json> <data folder>}
DATA=${3:?usage: check.sh <name> <workflow.aov.json> <data folder>}
VM=${PT_VM:-gslab@192.168.200.63}
PORT=${PT_PORT:-18090}
PYTHON=${PYTHON:-python}
HERE=$(cd "$(dirname "$0")" && pwd)
win() { cygpath -m "$1" 2>/dev/null || echo "$1"; }

PRIVATE=
TUNNEL=
cleanup() {
  if [ -n "$TUNNEL" ]; then kill "$TUNNEL" 2>/dev/null || true; wait "$TUNNEL" 2>/dev/null || true; fi
  [ -z "$PRIVATE" ] || rm -rf "$PRIVATE"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
PRIVATE=$(mktemp -d "${TMPDIR:-/tmp}/package-e2e-XXXXXX")
ACCOUNTS=$PRIVATE/accounts.json
ssh -o BatchMode=yes "$VM" "cat ~/pt-$NAME/private/browser-accounts.json" > "$ACCOUNTS" \
  || { echo "no accounts file on the machine: is pt-$NAME up?" >&2; exit 1; }
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then echo "127.0.0.1:$PORT is already in use" >&2; exit 1; fi
ssh -o BatchMode=yes -o ExitOnForwardFailure=yes -N -L "127.0.0.1:$PORT:127.0.0.1:$PORT" "$VM" &
TUNNEL=$!
ready=0
for _ in $(seq 1 40); do
  kill -0 "$TUNNEL" 2>/dev/null || { echo "the port forward to $VM ended before it was ready" >&2; exit 1; }
  if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then ready=1; break; fi
  sleep 0.5
done
[ "$ready" = 1 ] || { echo "the port forward to $VM was not ready after 20 seconds" >&2; exit 1; }

mkdir -p "$HERE/results"
status=0
[ "${4:-}" = look ] || "$PYTHON" "$(win "$HERE/../system-forms-from-composer/upload_only.py")" "http://127.0.0.1:$PORT" "$(win "$ACCOUNTS")" "$(win "$WORKFLOW")" \
  "$(win "$DATA")" "$(win "$HERE/results/upload.json")" || status=$?
node "$(win "$HERE/look.mjs")" "http://127.0.0.1:$PORT" "$(win "$ACCOUNTS")" "$(win "$HERE/results/look.json")" "$(win "$HERE/shots")" || status=$?
exit $status
