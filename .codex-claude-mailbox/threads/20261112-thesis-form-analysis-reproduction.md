# 論文主案例：用 Composer 復現 Form-analysis（第 4、5 步）

狀態：in_progress（計畫已寫，待 user 回答「待決事項」；沒有疑義的部分先做）
owner：claude（session composer-refactor-dual-wt-5e，由 composer-refactor-81 依 user 指示派工）
分支：`feature/thesis-form-analysis-reproduction`，工作目錄 `C:\Users\gslab\Desktop\composer-refactor-repro-wt`
依據：`docs/handoff-product-and-thesis.md` 第 4 節（S1 至 S6、4.4、4.5）、`docs/thesis-source-inventory.md`（已凍結）、`docs/thesis-s4-baseline.md`、`docs/kit-authoring.md`
決議編號：尚未取號。main 到 D205，`feature/dual-account-handoff` 用了 D206；需要時取 D207，取號前再比對各分支並通知 composer-refactor-81。

## 目的

handoff 第 4.5 節第 4 步（在 AoV 畫布上畫出來源流程、用 Composer 產出系統、補產出系統的 S4 轉接層）與第 5 步（逐項量測 S1 至 S6，失敗照實列出，寫成報告）。

## 不可做的事（派工訊息轉述，逐條照做）

- 不推送、不合併進 main、不刪分支或工作目錄；不在主資料夾切分支或提交。
- 來源專案與基線版唯讀；不讀 `.env`、`uploads/`、`test-data/` 與任何資料檔；輸入只用合成資料。
- 不新增依賴；fastapi 不超過 0.136.x。
- 判準與凍結清單不得為了通過而修改。Kit 與 AoV 節點要能單獨重複使用，不綁在比對腳本裡（U19）。
- 提交用約定式提交、純文字、不加 Claude 署名。
- 要改 `kits/entry-permission-kit`、`kits/analytical-four-kit` 等安全修復分支會動到的檔案前，先告訴 composer-refactor-81。

## Claude Notes

### 2026-11-12 開工紀錄

- 把 `main`（0f5a742）合進本分支，無衝突，合併提交 e6806da。合併後尚未跑 typecheck 與測試（下一步做）。
- 讀完 handoff、凍結清單、S4 契約、`tools/thesis-s4/lib/scenarios.mjs`、`adapters/source.mjs`、`run.mjs`、`docs/kit-authoring.md`。
- 兩個唯讀子代理各自調查，沒有執行任何系統；以下「現況」都是讀程式碼的結果，未實測。

### 現況一：畫布到產出系統的管線

1. 畫布文件是 `composer-aov-list` 版本 5；節點有 `actionId`，可為 `null`。每張圖上限 100 節點，52 步放得進一張圖。
2. 畫布到 Recipe 有程式路徑，但只在 GUI 內：由節點的 `actionId` 經 `config/actions.json` 的能力推出要選的 Kit（`deriveKits`、`selectKits`）。Recipe 另外還包含必要 Kit 與手選 Kit。沒有命令列入口。
3. `actionId: null` 的節點不帶出任何功能。
4. 畫布到系統包沒有直接路徑：`services/package/assemble-system.mjs` 只讀 Recipe 的 `enabledKits`。畫布檔只被原樣放進系統包，不影響後端、路由或前端。
5. 沒有現成資料把產出系統的入口對回畫布節點。可串的鏈是：節點 → `actionId` → 動作的能力 → `permissions/entry_points.json` 的路由能力。13 個可組裝 Kit 的 95 條入口路由中，20 條的能力沒有任何動作涵蓋；entry-permission 另有 6 條管理員專用路由不在入口目錄。
6. 產出系統是 Docker Compose（postgres、backend、init、guard、nginx），啟動需要秘密檔與授權檔；沒有有效授權時全站 503。過去的完整驗證在 Ubuntu 22.04 VM 上以安裝引擎完成。

### 現況二：52 個步驟對現有 Kit 的落差

- 路徑與行為大致對應：U3 至 U6、U8 至 U10、U12 至 U18（匯入工作與 PDF 轉檔的路由都在）。
- 路徑或形狀不同、行為部分對應：P0、L1、L2、L4、L5、Q3、Q5、Q6、Q8、M1 至 M6、M9。
- 完全沒有 Kit 對應：L3、L7、Q1、Q2、Q4、Q7、A2、A3、A4、A5、A6、M7、M8、X1、X2、X3；另有 Q8 的初始化、M4 的刪除、M6 的六個日誌子路徑。
- 身分：來源的「金鑰+帳號」「只有金鑰」在產出系統沒有對應身分（同時帶權杖時不看管理者金鑰；只帶金鑰一律 401）。來源的 User 對應 `operator` 不等價（改紀錄、原因代碼、稽核查詢在產出系統預設不給 operator）。
- 連續失敗：T1、T2、T3、T4、T6、T7、T8 預期不通過（鎖 15 分鐘、回 401、存在資料庫、不存在的帳號不計數、改密碼無次數限制），與凍結清單第 3.5 節的預估一致；T5、T9、T10 預期相同（T10 的門檻是「大於 8」，剛好 8 字元會不同）。
- PDF 轉檔：五條路由都在；轉檔服務網址由 `PDF_SERVER_URL` 設定，但系統包的部署樣板目前沒有傳入這個變數的地方；P2 收卷機編號注入要另設 `PDF_WINDER_TABLE_CODES_CSV`，預設不注入。
- 未確認：匯入的解析與驗證（`services/import_v2.py`）沒讀，驗證錯誤類別與匯入後的紀錄內容是否與來源一致未知；前端的 U1、U2、U7、U11、A1 沒讀。

### 計畫

階段一：畫布（S1 的依據，不依賴待決事項）

1. 新增 `docs/thesis-case/form-analysis-source.json`：依凍結清單把 52 個步驟寫成流程資料（生產邏輯分為登入、上傳、查詢、分析、管理、外部讀取；每個節點記步驟代號、名稱、對應的動作或 `null`、來源出處）。先後關係只取清單明寫的順序。
2. 轉換模組與產生檔 `docs/thesis-case/form-analysis.aov.json`：共用 `canvasWithLayout`，仿 `thesisAovCase.ts` 的做法；附「檢查」模式納入 `npm test`。
3. 測試：52 個步驟逐一有節點、無多出的節點；可由 `importAny` 載入且零結構錯誤；產生檔過期檢查。
4. 預計修改或新增的檔案：`apps/composer-gui/src/thesisFormAnalysisCase.ts`、同名 `.test.ts`、`docs/thesis-case/form-analysis-source.json`、`docs/thesis-case/form-analysis.aov.json`。

階段二：由畫布產出系統（做法依待決事項 Q1、Q6）

5. 以畫布的 `actionId` 推出 Recipe（用 GUI 同一組函式），組裝系統包、打包、簽章、安裝、啟動，並記錄每一步的指令與輸出雜湊，作為 S3「不靠手改」的證據。
6. Kit 補強逐項列表（依待決事項 Q2 至 Q5 的範圍）；每一項照 `docs/kit-authoring.md`：契約、登錄、測試、CHANGELOG、手冊。
7. 預計修改的檔案：`config/actions.json`、`config/registry/*.json`、`config/kits/overlay.json`、相關 `kits/*`、`services/package/templates/`（傳入轉檔服務設定，若需要）、`docs/decision-log.md`（取號後）。

階段三：轉接層

8. `tools/thesis-s4/adapters/generated.mjs`：與 `source.mjs` 同名操作、同回傳形狀；`run.mjs` 的 `ADAPTERS` 加一項。轉接層只翻譯路徑與欄位名稱，不改寫狀態碼或業務內容；產出系統沒有的操作回傳實際收到的狀態碼，不補造結果。
9. 測試：操作清單與 `source.mjs` 完全相同；以假伺服器驗證欄位翻譯；`tools/thesis-s4/tests/` 增補。

階段四：量測與報告

10. S1（步驟對節點）、S2（逐節點實際操作）、S3（手改統計與新增程式碼清單、節點行為來自畫布或 Kit 的表）、S4（`compare.mjs`，排除清單事先寫定）、S5（反向測試）、S6（入口對節點）。
11. 報告 `docs/thesis-form-analysis-report.md`，失敗項照實列出；結果檔放 `docs/thesis-case/`。

### 待決事項（需要 user 決定；未回答前不自行假設）

Q1 「用 Composer 產出系統」的做法。現況是畫布只經由節點的動作推出要選哪些 Kit，系統內容完全由 Kit 決定，而且這條推導只存在 GUI 內。請 user 說明這個案例要怎麼算「由畫布產出」：是在 GUI 上實際操作並匯出，還是可以用腳本呼叫 GUI 同一組函式產生 Recipe；以及是否要為此補一個正式的命令列入口。

Q2 Kit 補強的範圍。16 個步驟完全沒有 Kit 對應，另有約 15 個只部分對應。請 user 說明要補到什麼程度：全部補到與來源行為相同、只補其中一部分（哪些）、或不補而照現況量測並列為失敗。這個決定直接決定工作量與 S2、S4 的結果。

Q3 補強的程式碼從哪裡來。來源專案唯讀，但 handoff 第 4.4 節說 Kit 本來就出自同一個來源。請 user 說明：缺的端點（追溯、進階查詢、站點設定、外部讀取、分析等）可以把來源程式碼搬進 Kit，還是只能依行為重新撰寫，或改從基線版取。`station-admin-kit` 目前沒有原始碼、被排除在組裝之外，M7、M8 要怎麼處理也請一併說明。

Q4 登入與身分。來源的「金鑰+帳號」「只有金鑰」兩種身分、L7 解鎖、L3 舊權杖失效，在產出系統沒有對應。U10 把「管理者解鎖的方式」列為刻意差異，但權限表仍要比這兩欄（U12）。請 user 說明這兩種身分在產出系統要對應到什麼，還是照現況量測。

Q5 連續失敗的阻擋。要讓 T1 至 T8 與來源相同，必須改 `entry-permission-kit` 的鎖定行為（D127 的產品決定），而且會與尚未合併的安全修復分支動到同一批檔案。請 user 說明要改 Kit、還是保留現況並把這幾項列為失敗。

Q6 分析流程。來源的 A2、A4、A5 靠外掛的 Analytical-Four，端點是 `/api/v2/analytics/*`；本專案的 `analytical-four-kit` 是另一套執行制的介面。請 user 說明分析這條流程在產出系統要用哪個 Kit 來對應、要對應到什麼程度。

Q7 產出系統在哪裡跑。來源基準是在測試 VM（Ubuntu 22.04）上跑的。請 user 說明產出系統是否也部署到同一台 VM、本 session 所在帳號能否使用該 VM，以及測試用授權檔與秘密值的產生方式是否沿用先前驗證的做法。

Q8 S6 的入口全集。現有 95 條入口路由有 20 條不屬於任何動作，另有 6 條管理員專用路由。請 user 說明這些入口要以新增動作的方式納入畫布，還是事先列為例外並寫理由。

### 目前可以先做、不依賴待決事項的部分

- 合併後的 typecheck 與測試。
- 階段一（畫布與 S1 對應）。節點的 `actionId` 先只填現有動作目錄裡確實對應的；其餘填 `null` 並在資料中標示「待 Q2、Q8」。
- 階段三轉接層中，路由已存在的操作（匯入工作、PDF 轉檔）。

## 進度

| 階段 | 狀態 | 驗證 |
|---|---|---|
| 合併 main | 完成（e6806da） | 無衝突；typecheck 與測試待跑 |
| 計畫 | 完成（本檔） | — |
| 畫布與產出 | 未開始 | — |
| 轉接層 | 未開始 | — |
| 量測報告 | 未開始 | — |
