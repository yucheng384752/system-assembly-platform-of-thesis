# Form-analysis 前後比較：補決議、釘住雜湊、存進案例庫（2026-12-02）

派工：協調者「專案下一步方向與任務分派」。實作者：Claude（子代理）。
分支：`feature/fa-compare-case-store`（自 main 03a9ac4 開出，以 `--no-ff` 併入 `feature/form-analysis-aov-compare` 的 1a3039f 與 `review/fa-compare` 的 a261fe6）。
工作樹：`C:\Users\gslab\Desktop\composer-refactor-worktrees\fa-case-store`（根目錄的 node_modules 是 junction；`libs/case-store`、`services/case-store` 底下在主資料夾只有 `.vite` 快取，沒有比照）。
沒有合併到 main、沒有推送。沒有改 `kits/`、沒有讀 `Desktop\侑特資料`、沒有新增依賴、沒有用 Codex 審查。

## 1. 目的

user 2026-12-02 的兩個決定：

1. 「form-analysis比較屬於論文範圍，且是重要比較」。
2. 「流程要存進案例庫」。

要做的事：補 D241（審查紀錄 `20261202-fa-compare-review.md` 提的合併前提）；在測試釘住交付包原樣解出的兩個檔的 sha256（審查提的小問題）；讓沒有物料流的流程也能存進案例庫（D242），而且不替步驟編它沒有的物料流類別。

## 2. 做法

### 2.1 D241（提交 8c0a17b）

- `docs/decision-log.md` 補 D241：範圍、與 D200（analytical-four 為標的，另一組比較，不取代）及 D204（改列未來項目的是 analytical-four 的比較，不含 Form-analysis）的關係。
- `docs/thesis-aov-case.md` 加第 8 節，指向 `docs/thesis-case/form-analysis-compare/`，說明它不沿用該文件的批次與量測規則。
- `docs/thesis-case/form-analysis-compare/README.md` 的「沒有取決議編號」改為 D241。

### 2.2 sha256 比對（提交 bd99f9d）

`apps/composer-gui/src/thesisFormAnalysisCompare.test.ts` 多一組測試：`delivery-workflow.aov.json`、`delivery-system.recipe.json` 的位元組 sha256 必須等於解出時的值，而且 README 該列記載同一個值。

### 2.3 D242（提交 a9920b5）

先查擋下存檔的檢查在哪裡：不在 `libs/case-store`（儲存層只看報告、整合包外殼、淘汰的 node 與組合、版本衝突），也不在 `services/case-store`（伺服器跑整合包檢查與規則編譯）。擋下來的是畫布組整合包的這一步：`canvasToBundle` 呼叫 `convertCanvas` 把一個生產邏輯轉成專案，每個節點沒有物料流類別就列出並停下。

比較過的做法：

| 做法 | 結論 | 理由 |
|---|---|---|
| 整份流程宣告沒有物料流（採用） | 採用 | 不替步驟編類別；整合包契約、資料表、儲存層、服務都不改，沒有 migration；既有版本與只增不改（D177）不受影響；宣告留在版本內容裡 |
| 節點的物料流類別新增「非物料流（操作）」 | 不採用 | 規則核心是固定版本的快照（D103），沒有不帶物料的節點類別，最後仍得對應到來源、量測或終點之一，等於換名字編類別；要改節點細項的檔案格式、節點細項畫面、專案檔還原與可執行計畫；兩份流程各要設定 52 次 |
| 替節點填現有的類別 | 不採用 | 失真，已被排除 |
| 伺服器跳過規則編譯 | 不採用 | 放寬伺服器自己驗證的門檻（D180），影響所有版本 |

實作：

- `apps/composer-gui/src/canvasBundle.ts`：`CanvasBundleInput` 多一個選填的 `nonMaterial`。為真時不轉換生產邏輯，專案是空的（`nodes`、`flows`、`artifactTypes` 為空），保存紀錄第一筆的 `sourcePath` 固定為 `/declaration/non-material-flow`（常數 `NON_MATERIAL_PATH`）。畫布上有節點設定了物料流類別就拒絕並指出節點。流程完整度與專案名稱、識別碼、版本照舊檢查。匯回畫布時依這個路徑加上空專案辨認，顯示「這個版本保存時宣告沒有物料流」。
- `libs/aov-integration/publishPrep.ts`：把專案版本、識別碼、名稱的三項檢查抽成 `projectFieldIssue`，`preparePlan` 與宣告的路徑共用；行為不變。
- `apps/composer-gui/src/CanvasVersionFields.tsx`：多一個開關「這份流程沒有物料流」（預設關閉）與 `versionSourceReady`。`CanvasCaseSave.tsx`、`CaseLibraryPage.tsx` 的「可否保存」改用它。
- 文件：`docs/decision-log.md` 的 D242、`docs/aov-case-store.md` 第 10 節、`DESIGN.md` 2026-12-02 補充、比較資料夾的 README。

沒有改的：`libs/case-store`、`services/case-store/src`、`schemas/`、`libs/aov-core`、節點細項畫面。

## 3. 測試方式與結果

### 3.1 自動測試（2026-12-02，Node 24.15.0）

- `npm.cmd run typecheck`：通過（結束碼 0）。
- `npm.cmd test`：結束碼 0。
  - Composer vitest：89 個檔，1255 通過、0 失敗、1 略過（`App.test.tsx` 既有的「未涵蓋：授權邊界」，與本分支無關）。合併前審查時是 1244 通過；多出的 11 個是本分支加的（雜湊 2、整合包規則 7、開關 2）。
  - `libs/case-store` vitest：1 個檔，45 通過。
  - `services/case-store` vitest：3 個檔，18 通過（其中 2 個是新的 `non-material-flow.test.ts`）。
  - 六組 node:test：14、22、19、23、53、29，全部通過，0 失敗、0 略過。

### 3.2 規則被拿掉時測試會失敗（逐一改壞後還原）

| 改壞的地方 | 結果 |
|---|---|
| `delivery-system.recipe.json` 結尾多一個空白 | 雜湊測試失敗：「內容與交付包解出時不同」 |
| README 記載的 sha256 改掉前五碼 | 雜湊測試失敗：「README 沒有記載…的 sha256」 |
| 拿掉「宣告與物料流設定矛盾」的檢查 | 2 個測試失敗（整合包、開關各 1） |
| 宣告的預設值改為開啟 | 5 個測試失敗（含 3 個既有的保存測試） |
| 不寫宣告紀錄（路徑改掉） | 5 個測試失敗（整合包 3、開關 1、服務層 1） |
| 沒宣告時不再擋未設類別的節點 | 6 個測試失敗（含 3 個既有測試） |

還原後 `git status` 只剩本分支的變更，相關測試全部通過。

### 3.3 以暫存資料檔實際存入並讀回

自動（`services/case-store/tests/non-material-flow.test.ts`）：資料檔在 `os.tmpdir()` 底下新建的資料夾，測試結束刪除。使用前、使用後各建立一個案例，經服務的處理函式存成版本 1（伺服器自己驗證，報告的兩步都通過），關閉後重新開啟同一個檔案，讀回的整合包內 `platform` 與原檔以排序鍵比對相同，52 個節點、6 個生產邏輯，`aov.nodes` 為空，保存紀錄只有宣告一筆，匯回畫布後匯出的流程也相同。

瀏覽器（Chrome，實際執行）：案例庫服務以 `CASE_STORE_PORT=18799`、`CASE_STORE_DB` 指到 `%TEMP%\fa-case-store-run\case-store.sqlite3` 啟動（`/instance` 回報的資料檔確認是這個路徑），開發伺服器以 `--port 5181` 啟動並把案例庫代理到 18799。

1. Composer「案例庫」頁建立兩個案例：「Form-analysis 使用 AoV 前」「Form-analysis 使用 AoV 加 Kit 後」。
2. AoV 畫布頁以「匯入流程規格」載入 `form-analysis-before.aov.json`（匯入成功），展開「保存到案例庫」。開關預設關閉，沒選生產邏輯時「保存為新版本」停用。
3. 以滑鼠點開關：生產邏輯選單消失，說明句改為「不保存任何節點細項」，按鈕可按。保存後顯示「已保存版本 1。」與「這個版本沒有包含下列內容」（第一項是宣告，52 個節點）。
4. 載入 `form-analysis-after.aov.json`，先關閉開關、選生產邏輯「上傳」後按保存：以警示列出 18 個節點「還沒有設定物料流類別」，案例的版本數仍是 0（未宣告照舊被擋）。再開啟開關保存：「已保存版本 1。」
5. 經代理讀回兩個版本：

| 案例 | 版本數 | 節點 | 生產邏輯 | 表單 | 專案節點 | 保存紀錄 | 流程與原檔相同 | 伺服器驗證 |
|---|---|---|---|---|---|---|---|---|
| 使用 AoV 前 | 1 | 52 | 6 | 0 | 0 | 只有宣告一筆 | 是 | bundle、compile 都通過 |
| 使用 AoV 加 Kit 後 | 1 | 52 | 6 | 15 | 0 | 只有宣告一筆 | 是 | bundle、compile 都通過 |

6. 把使用後的版本 1 內容從匯入流程規格匯回畫布：匯入成功，提示「這個版本保存時宣告沒有物料流，只匯入流程；節點細項與表單庫已清空，原本畫布上的設定不再套用。」與保存時的紀錄。
7. 開關的可點擊區量得高 44px，與既有的「顯示填寫提示」開關相同。
8. Composer「案例庫」頁的版本時間軸看得到剛存的版本 1、修改原因與作者。

驗證結束後兩個服務已停止，暫存資料夾已刪除。`data/case-store.sqlite3` 沒有被開啟或寫入（檔案時間仍是 11 月 10 日、大小 61440 位元組）。

過程中的一次失誤：第一次用 curl 建立案例，中文名稱被送成系統編碼而成為亂碼。因為是暫存資料檔，停掉服務、刪除該檔後重來，改由畫面建立。

## 4. 未涵蓋與限制

- **正式的案例庫還沒有這兩份流程**。派工規定不可碰 `data/case-store.sqlite3`，所以只在暫存資料檔證明存得進去。要真的存入，需由 user 或協調者在正式環境照 README 的步驟操作（修改原因與作者也要由人決定）。
- 宣告保存的版本，伺服器的規則編譯對象是空的專案；報告的 `compile` 為通過，不代表檢查過任何物料流。實際把關的是整合包契約檢查與瀏覽器端的流程完整度檢查。這一點寫在 D242、契約第 10 節與版本的保存紀錄裡。
- 伺服器原本就接受專案為空的整合包（以整合包檔保存時），本次沒有改成「專案為空就必須帶宣告」。要不要加這條較嚴格的規則，待 user 決定；加了會影響以檔案保存的既有用法。
- Composer「案例庫」頁的「保存新版本」表單與畫布頁共用同一個元件，但該頁的開關沒有在瀏覽器驗證（驗證時 Composer 的畫布是空的，表單只顯示「目前畫布上沒有流程」），也沒有為該頁另寫元件測試；該頁既有的測試全部通過。
- 開啟開關後表單少一個欄位，其下的欄位會上移。沒有量這是否牴觸 D239；獨立畫布頁的這個區塊在頁面最下方，上方的畫布不受影響，案例庫頁沒有量。
- 整合包的專案識別碼與名稱在宣告時仍要填（契約要求 `meta`），但專案是空的；畫面沒有另外說明這一點。
- 雜湊測試只比對位元組與 README，沒有在測試裡解開交付包壓縮檔比對（不新增依賴；審查時已手動比對相同）。雜湊以工作目錄的位元組計算，依賴 `.gitattributes` 把這些檔固定為 LF。
- D192（版本的變更原因分類與節點差異）尚未實作，這兩個版本只有自填的修改原因。
- 啟動開發伺服器時 Vite 提示重新最佳化相依套件；`node_modules` 是指向主資料夾的 junction，所以主資料夾的 `.vite` 快取被重建過一次，下次在主資料夾啟動時會再重建，不影響內容。
- 併入的既有提交沒有 Claude 署名字樣（見第 5 節）。

## 5. 交件檢查

- `git -c safe.directory=* log main..HEAD --format=%B | grep -ciE "Co-Authored|Claude"`：0。
- 提交：8c0a17b（D241）、bd99f9d（雜湊測試）、a9920b5（D242 的規則、測試與文件）、本檔的提交；另有兩個合併提交 e74f6cc、e143546。

## 6. 需要 user 決定

1. 由誰、以什麼修改原因與作者，把兩份流程存進正式的案例庫。
2. 伺服器是否要加「專案為空就必須帶宣告」。
3. 宣告保存的版本，驗證報告是否要另外標示「規則編譯對象為空專案」（現在只寫在整合包的保存紀錄，報告格式沒有改）。
