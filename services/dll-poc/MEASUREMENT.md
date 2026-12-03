# 量測計畫（D245）

狀態：**2026-12-02 已在測試 VM 執行**，結果見第 7 節。使用測試 VM 之前要先問 leader（VM 之後還要排消融測試與 UT 分析測試）。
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

## 4. VM 上的步驟與指令

前提與限制：

- **收到 leader 通知之前不連測試機。** 測試機之後還要排消融測試與 UT 分析測試。
- D130、D132、D182、D213、D229 都還沒有決定，量測不以它們已被修改為前提：系統包、安裝引擎、授權、正式自檢都用現行版本；模組要能服務，用的是**只供量測**的自檢替代（README「量測用的自檢替代」），不是 D182 的擴充。結果要標明這一點。
- 私鑰只在測試機上使用（`~/upg/keys` 的測試根金鑰，後端信任的 `root.pem` 就是它的公鑰）。開發機產生的清單與差異包一律未簽章。
- 清單與差異包的 `systemId` 是 Recipe 的 `name`，也就是 manifest 的 `systemId`；安裝引擎要求它與 `--system-id` 相同，`vm.sh` 固定用 `upg`，所以 Recipe 的 `name` 是 `upg`。
- 所有資料是合成的：流程文件取自 `fixtures/aov-merge/b/v5.valid.json`，寫入者與種子資料沿用 `services/package/e2e/upgrade`。

### 4.1 開發機

```text
PREVIEW_PYTHON=<python> node services/dll-poc/vm/prepare.mjs <out>
```

`<out>` 內有 `dll-sys`（基礎系統）、`modules`（`logs-ops-kit` 1.0.0、1.1.0 與 M3 的六個失敗版本）、`locks`（九份未簽章清單）、`patches`（五份未簽章差異包）。把 `<out>` 複製到測試機 `~/dll/prep`，`dll-sys` 另放到 `~/upg/pkgs/dll-sys`；把這個分支的快照放到 `~/dll/repo`。

### 4.2 測試機：安裝與準備（一次）

需要先確認：測試機上是否已有 `upg` 的安裝（`vm.sh` 的 ID 固定是 `upg`）。若有，要由 leader 決定先移除或重置，**本計畫不自行移除**。

```text
cd ~/dll/repo/services/package/e2e/upgrade
UPG_REPO=~/dll/repo sh vm.sh bundle dll-sys 1.0.0      # 既有的 bundle-images.mjs；發布前測試閘門照跑
sh vm.sh pack dll-sys 1.0.0                            # 以測試根金鑰簽系統包
sh vm.sh install dll-sys                               # 安裝引擎；授權在這裡簽發一次
python3 upgrade_e2e.py seed && python3 upgrade_extra.py forms
D=~/dll/repo/services/dll-poc/vm/dll.sh
sh $D setup                                            # 加掛模組目錄與套用進入點，後端重建一次（還沒有清單：只服務基礎系統）
                                                       # 注意：目前的清單若會被拒，setup 會等滿 300 秒；先放回可用的清單再 setup
sh $D install-lock m1-1.0.0 && sh $D restart           # 載入 logs-ops-kit 1.0.0
sh $D routes                                           # /api/logs/files 200；/api/logs/files/count 404
sh $D evidence ~/dll/logs/evidence-before.txt
python3 upgrade_e2e.py snapshot ~/dll/logs/before.json
```

### 4.3 M1：模組冷替換（每項做三次，取中位數）

`measure` 只接一個 `dll.sh` 子命令，所以換版用兩步：先 `sh $D install-lock m1-1.1.0`（只換檔案，後端不受影響），再 `sh $D measure m1-swap-1 restart`。量到的停機只來自重啟後端。

```text
sh $D install-lock m1-1.1.0
sh $D measure m1-swap-1 restart                 # 輸出一行 JSON：downSeconds、untilHealthySeconds、writes…
python3 upgrade_extra.py written ~/dll/logs/m1-swap-1/writes.log
sh $D routes                                    # /api/logs/files/count 200：新路由生效
sh $D evidence ~/dll/logs/evidence-m1.txt       # 與 evidence-before.txt 相同：沒有重簽授權、沒有新映像、系統清單不變
python3 upgrade_e2e.py snapshot ~/dll/logs/m1-after.json && python3 upgrade_e2e.py same ~/dll/logs/before.json ~/dll/logs/m1-after.json
```

第二、三次：`sh $D restore` 回到 1.0.0（這也是 M4 的一次），再重複上面。

### 4.4 M4：回復

```text
sh $D restore
sh $D measure m4-restore-1 restart
sh $D routes                                    # /api/logs/files/count 404：回到 1.0.0
```

### 4.5 M2：Recipe 差異包（不重啟）

```text
sh $D measure m2-patch-1 apply m2-aov-update    # 結束碼 0；published 三張（兩張更新、一張新增）；downSeconds 預期 0
python3 upgrade_extra.py written ~/dll/logs/m2-patch-1/writes.log
sh $D apply m2-aov-update                       # 再套一次：unchanged，沒有新版本
sh $D evidence ~/dll/logs/evidence-m2.txt
```

`station_schemas` 與筆數：`python3 upgrade_e2e.py snapshot` 前後比對（`same` 會把 `station_schemas` 列為不同，因為差異包就是要新增版本；其餘部分要相同）。

M2 只能做一次正向套用（第二次是「再套一次不變」）。要重複三次，需重新安裝或另備 v1→v2'、v2'→v3' 的差異包；**目前只準備了一組**，重複次數以實際為準並記錄。

### 4.6 M3：失敗注入

模組（預設被拒時自檢失敗、回 503，`/healthz` 的內容就是原因；`restart` 等不到 200 會印出 `FAIL` 與 `/healthz` 的內容，所以 M3 一律用 `DLL_WAIT=60 sh $D restart`，不用等滿預設的 300 秒）：

| 項目 | 指令 |
|---|---|
| 清單簽章不符 | `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out ~/dll/other.pem`（只在測試機，用完刪除）；`sh $D install-lock m1-1.0.0 ~/dll/other.pem`，再 `DLL_WAIT=60 sh $D restart` |
| 不是發給本系統 | `sh $D install-lock m3-system`，再 `DLL_WAIT=60 sh $D restart` |
| 簽章後檔案被改 | `sh $D install-lock m3-tamper`，再改 `~/dll/modules/logs-ops-kit/1.0.9/src/app/api/routes_logs.py`，`DLL_WAIT=60 sh $D restart` |
| 平台 API 主版本不符 | `sh $D install-lock m3-platform`，再 `DLL_WAIT=60 sh $D restart` |
| 缺依賴 | 同上，清單 `m3-dependency` |
| 與平台同名的程式 | `m3-shadow` |
| 路由與入口宣告不一致 | `m3-route` |
| 有資料表但讀不到結構版本 | `m3-schema` |
| 模組目錄整個不見 | `sh $D install-lock m1-1.0.0`，把 `~/dll/modules/logs-ops-kit/1.0.0` 改名，`DLL_WAIT=60 sh $D restart`，之後改回 |

每項記錄 `/healthz` 的內容（被拒的原因）、`compose logs backend` 中載入器的訊息；再以 `DLL_REFUSAL=serve-base sh $D setup` 重做一項，確認不帶被拒的模組時基礎系統照常服務，做完 `sh $D setup` 改回預設。全部做完 `sh $D install-lock m1-1.0.0 && sh $D restart` 回到正常狀態。

舊清單的防護（設計文件 6.1，2026-12-04 加入）在量測時預設不開：上面的步驟多次以重新安裝 `m1-1.0.0` 回到起點，開了會被拒。要量這項檢查時以 `DLL_STATE_FILE=/system/data/modules-list-state.json sh $D setup` 開啟；這個組合沒有在測試機上跑過。第 5 節的數字是加入這項檢查、路由重複檢查與簽章腳本修正之前量的，之後沒有重跑。

差異包：

| 項目 | 指令 | 預期 |
|---|---|---|
| 簽章不符 | `sh $D apply m2-aov-update ~/dll/other.pem` | 結束碼 2 |
| 別的系統 | `sh $D apply m3-other-system` | 結束碼 2 |
| 第二級變更 | **在 M2 之前**做：`sh $D apply m3-second-tier`（M2 之後 `example-form-2` 已是 v2，會先因交付版本不符被擋，量不到這一項） | 結束碼 2，原因含「不能直接發布」 |
| 以舊交付版本產生 | M2 之後 `sh $D apply m3-stale` | 結束碼 2，原因含「不是從這套系統目前的交付版本產生的」（新表單那一張另有「已有交付建立的版本」） |
| 現場已改過表單 | 先在表單畫面改 `example-form-3`（例如改一個欄位名稱）並發布，再 `sh $D apply m3-site-changed` | 結束碼 2，原因含「現場已改過」；`example-form-3` 維持現場的版本 |
| 資料庫不可用 | `sh $D compose stop postgres; sh $D apply …; sh $D compose start postgres` | 結束碼 1，沒有寫入。**這是「套用前就斷」，不是「套用中途斷」**；差異包套用約 1 秒，中途中斷很難穩定重現，結果要照實標明 |
| 鎖等候逾時 | 另一個終端機在資料庫持有鎖（例如 `sh $D compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "begin; lock table station_schemas in exclusive mode; select pg_sleep(30);"'`），同時套用 | 結束碼 3。**本機沒有驗證這個做法會碰到套用用的鎖**，做不出來時照實記錄 |

每一項都記錄：被擋下與否、訊息原文、系統是否仍以原狀態提供服務、`station_schemas` 與筆數前後是否相同。

### 4.7 M5：20 萬筆

```text
python3 upgrade_extra.py bulk 200000
python3 upgrade_extra.py sizes
```

然後重做 4.3（M1，一次）與 4.5（M2 需要新的一組差異包，見 4.5 的說明）。

### 4.8 結果要記的欄位

每次量測記一列：情境、資料量、停機秒數（`measure` 的 `downSeconds`：`/healthz` 非 200 的第一筆到最後一筆）、指令秒數（`commandSeconds`）、到恢復 200 的秒數（`untilHealthySeconds`）、寫入者送出、回 200、事後存在、重複的筆數（`written`）、是否重簽授權與是否新映像（`evidence` 前後比對）、比對項目通過數、回復秒數、備註（含「使用量測用自檢替代」）。

### 4.9 預計測試機使用時間

約 3 至 5 小時（不含移除既有安裝與等待 leader 排程）：建置映像與發布前測試閘門 20 至 40 分鐘、打包安裝與種子資料 15 至 30 分鐘、M1 與 M4 各三次 20 至 30 分鐘、M2 15 至 20 分鐘、M3 十六項 60 至 90 分鐘、M5 灌資料與重做 40 至 70 分鐘，另留 30 至 60 分鐘處理第一次在測試機上跑的問題。主要不確定因素：測試機上既有的 `upg` 安裝如何處理、建置映像的時間（網路與快取）、`setup` 第一次在容器內跑量測替代（本機只以程序模擬）、M5 灌 20 萬筆的時間、兩項標明「沒有驗證」或「不是中途中斷」的失敗注入。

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
- 量測用的自檢替代（README「量測用的自檢替代」）不是正式設計，量到的時間可能與正式擴充 D182 後不同。
- M1 的基礎系統不含 `logs-ops-kit`（它以模組載入），D213 基線的系統則把它組進系統包；兩者的 Kit 組合相同，但載入方式不同。
- M2 的停機預期為 0，但套用期間寫入者與套用競爭同一張表單的鎖時，寫入可能等候；`writes.log` 的 `took` 會顯示。

## 7. 結果（2026-12-02，測試 VM 192.168.200.63）

環境：Ubuntu 22.04、4 核、4 GB；分支 `feature/dll-adaptation-poc` 的 c36b60e 加本節前的修正（系統代號改為 `upg`）。基礎系統：vertical-slice 七個 Kit，量測用自檢替代，併入合成的交付包（五張交付表單）；`logs-ops-kit` 以模組載入。金鑰是測試機上臨時產生的，用完已刪。全部是合成資料。準備：建置映像與發布前測試閘門 194 秒（第一次 241 秒，因系統代號錯誤重做一次），打包 9 秒，安裝 40 秒。

**量測用自檢替代**：結果都是在「量測用的自檢替代」下量到的，不是 D182 的擴充；D130、D132、D182、D213、D229 都沒有改。

### 7.1 停機與寫入（每 0.5 秒查一次 `/healthz`；寫入者每 0.3 秒上傳一筆）

| 情境 | 資料量 | 停機秒數 | 非 200 次數 | 到恢復 200 | 寫入送出 / 回 200 | 寫入檢查 |
|---|---|---|---|---|---|---|
| M1 1.0.0→1.1.0 第 1 次 | 小 | 3.1 | 5 | 3.9 | 38 / 30（其餘 502） | 全過 |
| M1 第 2 次 | 小 | 2.6 | 4 | 3.3 | 34 / 31 | 全過 |
| M1 第 3 次 | 小 | 2.8 | 4 | 3.3 | 35 / 31 | 全過 |
| M4 放回 1.0.0 第 1 次 | 小 | 2.5 | 5 | 3.4 | 37 / 32 | 全過 |
| M4 第 2 次 | 小 | 3.5 | 6 | 3.9 | 38 / 31 | 全過 |
| M4 第 3 次 | 小 | 5.3 | 9 | 5.9 | 41 / 30 | 全過 |
| M2 差異包（2 張更新、1 張新增） | 小 | 0 | 0 | — | 35 / 35 | 全過 |
| M5 換版 | 20 萬筆（75 MB） | 4.5 | 8 | 5.4 | 41 / 29 | 全過 |
| M5 放回 | 20 萬筆 | 約 3（見下） | 6 | — | 38 / 32 | 全過 |
| M5 差異包（2 張更新） | 20 萬筆 | 0 | 0 | — | 34 / 34 | 全過 |

- 中位數：M1 2.8 秒、M4 3.5 秒、M2 0 秒。D213 基線（第 2 節）：停機約 40 秒（20 萬筆約 60 秒）。
- 「寫入檢查全過」= `upgrade_extra.py written`：回 200 的都在、沒有重複、沒回 200 的沒有留下紀錄。重啟期間沒回 200 的是代理回的 502（後端未就緒）。
- M5 放回：測試機時鐘在這次量測中跳了 64.6 秒（`/healthz` 紀錄中相鄰兩筆差 64.6 秒；`timedatectl`：時鐘未同步），所以以時間戳算出的 67.1 秒不可信。改以非 200 的次數估：6 次 × 0.5 秒，約 3 秒。其他各次的紀錄沒有這種跳動。
- 套用時間：M2 驗章約 0.4 秒、寫入 0.29 秒、合計 0.73 秒；M5 合計 0.64 秒。差異包在後端執行中套用，沒有重啟。
- 換版只換了模組清單：授權檔與系統清單的雜湊、四個容器的映像 ID，在量測前、M1 後、M2 後、全部結束時都相同。沒有重簽授權、沒有新映像、沒有重新組裝。
- 資料：M1、M4 三輪之後與量測前比對（`upgrade_e2e.py same … restored`）：API 讀到的紀錄、明細、關聯相同；資料卷、授權、結構版本、容器、安裝目錄相同；51 張表中只有寫入者的表單（UPGW）與上傳的稽核紀錄不同（222 筆上傳）。

### 7.2 失敗注入（M3）

模組（預設策略：被拒時自檢失敗、回 503，`/healthz` 說明原因；九項都被擋下，沒有任何模組程式被執行）：

| 項目 | `/healthz` 的原因（原文） |
|---|---|
| 清單簽章不符（測試機上另產生的 RSA 金鑰） | 模組清單的簽章不符，所有模組都沒有載入 |
| 不是發給本系統 | 模組清單不是發給這套系統的，所有模組都沒有載入：清單寫的是 another-customer，本系統是 upg |
| 平台 API 主版本不符 | 模組需要的平台版本與本系統不相容：模組需要 2.0，本系統提供 1.0 |
| 缺依賴 | 模組依賴的功能沒有任何已載入的部分提供：db.machine-plans.read（主版本 1） |
| 與平台同名的程式 | 模組含有與平台同名的程式，不可覆蓋平台：app.core.logging |
| 路由與入口宣告不一致 | 模組實際提供的路由與它宣告的入口不一致：沒有宣告入口：DELETE /api/logs/cleanup |
| 有資料表但讀不到結構版本 | 模組與資料庫的結構版本不相容：無法讀取資料庫的結構版本 |
| 簽章後檔案被改 | 模組的檔案與簽章清單不符：src/app/api/routes_logs.py 內容被改過 |
| 模組目錄整個不見 | 模組的檔案與簽章清單不符：模組目錄不存在 |

`serve-base` 策略（路由不一致的清單）：`/healthz` 200，`/api/logs/files` 404，即不帶被拒的模組、照常服務基礎系統。放回正確的清單後恢復。

差異包：

| 項目 | 結果 |
|---|---|
| 第二級變更（M2 之前） | 結束碼 2：「表單「配料紀錄」（example-form-2）：設定交付包的新定義有安裝時不能直接發布的變更（「原料 A 實際重量」改為必填）…」；沒有寫入 |
| 同一份差異包再套一次 | 結束碼 0，三張都是 unchanged，沒有新版本 |
| 以舊交付版本產生 | 結束碼 2：「表單「領料單（新）」（example-form）：差異包不是從這套系統目前的交付版本產生的，沒有套用」 |
| 別的系統 | 結束碼 2：「差異包是給 another-customer 的，本系統是 upg，沒有套用任何變更」 |
| 簽章不符 | 結束碼 2：「差異包的簽章不符，沒有套用任何變更」 |
| 資料庫不可用（套用前停資料庫容器） | 結束碼 1：「套用時發生未預期的錯誤（gaierror），沒有確認寫入任何表單」；資料庫啟動後服務恢復。**不是「套用中途中斷」**，那一項沒有做 |
| 鎖等候逾時 | **沒有重現**：另一個連線以 `lock table stations in exclusive mode` 持有 25 秒，套用照常在 0.5 秒內完成（該次是 unchanged）。套用用的鎖不是這張表的鎖，做法不對；沒有再試 |
| 現場已改過表單 | **沒有在 VM 做成**：用 API 改 `example-form-3` 三次都沒能產生可發布的現場版本（欄位格式不對、改了識別鍵，系統都正確拒絕發布）；依三次除錯上限停止。這一項由本機 `test_apply_patch_db.py` 涵蓋。過程中 `m3-site-changed` 在沒有現場版本的情況下正常套用（結束碼 0），留下的兩個草稿版本不影響套用（unchanged） |

### 7.3 清理

`upg` 的容器、資料卷、網路、映像（`composer-upg-backend:1.0.0`）、`/opt/upg-1.0.0`、`/var/lib/upg`、`~/upg`、`~/dll`（含全部測試金鑰）都已移除；建置快取清空（基準為 0）。`s4-baseline` 沒有動。Docker：容器、資料卷、網路、映像（7 個）與基準相同；Docker 資料碟可用 54149M（基準 54149M）。根磁碟可用 8843M（基準 8852M），差的 9M 是系統日誌（`/var/log/journal`、`syslog`）在量測期間的增長，不是本次留下的檔案，沒有刪除。

### 7.4 未涵蓋與限制

- 量到的是「量測用自檢替代」下的時間；正式擴充 D182 後可能不同。
- 每次 M1 的停機約 3 秒，主要是後端容器重啟與第一次自檢；20 萬筆對換模組的影響小（4.5 秒），因為換模組不碰資料。
- M2 的 20 萬筆在 UPGBIG（與 D213 基線相同的表單），差異包改的是交付表單，不是那張大表；大表上的第一級變更（加欄位）沒有量。
- 單一寫入者、單機、時鐘未同步（只影響一次，已改用次數估計）。
