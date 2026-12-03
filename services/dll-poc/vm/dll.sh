#!/bin/sh
# D245 measurement (M1 to M5), test machine. Beside services/package/e2e/upgrade/vm.sh, whose installation it measures:
# the system is installed with vm.sh (bundle, pack, install) and this script only adds the modules and the patches.
# Signs with the test root key under ~/upg/keys (the key the installed backend trusts); no private key leaves the machine.
# Layout (README.md section "VM"): ~/dll/repo = a snapshot of this branch, ~/dll/prep = the output of prepare.mjs,
# ~/dll/modules = the module directory the backend reads (read-only mount), ~/dll/work = signed patches, ~/dll/logs.
#
# usage: dll.sh setup                       the override (modules, entry point), backend recreated once; prints the seconds
#                                           DLL_REFUSAL=serve-base: a refused module is left out instead of failing the
#                                           self-check (written into the override: vm.sh compose runs under sudo)
#                                           DLL_STATE_FILE=<path in the container>: the backend remembers the list it last
#                                           accepted and refuses an older one. Off by default: the measurement steps go
#                                           back to m1-1.0.0 by installing it again, which that check refuses.
#        dll.sh sign <file> [<key>]         <file>.sig: RSA-PSS-SHA256, salt 32, base64, as scripts/security and license.py
#        dll.sh install-lock <name> [<key>] signs ~/dll/prep/locks/<name>.lock.json and puts it in place (previous kept)
#        dll.sh restore                     the previous list becomes current again
#        dll.sh restart                     restarts the backend only and waits until /healthz answers 200
#        dll.sh wait                        waits until /healthz answers 200 (at most DLL_WAIT seconds, default 300)
#        dll.sh apply <name>                signs ~/dll/prep/patches/<name>.json and applies it inside the backend (apply_main.py)
#        dll.sh measure <label> <dll.sh command...>   availability and writes around one command (M1, M2, M4, M5)
#        dll.sh routes                      whether the 1.1.0 route answers (M1 checks)
#        dll.sh evidence <file>             license, images and manifest hashes: unchanged across a swap or a patch
#        dll.sh compose <args...>           vm.sh compose with the override
set -eu
U=$HOME/upg
D=$HOME/dll
PORT=${UPG_PORT:-18090}
KEY=${DLL_KEY:-$U/keys/root/signing-private-key.pem}
E2E=$D/repo/services/package/e2e/upgrade
VM="sh $E2E/vm.sh"
OVERRIDE=$D/dll.override.yml
M=$D/modules
SELF=$(readlink -f "$0")

# The test machine has no curl: python3 (standard library) asks /healthz. "status" prints the code, "body" the answer.
healthz() {
  python3 -c '
import sys, urllib.error, urllib.request
port, what = sys.argv[1], sys.argv[2]
try:
    with urllib.request.urlopen("http://127.0.0.1:%s/healthz" % port, timeout=3) as answer:
        code, body = answer.status, answer.read()
except urllib.error.HTTPError as error:
    code, body = error.code, error.read()
except Exception as error:
    code, body = 0, type(error).__name__.encode()
print(code if what == "status" else body.decode("utf-8", "replace")[:400])
' "$PORT" "$1"
}
health() { healthz status; }
now() { date +%s.%N; }
since() { awk -v a="$1" -v b="$(now)" 'BEGIN { printf "%.2f", b - a }'; }

sign() {
  # $1 file, $2 private key. The signature is over the exact bytes; base64 on one line, as the loader and apply_patch read it.
  # Not a pipe: the exit code of a pipe is that of base64, and a key that cannot be read would leave an empty signature.
  rm -f "$1.sig.bin" "$1.sig.tmp"
  if ! openssl dgst -sha256 -sigopt rsa_padding_mode:pss -sigopt rsa_pss_saltlen:32 -sigopt rsa_mgf1_md:sha256 -sign "$2" -out "$1.sig.bin" "$1" \
      || [ ! -s "$1.sig.bin" ]; then
    rm -f "$1.sig.bin"
    echo "FAIL signing $1: no signature was written" >&2
    return 1
  fi
  # Every step is checked by hand: install-lock calls this on the left of ||, where set -e does not apply.
  if ! base64 -w0 "$1.sig.bin" > "$1.sig.tmp" || [ ! -s "$1.sig.tmp" ]; then
    rm -f "$1.sig.bin" "$1.sig.tmp"
    echo "FAIL signing $1: the signature could not be encoded" >&2
    return 1
  fi
  rm -f "$1.sig.bin"
  echo >> "$1.sig.tmp" || return 1
  mv "$1.sig.tmp" "$1.sig" || return 1
}

wait_ok() {
  limit=${DLL_WAIT:-300}; start=$(now)
  while [ "$(health)" != 200 ]; do
    if awk -v e="$(since $start)" -v l="$limit" 'BEGIN { exit !(e > l) }'; then echo "FAIL /healthz not 200 after ${limit}s: $(healthz body)"; return 1; fi
    sleep 0.2
  done
  echo "healthz 200 after $(since $start) s"
}

case "${1:-}" in
setup)
  # Everything the backend reads from here is read-only to it; uid 10001 in the container must be able to read it.
  mkdir -p $M $D/work $D/logs
  [ -d $M/logs-ops-kit ] || cp -r $D/prep/modules/. $M/
  chmod -R a+rX $M $D/work $D/repo/services/dll-poc
  cat > $OVERRIDE <<EOF
# D245 measurement only: the module directory and the patch entry point. MEASUREMENT ONLY, not part of any package.
services:
  backend:
    environment:
      MODULES_DIR: /system/modules
      MODULES_REFUSAL: ${DLL_REFUSAL:-fail}
      MODULES_STATE_FILE: "${DLL_STATE_FILE:-}"
    volumes:
      - $M:/system/modules:ro
      - $D/repo/services/dll-poc:/dll:ro
      - $D/work:/dll-work:ro
EOF
  t0=$(now)
  sh $SELF compose up -d --no-deps --force-recreate backend
  wait_ok
  echo "setup took $(since $t0) s"
  ;;
sign)
  sign "$2" "${3:-$KEY}"
  echo "signed $2"
  ;;
install-lock)
  src=$D/prep/locks/$2.lock.json
  [ -f "$src" ] || { echo "no such list: $src" >&2; exit 2; }
  tmp=$M/.modules.lock.json.tmp
  cp "$src" "$tmp"
  sign "$tmp" "${3:-$KEY}" || { rm -f "$tmp"; exit 1; }
  mv "$tmp.sig" $M/.modules.lock.sig.tmp
  # As module.mjs installLock: the current list is copied to prev (never moved away), then the signature and the list replace it by rename.
  # The list that is already current is not copied: installing it twice would leave nothing older to go back to.
  if [ -f $M/modules.lock.json ] && ! cmp -s "$tmp" $M/modules.lock.json; then
    cp $M/modules.lock.json $M/modules.lock.prev.json
    [ -f $M/modules.lock.sig ] && cp $M/modules.lock.sig $M/modules.lock.prev.sig
  fi
  mv $M/.modules.lock.sig.tmp $M/modules.lock.sig
  mv "$tmp" $M/modules.lock.json
  chmod a+r $M/modules.lock.json $M/modules.lock.sig
  echo "list $2 in place"
  ;;
restore)
  [ -f $M/modules.lock.prev.json ] || { echo "no previous list" >&2; exit 2; }
  # The previous list is removed only after it is in place as the current one.
  cp $M/modules.lock.prev.sig $M/.modules.lock.sig.tmp
  cp $M/modules.lock.prev.json $M/.modules.lock.json.tmp
  mv $M/.modules.lock.sig.tmp $M/modules.lock.sig
  mv $M/.modules.lock.json.tmp $M/modules.lock.json
  rm $M/modules.lock.prev.json $M/modules.lock.prev.sig
  chmod a+r $M/modules.lock.json $M/modules.lock.sig
  echo "previous list restored"
  ;;
restart)
  sh $SELF compose restart backend
  wait_ok
  ;;
wait)
  wait_ok
  ;;
apply)
  src=$D/prep/patches/$2.json
  [ -f "$src" ] || { echo "no such patch: $src" >&2; exit 2; }
  cp "$src" $D/work/$2.json
  sign $D/work/$2.json "${3:-$KEY}"
  chmod a+r $D/work/$2.json $D/work/$2.json.sig
  set +e
  sh $SELF compose exec -T backend python /dll/patch/apply_main.py /dll-work/$2.json
  code=$?
  set -e
  echo "EXIT $code"
  exit $code
  ;;
measure)
  # One line of the result table (MEASUREMENT.md section 4.4): availability from the watcher, writes from the writer.
  label=$2; shift 2
  log=$D/logs/$label; rm -rf $log; mkdir -p $log
  cd $E2E
  python3 upgrade_e2e.py watch $log/health.log & watcher=$!
  python3 upgrade_extra.py writer $log/writes.log $log/stop & writer=$!
  sleep ${DLL_LEAD:-5}
  t0=$(now)
  set +e
  sh $SELF "$@" > $log/command.out 2>&1
  code=$?
  set -e
  t1=$(now)
  wait_ok >> $log/command.out || true
  t2=$(now)
  sleep ${DLL_TAIL:-5}
  touch $log/stop; sleep 1; kill $watcher 2>/dev/null || true; wait $writer 2>/dev/null || true
  python3 - "$log" "$t0" "$t1" "$t2" "$code" <<'PY'
import json, sys
log, t0, t1, t2, code = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), int(sys.argv[5])
health = [(float(t), s) for t, s in (line.split() for line in open(log + "/health.log", encoding="utf-8") if line.strip())]
down = [t for t, s in health if s != "200"]
writes = [json.loads(line) for line in open(log + "/writes.log", encoding="utf-8")]
result = {"label": log.rsplit("/", 1)[-1], "exit": code, "commandSeconds": round(t1 - t0, 2), "untilHealthySeconds": round(t2 - t0, 2),
          "downSeconds": round(down[-1] - down[0] + 0.5, 1) if down else 0.0, "downProbes": len(down), "probes": len(health),
          "downFrom": round(down[0] - t0, 1) if down else None, "writesSent": len(writes),
          "writes200": sum(1 for w in writes if w["status"] == 200 and w["imported"] == 1),
          "writesOther": sorted({str(w["status"]) for w in writes if w["status"] != 200})}
print(json.dumps(result, ensure_ascii=False))
open(log + "/result.json", "w", encoding="utf-8").write(json.dumps(result, ensure_ascii=False, indent=2))
PY
  tail -3 $log/command.out
  echo "then: (cd $E2E && python3 upgrade_extra.py written $log/writes.log)"
  ;;
routes)
  cd $E2E
  python3 - <<'PY'
import upgrade_e2e as e
token = e.admin_token()
for path in ("/api/logs/files", "/api/logs/files/count"):
    status, body = e.call("GET", path, token)
    print(path, status, str(body)[:120])
PY
  ;;
evidence)
  # The license and the manifest as the running backend reads them, and the images of the installation.
  {
    sh $SELF compose exec -T backend sha256sum /system/license/license.lic /system/manifest/system-manifest.json
    sh $SELF compose images
  } > "$2"
  echo "evidence in $2"
  ;;
compose)
  shift
  $VM compose -f $OVERRIDE "$@"
  ;;
*)
  echo "usage: dll.sh setup|sign|install-lock|restore|restart|wait|apply|measure|routes|evidence|compose ..." >&2
  exit 2
  ;;
esac
