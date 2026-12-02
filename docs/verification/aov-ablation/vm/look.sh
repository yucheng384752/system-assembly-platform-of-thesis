#!/bin/bash
# 消融測試第二階段 C、B、E 組：對 deploy.sh 帶起來的堆疊 pt-<名稱> 開一條埠轉送，取回測試帳號，執行 tabs.mjs，結束時不論成敗都
# 關掉轉送並刪掉帳號檔。做法取自 services/package/e2e/pages/run.sh。密碼不顯示。
# 用法：look.sh <名稱> <輸出資料夾（repo 之外）> [要在各分頁找的字,以逗號分隔]
set -eu -o pipefail
umask 077
NAME=${1:?用法：look.sh <名稱> <輸出資料夾> [要找的字,...]}
OUT=${2:?用法：look.sh <名稱> <輸出資料夾> [要找的字,...]}
WORDS=${3:-}
VM=${PT_VM:-gslab@192.168.200.63}
PORT=${PT_PORT:-18090}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../../.." && pwd)
win() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
case "$OUT/" in "$REPO"/*) echo "輸出資料夾要在 repo 之外（$OUT）" >&2; exit 2;; esac
PRIVATE=
TUNNEL=
cleanup() {
  if [ -n "$TUNNEL" ]; then kill "$TUNNEL" 2>/dev/null || true; wait "$TUNNEL" 2>/dev/null || true; fi
  [ -z "$PRIVATE" ] || rm -rf "$PRIVATE"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
PRIVATE=$(mktemp -d "$OUT/private-XXXXXX")
ssh -o BatchMode=yes "$VM" "cat ~/pt-$NAME/private/browser-accounts.json" > "$PRIVATE/accounts.json" \
  || { echo "測試機上沒有帳號檔：pt-$NAME 有帶起來嗎？" >&2; exit 1; }
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then echo "127.0.0.1:$PORT 已經有人在用" >&2; exit 1; fi
ssh -o BatchMode=yes -o ExitOnForwardFailure=yes -N -L "127.0.0.1:$PORT:127.0.0.1:$PORT" "$VM" &
TUNNEL=$!
ready=0
for _ in $(seq 1 40); do
  kill -0 "$TUNNEL" 2>/dev/null || { echo "埠轉送在就緒前結束" >&2; exit 1; }
  if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then ready=1; break; fi
  sleep 0.5
done
[ "$ready" = 1 ] || { echo "埠轉送 20 秒內沒有就緒" >&2; exit 1; }
node "$(win "$HERE/tabs.mjs")" "http://127.0.0.1:$PORT" "$(win "$PRIVATE/accounts.json")" "$(win "$OUT/tabs.json")" "$(win "$OUT/shots")" "$WORDS"
