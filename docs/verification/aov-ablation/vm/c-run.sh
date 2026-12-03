#!/bin/bash
# 消融測試第二階段 C、B、E 組：一個變體的全新安裝一輪，在開發機上執行（Git Bash）。
# 用法：c-run.sh <變體的工作目錄，run.mjs 的輸出，裡面有 delivery/> <結果資料夾（repo 之外）> [要在各分頁找的字,以逗號分隔]
# 環境：PREVIEW_PYTHON（組裝程式需要）、PT_WORK（deploy.sh 的本機工作目錄，repo 之外）、ABL_ROOT（測試機上放去識別化資料與腳本的資料夾）。
# 步驟：deploy.sh up abl（原樣安裝交付包自己的系統）→ 測試機上上傳去識別化 UT 檔（upload_only.py）→ c-probe.py → 開瀏覽器看分頁（look.sh）
#       → deploy.sh down abl → 移除這個堆疊建置時留下的無標籤映像。每一步的秒數記在結果資料夾的 steps.txt。
# 任何一步失敗都繼續往下做到拆除為止，失敗記在 steps.txt。
# KEEP=1：做完不拆除（安裝失敗後要在測試機上補做步驟時用）；RESUME=1：堆疊已經在，跳過安裝，從上傳開始做到拆除。
set -u -o pipefail
VARIANT=${1:?用法：c-run.sh <變體的工作目錄> <結果資料夾> [要找的字,...]}
OUT=${2:?用法：c-run.sh <變體的工作目錄> <結果資料夾> [要找的字,...]}
WORDS=${3:-}
VM=${PT_VM:-gslab@192.168.200.63}
U=${ABL_ROOT:-/mnt/docker-data/abl}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../../.." && pwd)
DEPLOY=$REPO/services/package/e2e/pages/deploy.sh
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
case "$OUT/" in "$REPO"/*) echo "結果資料夾要在 repo 之外" >&2; exit 2;; esac
[ "${RESUME:-}" = 1 ] || : > "$OUT/steps.txt"
remote() { ssh -o BatchMode=yes "$VM" "$@"; }
step() { name=$1; shift; began=$SECONDS; "$@" > "$OUT/$name.txt" 2>&1; code=$?; echo "$name $((SECONDS - began))s exit=$code" | tee -a "$OUT/steps.txt"; return $code; }

# 測試機上已經有 ~/pt-abl 時，那不是這一輪建立的（deploy.sh up 會拒絕）：直接結束，不可走到下面的拆除把別人的堆疊刪掉。
# RESUME=1 是呼叫的人明說「那個堆疊是我的，接著做」，不在此限。連不上測試機也在這裡結束。
if [ "${RESUME:-}" != 1 ] && ! remote "test ! -e \$HOME/pt-abl"; then
  echo "測試機上已經有 ~/pt-abl（或連不上測試機）：沒有安裝，也沒有拆除任何東西。確定是自己的再用 RESUME=1，或先自己拆除" | tee -a "$OUT/steps.txt" >&2
  exit 2
fi
[ "${RESUME:-}" = 1 ] || remote "docker images -a -q --no-trunc | sort -u" > "$OUT/images-before.txt"
if [ "${RESUME:-}" = 1 ] || step up env PT_DELIVERY="$VARIANT/delivery" bash "$DEPLOY" up abl; then
  cat "$VARIANT/delivery/aov/workflow.aov.json" | remote "cat > $U/flows/c-current.json"
  tar -C "$HERE" -czf - c-probe.py | remote "tar -C $U/e2e -xzf -"
  # 這兩個檔每一輪共用同一個路徑：先刪掉上一輪的，這一輪的上傳或探測沒有寫出檔案時，才不會把上一輪的結果當成這一輪的收回來。
  remote "rm -f $U/results/c-upload.json $U/results/c-probe.json" || { echo "清不掉上一輪的結果檔，這一輪不收結果" | tee -a "$OUT/steps.txt"; exit 2; }
  rm -f "$OUT/probe.json" "$OUT/upload.json"
  step upload remote "python3 $U/e2e/upload_only.py http://127.0.0.1:${PT_PORT:-18090} \$HOME/pt-abl/private/browser-accounts.json $U/flows/c-current.json $U/data $U/results/c-upload.json"
  step probe remote "python3 $U/e2e/c-probe.py \$HOME/pt-abl $U/results/c-probe.json $U/data/P3/\$(ls $U/data/P3 | head -1) form-15"
  # 收不回來就不留下空檔，並記在 steps.txt：沒有 probe.json 或 upload.json 表示這一輪沒有這份結果。
  remote "cat $U/results/c-probe.json" > "$OUT/probe.json" 2>/dev/null || { rm -f "$OUT/probe.json"; echo "probe.json 沒有收回（這一輪沒有產生）" | tee -a "$OUT/steps.txt"; }
  remote "python3 -c \"import json;print(json.dumps([{k:u[k] for k in ('folder','code','files','accepted','records')} for u in json.load(open('$U/results/c-upload.json'))['uploads']]))\"" > "$OUT/upload.json" 2>/dev/null || { rm -f "$OUT/upload.json"; echo "upload.json 沒有收回（這一輪沒有產生）" | tee -a "$OUT/steps.txt"; }
  step look bash "$HERE/look.sh" abl "$OUT" "$WORDS"
  remote "docker ps -a --format '{{.Names}} {{.Status}}' | grep '^pt-'" > "$OUT/containers.txt"
  # 要找的字出現在系統包的哪些檔（映像檔除外）：設定值有沒有進到會執行的程式，看這裡
  if [ -n "$WORDS" ]; then
    for word in $(echo "$WORDS" | tr ',' ' '); do
      echo "== $word"; remote "cd \$HOME/pt-abl/pkg && grep -rl --exclude-dir=images --exclude-dir=node_modules -- '$word' . | sort | head -40"
    done > "$OUT/words-in-package.txt" 2>&1
  fi
else
  tail -5 "$OUT/up.txt"
  PT_WORK_DIR=${PT_WORK:-${TMPDIR:-/tmp}/pt-deploy}
  [ -f "$PT_WORK_DIR/abl/start.log" ] && tail -40 "$PT_WORK_DIR/abl/start.log" > "$OUT/start-log-tail.txt"
fi
if [ "${KEEP:-}" = 1 ]; then echo "KEEP=1：堆疊留著，沒有拆除" | tee -a "$OUT/steps.txt"; exit 0; fi
if remote "test -d \$HOME/pt-abl"; then step down bash "$DEPLOY" down abl; fi
# 這段時間測試機只有這個堆疊在建置：新出現的無標籤映像都是它留下的，逐層刪到沒有為止。
for _ in 1 2 3 4 5 6; do
  left=$(remote "docker images -f dangling=true -q --no-trunc | sort -u" | grep -v -x -F -f "$OUT/images-before.txt" | tr '\n' ' ')
  [ -n "$left" ] || break
  remote "docker rmi $left" >> "$OUT/down-images.txt" 2>&1 || true
done
remote "df -BM --output=avail /mnt/docker-data / | tail -2 | tr '\n' ' '" | sed 's/^/free: /' | tee -a "$OUT/steps.txt"
echo
