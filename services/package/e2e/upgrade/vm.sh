#!/bin/sh
# Runs on the test machine (Docker, Python 3, passwordless sudo, Node under ~/upg/node, a repository snapshot under
# ~/upg/repo, test keys under ~/upg/keys). Each assembled system is in ~/upg/pkgs/<name>. See README.md.
# usage: vm.sh bundle <name> <version> [<name of the released package it upgrades>]
#        vm.sh pack <name> <version>
#        vm.sh install <name>
#        vm.sh upgrade <name>            (prints "EXIT <code>" last)
#        vm.sh plan-only <name>          (upgrade-plan only; prints "EXIT <code>")
#        vm.sh resolve                   (upgrade-resolve after a repair by hand; prints "EXIT <code>")
#        vm.sh compose <args...>         (against the installed version, as root)
set -eu
U=$HOME/upg
ID=upg
PORT=${UPG_PORT:-18090}
PREFIX=${UPG_EDGE_PREFIX:-10.255.79}
export PATH=$U/node/bin:$PATH
E="sh $U/repo/services/installer/install.sh"
KEY=$U/keys/root/signing-public-key.pem
state=/var/lib/$ID/install
fingerprint() { openssl pkey -pubin -in "$KEY" -outform DER | sha256sum | cut -c1-8; }
source_of() { echo "--system-id $ID --archive $U/out/$1/system.tar.gz --signature $U/out/$1/sig/system-package.sig.json --key $KEY --confirm-key-prefix $(fingerprint)"; }
license_for() {
  o=$U/out/$1
  exp=$(date -u -d '+30 days' +%Y-%m-%dT%H:%M:%SZ)
  printf '{"passphrase":"%s","expiresAt":"%s"}' "$(cat $U/keys/pass.txt)" "$exp" > $o/issue.json; chmod 600 $o/issue.json
  rm -f $o/license.lic
  $E issue-license $(source_of $1) --subkey $U/keys/sub/subkey.enc.pem --certificate $U/keys/sub/subkey.cert.json --input-file $o/issue.json --out $o/license.lic --json | tail -1 | cut -c1-120
}
case "$1" in
bundle)
  from=""; [ -n "${4:-}" ] && from="--upgrade-from $U/pkgs/$4/system-manifest.json"
  # The Kit tests the release gate runs come from the repository snapshot, so the next version needs its own (UPG_REPO).
  cd ${UPG_REPO:-$U/repo} && node services/package/bundle-images.mjs $U/pkgs/$2 --system-version $3 $from
  ;;
pack)
  d=$U/pkgs/$2; o=$U/out/$2
  rm -rf $o; mkdir -p $o
  cd $d && tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf - $(ls -A) | gzip -n > $o/system.tar.gz
  cd $U/repo && node scripts/security/sign-system-package.mjs --key $U/keys/root/signing-private-key.pem --archive $o/system.tar.gz \
    --manifest $d/system-manifest.json --system-id $ID --system-version $3 --out-dir $o/sig >/dev/null
  ls -la $o/system.tar.gz | awk '{print "archive bytes", $5}'
  ;;
install)
  o=$U/out/$2
  license_for $2
  rm -f $o/plan.json
  $E plan $(source_of $2) --license $o/license.lic --plan $o/plan.json --port $PORT --json | tail -1 | cut -c1-100
  sha=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['planSha256'])" $o/plan.json)
  python3 - "$o/input.json" "$PORT" "$PREFIX" <<'PY'
import json, os, secrets, sys
path, port, prefix = sys.argv[1:]
body = {"env": {"POSTGRES_USER": "sysuser", "POSTGRES_DB": "sysdb", "POSTGRES_PASSWORD": secrets.token_urlsafe(24),
                "SECRET_KEY": secrets.token_urlsafe(40), "ENTRY_PERMISSION_JWT_SECRET": secrets.token_urlsafe(40),
                "DEFAULT_TENANT_ID": "00000000-0000-4000-8000-000000000001", "HTTP_PORT": port, "EDGE_NETWORK_PREFIX": prefix},
        "admin": {"username": "admin", "password": secrets.token_urlsafe(18), "display_name": "Upgrade check"}}
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as stream:
    json.dump(body, stream)
# The admin's first password is needed by the check afterwards; the engine deletes the input file it reads.
fd = os.open(os.path.join(os.path.dirname(path), "..", "admin.json"), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as stream:
    json.dump(body["admin"], stream)
PY
  cp $o/plan.json $U/out/installed-plan.json
  $E apply --system-id $ID --plan $o/plan.json --plan-sha256 $sha --license $o/license.lic --input-file $o/input.json --json | tail -3 | cut -c1-200
  echo "EXIT $?"
  ;;
upgrade|plan-only)
  o=$U/out/$2
  license_for $2
  rm -f $o/upgrade-plan.json
  set +e
  $E upgrade-plan $(source_of $2) --license $o/license.lic --plan $U/out/installed-plan.json --upgrade-plan $o/upgrade-plan.json --json > $o/upgrade-plan.out 2>&1
  code=$?
  set -e
  if [ $code -ne 0 ] || [ "$1" = plan-only ]; then tail -1 $o/upgrade-plan.out | cut -c1-400; echo "EXIT $code"; exit 0; fi
  sha=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['planSha256'])" $o/upgrade-plan.json)
  set +e
  $E upgrade --system-id $ID --license $o/license.lic --plan $U/out/installed-plan.json --upgrade-plan $o/upgrade-plan.json --plan-sha256 $sha --json > $o/upgrade.out 2>&1
  code=$?
  set -e
  python3 - $o/upgrade.out <<'PY'
import json, sys
for line in open(sys.argv[1], encoding="utf-8"):
    try:
        event = json.loads(line)
    except ValueError:
        print(line.rstrip()[:300]); continue
    if event.get("status") in ("ok", "failed", "warn", "rolled-back") or "code" in event:
        print(event.get("step", "-"), event.get("status"), str(event.get("message", ""))[:260])
PY
  echo "EXIT $code"
  ;;
resolve)
  set +e
  out=$($E upgrade-resolve --system-id $ID --plan $U/out/installed-plan.json --json)
  code=$?
  echo "$out" | tail -1 | cut -c1-400
  echo "EXIT $code"
  ;;
compose)
  shift
  dir=$(sudo python3 -c "import json;s=json.load(open('$state/state.json'));print((s.get('current') or {}).get('installDir') or json.load(open('$U/out/installed-plan.json'))['target']['installDir'])")
  project=$ID-$(sudo python3 -c "import json;print(json.load(open('$state/state.json'))['installId'])")
  sudo docker compose -p $project --project-directory $dir/deployment --env-file $dir/.env -f $dir/deployment/docker-compose.yml -f $dir/compose.override.yml "$@"
  ;;
*)
  echo "usage: vm.sh bundle|pack|install|upgrade|plan-only|resolve|compose ..." >&2
  exit 2
  ;;
esac
