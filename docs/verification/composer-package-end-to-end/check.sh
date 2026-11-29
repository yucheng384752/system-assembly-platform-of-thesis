#!/bin/bash
# Against the stack pt-<name> that deploy.sh has brought up from the screen-made package (README.md): checks the forms,
# uploads the de-identified UT files (../system-forms-from-composer/upload_only.py: creates and changes no form), then
# looks at the system in a browser (look.mjs).
# usage: check.sh <name> <workflow.aov.json of the package> <folder of de-identified UT forms> [look]
#   look: only the browser part (the files are not uploaded a second time)
# EXPECT: accepted files and records the upload must give, per folder, as folder=accepted/files/records; default: the
#   counts of the de-identified UT files (126 of 128 files, section 9 of ../ut-deidentified-system-run/README.md).
#   Any other count fails the check.
# The accounts are fetched to a private folder outside the repository; the folder and the port forward are removed
# when the run ends, however it ends. Passwords are never printed.
set -eu -o pipefail
umask 077
NAME=${1:?usage: check.sh <name> <workflow.aov.json> <data folder>}
WORKFLOW=${2:?usage: check.sh <name> <workflow.aov.json> <data folder>}
DATA=${3:?usage: check.sh <name> <workflow.aov.json> <data folder>}
case "$NAME" in *[!a-z0-9-]*) echo "the name '$NAME' may hold only a-z, 0-9 and -" >&2; exit 2 ;; esac
EXPECT=${EXPECT:-P1=14/14/14 P2=13/14/260 P3=99/100/354}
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
if [ "${4:-}" != look ]; then
  "$PYTHON" "$(win "$HERE/../system-forms-from-composer/upload_only.py")" "http://127.0.0.1:$PORT" "$(win "$ACCOUNTS")" "$(win "$WORKFLOW")" \
    "$(win "$DATA")" "$(win "$HERE/results/upload.json")" || status=$?
  # upload_only.py fails only on the form definitions: the uploads are held against EXPECT here.
  node -e "const got = Object.fromEntries(require(process.argv[1]).uploads.map(u => [u.folder, u.accepted + '/' + u.files + '/' + u.records]));
    const want = Object.fromEntries(process.argv[2].split(' ').map(pair => pair.split('=')));
    const wrong = [...new Set([...Object.keys(want), ...Object.keys(got)])].filter(folder => got[folder] !== want[folder]);
    for (const folder of wrong) console.error('uploads of ' + folder + ': ' + got[folder] + ' (accepted/files/records), expected ' + want[folder]);
    process.exit(wrong.length ? 1 : 0)" "$(win "$HERE/results/upload.json")" "$EXPECT" || status=$?
fi
node "$(win "$HERE/look.mjs")" "http://127.0.0.1:$PORT" "$(win "$ACCOUNTS")" "$(win "$HERE/results/look.json")" "$(win "$HERE/shots")" || status=$?
exit $status
