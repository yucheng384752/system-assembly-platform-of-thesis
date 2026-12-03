#!/bin/sh
# 消融測試第二階段 D 組：一個表單變體的完整一輪，在測試機上執行。
# 前提：abl.sh 已把底（base，1.0.0）建好映像、打包、簽章；$U/pkgs/<名稱> 是「底加變體」組裝並併入交付包後的系統樹，
#       $U/flows/base.json 與 $U/flows/<名稱>.json 是兩份流程文件，$U/data 是去識別化的 UT 檔。
# 用法：d-run.sh <名稱>          從乾淨的底開始：安裝底、上傳、記錄、升級到變體、記錄、再上傳、記錄、移除
#       d-run.sh <名稱> ref      對照：不升級，只做安裝底、上傳、記錄、再上傳、記錄、移除（<名稱> 只當結果資料夾的名字）
# 結果在 $U/results/<名稱>/：只有數量、雜湊、狀態碼與系統的訊息，沒有資料值。每一步的秒數在 steps.txt。
set -eu
U=${ABL_ROOT:-/mnt/docker-data/abl}
N=$1
MODE=${2:-upgrade}
A="sh $U/e2e/abl.sh"
URL=http://127.0.0.1:${ABL_PORT:-18090}
ACC=$U/stack/private/browser-accounts.json
R=$U/results/$N
P="python3 $U/e2e/probe.py"
rm -rf $R && mkdir -p $R
step() { name=$1; shift; began=$(date +%s); "$@" > $R/$name.txt 2>&1 && code=0 || code=$?; echo "$name $(( $(date +%s) - began ))s exit=$code" | tee -a $R/steps.txt; }
upload() { python3 $U/e2e/upload_only.py $URL $ACC $U/flows/$1.json $U/data $R/$2.json; }

if [ "$MODE" != ref ]; then
  step bundle $A bundle $N 1.1.0 base
  step pack $A pack $N 1.1.0
fi
step install $A install base
grep -q '^EXIT 0' $R/install.txt || { echo "安裝底失敗"; tail -3 $R/install.txt; exit 1; }
step accounts $A accounts
step upload-before upload base upload-before
step seed-form-13 $P seed $URL $ACC $R/seed-form-13.json $U/data/P3 form-13 3
step seed-form-15 $P seed $URL $ACC $R/seed-form-15.json $U/data/P3 form-15 5
step link-before $P link $URL $ACC $R/link-before.json form-7 field_24 form-15 field_24
step snap-before $P snap $URL $ACC $R/snap-before.json "$A sql"
step dry-before $P dry $URL $ACC $R/dry-before.json $U/data/P3/$(ls $U/data/P3 | head -1) form-7
if [ "$MODE" != ref ]; then
  step upgrade $A upgrade $N
  step snap-after $P snap $URL $ACC $R/snap-after.json "$A sql"
  step links-after $P links $URL $ACC $R/links-after.json
  step dry-after $P dry $URL $ACC $R/dry-after.json $U/data/P3/$(ls $U/data/P3 | head -1) form-7
  flow=$N
  grep -q '^EXIT 0' $R/upgrade.txt || flow=base
else
  flow=base
fi
step upload-after upload $flow upload-after
step snap-final $P snap $URL $ACC $R/snap-final.json "$A sql"
step links-final $P links $URL $ACC $R/links-final.json
sudo docker ps -a --format '{{.Names}} {{.Image}} {{.Status}}' > $R/containers.txt
ls $U/opt > $R/install-dirs.txt 2>&1 || true
step wipe $A wipe
if [ "$MODE" != ref ]; then
  rm -rf $U/pkgs/$N $U/out/$N
  docker rmi composer-my-system-backend:1.1.0 >/dev/null 2>&1 || true
fi
df -BM --output=avail /mnt/docker-data / | tail -2 | tr '\n' ' ' | sed 's/^/free: /' | tee -a $R/steps.txt
echo
