#!/bin/sh
# 消融測試第二階段 D 組（表單修改後升級）在測試機上執行的步驟。改寫自 services/package/e2e/upgrade/vm.sh：
# 同樣用安裝引擎的 plan、apply、upgrade-plan、upgrade，差別只有名稱與路徑（系統代號是交付包的 my-system，
# 所有東西都放在 $U 之下，包含安裝目錄、狀態目錄與信任目錄，拆除時只要移除這一個資料夾）。
# 測試機需要：Docker、Python 3、不需密碼的 sudo；$U/node（Node）、$U/repo（repo 的快照，含 scripts/security 需要的模組）、
# $U/keys（這次測試用的拋棄式金鑰，由 keys 步驟在測試機上產生，不離開測試機、不顯示）。
# 用法：abl.sh keys
#       abl.sh bundle <名稱> <版本> [<它要升級的已發行套件名稱>]
#       abl.sh pack <名稱> <版本>
#       abl.sh install <名稱>
#       abl.sh accounts                   （安裝後建立測試帳號，密碼只存在 $U/stack/private）
#       abl.sh upgrade <名稱>             （最後一行印出 EXIT <結束碼>）
#       abl.sh compose <參數...>          （對目前安裝的版本）
#       abl.sh sql <SQL>                  （在資料庫容器內唯讀查詢，輸出為不對齊的文字）
#       abl.sh wipe                       （移除目前安裝的系統：容器、資料卷、網路、安裝目錄、狀態；套件與金鑰留著）
set -eu
U=${ABL_ROOT:-/mnt/docker-data/abl}
ID=my-system
PORT=${ABL_PORT:-18090}
PREFIX=${ABL_EDGE_PREFIX:-10.255.80}
export PATH=$U/node/bin:$PATH
export TMPDIR=$U/tmp
E="sh $U/repo/services/installer/install.sh"
KEY=$U/keys/root/signing-public-key.pem
STATE=$U/state/install
DIRS="--state-dir $STATE --trust-dir $U/etc/trust --lock-file $U/tmp/installer.lock"
fingerprint() { openssl pkey -pubin -in "$KEY" -outform DER | sha256sum | cut -c1-8; }
source_of() { echo "--system-id $ID --archive $U/out/$1/system.tar.gz --signature $U/out/$1/sig/system-package.sig.json --key $KEY --confirm-key-prefix $(fingerprint)"; }
version_of() { python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['systemVersion'])" $U/pkgs/$1/system-manifest.json; }
license_for() {
  o=$U/out/$1
  exp=$(date -u -d '+30 days' +%Y-%m-%dT%H:%M:%SZ)
  printf '{"passphrase":"%s","expiresAt":"%s"}' "$(cat $U/keys/pass.txt)" "$exp" > $o/issue.json; chmod 600 $o/issue.json
  rm -f $o/license.lic
  $E issue-license $(source_of $1) $DIRS --subkey $U/keys/sub/subkey.enc.pem --certificate $U/keys/sub/subkey.cert.json --input-file $o/issue.json --out $o/license.lic --json | tail -1 | cut -c1-120
}
state_of() { sudo python3 -c "import json;s=json.load(open('$STATE/state.json'));print($1)"; }
compose() {
  dir=$(state_of "(s.get('current') or {}).get('installDir') or json.load(open('$U/out/installed-plan.json'))['target']['installDir']")
  project=$ID-$(state_of "s['installId']")
  sudo docker compose -p $project --project-directory $dir/deployment --env-file $dir/.env -f $dir/deployment/docker-compose.yml -f $dir/compose.override.yml "$@"
}
case "$1" in
keys)
  [ ! -e $U/keys/root ] || { echo "金鑰已存在"; exit 1; }
  umask 077
  python3 -c "import secrets, sys; open(sys.argv[1], 'w').write(secrets.token_urlsafe(24))" $U/keys/pass.txt
  cd $U/repo && node scripts/security/generate-keys.mjs --out-dir $U/keys/root >/dev/null
  node scripts/security/issue-subkey.mjs --root-key $U/keys/root/signing-private-key.pem --client-name $ID \
    --passphrase-file $U/keys/pass.txt --out-dir $U/keys/sub >/dev/null
  ls $U/keys/root $U/keys/sub
  ;;
bundle)
  from=""; [ -n "${4:-}" ] && from="--upgrade-from $U/pkgs/$4/system-manifest.json"
  cd $U/repo && node services/package/bundle-images.mjs $U/pkgs/$2 --system-version $3 $from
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
  $E plan $(source_of $2) $DIRS --install-dir $U/opt/$ID-$(version_of $2) --license $o/license.lic --plan $o/plan.json --port $PORT --json | tail -1 | cut -c1-100
  sha=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['planSha256'])" $o/plan.json)
  rm -rf $U/stack && mkdir -p $U/stack/pkg $U/stack/private && chmod 700 $U/stack/private
  echo "HTTP_PORT=$PORT" > $U/stack/pkg/.env
  python3 - "$o/input.json" "$PORT" "$PREFIX" "$U/stack/private/install-input.json" <<'PY'
import json, os, secrets, sys, uuid
path, port, prefix, admin_file = sys.argv[1:]
body = {"env": {"POSTGRES_USER": "sysuser", "POSTGRES_DB": "sysdb", "POSTGRES_PASSWORD": secrets.token_urlsafe(24),
                "SECRET_KEY": secrets.token_urlsafe(40), "ENTRY_PERMISSION_JWT_SECRET": secrets.token_urlsafe(40),
                "DEFAULT_TENANT_ID": str(uuid.uuid4()), "HTTP_PORT": port, "EDGE_NETWORK_PREFIX": prefix},
        "admin": {"username": "admin", "password": secrets.token_urlsafe(18), "display_name": "Ablation check"}}
for target, content in ((path, body), (admin_file, {"admin": body["admin"]})):
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as stream:
        json.dump(content, stream)
PY
  cp $o/plan.json $U/out/installed-plan.json
  set +e
  $E apply --system-id $ID $DIRS --plan $o/plan.json --plan-sha256 $sha --license $o/license.lic --input-file $o/input.json --json > $o/apply.out 2>&1
  code=$?
  set -e
  tail -2 $o/apply.out | cut -c1-300
  echo "EXIT $code"
  ;;
accounts)
  python3 $U/e2e/accounts.py $U/stack
  ;;
upgrade)
  o=$U/out/$2
  license_for $2
  rm -f $o/upgrade-plan.json
  set +e
  $E upgrade-plan $(source_of $2) $DIRS --install-dir $U/opt/$ID-$(version_of $2) --license $o/license.lic --plan $U/out/installed-plan.json --upgrade-plan $o/upgrade-plan.json --json > $o/upgrade-plan.out 2>&1
  code=$?
  set -e
  if [ $code -ne 0 ]; then tail -1 $o/upgrade-plan.out | cut -c1-600; echo "PLAN-EXIT $code"; echo "EXIT $code"; exit 0; fi
  sha=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['planSha256'])" $o/upgrade-plan.json)
  set +e
  $E upgrade --system-id $ID $DIRS --license $o/license.lic --plan $U/out/installed-plan.json --upgrade-plan $o/upgrade-plan.json --plan-sha256 $sha --json > $o/upgrade.out 2>&1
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
        print(event.get("step", "-"), event.get("status"), event.get("ts", ""), str(event.get("message", ""))[:900])
PY
  echo "EXIT $code"
  ;;
compose)
  shift
  compose "$@"
  ;;
sql)
  compose exec -T postgres sh -c 'psql -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$0"' "$2"
  ;;
wipe)
  # 只移除這個資料夾（$U）自己那一次安裝的 Compose 專案：名稱由這裡的狀態檔取得。系統代號相同的別的安裝
  # （專案名稱同樣以 my-system- 開頭）不可以動；狀態檔讀不到就不知道哪一個是自己的，容器、資料卷、網路一律不刪。
  if project=$ID-$(state_of "s['installId']" 2>/dev/null) && [ "$project" != "$ID-" ]; then
    mine="label=com.docker.compose.project=$project"
    for c in $(sudo docker ps -a -q --filter "$mine"); do sudo docker rm -f $c >/dev/null; done
    for v in $(sudo docker volume ls -q --filter "$mine"); do sudo docker volume rm $v >/dev/null; done
    for n in $(sudo docker network ls -q --filter "$mine"); do sudo docker network rm $n >/dev/null; done
    echo "left of $project:"; sudo docker ps -a --filter "$mine" --format '{{.Names}}'; sudo docker volume ls -q --filter "$mine"; sudo docker network ls --filter "$mine" --format '{{.Name}}'
  else
    echo "讀不到 $STATE/state.json 的 installId：不知道哪個 Compose 專案是這裡安裝的，容器、資料卷、網路都沒有刪"
  fi
  sudo rm -rf $U/opt $U/state $U/etc $U/stack $U/out/installed-plan.json
  echo "仍在的、名稱以 $ID- 開頭的容器（這一步沒有動它們）:"; sudo docker ps -a --format '{{.Names}}' | grep "^$ID-" || true
  ;;
*)
  sed -n '2,17p' "$0"
  exit 2
  ;;
esac
