# 量測計畫（D245）

狀態：**計畫，尚未在測試 VM 執行**。使用測試 VM 之前要先問 leader（VM 之後還要排消融測試與 UT 分析測試）。
本機已有的數字只供參考，列在第 5 節，不能當停機時間。

## 1. 要回答的問題

DLL 方式（模組冷替換、Recipe 差異包）相對於 D213 完整升級，是否在「AoV 更新」與「部分功能升級」兩種情境下：

1. 停機更短（或不停機）；
2. 套用更快；
3. 不需要重新簽發授權、不需要重建映像；
4. 資料一致；
5. 失敗注入都被擋下且有說明；
6. 回復更快、更可靠。

## 2. 基線：D213 完整升級（已實測，thread `20261118-upgrade.md`）

| 指標 | 數值 | 量法 |
|---|---|---|
| 停機時間 | 約 40 秒（升級開始後第 18 至 57 秒） | 每 0.5 秒查一次 `/healthz`（`services/package/e2e/upgrade/upgrade_e2e.py watch`） |
| 升級總時間 | 58 秒（含結構變更）；31 秒（無結構變更） | 引擎事件記錄（`steps.py`） |
| 20 萬筆資料 | 升級 73 秒，停止服務約 60 秒 | 同上 |
| 重簽授權 | 每次都要（D132） | — |
| 重建映像 | 每次都要（新系統包） | — |
| 失敗後回復 | 遷移失敗 30 秒內、後端起不來 69 秒內回到舊版 | 結束碼 13 |
| 升級中寫入 | 回 200 的都在、沒有重複；沒回 200 的不留紀錄 | `upgrade_extra.py`，每 0.3 秒上傳一筆 |

比較時用同一台 VM、同一個 Kit 組合（vertical-slice 的七個 Kit 加 `logs-ops-kit`）、同一種量法。

## 3. 量測項目

| 代號 | 情境 | 對照 | 量什麼 |
|---|---|---|---|
| M1 | PoC-2：`logs-ops-kit` 1.0.0 換成 1.1.0（新增一條路由，無結構變更） | D213 的 1.1.0 升到 1.2.0（無結構變更，31 秒） | 停機時間、套用時間、是否重簽授權、是否重建映像、新路由生效、其他 Kit 的資料不變 |
| M2 | PoC-1：AoV 更新（第一級的表單變更、一張新表單）以差異包套用 | D213 帶新交付包的升級 | 停機時間（預期 0）、套用時間、套用期間寫入的結果、`schema_version_id` 與筆數 |
| M3 | 失敗注入（M1 與 M2 各自） | D213 的兩個失敗版本 | 是否被擋、是否說明原因、是否留下任何寫入或載入、系統是否繼續服務 |
| M4 | 回復：M1 換版後放回上一份清單 | D213 沒有成功後的一鍵退回；失敗時 30 至 69 秒 | 回復時間、回復後的路由與資料 |
| M5 | 20 萬筆資料下重複 M1、M2 | D213 的 73 秒、60 秒 | 同 M1、M2 |

失敗注入清單（M3）：

- 模組：清單簽章不符、清單不是發給本系統、檔案在簽章後被改、平台 API 主版本不符、缺依賴、模組含與平台同名的程式、路由與入口宣告不一致、有資料表但讀不到結構版本、模組目錄整個不見。
- 差異包：簽章不符、別的系統、現場已改過表單、第二級變更、以舊交付版本產生的差異包、套用中途資料庫中斷（停掉資料庫容器）、另一個人同時在表單畫面發布（鎖等候逾時）。

每一項都記錄：被擋下與否、訊息原文、系統是否仍以原狀態提供服務、資料庫筆數與 `station_schemas` 前後是否相同。

## 4. VM 上的步驟與指令（尚未執行）

### 4.1 執行 M1 之前必須先完成的事

PoC-2 在本機證明：不擴充現場自檢（D182），載入的模組路由會被判為「沒有入口宣告」，後端會回 503（`tests/test_cold_swap.py` 的 `test_2`）。所以 VM 上量 M1 之前，至少要有以下其中一種，**都需要 leader 或 user 先同意**：

- (a) PoC 專用的自檢變體：`assemble-modular.mjs` 另外把模組的 `entryPoints` 併入入口目錄、把模組契約併入自檢讀的契約；只用於量測。
- (b) 等 user 決定 D182 擴充後，正式實作。

另外需要：

- 後端映像：以 `assemble-modular.mjs` 產生的系統目錄，用既有的 `bundle-images.mjs` 建置（發布前測試閘門照跑）。
- `docker-compose.override.yml`：把 VM 上的模組目錄以唯讀方式掛到後端的 `/system/modules`。
- 測試金鑰：沿用 VM 上 `~/upg/keys` 的測試根金鑰簽模組清單（後端已有對應的 `root.pem`）。私鑰不離開 VM。

### 4.2 M1 指令（草稿）

```text
# 開發機：產生系統與模組（Recipe 不含 logs-ops-kit）
node services/dll-poc/module/assemble-modular.mjs <out>/dll-sys --recipe <vertical-slice 的 Recipe>
node services/dll-poc/module/module.mjs build --kit logs-ops-kit --version 1.0.0 --modules <out>/modules
node services/dll-poc/module/module.mjs build --kit logs-ops-kit --version 1.1.0 --modules <out>/modules --kits <1.1.0 的 Kit 目錄>

# VM：照 vm.sh bundle/pack/install 裝好 dll-sys（安裝時已簽發一次授權）
node services/dll-poc/module/module.mjs lock --modules ~/dll/modules --system upg --sequence 1 --key ~/upg/keys/root/signing-private-key.pem logs-ops-kit@1.0.0
sh vm.sh compose up -d --no-deps --force-recreate backend
python3 upgrade_e2e.py seed && python3 upgrade_e2e.py snapshot before.json

# 量測開始
python3 upgrade_e2e.py watch m1-health.log &            # 每 0.5 秒查 /healthz
python3 upgrade_extra.py writer m1-writes.log &          # 每 0.3 秒上傳一筆（沿用 D213 的寫入者）
t0=$(date +%s.%N)
node services/dll-poc/module/module.mjs lock --modules ~/dll/modules --system upg --sequence 2 --key ~/upg/keys/root/signing-private-key.pem logs-ops-kit@1.1.0
sh vm.sh compose restart backend
until curl -fsS http://127.0.0.1:18090/healthz; do sleep 0.5; done
t1=$(date +%s.%N)
# 量測結束：停止 watch 與 writer

python3 upgrade_e2e.py snapshot after.json && python3 upgrade_e2e.py same before.json after.json
curl -fsS -H "Authorization: Bearer <token>" http://127.0.0.1:18090/api/logs/files/count   # 1.1.0 的新路由
sha256sum /var/lib/upg/install/current/license.lic          # 與換版前相同：沒有重簽授權
docker image ls --digests | grep upg                         # 與換版前相同：沒有新映像
```

`upgrade_extra.py writer` 與 `watch` 的確切參數以該處 README 為準；上面只是順序。

### 4.3 M2 指令（草稿）

```text
# 開發機：v1 是安裝時的流程文件，v2 是更新後的
node services/dll-poc/patch/recipe-patch.mjs v1.json v2.json --out patch.json --system upg --key <VM 上簽，私鑰不離開 VM>

# VM：套用（PoC 沒有引擎子命令，以後端映像執行一次性程序）
python3 upgrade_e2e.py watch m2-health.log & python3 upgrade_extra.py writer m2-writes.log &
sh vm.sh compose run --rm -v $PWD/patch:/patch -v $PWD/apply:/apply backend \
  python -c "<讀 /patch/patch.json 與 .sig、/system/trust/root.pem，呼叫 apply_patch.verify 與 apply_patch.apply_patch>"
```

套用程式要用到資料庫連線設定，與 `system_init` 的執行方式相同；這部分的包裝（一個小的進入點腳本）要在 VM 量測前補上，**目前沒有寫**。

### 4.4 結果要記的欄位

每次量測記一列：情境、資料量、停機秒數（`/healthz` 非 200 的第一筆到最後一筆）、套用秒數（`t1 - t0`）、寫入者送出、回 200、事後存在、重複的筆數、是否重簽授權、是否新映像、比對項目通過數、回復秒數、備註。

## 5. 本機已有的參考數字（不是停機時間）

| 項目 | 數值 | 來源 |
|---|---|---|
| 後端程序 import `app.main`（七個 Kit） | 約 1.4 秒 | `tests/test_cold_swap.py` 輸出（Windows、Python 3.13、無資料庫） |
| 同上，加載一個模組 | 增加 0 至 0.1 秒（整個程序 1.6 至 1.8 秒） | 同上 |
| 差異包套用（8 個情境，含建表） | 8 個測試共 7.6 秒 | `tests/test_apply_patch_db.py`，PostgreSQL 16.6 容器 |

本機的「重啟」只是新的 Python 程序，不含容器重建、資料庫連線、lifespan、自檢第一次執行與代理的健康檢查，所以實際停機一定比這長。

## 6. 效度威脅

- 單機、單 worker、小資料量（D44 的威脅模型照舊）。
- 本機與 VM 的 Python 版本不同（3.13 與 3.12）。
- M1 的對照組（D213 1.1.0 升到 1.2.0）與 M1 的變更內容不完全相同；兩者都是「無結構變更、新增路由」，比較時要說明。
- PoC 的自檢變體（4.1 (a)）不是正式設計，量到的時間可能與正式擴充 D182 後不同。
