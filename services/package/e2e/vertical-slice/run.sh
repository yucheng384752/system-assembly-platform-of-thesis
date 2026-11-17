#!/bin/bash
# Development-machine side of the vertical-slice check (checkpoint four, docs/form-table-data-contract.md section 5).
# The values below are this machine's; change them before use. See README.md.
# usage: run.sh build | ship | license | start | check [args of slice_e2e.py] | address
set -eu
VM=${SLICE4_VM:-gslab@192.168.200.63}
OUT=${SLICE4_OUT:-/c/Users/gslab/AppData/Local/Temp/repro-sub/slice}          # assembled package, outside the repository
KEYS=${SLICE4_KEYS:-/c/Users/gslab/AppData/Local/Temp/repro-sub/slice-keys}   # throwaway test keys, outside the repository
PYTHON=${PREVIEW_PYTHON:-C:/Users/gslab/AppData/Local/Temp/repro-sub-venv/Scripts/python.exe}
PORT=${SLICE4_PORT:-18080}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../../.." && pwd)
RECIPE=$HERE/recipe.json
remote() { ssh -o BatchMode=yes "$VM" "$@"; }
win() { cygpath -m "$1" 2>/dev/null || echo "$1"; }

case "$1" in
build)
  rm -rf "$OUT"
  (cd "$REPO" && PREVIEW_PYTHON="$PYTHON" node services/package/assemble-system.mjs "$(win "$OUT")" --recipe "$(win "$RECIPE")" \
    && node services/package/bundle-frontend.mjs "$(win "$OUT")")
  ;;
ship)
  # Refuses to touch a stack that is already there: its volumes hold the data this check is about.
  remote 'test ! -e ~/slice4 || { echo "~/slice4 exists; remove the stack first (README.md)" >&2; exit 1; }; mkdir -p ~/slice4/pkg ~/slice4/engine ~/slice4/e2e ~/slice4/trust'
  tar -C "$OUT" -czf - . | remote 'tar -C ~/slice4/pkg -xzf -'
  tar -C "$REPO/services/installer/engine" --exclude __pycache__ --exclude wizard_static -czf - . | remote 'tar -C ~/slice4/engine -xzf -'
  tar -C "$HERE" --exclude __pycache__ -czf - . | remote 'tar -C ~/slice4/e2e -xzf -'
  tar -C "$REPO/services/package/e2e" -czf - client_address_e2e.py | remote 'tar -C ~/slice4/e2e -xzf -'
  remote 'cat > ~/slice4/e2e/attempt-settings.json' < "$REPO/docs/thesis-case/form-analysis-install-settings.example.json"
  ;;
license)
  # A throwaway root key, a 24-hour subkey and a license bound to the hashed hardware sources of the machine and to
  # this package's manifest. The passphrase is made here and never printed.
  mkdir -p "$KEYS"
  [ -f "$KEYS/pass.txt" ] || "$PYTHON" -c "import secrets, sys; open(sys.argv[1], 'w').write(secrets.token_urlsafe(24))" "$(win "$KEYS/pass.txt")"
  [ -f "$KEYS/root/signing-private-key.pem" ] || (cd "$REPO" && node scripts/security/generate-keys.mjs --out-dir "$(win "$KEYS/root")" >/dev/null)
  rm -rf "$KEYS/sub" "$KEYS/license"
  remote 'sh ~/slice4/e2e/up.sh fingerprints' > "$KEYS/fingerprints.json"
  kits=$("$PYTHON" -c "import json, sys; print(','.join(json.load(open(sys.argv[1], encoding='utf-8'))['enabledKits']))" "$(win "$RECIPE")")
  expires=$("$PYTHON" -c "import datetime; print((datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=30)).strftime('%Y-%m-%dT%H:%M:%SZ'))")
  (cd "$REPO" \
    && node scripts/security/issue-subkey.mjs --root-key "$(win "$KEYS/root/signing-private-key.pem")" --client-name slice4 \
         --passphrase-file "$(win "$KEYS/pass.txt")" --out-dir "$(win "$KEYS/sub")" \
    && node scripts/security/issue-license.mjs --key "$(win "$KEYS/sub/subkey.enc.pem")" --certificate "$(win "$KEYS/sub/subkey.cert.json")" \
         --passphrase-file "$(win "$KEYS/pass.txt")" --root-public-key "$(win "$KEYS/root/signing-public-key.pem")" \
         --fingerprints "$(win "$KEYS/fingerprints.json")" --manifest "$(win "$OUT/system-manifest.json")" --client-name slice4 \
         --recipe slice4-vertical --enabled-kits "$kits" --expires-at "$expires" --out-dir "$(win "$KEYS/license")")
  remote 'cat > ~/slice4/license.lic' < "$KEYS/license/license.lic"
  remote 'cat > ~/slice4/trust/root.pem' < "$KEYS/root/signing-public-key.pem"
  ;;
start)
  remote "SLICE4_PORT=$PORT sh ~/slice4/e2e/up.sh env && sh ~/slice4/e2e/up.sh license && sh ~/slice4/e2e/up.sh start"
  ;;
check)
  shift
  remote "python3 ~/slice4/e2e/slice_e2e.py $*"
  ;;
address)
  shift
  remote "python3 ~/slice4/e2e/client_address_e2e.py $*"
  ;;
*)
  echo "usage: run.sh build | ship | license | start | check [args] | address [args]" >&2
  exit 2
  ;;
esac
