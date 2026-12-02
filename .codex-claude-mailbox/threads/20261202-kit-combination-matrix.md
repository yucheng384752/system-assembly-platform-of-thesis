# 所有 Kit 組合的部署測試（2026-12-02）

派工：協調者「aov composer 骨架文件」，經 leader（composer-refactor-a2）轉派給 account2。user 已決定交給 account2（2026-12-02）。
分支：`test/kit-combination-matrix`（從 main 42f384b 開出）
工作樹：`C:\Users\gslab\Desktop\composer-refactor-worktrees\kit-combination-matrix`（根目錄 node_modules 是 junction）

這是三件任務中的第 2 件。做完回報，再由 leader 派第 3 件，不要自己接著做。

## 共通規則

- git 一律加 `-c safe.directory=*`。commit 用約定式提交、純文字、不加 Co-Authored-By 或任何 Claude 署名。交件前 `git -c safe.directory=* log main..HEAD --format=%B | grep -iE "Co-Authored|Claude"` 要是 0 筆。
- 不合併、不推送、不刪分支。完成後由協調者跑 Codex 審查，再決定是否合併。
- 不可動：
  - 基線版 `C:\Users\gslab\Documents\New project\form-system-kit-composer`（只能讀）。
  - `Desktop\侑特資料`（只能用 `侑特資料-去識別化`）。
  - `docs/spec-index.md` 不可刪。
- 只用 mock 或去識別化資料；秘密值不落地。
- 需要新的決議編號先問 leader，不要自己配號。
- 回報一律用繁體中文。Fail loud：略過或沒跑的組合要寫明。

## 目的

收尾必做清單的第一項：「所有 Kit 的排列組合都做過」。

現況：
- 只跑過 `services/package/e2e/pages/configs.json` 的六組：base、query、analytics、logs、all、a4。
- 這六組不是在同一個提交上跑的。
- a4 在 main cfc3436 跑過一次：37 通過、8 略過、0 失敗。

## 範圍

- 6 個可選 Kit：query-traceability、analytics、logs-ops、analytical-four、factory-core、mod-subscription。扣掉相依限制後的所有組合，全部在同一個提交上跑。
- 先把組合清單與扣除理由寫進本 thread 的「組合清單」段落，再開始跑。
- factory-core 與 mod-subscription 沒有頁面，目前不在任何組合裡。
- 分頁順序（「排列」）不在這次範圍，請在 thread 註明「待 user 決定」。
- 可以在本分支改 `configs.json` 或測試腳本來加組合。
- 失敗的組合先記錄原因，不要為了讓測試通過去改產品程式碼；修法另外提出。

## 環境

- Linux 測試 VM `192.168.200.63`，使用者 gslab，用 ssh 金鑰登入：`ssh -o BatchMode=yes 192.168.200.63`，不輸入密碼。
- 這台 VM 是共用的：
  - 測試容器要用自己的名稱，不要動別人的容器。
  - 跑之前先看 `docker ps`，有其他系統在跑時先回報 leader。
- Docker 資料在第二顆磁碟 `/mnt/docker-data`，可用約 53G；根磁碟只剩約 9G。每組跑完都照既有慣例清理（容器、資料卷、映像），並注意磁碟用量。
- 刪除映像的指令可能被權限擋下，被擋時交給 user 自己執行，不要繞過。
- VM 時鐘不準，容器的時間戳不可靠。
- `services/package/e2e/pages` 目錄先執行 `npm.cmd ci`，並設定 `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`。沒有裝的話，`matrix.sh` 會部署完才失敗，然後把部署拆掉。
- a4 類組合部署約 16 至 19 分鐘；其他組合約 5 分鐘以上。
- 做法請先讀 `services/package/e2e/pages/README.md`、`matrix.sh`、`run.sh`。

## 完成條件

- 每個組合列一列，欄位：提交編號、通過數、略過數、失敗數、失敗原因。
- thread 寫完並 commit 到本分支。
- 用 SendMessage 回報 leader：組合數、全部通過的組合數、失敗的組合與原因摘要。

## 組合清單

（account2，2026-12-02，開跑前寫）

### 相依限制（查證來源）

- `kits/form-analysis.kit-manifest.json`：query-traceability、analytics、logs-ops、mod-subscription 的相依都已在 base 的七個 Kit 裡（tenant-auth-kit 由 entry-permission-kit 取代，D03）。
- `config/kits/overlay.json`：factory-core 相依 platform-core 與 entry-permission（都在 base）；analytical-four 額外相依 query-traceability（`extraDependencies`）。
- 沒有任何 Kit 宣告互斥。唯一的扣除限制：analytical-four 不能脫離 query-traceability 單獨加入。

### 有頁面的四個 Kit：2^4 = 16 個子集，扣除 4 個

扣除（analytical-four 缺少 query-traceability，違反相依）：{a4}、{a4, analytics}、{a4, logs}、{a4, analytics, logs}。剩 12 組：

| # | 組合名稱 | 在 base 之外加入 | 狀態 |
|---|---|---|---|
| 1 | base | （無） | 既有 |
| 2 | query | query-traceability | 既有 |
| 3 | analytics | analytics | 既有 |
| 4 | logs | logs-ops（含 frontendNavigation 自訂分頁順序） | 既有 |
| 5 | query-analytics | query-traceability、analytics | 新增 |
| 6 | query-logs | query-traceability、logs-ops | 新增 |
| 7 | analytics-logs | analytics、logs-ops | 新增 |
| 8 | all | query-traceability、analytics、logs-ops | 既有 |
| 9 | a4 | query-traceability、analytical-four | 既有 |
| 10 | a4-analytics | query-traceability、analytics、analytical-four | 新增 |
| 11 | a4-logs | query-traceability、logs-ops、analytical-four | 新增 |
| 12 | a4-all | query-traceability、analytics、logs-ops、analytical-four | 新增 |

### 沒有頁面的兩個 Kit（factory-core、mod-subscription）

- 加入它們不會多出或改變任何頁面，頁面操作測試觀察不到它們，所以不展開成 4 倍（12 → 48 組，其中 16 組是 a4 類，約多 10 小時以上）。
- 改加一組 `full`（13）：六個可選 Kit 全部加入，驗證這兩個 Kit 和其餘所有 Kit 一起時能組裝、部署、啟動，且頁面測試結果與 a4-all 相同。
- 這兩個 Kit 與其他組合的交叉（48 組全展開）列入「未涵蓋的部分」。是否要全展開：user 2026-12-02 決定先不加。

### 分頁順序（排列）

- 不在這次範圍：待 user 決定。新增組合都不設 `navigation`，分頁依預設順序（依 Kit id 字母排序，與既有 base、query、analytics、a4、all 一致；`configs.json` 的 `pages` 照此手寫）。只有既有的 `logs` 組合帶自訂順序。

### 共 13 組

全部在同一個提交上跑（`configs.json` 加入 7 組新組合的那個提交）。預估時間：非 a4 類 8 組 × 約 5 分鐘、a4 類 5 組（含 full）× 約 17 至 20 分鐘，合計約 2 至 2.5 小時。

## 做法

（account2，2026-12-02）

- 提交：13 組全部在 d8c17aa 上跑（`configs.json` 加入 7 組新組合的那個提交；之後只改了本 thread，產品程式碼與測試腳本都沒動）。
- 開跑前 `docker ps`：VM 上沒有其他容器在跑；每組開跑前由包裝腳本再查一次，13 組都沒有遇到其他容器。
- 執行：`services/package/e2e/pages` 先執行 `npm.cmd ci`（`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`），再用一支暫存資料夾裡的包裝腳本一次跑一組 `matrix.sh <組合>`（部署、測試、拆除），`PT_OUT` 放在 repo 外的暫存資料夾。
- `PREVIEW_PYTHON`：暫存資料夾裡自建的 venv，裝 `services/preview/requirements.txt` 裡的 jsonschema 與其相依（固定版本）。第一次借用另一個舊 venv，它的 jsonschema 壞掉（`Draft202012Validator` 載入不到），`base` 在組裝階段就失敗、沒部署到 VM；換 venv 後重跑。這次不算進結果。
- 清理：每組由 `deploy.sh down` 移除容器、資料卷、網路、映像與資料夾；包裝腳本會刪掉 down 列出的無標籤映像，但 13 組都沒有列出任何無標籤映像，所以沒有執行 `docker rmi`。每組跑完根磁碟剩 8.7G、`/mnt/docker-data` 剩 53G，沒有增加。
- `full` 部署失敗後 `deploy.sh down` 也失敗（找不到 `.env`），VM 上只留下 `~/pt-full` 資料夾（4.4M，沒有容器、資料卷、網路、映像），已手動刪除。

## 結果

（account2，2026-12-02，提交皆為 d8c17aa）

| # | 組合 | 提交 | 部署秒數 | 通過 | 略過 | 失敗 | 失敗原因 |
|---|---|---|---|---|---|---|---|
| 1 | base | d8c17aa | 172 | 32 | 13 | 0 | |
| 2 | query | d8c17aa | 262 | 35 | 10 | 0 | |
| 3 | analytics | d8c17aa | 157 | 37 | 8 | 0 | |
| 4 | logs | d8c17aa | 150 | 35 | 10 | 0 | |
| 5 | query-analytics | d8c17aa | 141 | 40 | 5 | 0 | |
| 6 | query-logs | d8c17aa | 252 | 38 | 7 | 0 | |
| 7 | analytics-logs | d8c17aa | 180 | 40 | 5 | 0 | |
| 8 | all（第 1 次） | d8c17aa | 162 | 42 | 2 | 1 | 見下方 A |
| 8 | all（第 2 次重跑） | d8c17aa | 201 | 43 | 2 | 0 | |
| 9 | a4 | d8c17aa | 1142 | 37 | 8 | 0 | |
| 10 | a4-analytics | d8c17aa | 1085 | 42 | 3 | 0 | |
| 11 | a4-logs | d8c17aa | 1018 | 40 | 5 | 0 | |
| 12 | a4-all | d8c17aa | 1032 | 45 | 0 | 0 | |
| 13 | full | d8c17aa | 部署失敗 | - | - | - | 見下方 B，未執行任何測試 |

每組共 45 個測試；略過的是該組合沒有的頁面（README 慣例）。a4-all 有全部頁面，0 略過。

摘要：13 組中 12 組部署成功並全部通過（all 為重跑後通過）；1 組（full）部署失敗。沒有預期失敗（expectedFail 全為 0）。

### A. all 第 1 次：`07-analytics` 「讀不到紀錄」測試偶發失敗

- 測試：`specs/07-analytics.spec.mjs:88` 「a form whose records cannot be read is named with the reason, not shown as a form without records」。
- 現象：「匯入趨勢」標題已出現，但 10 秒內沒有出現 `role=alert` 的「…的紀錄讀不到」提示。
- 同一測試在 analytics、query-analytics、analytics-logs、a4-analytics、a4-all 都通過；all 在同一提交上重跑也通過。判斷為偶發，原因尚未查明（截圖在暫存資料夾，第 2 次執行時被覆蓋，沒有保留）。
- 未改任何程式碼。建議：另開工作重複跑此測試（例如 `run.sh all specs/07-analytics.spec.mjs --repeat-each 20`）找出時序原因，再決定修測試或修頁面。

### B. full：部署失敗，安裝輸入缺少 `MOD_WEBHOOK_SECRET`

- 組裝與傳送成功，啟動前的 `make_env.py` 失敗：`make_env failed: env 欄位缺少或不支援`。
- 原因：mod-subscription-kit 讓 compose 帶 `MOD_WEBHOOK_SECRET_FILE`，安裝引擎（`services/installer/engine/install.py` `private_input`）因此把 `MOD_WEBHOOK_SECRET` 列為必填；但測試工具 `services/package/e2e/vertical-slice/make_input.py` 產生的安裝輸入沒有這個欄位。安裝引擎的檢查是對的，缺的是測試工具。
- 建議修法（本次未做）：`make_input.py` 在 compose 有 `MOD_WEBHOOK_SECRET_FILE` 時，產生一個隨機的合成值（和其他秘密值一樣只存在 VM 上、權限 0600、不印出），然後在新提交上重跑 full。factory-core 在 full 裡有沒有其他問題，要等這一步修好才看得到。

## 未涵蓋的部分

- factory-core 與 mod-subscription 和其他 Kit 的交叉組合（48 組全展開）：user 2026-12-02 決定先不加。
- 這兩個 Kit 唯一的代表組合 full 沒部署起來（原因見 B），所以它們和其他 Kit 一起時能否啟動、頁面是否不受影響，這次都沒有驗證到。
- 分頁順序（排列）：待 user 決定。新增組合都用預設順序；只有既有的 logs 帶自訂順序。
- all 的偶發失敗（A）原因尚未查明。
- README 列的既有未涵蓋項目照舊：製造數據分析實際執行分析、窄螢幕、Chrome 以外的瀏覽器等；授權只測到兩個合成帳號的範圍。

## Codex 審查第 1 輪（2026-12-02）

- P2：`full` 留在 `configs.json` 會讓不帶參數的 `matrix.sh` 必定失敗，失敗後還留下 `~/pt-full` 擋住後續部署。
- 處理：把 `full` 從 `configs.json` 移除（user 2026-12-02 已決定 factory-core 與 mod-subscription 先不加）。上面第 13 組的失敗紀錄保留。要再加回來，須先讓 `vertical-slice/make_input.py` 產生合成的 `MOD_WEBHOOK_SECRET`（見 B 的建議修法）。
- 移除後預設矩陣是 12 組，都在 d8c17aa 上通過過。
