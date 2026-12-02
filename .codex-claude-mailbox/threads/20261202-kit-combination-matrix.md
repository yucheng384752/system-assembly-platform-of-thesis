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
- 這兩個 Kit 與其他組合的交叉（48 組全展開）列入「未涵蓋的部分」。是否要全展開：待 user 決定。

### 分頁順序（排列）

- 不在這次範圍：待 user 決定。新增組合都不設 `navigation`，分頁依預設順序（依 Kit id 字母排序，與既有 base、query、analytics、a4、all 一致；`configs.json` 的 `pages` 照此手寫）。只有既有的 `logs` 組合帶自訂順序。

### 共 13 組

全部在同一個提交上跑（`configs.json` 加入 7 組新組合的那個提交）。預估時間：非 a4 類 8 組 × 約 5 分鐘、a4 類 5 組（含 full）× 約 17 至 20 分鐘，合計約 2 至 2.5 小時。

## 做法

（account2 填寫）

## 結果

（account2 填寫）

## 未涵蓋的部分

（account2 填寫）
