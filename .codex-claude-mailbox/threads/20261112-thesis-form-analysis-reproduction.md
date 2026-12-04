# 論文主案例：用 Composer 復現 Form-analysis（第 4、5 步）

狀態：in_progress（計畫已寫，待 user 回答「待決事項」；沒有疑義的部分先做）
owner：claude（session composer-refactor-dual-wt-5e，由 composer-refactor-81 依 user 指示派工）
分支：`feature/thesis-form-analysis-reproduction`，工作目錄 `C:\Users\gslab\Desktop\composer-refactor-repro-wt`
依據：`docs/handoff-product-and-thesis.md` 第 4 節（S1 至 S6、4.4、4.5）、`docs/thesis-source-inventory.md`（已凍結）、`docs/thesis-s4-baseline.md`、`docs/kit-authoring.md`
決議編號：WP-H 取 D211（2026-11-16，取號時比對過本機所有分支，main 到 D210；尚未經 composer-refactor-81 確認）。D207 保留給本分支的站點設定 Kit，尚未使用。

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

### 2026-11-12 階段一：畫布（S1 的依據）

開發內容：

- `docs/thesis-case/form-analysis-source.json`：52 個步驟的流程資料，分六個生產邏輯（登入 8、上傳 18、查詢 8、分析 6、管理 9、外部讀取 3）。每個節點記步驟代號、業務名稱、動作、對應程度與依據；每條連線記依據。
- `apps/composer-gui/src/thesisFormAnalysisCase.ts`：檢查流程資料（每個凍結步驟恰好一個節點、動作與對應程度不得矛盾、依據不得空白）並轉成畫布。
- `apps/composer-gui/src/thesisAovCase.ts`：把「多個生產邏輯合成一份畫布」抽成 `logicsToCanvas` 供兩個案例共用；`originalToCanvas` 改為呼叫它，行為不變（原有 5 項測試仍通過）。
- `docs/thesis-case/form-analysis.aov.json`：產生檔，`npm test` 檢查是否過期；以 `THESIS_CASE_UPDATE=1` 更新。

目的：S1 要求來源流程每個步驟在畫布上都有節點。這一批只完成「有節點」，不代表節點可操作。

對應程度（讀程式碼的判斷，未實測；待決事項 Q2、Q8 回答後會變動）：

| 對應程度 | 數量 | 步驟 |
|---|---|---|
| 現有動作對應 | 14 | L1、L4、U3、U4、U5、U6、U8、U9、U10、U13、U14、U15、U16、U17 |
| 部分對應 | 13 | L3、L5、Q3、Q5、Q6、Q8、M1 至 M6、M9 |
| 沒有對應的動作 | 19 | P0、L2、L7、U12、U18、Q1、Q2、Q4、Q7、A2 至 A6、M7、M8、X1 至 X3 |
| 只在瀏覽器內 | 6 | L6、U1、U2、U7、U11、A1 |

合計 14 + 13 + 19 + 6 = 52。

畫布上的先後關係是 Claude 依清單第 2 節文字所做的判讀，每條連線都寫了依據，需要 user 審閱。已知的取捨：

- 清單寫「重新驗證回到 U3」，畫布不允許循環，改畫成 U8 → U9。
- 「先登入才能做其他流程」無法畫成跨圖連線，只由 P0 節點表達，留給 S5 反向測試。
- 帶動作的節點（如「以批號查詢紀錄」）在正式匯出時會要求表單與參數，目前只通過結構檢查（草稿匯出），待補項尚未清點。

測試方式與結果：

- 合併後：`npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0（只看了輸出的最後 40 行，GUI 測試的總數沒有記下）。
- 本批：`npx vitest run --configLoader native thesisFormAnalysisCase thesisAovCase` 2 檔 12 項通過；`npm.cmd run typecheck` 通過。
- 新增 6 項測試守住：52 個步驟各一個節點；可由 `importAny` 載入且名稱、動作、連線不變；動作都存在於目錄、只在瀏覽器內的步驟不得帶動作；缺少、重複、未知步驟會被列出；動作與對應程度矛盾會被拒絕；產生檔過期檢查。
- 提交前重跑完整 vitest：76 檔 992 通過、1 略過（既有）。`npm.cmd test` 的其餘四組（preview、案例庫函式庫、案例庫服務、thesis-s4）在本批之後沒有重跑。
- 沒有做的：沒有在獨立畫布的瀏覽器畫面上實際載入這份檔；沒有做變異檢查。

### 2026-11-12 user 對待決事項的回答（經 composer-refactor-81 轉達；引號內是轉述的 user 原話）

| 題 | 回答 | 影響 |
|---|---|---|
| Q1 | 「在GUI實際操作後匯出」 | Recipe 必須由 GUI 實際操作匯出，不用腳本代替。本 session 沒有瀏覽器操作工具，這一步由誰操作已回問，尚未回答 |
| Q2 | 「全部要補」 | Kit 補到與來源行為相同 |
| Q3 | 「有來源搬來源，沒有來源直接補上」 | 來源有程式碼的搬進 Kit，沒有的直接寫。搬入的檔案比照 `analytical-four-kit` 的 `SOURCE.md` 列出來源路徑與改動清單（這一句是 composer-refactor-81 的建議，不是 user 的話）。來源的資料檔、`.env`、`uploads/`、`test-data/` 仍不可讀、不可搬 |
| Q7 | 「系統在VM(ubuntu)跑，可沿用先前做法」 | 產出系統部署到測試 VM |
| Q8 | 「用新增動作納入畫布」 | 20 條不屬於任何動作的路由與 6 條管理員專用路由都以新增動作納入 |
| Q4 | 未定案 | composer-refactor-81 正在準備建議。定案前不動 `entry-permission-kit` |
| Q5 | 未定案 | 同上 |
| Q6 | user 反問兩個分析 Kit 的差別與命名 | 已把事實回給 composer-refactor-81：來源分析頁是「從已匯入紀錄撈資料、即時呼叫外掛 Analytical-Four」，`analytics-kit`（基礎統計）與 `analytical-four-kit`（上傳檔案後執行）目前都沒有這個接法；放進哪個 Kit 待 user 決定 |

另外兩個畫法取捨（U8 接 U9、以 P0 表達先登入）user 尚未回覆。

### 2026-11-12 階段二：Kit 補強清單（依 Q2「全部要補」、Q3、Q8）

依據兩份唯讀調查（靜態閱讀，未執行）。基線版沒有下列缺檔的來源，只能從來源專案搬或新寫。

調查到的前提：

- 三道製程的紀錄與明細、匯入工作、上傳、PDF 轉檔的資料表，Kit 與來源相同或只差寫法，可沿用。
- 不相容：修改原因代碼（欄位 `code`、`label` 對來源的 `reason_code`、`description`）；修改紀錄與稽核事件的欄位限制；站點結構 Kit 多三欄。缺少：驗證規則、分析對應兩張表。
- 匯入分流：場域內存在代碼等於表單種類的站點時，Kit 的匯入改寫通用紀錄表，不寫三道製程的紀錄表。來源會建立 P1、P2、P3 三個站點，同時仍寫三道製程的紀錄表。
- 系統包的初始化不建立表單種類登錄，照現況 P1 匯入會被拒絕。
- 路由模組檔名必須是 `routes_*.py`，新檔要在 `services/preview/assemble.mjs` 的前綴表登記；模型不能用 `from app.models import X` 匯入；`npm test` 不含 `services/package/tests`，要另跑。
- 動作目錄上限 100 個，目前 55 個。

工作包（每一項都照 `docs/kit-authoring.md`：契約、登錄、流程描述與 CHANGELOG、動作、Kit 測試；搬入的檔案在該 Kit 的 `SOURCE.md` 列出來源路徑與改動）：

| 編號 | 內容 | 對應步驟 | 放在哪裡 | 來源 | 狀態 |
|---|---|---|---|---|---|
| WP-A | 匯入前提：初始化建立 P1、P2、P3 的表單種類登錄；處理「有站點就改寫通用紀錄表」的分流，使三道製程的紀錄表照來源寫入 | U3 至 U10 | `import-pipeline-kit`、`services/package/templates/system_init.py` | 來源 `main.py` 的啟動種入、`services/import_v2.py` | 可開始 |
| WP-B | 批號建議、批號查詢、進階查詢與下拉選項；產品追溯、收卷機追溯 | Q1 至 Q5、A3、A6 | `query-traceability-kit`（新增路由模組，保留既有兩條路由） | 來源 `routes_query_v2.py`、`traceability.py`、`services/product_id_generator.py` | 可開始；追溯用到的舊版紀錄表欄位在 Kit 被精簡，要先核對 |
| WP-C | 修改紀錄的請求形狀與禁改欄位、修改歷史、原因代碼初始化；稽核事件任何登入者可查、回傳清單；改密碼寫稽核事件 | Q6 至 Q8、M9 | `audit-edit-kit` | 來源 `routes_edit.py`、`routes_audit_events.py`、`schemas/audit.py` | 可開始；會改既有 Kit 的請求形狀與預設角色 |
| WP-D | 檔案式系統日誌六條路由 | M6 | `logs-ops-kit`（新增路由模組，保留既有兩條） | 來源 `routes_logs.py` | 可開始 |
| WP-E | 站點設定：站點、欄位定義、驗證規則、分析對應、站點關聯、站點追溯鏈，共 20 條路由，含兩張新資料表與三個服務 | M7、M8 | `station-admin-kit`（目前只有樣式檔，被排除在組裝外；要解除排除並補齊契約、登錄、流程、測試、手冊） | 來源 `routes_stations.py`、`services/schema_service.py`、`generic_validator.py`、`generic_traceability.py`、兩個模型 | 可開始；等同新增 Kit，需要決議編號 |
| WP-F | 外部讀取：攤平的分析資料、檢測資料、常數 | X1 至 X3 | `query-traceability-kit`（攤平服務）、`platform-core-kit`（常數路由） | 來源 `routes_ut.py`、`api/constants.py`、`traceability_flattener.py`、`ut_flattener.py`、`routes_analytics.py` 的三條 | 可開始 |
| WP-G | 執行分析、萃取分數、分析產出、客訴分析 | A2、A4、A5 | 待 Q6 | 來源 `routes_analytics.py` 其餘十條與四個服務；計算在外掛的 Analytical-Four | 待 Q6 |
| WP-H | 登入與身分：舊憑證失效、管理者金鑰、兩種管理者身分、使用者管理的差異、連續失敗的阻擋 | L2、L3、L5、L7、M1 至 M5、T1 至 T10 | `entry-permission-kit` | 來源 `routes_auth.py` | 待 Q4、Q5；不動 |
| WP-I | PDF：保存 PDF 與「由轉檔結果直接建立工作」的動作；部署樣板傳入轉檔服務位址、逾時、收卷機編號注入的設定 | U12 至 U18 | `upload-validation-kit`、`services/package/templates/` | 路由已存在 | 可開始 |
| WP-J | 動作目錄：現有 20 條沒有動作的入口路由、6 條管理員專用路由，以及上面新增的路由，全部納入動作；更新畫布的動作對應 | S6 | `config/actions.json`、`config/registry/`、`docs/thesis-case/form-analysis-source.json` | — | 隨各工作包進行 |
| WP-K | 部署設定：稽核事件開啟、站點設定開啟等與來源基準相同的設定值 | — | `services/package/templates/` | `docs/thesis-s4-baseline.md` 第 7 節 | 隨 WP-A、WP-E |

順序：WP-A → WP-B → WP-C → WP-D → WP-F → WP-I → WP-E → WP-J，WP-G、WP-H 等答案。每個工作包一個提交。

與安全修復分支重疊的檔案（要避開或先通知 composer-refactor-81）：`entry-permission-kit` 的 `routes_ep_auth.py`、`routes_ep_users.py`、`entry_permission/*`；`mod-subscription-kit` 的路由檔；`generic-forms-kit` 的 `routes_generic_forms.py`；`platform-core-kit` 的 `core/db_capabilities.py`；`analytical-four-kit` 的 `pipeline.py`、`settings.py`。上列可開始的工作包目前都不需要改這些檔案；WP-F 會在 `platform-core-kit` 新增檔案，不改 `db_capabilities.py`。

新增的待決事項：

Q9 S2「使用者能完成的操作」是否要求在產出系統的畫面上操作。來源有六個只在瀏覽器內發生的步驟（選檔、依檔名判定種類、表格內修正、移除檔案、選擇分析條件、登出），其餘步驟也都有畫面。請 user 說明 S2 是以畫面操作為準，還是以呼叫產出系統的介面為準；若以畫面為準，各 Kit 的頁面要補到什麼程度。這一題決定前端的工作量。

Q10 WP-C 會把 `audit-edit-kit` 的預設角色放寬（來源任何登入者都能修改紀錄、管理原因代碼、查稽核事件），並改變修改紀錄的請求形狀。這是產品行為的改變，請 user 確認是直接改 Kit 的預設，還是做成可設定、由這個案例的設定開啟。

Q11 WP-E 等同新增一個 Kit，依規範要記決議。請 user 確認由本案取 D207（取號前我會再比對各分支）。

工作量的實際情況：這份清單涵蓋約 60 條以上的新路由、兩張新資料表、七個以上的服務模組，以及對應的契約、登錄、動作、測試與手冊。不是一兩個工作階段能完成的量，會分多次提交與回報。

### 2026-11-12 WP-A 匯入前提（提交 0331479）

- `import-pipeline-kit`：列在 `LEGACY_TABLE_CODES_CSV` 的表單種類，即使場域有同代碼的站點，也寫進自己的紀錄表並做固定的批號檢查。這個設定在 `platform-core-kit` 原本就有，但沒有程式讀它；空值時行為不變。
- `services/package/templates/system_init.py`：初始化時把同一份清單登錄進表單種類登錄。
- 驗證：`import-pipeline-kit` 測試 32 項通過（新增 3 項）；`node --test services/package/tests` 75 項通過（新增 1 項，只檢查產生的腳本文字）。
- 未驗證：沒有在真的資料庫上跑初始化與匯入。
- 未完成：設定值怎麼進產出系統（Q12）。基線版的 Kit 清單裡，「站點資料串聯」的子功能「P1/P2/P3 相容層」宣告會帶入 `LEGACY_TABLE_CODES_CSV=P1,P2,P3` 與 `PDF_WINDER_TABLE_CODES_CSV=P2`，但組裝不看子功能，安裝引擎對環境欄位也有白名單。建議讓組裝讀 Recipe 選到的子功能並寫進後端環境；user 同意前不做。

Kit 測試的環境：暫存資料夾裡自建的 Python 3.13，裝 `services/preview/requirements.txt` 的固定版本；`asyncpg` 與 `psycopg2-binary` 在 3.13 沒有可用的安裝檔所以沒裝。正式環境是 Python 3.12 的容器。組裝用 `PREVIEW_PYTHON` 指向這個環境。

### 2026-11-12 WP-B 查詢與追溯（Q1 至 Q5、A3、A6）

開發內容：

- `kits/query-traceability-kit/src/backend/app/api/routes_query_records.py`（搬自來源 `api/routes_query_v2.py`，只刪不改）：批號建議、條件選項、紀錄查詢、多條件查詢四條路由。
- `kits/query-traceability-kit/src/backend/app/api/routes_traceability.py`（搬自來源 `api/traceability.py`）：產品追溯、收卷機追溯兩條路由；讀舊版資料列處有 11 處改為欄位不存在時回空值。
- `kits/station-data-link-kit/src/backend/app/services/product_id_generator.py`（原樣搬入）。
- 兩個 Kit 各有 `SOURCE.md` 列出來源檔、改動與沒搬的路由及理由。
- 登記：`services/preview/assemble.mjs` 前綴表加兩個模組；Kit 契約加六條路由（新增一個入口「以多個條件查詢紀錄」，因為唯讀入口只能放 GET）；能力登錄加五個能力並把 `query.records.search` 改為已實作；流程描述加五個節點、三條連線，CHANGELOG 第 2 筆；動作目錄加五個動作（55 變 60）。
- 契約既有兩條路由的能力名稱改成與登錄一致（`query.lot.search`、`query.trace.lot`），這樣入口才能經由動作指回畫布節點；沒有程式讀這個欄位。
- 畫布：Q1 至 Q5、A3、A6 的節點改指到新動作並重新產生 `form-analysis.aov.json`。

沒搬的來源路由：`/lots`、`/advanced`、`/records/advanced`（保留函式、拿掉路由）、`/records/stats`、`/records/{record_id}`、`/api/traceability/lot/{lot_no}` 不在凍結清單內；`/trace/{trace_key}` 與 Kit 既有路由路徑相同。

因此更新的既有測試：動作數 55 改 60；未驗證清單拿掉 `query.records.search`；兩個以它當「未驗證」範例的測試改用 `platform.health`；預覽的路由模組數 13 改 15；新動作加入「推導出的 Kit」檢查。

測試方式與結果：

- `query-traceability-kit` 測試 24 項通過（新增 13 項，不連資料庫）。
- `npx vitest run`：76 檔 997 通過、1 略過；`npm.cmd run typecheck` 通過。
- `node --test services/preview/tests/preview.test.mjs` 14 項、`node --test services/package/tests` 75 項、`tools/thesis-s4` 14 項通過；`node scripts/kit-changelog.mjs check` 一致。
- 未驗證：兩個搬入的路由檔沒有在真的資料庫上執行過，查詢與追溯的結果是否與來源基準相同要等部署後以 S4 比對。本機 Docker 沒有啟動；測試 VM 的登入方式本 session 還不知道。
- 未做：手冊沒有更新；沒有做變異檢查。

### 2026-11-12 WP-D 檔案式系統日誌（M6）

- `kits/logs-ops-kit/src/backend/app/api/routes_log_files.py`（搬自來源 `api/routes_logs.py`）：清單、檢視、統計、搜尋、下載、清理六條路由全部保留。唯一改動是日誌資料夾由固定的 `logs` 改為讀 `LOG_DIR`，因為產出系統把日誌寫到該設定指定的位置。`SOURCE.md` 有記錄。
- 登記：前綴表、Kit 契約（五條讀取併入既有入口；清理另開一個寫入入口，預設給 admin、manager）、能力登錄（另補登既有的日誌摘要）、流程描述兩個新節點與 CHANGELOG 第 2 筆、兩個新動作（動作目錄 60 變 62）。畫布的 M6 改指到「管理系統日誌檔」。
- `tests/conftest.py`：既有的 `test_log_client.py` 在還沒載入 httpx 時會放一個替身，會讓同一程序內用 TestClient 的測試失敗；先載入真正的 httpx 解決。
- 驗證：`logs-ops-kit` 測試 15 項通過（新增 13 項：一般使用者六條路由都被拒、管理者與管理員可讀、搜尋找得到指定的那一行、不是日誌檔的名稱回找不到、讀的是系統實際寫入的資料夾）。完整 vitest 76 檔 999 通過、1 略過；typecheck 通過；預覽測試 14 項、系統包測試 75 項通過；CHANGELOG 檢查一致。
- 未驗證：沒有在部署後的系統上執行過（測試 VM 192.168.200.63 於 2026-11-12 連線逾時、ping 無回應，已回報）。

### 2026-11-12 WP-F 之一：常數端點（X3）

- `kits/platform-core-kit/src/backend/app/api/routes_constants.py`（原樣搬自來源 `api/constants.py`）：材料清單、分條機清單、單一分條機、全部常數四條路由。
- `kits/platform-core-kit/src/backend/app/config/constants.py`：新增分條機顯示名稱的兩個函式。來源把材料、分條機、顯示名稱寫死在程式；本功能原本就由設定提供材料與分條機，顯示名稱比照辦理，新增設定 `SLITTING_MACHINE_DISPLAY_NAMES_CSV`。格式錯誤時啟動即失敗。
- 登記：前綴表、Kit 契約（新增唯讀入口）、能力登錄、流程描述一個新節點與 CHANGELOG 第 2 筆、一個新動作（動作目錄 62 變 63）。畫布的 X3 改指到新動作。
- 驗證：`platform-core-kit` 測試 23 項通過（新增 7 項）；完整 vitest 76 檔 1000 通過、1 略過；typecheck 通過；預覽測試 14 項、系統包測試 75 項通過；CHANGELOG 檢查一致。
- 未驗證：沒有在部署後的系統上執行過。
- 沒有動 `core/db_capabilities.py`（安全修復分支有改）。

Q12 的設定清單（到目前為止，要與來源基準相同，產出系統需要這些設定值；怎麼給尚未決定）：

| 設定 | 來源的值 | 用途 |
|---|---|---|
| `LEGACY_TABLE_CODES_CSV` | `P1,P2,P3` | 匯入寫進三道製程的紀錄表；初始化登錄表單種類 |
| `PDF_WINDER_TABLE_CODES_CSV` | `P2` | 轉檔出的分條表格注入收卷機編號 |
| `VALID_MATERIALS_CSV` | `H2,H5,H8`（來源程式中的常數） | 材料驗證、材料選項、常數端點 |
| `VALID_SLITTING_MACHINES_CSV` | `1,2` | 分條機驗證、常數端點 |
| `SLITTING_MACHINE_DISPLAY_NAMES_CSV` | `1=分條1,2=分條2` | 常數端點的顯示名稱 |
| `PDF_SERVER_URL`、`PDF_SERVER_TIMEOUT_SECONDS` | 假轉檔服務的位址、`5` | PDF 轉檔 |

前兩項是基線版子功能「P1/P2/P3 相容層」宣告會帶入的；其餘是場域資料。

### 2026-11-12 WP-I 之一：PDF 兩條路由的登記（U12、U18）

- 沒有改後端程式：保存 PDF（`POST /api/upload/pdf`）與由轉檔結果建立匯入工作（`.../convert/ingest`）的路由在 `upload-validation-kit` 早已存在，只是沒有登錄、沒有動作、流程描述也沒畫。
- 登記：能力登錄加兩個能力；契約的提供清單補上；流程描述加三個節點（保存、轉檔並取回表格、建立匯入工作）與兩條連線，各自掛在既有的三個 PDF 子功能下，CHANGELOG 第 2 筆（分類 align-runtime）；兩個新動作（動作目錄 63 變 65）。畫布的 U12、U18 改指到新動作。
- 因此更新的既有測試：`kitWorkflows.test.tsx` 以這個流程當範例，寫死的連線由一條改為三條。
- 驗證：完整 vitest 76 檔 1002 通過、1 略過；typecheck 通過；預覽測試 14 項、系統包測試 75 項通過；CHANGELOG 檢查一致；`upload-validation-kit` 既有測試 47 項通過（沒有新增 Kit 測試，因為沒有改後端程式）。
- 未做：部署樣板傳入轉檔服務位址等設定（等 Q12）。未驗證：沒有在部署後的系統上執行 PDF 流程。

### 2026-11-12 user 對 Q4、Q5、Q6 的決定（經 composer-refactor-81 轉達：三題都「按照建議」，建議內容是 composer-refactor-81 提給 user 的）

Q4 身分對應：

- 「金鑰+帳號」對應新角色「系統管理者」的帳號：可做全部操作，含修改站點設定（M8），不受「最後一位 Manager」限制。
- 「只有金鑰」對應新角色「帳號管理者」的帳號：只開放使用者管理（M1 至 M5）與查看身分，其餘拒絕。來源對它拒絕時回 401，產出系統因已登入會回 403；這個狀態碼差異要在比對前寫進排除清單並附理由。
- L7：以上述角色登入後才顯示管理頁籤；畫布保留節點；不重做管理者金鑰機制（凍結清單 3.4 第 3 點）。
- L3 舊憑證失效：不實作（凍結清單 3.4 第 2 點）；畫布保留節點。
- 依賴 `fix/entry-permission-user-manage-scope` 先合併。

Q5 連續失敗的阻擋：

1. `entry-permission-kit` 新增可設定的「嘗試限流」，涵蓋登入與改密碼：時間窗、門檻、是否含來源位址、回 429、在核對密碼前檢查。目標 T1 至 T5、T7、T8 相同。T7 改密碼時舊密碼錯回 401 並計入失敗，做成設定開啟，不改產品預設。
2. 既有的帳號鎖定（D127）改成可關閉或可調門檻；產品預設維持開啟，本案例的設定關閉或調整。
3. T6 不照做：計數留在資料庫；報告照實列為失敗並寫明原因。
4. 先合併兩條 entry-permission 修復分支再改。
5. 依來源位址計數時只信任 nginx 轉送的標頭（安全待辦 L4），一起做。

Q6 分析：來源「從已匯入紀錄撈資料、即時呼叫 Analytical-Four」的端點放進 `analytical-four-kit`，引擎只留一份；不放 `analytics-kit`、不另開 Kit。兩個 Kit 的顯示名稱是否修改 user 沒有指定，先不改（列為待決 Q14）。

WP-H 目前只做設計：兩條 entry-permission 修復分支是否合併 user 尚未回覆，回覆前不改 `entry-permission-kit` 的檔案。

### 2026-11-12 WP-G 開工前的引擎版本核對

- 來源基準掛載的是 Analytical-Four commit f49cfd3 的已追蹤檔案（`tools/thesis-s4/source-baseline/README.md`）。本機的 Analytical-Four 專案 HEAD 也是 f49cfd3，但工作樹有四個未提交的修改（`main.py`、`gemini_analyzer.py`、`data/raw/tools.py`、`.gitignore`），都不在 Kit 複製的範圍內。
- 把 Kit 的 `engine/` 逐檔與 `git show f49cfd3:<路徑>` 比對：34 個檔中 4 個是 Kit 新增的 `__init__.py`，21 個完全相同，其餘 9 個的差異只有匯入路徑、刪除繪圖套件的匯入、`data_preprocessor/__init__.py` 少幾行型別別名，以及 `SOURCE.md` 已記載的 `similar_searcher.py`、`topology_generator.py` 兩處行為修改。
- 來源的轉接層實際用到的引擎模組：類別分析、基本統計、比較器、貢獻分析、萃取、模型定義、序列化工廠。這些在 Kit 內都有，而且除匯入路徑外與 f49cfd3 相同。`similar_searcher` 與 `topology_generator` 不在來源轉接層的匯入清單內。
- 結論：就 A2、A4、A5 會用到的計算而言，兩邊是同一版引擎。這是比對原始碼的結果，沒有執行比較。

### 2026-11-12 WP-H 設計（只有設計，未改檔）

角色（`ep_roles`，由本案例的初始化或設定建立，不是內建角色）：

| 角色 | 對應來源身分 | 入口授權 |
|---|---|---|
| 系統管理者 | 金鑰+帳號 | 全部入口，含站點設定的寫入（2026-11-17 更正：原寫「使用者管理不受最後一位 Manager 限制」不成立。本 Kit 沒有這條規則，而且自訂角色一律不能變更 Manager 帳號；user 決定列為差異，不改產品） |
| 帳號管理者 | 只有金鑰 | 只有使用者管理（列出、新增、修改、停用、重設密碼）與查看自己的身分 |
| manager（既有） | Manager | 依來源權限表：使用者管理、日誌；不含站點設定寫入 |
| operator（既有） | User | 依來源權限表：上傳、查詢、分析、修改紀錄、原因代碼、稽核查詢、站點設定讀取（修改紀錄等三項待 Q10） |

設定項（`entry-permission-kit` 的設定，產品預設不變）：

| 設定 | 產品預設 | 本案例 | 作用 |
|---|---|---|---|
| 登入限流：是否開啟 | 關 | 開 | 開啟時在核對密碼前檢查，超過門檻回 429 |
| 登入限流：時間窗秒數、門檻 | — | 60、5 | 滑動視窗，舊的失敗逐筆過期（T1、T2） |
| 登入限流：計數鍵是否含來源位址 | — | 含 | 換位址另起計數（T4）；位址只取 nginx 轉送的標頭 |
| 登入限流：不存在的帳號是否計數 | — | 計 | T3 |
| 改密碼限流：是否開啟、時間窗、門檻 | 關 | 開、60、10 | T8 |
| 改密碼舊密碼錯誤的回應 | 400 | 401 並計入失敗 | T7 |
| 帳號鎖定：是否開啟 | 開（5 次鎖 15 分鐘） | 關 | 否則 T2 不會相同 |

- 計數存放：資料庫（新資料表：計數鍵、失敗時間）。T6（重啟後清空）因此不會相同，報告列為失敗。
- 成功登入清空該鍵的失敗紀錄（T5）。
- 比對前要寫進排除清單的條目：「只有金鑰」各列被拒絕時來源回 401、產出系統回 403（理由：產出系統的這個身分是已登入的帳號）；L7 的機制；L3。
- 動手前提：兩條 entry-permission 修復分支的合併方式確定。

### 2026-11-12 WP-G 分析已匯入的紀錄（A2、A4、A5、X1）

開發內容（都在 `analytical-four-kit`，依 Q6；只新增檔案，沒有改 `pipeline.py`、`settings.py`、`labels.ts` 與安全修復分支動到的兩個測試檔）：

- `src/backend/app/api/routes_analytics_records.py`（搬自來源 `api/routes_analytics.py`）：12 條路由。刪除 `/realtime-analysis`（來源畫面不呼叫、不在凍結清單內）。
- `src/backend/app/services/` 四個檔與 `src/backend/app/config/` 兩個檔（搬自來源同名檔）：引擎的匯入改指向本功能內的引擎；`_ensure_analytical_four_importable` 改為不做事；其餘不變。約六千行。
- `SOURCE.md` 新增一節，逐檔列出來源與改動。
- 登記：前綴表（路由檔自帶 `/api/v2/analytics` 前綴，登記為空前綴）；契約 12 條路由、兩個新入口；能力登錄 12 個能力；流程描述四個節點兩條連線，CHANGELOG 第 11 筆；四個新動作（動作目錄 65 變 69）。畫布的 A2、A4、A5、X1 改指到新動作。

途中修正的兩個錯誤：

- 一開始把前綴登記成 `/api/v2/analytics`，但路由檔本身已帶這個前綴，會變成重複；由新增的路由清單測試抓到。
- 序列化工廠的匯入要寫完整模組路徑，組裝的匯入檢查不認套件的轉出；由 `check_tree.py` 抓到。

因此更新的既有測試：

- `apps/composer-gui/src/thesisAovCase.test.ts`：Analytical-Four 使用前後比較的案例寫死了本功能流程的節點與連線數（22、23 改 26、25）與「Kit 新增的環節」清單（多四個）；`docs/thesis-case/analytical-four-comparison.md` 隨之重新產生。`docs/thesis-aov-case.md` 內文仍寫 22 個節點，沒有改（那份文件是另一個案例的契約）。
- `kits/analytical-four-kit/tests/test_kit_files.py`：路由、契約、登錄三者一致的檢查，改為同時讀新的路由檔。
- `services/package/tests/analytical-four-frontend.test.mjs`：「前端呼叫的路由等於契約宣告的路由」只比本功能自己的 `/api/analytical-four/*`；新搬入的 12 條路由沒有畫面，明確排除並寫了註解。這是放寬，等 Q9 決定是否要補畫面。

測試方式與結果：

- 新增 `tests/test_imported_records_analysis.py` 19 項通過（以 `--noconftest` 執行，不連資料庫）：路由清單、四種分條時間格式落在同一天、無法判讀的時間回空值、日期範圍的邊界、分析產出只能是固定清單內的名稱、產出檔不存在時回找不到、設定檔不存在時失敗、引擎不需要外部資料夾、產品編號的樣式判斷。
- 本功能其餘測試（含 `test_kit_files.py`）在開發機跑不起來：需要 PyTorch、sentence-transformers 等套件，暫存環境沒有裝。`test_kit_files.py` 的兩個斷言我另外用腳本重放過（36 條路由，三者一致；入口涵蓋全部能力）。完整的 Kit 測試要等發布閘門的映像。
- 完整 vitest 76 檔 1006 通過、1 略過；typecheck 通過；預覽測試 14 項、系統包測試 75 項通過；CHANGELOG 檢查一致。組裝含本功能的系統樹通過匯入檢查。
- 未驗證：沒有在真的資料庫上執行；沒有與引擎一起跑過一次分析（開發機沒有 scikit-learn 等套件）。

新增的待決事項：

Q14 `analytics-kit` 與 `analytical-four-kit` 的顯示名稱是否修改（user 提過命名可以分出差異，沒有指定改成什麼）。

Q15 分析設定檔與分析產出檔在產出系統從哪裡來。來源讀外部資料夾 `september_v2` 的 `config/ut_config_v3.json` 與分析產出檔；搬入的程式照來源的做法由 `ANALYTICS_CONFIG_PATH`、`ANALYTICS_ARTIFACTS_DIR` 指定路徑，找不到就失敗。本功能另有自己的設定與上傳流程（分析設定檔可上傳並接受），兩套設定要不要接在一起、基準用的那份設定檔怎麼提供，需要 user 決定。在此之前不讀取、不複製來源的設定檔與分析產出。

Q16 分析頁的畫面。搬入的 12 條路由在本功能沒有頁面；與 Q9（S2 是否以畫面為準）一起決定。

## 進度

| 階段 | 狀態 | 驗證 |
|---|---|---|
| 合併 main | 完成（e6806da） | 無衝突；typecheck 通過、`npm.cmd test` 結束碼 0 |
| 計畫 | 完成（本檔） | — |
| 畫布（S1 的節點） | 完成，待 user 審閱先後關係 | 2 檔 12 項測試、typecheck 通過 |
| 由畫布產出系統 | 未開始（待 Q1 至 Q8） | — |
| 轉接層 | 未開始 | — |
| 量測報告 | 未開始 | — |
| 資料模型現況盤點（2026-11-13，唯讀） | 完成，見 `docs/data-model-inventory.md`；設計待 user 確認，未實作 | 只讀程式，未執行；命中行數為近似值 |
| 設定項盤點（Q12 的依據，2026-11-15，唯讀） | 完成，見 `docs/generated-system-settings-inventory.md` | 只讀程式，未執行 |
| 分析 Kit 完整測試（VM） | 177 通過、1 失敗（既有）；獨立指令因 WP-G 新測試而收集失敗，未修 | 見「2026-11-16 分析 Kit 完整測試」 |
| 併入 main（aaebdbc，2026-11-16） | 完成（a87038e） | 見「2026-11-16 併入 main」；完整 vitest 有一項時間餘裕不足的測試，三次兩敗一過 |
| WP-H 登入鎖定與新角色（2026-11-16） | 完成（be81c6b、2cd3a2a、2a9cbf8、db35a0c），T6 為已知失敗 | 見「2026-11-16 WP-H 實作」；端對端 49/49 與 27/27，T 列 9/10 與來源相同 |
| 再併入 main（b6163d6）與資料契約分支（2026-11-17） | 完成（96cade9、ab11021） | npm 測試待共用的 node_modules 重裝後再跑；Kit 與安裝引擎的 Python 測試已在新版相依下通過 |
| 垂直切片檢查點一：發布建表與共同資料入口（2026-11-17） | 完成，待協調者回覆後才做檢查點二 | 見「2026-11-17 垂直切片檢查點一」；PostgreSQL 上 26 項通過 |
| WP-H 審查意見與 2026-11-17 定案事項（2026-11-17） | 直接修的五項與排除清單已完成；L4 隨檢查點四；帳號列舉待 user | 見「2026-11-17 第三份通知與 WP-H 審查的處理」 |
| 垂直切片檢查點二：資料範圍與兩個帳號（2026-11-17） | 完成，待協調者回覆後才做檢查點三 | 見「2026-11-17 垂直切片檢查點二」；PostgreSQL 上 50 項通過 |

### 2026-11-16 分析 Kit 完整測試（VM，user 同意後執行）

環境：測試 VM，自建映像 `a4kit-test-5e`（以 VM 既有的 `python:3.12.8-slim-bookworm` 為底，安裝預覽的 requirements、本 Kit 的 `requirements.txt` 與 `requirements-test.txt`；Python 3.12.8、torch 2.14.1+cpu、sentence-transformers 5.2.0、chromadb 1.4.1、scikit-learn 1.7.2），映像 2.57GB。測試容器不連網路（`--network none`，另設離線變數），程式碼唯讀掛入，提交 `181878c`。測試使用內建的雜湊向量，沒有下載嵌入模型。

結果（三次執行）：

| 執行 | 指令 | 結果 |
|---|---|---|
| 1 | Kit 文件記載的獨立指令（後端用 Kit 自己的 `src/backend`） | 收集階段失敗，0 項執行：`test_imported_records_analysis.py` 匯入 `app.api.deps` 失敗 |
| 2 | 同上，`A4_BACKEND` 指向組裝好的系統樹 | 177 通過、1 失敗、0 略過 |
| 3 | 獨立指令，排除 `test_imported_records_analysis.py` | 158 通過、1 失敗、0 略過 |

發現：

1. **WP-G 造成的缺陷（我的）**：新增的 `test_imported_records_analysis.py` 需要其他 Kit 的模組（`app.api.deps`、三道製程的模型），放在 Kit 的測試資料夾後，Kit 文件記載的獨立測試指令整個跑不起來。先前在開發機以 `--noconftest` 加系統樹路徑執行，沒有發現。尚未修正；搬入的取數層依新資料模型要改接新表，修法與那項一起定。
2. **既有的失敗（不是本分支造成）**：`test_measure_kit.py::MeasureTests::test_demo_cleanup_error_keeps_completed_measurement`，`AssertionError: 0 != 1`。該測試與 `tools/measure_kit.py` 自 `1bb352d` 後沒有改過；在開發機（Python 3.13）單獨執行同樣失敗。測試替換的 `rmtree` 只接受 `onerror` 參數，而 Python 3.12 與 3.13 的暫存資料夾清理是以 `onexc` 呼叫；呼叫方式已確認，是否就是失敗原因未驗證。
3. `test_kit_files.py`（6 項）：隨整個資料夾執行，執行 2 與 3 都沒有略過或收集錯誤，失敗的只有上面那一項。精簡輸出不列檔名，所以沒有逐檔的紀錄可以附上。

清理：映像與 `~/a4kit-test-5e` 已刪除；VM 回到執行前的狀態（六個映像、三個既有容器、根目錄可用 6.5G），沒有動不是我建的東西。建置期間可用空間最低 4.2G。

### 2026-11-16 WP-G 測試檔拆分（止血，composer-refactor-81 指示）

- 原因：`tests/test_imported_records_analysis.py` 匯入路由模組，路由模組需要其他 Kit 的 `app.api.deps` 與三道製程的模型，Kit 文件記載的獨立測試指令因此在收集階段失敗。
- 做法：拆成兩個檔。`test_imported_records_analysis.py` 留下只用本 Kit 模組的 13 項；需要路由模組的 6 項（路由清單 1 項、產品編號樣式 5 項）移到 `test_imported_records_routes.py`，檔頭以 `pytest.importorskip("app.api.deps")` 判斷，沒有合併後端時整檔略過並印出原因。
- 沒有照指示移到系統包層級的測試，理由：系統包層級的測試是固定三個檔（`services/package/selftest.mjs` 的 `SYSTEM_TESTS`，由 `selftest.test.mjs` 鎖定，雜湊寫入安裝包的測試證明），每個安裝包不論選了哪些 Kit 都會跑；放進去會讓沒選分析 Kit 的安裝包失敗或同樣要略過，還要改發布閘門。發布閘門本來就以合併後端跑各 Kit 的測試（`docs/kit-authoring.md` 第 6 節第 2 點），這 6 項在那裡會執行。此取捨待 composer-refactor-81 確認。
- 驗證（開發機，Python 3.13，`--noconftest`，因為開發機沒有 PyTorch、requests 等套件，Kit 的 conftest 載不起來）：
  - 匯入路徑只有本 Kit 的 `src/backend`：13 通過、1 略過（整檔，內含 6 項未執行）、0 失敗。
  - 匯入路徑為組裝好的系統樹：19 通過、0 略過、0 失敗。
- 未驗證：Kit 文件記載的完整獨立指令（含 conftest 與其餘測試）沒有重跑；VM 上的測試映像已刪除，重建需要再取得同意。

### 2026-11-16 分析 Kit 測試第二次（VM，整合分支 27a76da 與本分支 b390dea）

composer-refactor-81 要求，用來驗證整合分支上的 llm-scope 修復與依賴升級。映像 `a4kit-integ-5e`（基底 `python:3.12.8-slim-bookworm`，2.58GB，依 27a76da 的 requirements 建置），容器不連網路，程式唯讀掛入，逐項輸出（`-v`）。

實際安裝版本：Python 3.12.8、torch 2.14.1+cpu、sentence-transformers 5.6.0、chromadb 1.5.9、scikit-learn 1.7.2、scipy 1.15.3、fastapi 0.136.3、starlette 1.10.0、requests 2.34.2、pandas 2.2.3、numpy 2.1.3、pytest 9.1.1。

| 次 | 對象與指令 | 結果 |
|---|---|---|
| 1 | 27a76da，Kit 文件記載的獨立指令 | 165 通過、1 失敗、0 略過 |
| 2 | 27a76da，`A4_BACKEND` 指向以整合工作樹組裝的系統樹 | 165 通過、1 失敗、0 略過 |
| 3 | b390dea，獨立指令（映像的套件版本是 27a76da 的，不是本分支 requirements 的版本） | 171 通過、1 失敗、1 略過 |

- 三次失敗的都是同一項：`test_measure_kit.py::MeasureTests::test_demo_cleanup_error_keeps_completed_measurement`，`AssertionError: 0 != 1`。27a76da 不含本分支的變更，所以這項失敗不是本分支造成。
- 27a76da 上 `test_runs.py` 16 項、`test_settings.py` 30 項全部執行且通過（本分支是 15 項與 24 項，差異來自修復分支新增的測試）。
- 第 3 次確認了測試檔拆分：獨立指令可以收集；`test_imported_records_analysis.py` 13 項通過；`test_imported_records_routes.py` 整檔略過（6 項未執行），原因有印出；`test_kit_files.py` 6 項通過。
- 第 3 次我先只送了 Kit 資料夾，`test_kit_files.py` 有一項因找不到 `config/registry` 失敗；那是我送檔不完整，改送整個提交後重跑才是上表的結果。
- 警告 25 則，未逐一檢視；看到的兩種是 scikit-learn 的欄名提示與 starlette 對 httpx 測試用戶端的棄用提示。
- VM：建置期間根目錄可用空間最低 4.2G；映像與 `~/a4kit-integ-5e` 已刪除，結束時可用 6.4G。沒有動 `integ-e2e`、`s4-baseline` 與其他人的東西。逐項紀錄在本機暫存資料夾，未進 repo。


### 2026-11-16 併入 main（協調者 composer-refactor-81 派工，本次由 composer-refactor-dual-wt 的工作階段執行）

- 把 `main`（aaebdbc）併入本分支，合併提交 a87038e。衝突只有 `.codex-claude-mailbox/index.md` 一處（兩邊各加一列，都保留）；其餘 89 個檔自動合併，預期會衝突的 entry-permission、`routes_generic_forms.py`、`db_capabilities.py`、analytical-four 的檔案都沒有衝突。
- 第 6 版：程式輸出經由 main 的匯出函式已是第 6 版，產生案例檔的程式不必改；`docs/thesis-case/form-analysis.aov.json` 以 `THESIS_CASE_UPDATE=1` 重新產生，差異只有版號一行。第 5 版無損載入由 main 的測試涵蓋。沒有動任何畫布元件。
- 驗證（開發機，除另註明）：
  - `npm.cmd run typecheck` 通過。
  - 完整 vitest：78 檔，1089 通過、1 略過。但 `ExampleLibrary.test.tsx` 的「standalone loads an example into the real canvas…」在完整套件下不穩定：合併當下三次完整執行，兩次因 5 秒逾時失敗、一次通過；之後 WP-H 期間的完整執行都通過。量測：該項在 main 同提交（`layers-wt`，aaebdbc）的完整套件下要 4402 毫秒，合併後 4588 毫秒；單獨執行分別是 1133 與 1317 毫秒。原因是 main 的測試本身只剩約一成餘裕，本分支把第一個範例（分析 Kit 的流程）由 22 個節點擴充為 26 個後更接近上限。沒有調整該測試的逾時，待 composer-refactor-81 決定。
  - 系統包 node 測試 77 項、預覽 14 項、案例庫 38 項與 10 項、thesis-s4 14 項、雙帳號 11 項通過；CHANGELOG 檢查一致。
  - Kit 測試（以全部 13 個 Kit 組裝的後端為匯入路徑，Python 3.13，套件版本同本分支的 requirements）：analytics 29、audit-edit 24、entry-permission 46、factory-core 31、generic-forms 5、import-pipeline 32、logs-ops 15、mod-subscription 27、platform-core 26、query-traceability 24、station-data-link 39、upload-validation 47，全部通過。
  - 分析 Kit（VM，映像 `a4kit-merge-b1`，Python 3.12.8、torch 2.14.1+cpu、sentence-transformers 5.2.0、chromadb 1.4.1、fastapi 0.115.0；容器不連網路，程式唯讀掛入）：獨立指令 178 通過、1 失敗、1 略過；指向組裝後的後端 184 通過、1 失敗、0 略過。失敗的都是既有的 `test_measure_kit.py::MeasureTests::test_demo_cleanup_error_keeps_completed_measurement`。映像與資料夾已刪除，可用空間回到 6395M，建置期間最低 4111M。
- 工作目錄沒有用 EnterWorktree 切入：工具以主資料夾擁有者不同（dubious ownership）為由拒絕，沒有為此修改全域 git 設定，直接以絕對路徑在本工作目錄作業。

### 2026-11-16 WP-H 實作（D211）

目的：讓產出系統能照來源的方式限制連續失敗的登入與改密碼（凍結清單 T1 至 T10），並備妥比對前的排除清單。依本檔「WP-H 設計」一節；與設計不同或設計沒寫到的地方都列在「我的判斷」與「待決定」。

開發內容：

- `entry-permission-kit`（be81c6b）：`app/entry_permission/attempts.py`（十個設定的讀取與計數鍵，無第三方匯入）、`attempt_store.py`（資料庫存取）、`models/ep_failed_attempt.py`（新表 `ep_failed_attempts`：種類、雜湊後的計數鍵、失敗時間）；`routes_ep_auth.py` 的登入與改密碼接上限流與鎖定開關；`configure_entry_permission` 啟動時載入設定。`manifest.json` 的 `runtimeEnv` 列出十個名稱；MIS 手冊補上設定表。沒有新增對外路由，流程描述與 CHANGELOG 不變。
- 設定的傳遞（2cd3a2a）：`services/installer/engine/install.py` 的白名單與驗證、`services/package/templates/` 的 `docker-compose.yml`、`env.example`、`README.md`；兩份安裝文件補說明。
- 端對端（2a9cbf8）：`tests/e2e/run_attempts.py` 與 `run.sh` 的第二、三段。
- 排除清單（db35a0c）：`docs/thesis-case/form-analysis-exclusions.json` 十六筆，與 `tools/thesis-s4` 的一項測試。

設定的名稱與預設見 `docs/generated-system-settings-inventory.md` 第 3 節。行為：

- 限流在核對密碼之前檢查，用完後回 429（`Too many failed attempts`），密碼正確也一樣；失敗滿時間窗即不再計入，逐筆過期；登入或改密碼成功即清空該鍵。
- 登入的計數鍵是租戶、輸入的帳號名稱、（選擇時）來源位址；改密碼的鍵是租戶與使用者識別碼，不含位址。鍵以清單編碼後雜湊，帳號名稱無法偽裝成另一組名稱加位址。
- 同一個鍵的嘗試以資料庫的交易層級諮詢鎖排隊，同時送出的多次猜測不會一起通過上限。
- 新密碼與目前密碼相同回 400，不計入失敗（T9）；欄位驗證的 422 在進入處理前就回應，不計入（T10）。
- 鎖定關閉後不再鎖定，先前留下的鎖定也不再生效。

測試方式與結果：

- Kit 測試 66 項通過（原 46 項；設定與計數鍵 6 項，登入與改密碼的行為 14 項，後者以記憶體內的假儲存取代資料庫）。變異檢查：路由 11 處、設定模組 8 處，全部被至少一個測試抓到；過程中補強了兩個原本抓不到變異的測試（登入與改密碼用同一種鍵、計數鍵改用分隔字元串接）。清單見 `tests/README.md`。
- 安裝引擎測試：VM 的 Linux 容器 98 項執行、0 失敗、19 略過（需要 Node、OpenSSL 或 cryptography 的授權測試）；開發機 98 項中 2 項失敗，是沒有這次改動時同樣失敗的 Windows 項目（檔案權限位元、處理器架構）。新增 3 項；安裝引擎的 6 處變異全部被抓到。
- 系統包測試 77 項通過（部署檢查改為以 Kit 的 `manifest.json` 名稱清單為準，要求部署範本與 `.env.example` 都有）；完整 vitest 78 檔 1089 通過、1 略過；預覽 14 項；thesis-s4 15 項（原 14）。
- 端對端（VM，Python 3.12.8 與 PostgreSQL 16.6 容器，兩輪；以下是第二輪）：既有 49/49；設定不完整時拒絕啟動並指出缺少的名稱；復現案例設定下 27/27；三份伺服器紀錄零錯誤。結束後清掉自己建立的容器、網路、資料夾，可用空間 6394M 與執行前相同。第一輪結束時留下 PostgreSQL 容器的匿名資料卷（49M），已確認建立時間後刪除，腳本與說明改為 `docker rm -f -v`。

T1 至 T10 對照來源基準（只比狀態碼）：

| 列 | 內容 | 來源 | 本 Kit | 結果 |
|---|---|---|---|---|
| T1 | 失敗 5 次後，第 6 次密碼正確 | 401 五次、429 | 401 五次、429 | 相同 |
| T2 | 61 秒後密碼正確 | 200 | 200 | 相同 |
| T3 | 不存在的帳號失敗 5 次後第 6 次 | 401 五次、429 | 401 五次、429 | 相同 |
| T4 | 同位址被擋、另一位址可登入 | 429、200 | 429、200 | 相同（見下方限制） |
| T5 | 失敗 4 次、成功、失敗 4 次、成功 | 401、200、401、200 | 相同數列 | 相同 |
| T6 | 重新啟動後再失敗一次 | 401 | 429 | **不同（已知失敗）** |
| T7 | 改密碼時舊密碼錯 | 401 | 401 | 相同 |
| T8 | 改密碼失敗 10 次後，第 11 次舊密碼正確 | 401 十次、429 | 401 十次、429 | 相同 |
| T9 | 新密碼與舊密碼相同 | 400 | 400 | 相同 |
| T10 | 新密碼太短 | 422 | 422 | 相同 |

T6 列為失敗：計數存在資料庫，重新啟動不清空（Q5 第 3 點的決定）。排除清單沒有收 T6，測試會擋下任何排除限流情境的條目。

這個對照是 Kit 的端對端在單一容器內做的，不是 `tools/thesis-s4` 對產出系統的正式量測（產出系統的轉接層還沒有寫）。T4 用同一個容器的兩個位址，只證明計數鍵會分開位址。

我的判斷（設計沒寫到，請確認）：

1. 設計表七項對應十個環境變數：時間窗與門檻分開、開關各一。限流開啟時時間窗、門檻與兩個選擇都必填，不給預設值。
2. 改密碼的失敗只要限流開啟就計入，與回應碼是 400 或 401 無關；回應碼是獨立的設定。
3. 帳號已被鎖定時的登入嘗試不計入限流；停用的帳號登入失敗會計入。
4. 兩個新角色不寫 Kit 程式：既有的角色 API 已能建立自訂角色與入口授權，端對端以 `system_admin`、`account_admin` 建立並驗證。入口授權表：系統管理者是入口目錄的全部入口，帳號管理者只有 `entry_permission.user_manage`。產出系統實際要建立這兩個角色時，由轉接層或安裝後的步驟呼叫同一組 API。
5. 精靈畫面不加欄位：十個欄位放進精靈等於先決定「值由現場輸入」，而這正是待 user 回答的問題。目前只能經 `--input-file` 提供。
6. 排除清單不收「只有金鑰自己改密碼」（PERM-03）：來源 401，但產出系統的對應身分是已登入的帳號，會成功，不是 401 對 403。

待決定或待處理（我沒有裁決）：

1. **來源位址（安全待辦 L4）**。Kit 用連線的對端位址。產出系統的後端在 nginx 之後，看到的是 nginx 容器的位址，所以「依位址分開計數」在產出系統目前無效，正式量測時 T4 預期不同。nginx 以附加的方式轉送位址，最右邊一筆才可信；固定版本的 uvicorn（0.30.6）不能以網段或主機名稱指定信任來源，全部信任則會採用最左邊、可由用戶端偽造的一筆。要做對需要選一種部署設計（代理固定位址、代理與後端之間的共用憑證、或升級 uvicorn），這是部署架構的決定，沒有動。
2. **帳號管理者無法建立一般使用者**。使用者管理範圍的修復規定：不是內建管理員的人，不能發出「能開啟自己開不了的入口」的帳號。帳號管理者只開使用者管理，操作員能讀表單，所以建立操作員得到 403；來源的「只有金鑰」可以新增 Manager 與 User。設計與這條規則衝突，要嘛放寬規則、要嘛改角色的授權、要嘛照實列為差異。
3. **自訂角色不能修改 Manager 帳號，也沒有「最後一位 Manager」規則**。來源允許金鑰+帳號與只有金鑰修改 Manager，Manager 之間也可以（只擋最後一位）；本 Kit 對非內建管理員一律 403。設計表寫的「不受最後一位 Manager 限制」因此無從成立或違反。
4. **改密碼成功的回應碼**：來源 204，本 Kit 200（附使用者與新權杖）。影響 T9 的後續步驟、L5 與 PERM-03 三個身分。
5. Kit 沒有刪除使用者的路由（來源 M4 是停用）；密碼長度本 Kit 要超過 8 字元、來源是至少 8 字元（先前已記）。
6. 設定值從哪裡來（Q12）仍待 user。
7. 排除清單的條目無法限定「只排除 401 對 403」：比對工具只看路徑，理由寫在文字裡。可考慮讓條目帶預期的兩個值並由工具檢查，沒有做。
8. 既有安裝升級：新表由安裝的初始化步驟建立；已安裝的系統沒有這張表，啟用限流前需要補建，目前沒有升級步驟。

未驗證：

- 沒有組出完整的產出系統並安裝（沒有跑過安裝引擎的 apply 把十個設定送進真正的後端容器）；傳遞這一段只有安裝引擎與系統包的單元測試。
- 沒有多個工作行程同時嘗試的測試；諮詢鎖的效果沒有實測。
- 授權（誰能改這些設定）不在範圍內：設定只能由安裝輸入提供。

### 2026-11-17 再併入 main 與資料契約分支（第二份派工）

- 併入 `main`（b6163d6，依賴升級），無衝突，提交 96cade9。併入 `docs/data-model-contract`（6ce7781），`docs/decision-log.md` 衝突，全部保留並依編號排序（D206、D208、D209、D210、D211），提交 ab11021。
- D211 在 main 與契約分支上都沒有被使用，沒有衝突。
- 驗證（新版相依：fastapi 0.136.3、starlette 1.10.0、pydantic 2.9.2）：12 個 Kit 的 Python 測試全過（entry-permission 66）；安裝引擎 98 項，失敗的只有兩項 Windows 平台既有項目。
- **npm 測試沒有跑**：共用的 `node_modules` 還是升級前的版本，依派工等協調者重裝。已回報「可以重裝」；併入之後本工作目錄沒有再啟動任何 npm 或 node 工作。

### 2026-11-17 垂直切片檢查點一：發布建表與共同資料入口（D209）

目的：契約第 5 節切片的第一步。讓「發布一個表單版本」成為唯一會建表或改表的動作，並提供所有 Kit 讀寫表單紀錄的唯一入口。這一步只有後端的服務與函式，還沒有接上任何路由或畫面。

開發內容：

- `generic-forms-kit` 的 `models/station.py`：`station_schemas` 新增 `status`（draft、published、retired，預設 draft），資料庫層以部分唯一索引保證一張表單最多一個 published。
- `platform-core-kit`：
  - `models/core/form_table.py`：`form_tables`（表單對實體表、欄位對照、版本戳記）。
  - `form_data/definition.py`：定義與值的檢查，無第三方匯入。欄位鍵 `[a-z][a-z0-9_]{0,47}`；型別固定為 string、integer、decimal、date、datetime、boolean；表名 `form_<表單識別碼前 12 個十六進位字元>`，明細加 `_items`。
  - `form_data/publish.py`：發布服務。同一個交易內取得諮詢鎖、驗證、第一次發布建表與索引、之後的發布只加可空欄位、舊版本改為 retired；自己提交，失敗則整個回復。鎖等待上限預設 5 秒，逾時回報「忙碌」而不是一直等。
  - `form_data/tables.py`：依 `form_tables.columns` 以 SQLAlchemy Core 建立對應，不產生類別；每次存取前比對版本戳記，不同就重建。
  - `form_data/entry.py`：共同資料入口。每個函式都要帶 `Access`（租戶、範圍清單、是否不受範圍限制），沒有不帶範圍的版本；提供查詢（分頁、排序、篩選）、計數、取單筆、新增（可帶明細）、修改、刪除、取明細；都不提交，由呼叫者結束交易。
- 測試：`services/dbtests/`（新）與 `kits/platform-core-kit/tests/test_form_definition.py`（新）。

資料庫整合測試的位置與指令（提案，請確認）：

- 位置：`services/dbtests/`。不放各 Kit 的 `tests/`，因為 Kit 測試規範明訂不連資料庫，發布閘門也會在沒有資料庫的映像裡跑各 Kit 的測試。
- 內容：`support.py`（共用設定：真的 PostgreSQL、對組裝後的後端做 `create_all`、每個測試一個新租戶，不清理、可任意順序）、`test_publish.py`、`test_entry.py`、`run.sh`、`README.md`。使用 `unittest.IsolatedAsyncioTestCase`，沒有新增依賴。
- 執行：先組裝一個系統，工作目錄放 `backend/`（組裝結果的後端）、`dbtests/`、`req.txt`（組裝結果的 `deployment/backend/requirements.txt`）；起一個 `postgres:16.6-bookworm` 容器（名稱 `dbtests-pg`），再以 `python:3.12.8-slim-bookworm` 執行 `sh /work/dbtests/run.sh`。完整指令在 `services/dbtests/README.md`。
- 沒有接進 `npm test` 或發布閘門：需要 Docker 與資料庫，目前由人在 VM 上執行。是否要接進哪個流程待決定。

測試方式與結果：

- 資料庫測試（VM，PostgreSQL 16.6、Python 3.12.8 容器）：26 項通過、93 個子測試通過。發布 13 項：建出的表、欄位、型別與索引；明細表與連動刪除；使用者輸入不進表名；不合規的定義被拒且不留下任何東西；改版加欄位後舊紀錄可讀；刪欄位、改型別、改欄位鍵、改唯一鍵、增減明細都被拒並說明；只有草稿可發布；別的租戶的版本等同不存在；諮詢鎖與資料表鎖逾時都在 3 秒內放棄且不改任何東西；中途失敗整個回復；資料庫本身不允許兩個目前版本。共同資料入口 13 項：只看得到自己租戶與範圍的紀錄；沒有範圍、範圍內沒有資料、紀錄沒有範圍都看不到；不在範圍內的取、改、刪與不存在的訊息完全相同；新增的範圍規則；值依宣告的型別儲存；定義以外的欄位只存不查；唯一鍵衝突不論在哪個範圍訊息相同且不破壞所在的交易；修改不能改範圍；明細跟著紀錄；分頁不重複不遺漏；固定的篩選運算子；另一個程序發布後本程序會察覺。
- 變異檢查（同一個容器內逐一改壞）：32 處，31 處被資料庫測試抓到，包含「等鎖不設上限」（測試卡住，以逾時判定）。剩下一處「沒有時區的時間不補成 UTC」在測試資料庫（時區 UTC）上分不出來，由 Kit 層級的測試抓到，已單獨確認。
- 第一次在 PostgreSQL 上執行時抓到兩個程式錯誤並已修正：對布林欄位建立大小比較時函式庫直接拒絕（改為只建立被要求的比較，布林只允許等於與不等於）；多筆明細一次寫入時每筆的欄位必須相同（沒填的補空值）。
- Kit 測試：`platform-core-kit` 104 項通過（原 26 項）；generic-forms 5、audit-edit 24、import-pipeline 32、upload-validation 47、query-traceability 24、station-data-link 39、entry-permission 66、analytics 29 全過；系統包的 Python 測試 69 過、1 略過。
- VM 每次執行後清掉自己建立的容器、網路、資料卷與資料夾，可用空間維持 6497M。

未驗證（如實列出）：

- **npm 測試（typecheck、vitest、系統包與預覽的 node 測試）沒有跑**，等 `node_modules` 重裝。
- 資料庫測試用的後端不是這一版的真正組裝結果：因為不能啟動 node，是以併入 main 後組裝的後端為底，覆蓋這次改動的六個檔，並手動在模型登記檔加上 `form_table`。重裝後要以真正的組裝重跑一次。
- 多個程序同時發布同一張表單沒有實測，只測了「另一個連線握著鎖」。
- 表名前 12 個字元相撞的情形沒有測試（`form_tables.record_table` 唯一，預期發布失敗而不是共用一張表）。

與契約的接點（我的處理方式，請確認；沒有在程式裡繞過契約）：

1. **`is_active` 沒有移除。** 契約 3.1 說 `status` 取代 `is_active`，但 audit-edit、import、generic-forms、platform-core 的能力函式都還在讀它，改寫它們不在切片範圍。發布服務把兩者保持一致，`status` 為準。
2. **其他 Kit 的種子程式建立的版本在新模型下是草稿。** 它們寫 `is_active` 而不寫 `status`，預設值是 draft；這些版本本來就沒有實體表。之後有版本發布時，這些舊旗標會被關掉。
3. **不受範圍限制（`all_scopes`）的解讀。** 這種呼叫者讀與改不受範圍清單限制，也看得到沒有範圍的紀錄；但新增仍須落在一個範圍內。`Access.scopes` 對這種呼叫者是「全部啟用中的範圍」，由檢查點二的權限 Kit 提供，這樣「只有一個範圍時可省略」的規則對所有人一致，只有一個單位的工廠管理者不必指定範圍。
4. **發布後不能更改唯一鍵、不能增減明細。** 契約只寫「只允許新增可空欄位」，這兩種變更都不是加欄位，所以拒絕。
5. **型別名稱與細節。** 沿用畫面現有的 string、integer、decimal、date、boolean，加上 datetime；整數存 bigint；沒有時區的時間視為 UTC。
6. **實體表沒有指向租戶表或表單版本表的外鍵**，契約沒有要求；明細對紀錄有外鍵並連動刪除。
7. **現場自檢不檢查動態表是否存在**（它只檢查模型宣告的表）；也沒有既有安裝的升級步驟（新欄位與新表只在全新安裝時建立）。
8. 內附表單在初始化時發布（契約 3.3）還沒有接，屬於檢查點三、四。

待協調者回覆後才做檢查點二（資料範圍與兩個帳號）。

### 2026-11-17 第三份通知與 WP-H 審查的處理

在檢查點一與檢查點二之間處理，各自獨立提交。驗證環境同前（新版相依）。

審查意見逐項：

| 項 | 結果 | 說明 |
|---|---|---|
| 3 管理員重設密碼沒有清除新的失敗計數 | 已修（a56534d） | 成立。失敗紀錄多存一個不含來源位址的主體鍵，重設密碼時把該使用者從任何位址累積的登入失敗與改密碼失敗一併清除。資料表尚未部署，新增欄位不需遷移 |
| 4 Kit 與安裝引擎的驗證不一致 | 已修（09031d7） | 兩點都成立。Kit 現在不論限流是否開啟，有提供的值都檢查；安裝引擎把空字串視為未提供，與 Kit 一致，且不能用空字串繞過「開啟時必填」 |
| 6 端對端的啟動檢查沒有失敗判定 | 已修（242e306） | 成立。五項啟動檢查都決定腳本的結束碼：伺服器必須自己結束（不是被逾時砍掉）且紀錄指出設定名稱。另加兩個案例：限流關閉時的錯誤上限、不是 on 或 off 的鎖定開關。原有的簽章金鑰兩項檢查有同樣的問題，一併改了 |
| 7 視窗邊界與諮詢鎖沒有測試打到正式 SQL | 已修（21e4adc） | 成立。`services/dbtests/test_attempt_store.py` 八項，在 PostgreSQL 上：失敗在剛好滿時間窗時不再計入；上限是允許的次數不是多一次；同一時刻十二次嘗試對上限三，留下三筆失敗、九次被拒；紀錄時只刪自己種類的過期紀錄；清除單一鍵與清除整個帳號。八處變異全被抓到，包含 `>` 改 `>=` 與移除諮詢鎖 |
| 9 自訂角色的寫入測試太寬 | 已修（242e306） | 成立。改為建立一張表單並讀回確認 |
| 8 「T 列 9/10」的說法 | 已修（242e306） | 採第二種寫法並寫清楚：T9、T10 情境最後一步「正常改密碼」納入對照，列為不同（204 對 200，已接受的差異）。現在的說法是：依各列自己陳述的欄位，T1 至 T10 有 9 列相同、T6 不同；對照的步驟共 11 個，9 個相同，不同的是 T6 與 L5；比對工具會把 T9-T10 情境整個報為不同 |
| 5 排除清單只看路徑 | 已修（5794f5a） | 見下 |
| 1 來源位址（L4） | 未做 | 依決定隨檢查點四處理，先在 VM 上證明 |
| 2 帳號列舉 | 待 user，未改 | 分析見下 |

定案事項逐項：

- **第 7 項，排除清單帶兩個預期值**（5794f5a）：條目必須寫 `baseline` 與 `candidate`，只排除「基準是這個值、比對對象是那個值」的差異；同一欄位上的其他差異照常列為不同。比對對象的值無法事先得知時以 `anyCandidate: true` 表示，基準值仍須寫明；目前只有管理者解鎖（L7）的四筆使用，測試會擋下其他情境使用它。報告的排除清單多兩欄預期值。測試要求每筆的基準值等於凍結基準在它涵蓋的每個欄位上的值。thesis-s4 測試 16 項通過（原 15）；工具的三處變異都被抓到。
- **第 2、3 項，寫入排除清單**：新增六筆。帳號管理者對一般使用者的新增、修改、重設密碼（PERM-12、13、15 的只有金鑰：201 或 200 對 403）；Manager 相關（`M1-M5-使用者管理` 的 `keyDemotesLastManager`、`keyRestoresManager`：200 對 403；`demoteLastManager`：409 對 403）。清單現在 23 筆。
  - 沒有寫入的：PERM-14 刪除使用者與 `deleteLastManager`。本 Kit 沒有刪除路由，產出系統的回應取決於轉接層把「刪除」對到什麼（來源實為停用），轉接層還沒寫，寫不出可信的預期值。
  - 沒有寫入的：Manager 把一般使用者升為 Manager（`promote`、`demote`）。本 Kit 的 manager 不能指派 manager 角色，會是 200 對 403；這不在 user 已決定的範圍內，留在報告裡照實列為不同，請協調者判斷要不要另外問。
- **第 4、5 項**（改密碼 204 對 200、沒有刪除路由、密碼長度）：列為差異，不排除、不改產品。測試確保 204 對 200 的三處沒有被排除。
- **第 3 項，設計表更正**：本檔「WP-H 設計」的角色表已更正那一句。
- **第 6 項，設定值來源**：`docs/thesis-case/form-analysis-install-settings.example.json` 放復現案例的十個設定值（不含秘密值），安裝時併入安裝輸入檔的 `env`。安裝引擎測試確認這份檔會被接受並寫進環境檔（安裝引擎測試 100 項，原 99）。**只涵蓋 WP-H 的十項**：物料代碼、分條機、相容表單代碼等其他設定目前不在安裝引擎的白名單內，還送不進產出系統；要比照處理的話需要另外做（名稱用合成的），請確認是否併入檢查點四。
- **第 8 項，既有安裝的升級**：不做，已知限制（已記在 WP-H 與檢查點一的紀錄）。
- **`docs/thesis-aov-case.md`**：節點數更正為現況（26 個節點、25 條連線）。
- **未做，待 node_modules 重裝**：Q14 兩個分析功能的顯示名稱（會動到畫面與目錄的測試，要跑 vitest）。
- **未做，屬後續工作**：Q9 與 Q16 的代表性畫面提案、Q15 的合成分析設定、Q10。

審查第 2 項（帳號列舉）的回報：

- 來源系統：沒有帳號鎖定，只有限流，而且計數以「場域、帳號名稱、來源位址」為鍵、不看帳號是否存在（凍結清單 T3）。存在與不存在的帳號都是前五次 401、第六次 429，無法區分。凍結清單沒有「鎖定加限流」的列，因為來源沒有鎖定。
- 本 Kit 可以區分的情形有兩種：
  1. 鎖定與限流同時開啟、限流上限大於 5、不存在的帳號也計數：存在的帳號第五次失敗後被鎖定，之後回 401 且不再計入限流，永遠到不了 429；不存在的帳號到上限回 429。審查描述的就是這一種，成立。
  2. 限流開啟但「不存在的帳號不計數」：存在的帳號到上限回 429，不存在的永遠 401。這是該設定本身的性質。
- 只開鎖定（產品預設）時回應相同，沒有這個訊號。復現案例的設定（鎖定關、不存在的帳號計數）也沒有。
- 我認為最小的修法：
  1. 限流開啟時，帳號被鎖定期間的嘗試也計入限流（把紀錄失敗移到「已鎖定就回 401」之前），兩種帳號就會在同一次到達 429。約三行程式加一項測試。
  2. 第二種情形在手冊註明「關閉會讓人分辨帳號是否存在」，或拿掉關閉的選項（來源本來就一律計數）。後者會讓設計表的七項少一項，需要 user 決定。

這一輪的驗證：

- Kit 測試：entry-permission 69 項通過（原 66）。
- 資料庫測試（VM，PostgreSQL 16.6）：34 項通過、93 個子測試。**這次用的是以目前程式重新組裝的後端**，補上檢查點一「不是真正組裝結果」的缺口。
- 端對端（VM）：啟動檢查五項、既有 49/49、復現案例設定 29/29，伺服器紀錄零錯誤。
- 安裝引擎 100 項，失敗的仍只有兩項 Windows 平台既有項目。thesis-s4 16 項。
- VM 每次執行後清乾淨，可用空間 6488M。
- **沒有跑**：vitest 與其他 npm 測試（等重裝）。這一輪沒有改 TypeScript。

### 2026-11-17 協調者回覆的處理（併入、npm 測試、user 的兩項裁決）

- 併入 `main`（6f938d0）提交 f6e80e3、併入契約第 9 節（0427e7b）提交 72eda8d，都沒有衝突。
- 重裝後補跑：`npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0（vitest 78 檔 1091 過、1 略過，預覽 14、案例庫 38 與 10、thesis-s4 16、雙帳號 11）；系統包 node 測試 77 項；CHANGELOG 一致。vitest 4.1.12。
- 帳號列舉（f4c24c5）：限流開啟時，帳號鎖定期間的登入嘗試也計入限流，存在與不存在的帳號在同一次到 429。手冊、`.env.example` 與安裝說明註明關閉「不存在的帳號也計數」會讓人分辨帳號是否存在。Kit 測試 70 項；拿掉修正後新測試失敗。
- 單獨關閉帳號鎖定（91984ee）：「鎖定關且登入限流也關」安裝引擎拒絕、Kit 啟動也拒絕（同意協調者的延伸）。協調者所指的允許此組合的測試在這一版的第 920 至 926 行，已改為預期拒絕。Kit 測試 71 項、安裝引擎 100 項（兩項 Windows 平台既有失敗）、系統包 77 項；兩處檢查各自拿掉都會讓測試失敗。VM 端對端：啟動檢查 6 項、49/49、29/29。

### 2026-11-17 垂直切片檢查點二：資料範圍與兩個帳號（D209）

目的：契約 3.4 與第 8 節第 1 至 3 題。表單紀錄的讀寫一律限制在登入者的資料範圍內，以兩個不同範圍的帳號實證，範圍外回 404。

開發內容：

- `entry-permission-kit`：
  - 資料表：`ep_scopes`（代碼、名稱、是否啟用；代碼只用小寫英數字、底線與連字號，資料庫也檢查）、`ep_role_scopes`、`ep_roles.all_scopes`（內建 admin 必為真，資料庫限制條件把關）、`tenant_api_key_scopes`（金鑰的範圍，外鍵指向平台的 `tenant_api_keys`）。
  - `entry_permission/scopes.py`：由請求解析出租戶與範圍。登入者取角色仍啟用的範圍；不受範圍限制的角色取全部啟用中的範圍並標為不受限；機器金鑰取金鑰的範圍，沒有範圍或認不出是哪把金鑰一律拒絕；認不出呼叫者一律拒絕。
  - 初始化：`create_admin` 的角色建立抽成 `seed_builtins`（可重複執行），加上建立 `default` 範圍並指派給 manager 與 operator、admin 設為不受範圍限制。
  - 管理介面（只有內建管理員，沒有畫面）：`GET`、`POST /api/scopes`，`PATCH /api/scopes/{code}`（改名或停用；範圍不刪除），`GET`、`PUT /api/roles/{role_id}/scopes`（完整清單取代）；角色的 `all_scopes` 在既有的建立與修改角色欄位，admin 不能被改為受限。
  - 契約、登錄檔（16 改 21 個路由）、流程描述加五個節點與一條連線、CHANGELOG 第 2 筆、手冊。
- `platform-core-kit`：`form_data/access.py`。共同資料入口向「目前請求的呼叫者」要範圍時，問的是權限 Kit 在啟動時登記的解析函式；沒有登記就沒有任何存取。表單相關的 Kit 因此不必匯入權限 Kit。
- `generic-forms-kit`：`routes_form_records.py`，`GET /api/form-records/{station_id}`（分頁、排序、總數）與 `GET /api/form-records/{station_id}/{record_id}`，經共同資料入口讀取，放進既有的 `forms.read` 入口。拒絕的對應：無法判斷範圍 403、不存在或範圍外 404、參數不合規 422。
- 組裝：兩個新路由檔加入註冊表（自帶前綴、租戶由入口層決定）。動作目錄加兩個動作（管理資料範圍、設定角色的資料範圍），69 改 71。
- 測試：`services/dbtests/test_scopes.py` 16 項（新增）；其他測試的計數與清單隨之更新。

測試方式與結果：

- 資料庫測試（VM，PostgreSQL 16.6，以目前程式重新組裝的後端）：50 項通過、117 個子測試。其中範圍 16 項：
  - 範圍解析：角色只得到自己仍啟用的範圍；不受限角色得到全部啟用中範圍；沒有範圍的角色什麼都看不到；金鑰在自己的範圍內可用、沒有範圍的金鑰與認不出的金鑰被拒；認不出呼叫者、沒有解析函式都被拒。
  - 初始化：四個內建角色與 `default` 範圍符合決定，重複執行不變；只有一個範圍的操作員新增紀錄自動落在 `default`；資料庫不允許 admin 受限與不合規的範圍代碼。
  - **以真實的入口中介層與路由（HTTP）驗證**：兩個不同範圍的帳號各看各的（含分頁、排序、總數）；別的範圍的紀錄與不存在的紀錄回應完全相同（404，不透露內容）；admin 看得到全部，audit 預設看得到空清單；停用範圍立刻失去存取、重新啟用恢復；管理員以介面建立範圍、指派、清空；manager 不能用範圍管理介面，admin 不能被改為受限；有範圍但沒有入口授權仍被擋（403），未登入 401；不合規的分頁與排序 422。
- 變異檢查（每一輪從空資料庫開始）：16 處，15 處被抓到。存活的一處是「範圍代碼可重複建立」：拿掉檢查後主鍵仍然拒絕，共用的提交函式同樣回 409，所以那段檢查是多餘的，已刪除。第一輪沿用同一個資料庫時，初始化的兩處變異存活，原因是內建角色在第一輪就建好了；改成每輪從空資料庫開始後兩處都被抓到。
- 本機：typecheck 通過；`npm.cmd test` 結束碼 0（vitest 78 檔 1093 過、1 略過，預覽 14 等）；系統包 77 項；CHANGELOG 一致；Kit 測試 entry-permission 71、generic-forms 5、platform-core 104，其餘 Kit 全過。
- VM 端對端（初始化與角色表有改動）：啟動檢查 6 項、49/49、29/29，伺服器紀錄零錯誤。
- VM 每次執行後清乾淨，可用空間 6488M。

與契約的接點與要回報的事（我的處理，請確認）：

1. **機器金鑰的範圍實際上用不到**。產出系統的機器金鑰認證一律回 401（`main.py` 的 `machine_access_unavailable`，D127），也沒有任何程式建立金鑰。所以這一項只做到資料表與規則（有範圍才可用、沒有就拒絕、認不出是哪把金鑰也拒絕），以直接寫入資料庫的金鑰在資料庫測試裡驗證；沒有做指派金鑰範圍的管理介面，因為沒有金鑰可指派。契約第 8 節第 1 題與現實不合的地方在此，請決定要不要改契約的寫法。
2. **audit 預設沒有任何範圍**。決定第 3 題只說 manager 與 operator 拿到預設範圍。audit 的入口授權允許瀏覽表單，但沒有範圍，所以看到空清單；需要稽核角色看全部時，由管理員把它設為不受範圍限制或指派範圍。
3. **停用的範圍**：在任何人的範圍清單裡都不出現，所以它的紀錄只有不受範圍限制的角色看得到，也不能再新增到這個範圍。範圍不能刪除（紀錄保留範圍代碼，代碼被重新使用會把舊紀錄交給新的人）。
4. **範圍不分租戶**：與契約 7.1 一致，整個部署共用一份範圍清單。
5. **預覽**：預覽沒有權限 Kit，所以讀取表單紀錄的兩條路由在預覽一律回 403，預覽的路由數由 17 改 18。
6. **既有安裝**：新表與 `all_scopes` 欄位只在全新安裝時建立，沒有升級步驟（已知限制）。

沒有做（屬後續檢查點）：寫入與修改的路由、匯入、稽核、關聯、改版；表名前 12 字元相撞與多個程序同時發布兩項未驗證，排在檢查點三。

待協調者回覆後才做檢查點三。

### 2026-11-17 檢查點二審查：使用者管理沒有把資料範圍算進去（已修）

協調者讀程式發現：非內建管理員的使用者管理者只被檢查「目標角色能開的入口不超過自己」，沒有檢查資料範圍。

- **情境成立，已實測證明。** 先寫 HTTP 層的測試（`services/dbtests/test_scopes.py` 的 `UserManagerScopeTests`），對未修正的程式在 VM 上執行：持有範圍 A 的帳號管理者可以建立範圍 B、同時含 A 與 B、以及不受範圍限制的帳號（201），可以把自己範圍的帳號改到範圍 B 或不受限的角色（200），也可以重設範圍 B 與不受限帳號的密碼並改名（200）。9 項失敗，全部是該回 403 卻成功。
- **修法**：`policy.may_manage_role` 加上資料範圍：目標角色被指派的範圍必須是自己角色被指派範圍的子集；目標角色不受範圍限制時，自己也必須不受限；自己不受限時不受此條限制。`routes_ep_users.check_managed` 讀出雙方角色被指派的全部範圍傳入。內建管理員不受影響。
- **停用中的範圍**：採協調者的建議，以角色被指派的全部範圍比較，含停用的，避免重新啟用後越權；有一項測試專門驗證。
- **四條路徑**：建立、改角色、重設密碼都經過 `check_managed`，已涵蓋（改名同樣要先通過，也有測試）。「設定個別入口覆寫」只有內建管理員能用（`set_overrides` 依賴 `admin_actor`），使用者管理者走不到，不在這個問題範圍內；範圍只綁在角色上，沒有個人覆寫，所以這條路徑也改不了範圍。
- 驗證：
  - 資料庫測試（VM）56 項通過、126 個子測試，其中新增 6 項。
  - 變異檢查 6 處全部抓到：不比範圍、不受限帳號誰都能發、有交集就算、只比啟用中的範圍、目標範圍讀成自己的、忽略目標的不受限旗標。
  - Kit 測試 entry-permission 74 項（原 71）：新增政策單元測試 1 項、`check_managed` 單元測試 2 項；既有單元測試的假資料庫補上範圍。
  - VM 端對端 49/49、27/27、29/29。
- 第 1、2 項（機器金鑰、audit 預設範圍）依回覆維持現狀，等 user。

### 2026-11-17 檢查點三：開工盤點與需要決定的事

已完成並提交：檢查點一留下的兩項未驗證（172535d）。表名前 12 字元相撞時第二張表單的發布整個失敗，第一張表單的表與紀錄不受影響；多個連線同時發布同一張表單只會有一個目前版本、資料表欄位與它一致。資料庫測試 59 項；拿掉諮詢鎖或改成沿用同名資料表，測試會失敗。

盤點既有程式（唯讀子代理，結論我抽查過關鍵處）後，檢查點三的主體分三類。

**A. 契約沒寫或與現實不合，需要協調者決定（決定前不做第 2 組與關聯）**

1. **一個匯入檔怎麼變成「一筆紀錄加多筆明細」，契約沒寫。** 既有的 P2 寫法是每個（批號、收卷機）一筆紀錄、只有一筆明細；通用路徑沒有明細。提案：有明細的表單依唯一鍵分組，同一組的列合成一筆紀錄（紀錄欄位取第一列；同一組內紀錄欄位的值不一致時，該組整組拒絕並列出列號），每一列成為一筆明細，依檔案順序編號。沒有明細的表單一列一筆紀錄。
2. **P2 的定義檔不存在。** 契約第 8 節第 6 題說切片由 Kit 內的檔案提供定義，但 repo 裡沒有任何 P2 的欄位定義檔（`seed_stations` 讀的 `customer-form-schema.json` 從未進過 git），也沒有任何明細的定義。來源的定義檔不能讀。提案：依 repo 內既有的 P2 資料模型（`P2Record`、`P2ItemV2` 的欄位名稱）寫一份合成的定義檔，放在擁有 P2 模型的 `station-data-link-kit`；紀錄欄位為批號與收卷機號（唯一鍵），明細欄位為生產日期、追溯批號、寬度、厚度一至七、外觀、毛邊、分條結果。欄位名稱來自程式，不含任何資料值。
3. **關聯是一次搬完還是分段。** 契約 3.6 說 `station_links` 搬到 `station-data-link-kit` 並改名 `form_links`。但 `station_links` 與 `/api/dataflows/links` 目前被查詢追溯、種子程式、表單 Kit、前端關聯頁、動作目錄與多項測試使用，一次搬完等於改寫其他 Kit（切片不做）。提案：切片在 `station-data-link-kit` 新增 `form_links`（規則為欄位相等的配對清單、`flow_code`、循環拒絕）與它的設定和取數介面，舊的 `station_links` 與相關路由在消費端改寫時才移除；兩者並存期間，新模型的表單只用 `form_links`。這是分段執行契約，請確認可接受。
4. **關聯規則能不能用明細欄位。** 共同資料入口的篩選只接受紀錄欄位。提案：切片的關聯規則只允許紀錄欄位，設定時用到明細欄位或定義外欄位一律拒絕。
5. **第 2 組要與哪一張表單建立關聯。** 契約只說「與另一張表單有一條關聯」。提案：與第 1 組的表單以批號相等建立一條關聯（第 1 組表單的定義裡放一個批號欄位），這樣兩組合起來可以驗證「依關聯取資料」。

**B. 契約有寫、我照做的做法（不需決定，列出供審閱）**

- 發布時寫入 `table_registry` 與 `schema_versions`（契約 3.1 的衍生資料），因為 `import_jobs.table_id` 必須指向它。`table_registry` 沒有租戶欄位、代碼全域唯一；產出系統只有一個固定租戶（D127），實務上不衝突；代碼已被別的表單登記時發布拒絕。
- 匯入工作加 `scope_code` 與啟動者，背景作業以工作上記的範圍寫入（契約 7.1）。
- 重複的唯一鍵整批拒絕並列出（第 8 節第 7 題）。新模型表單才走這條，舊表單的行為不變。
- 已發布表單的匯入先判斷「有沒有 `form_tables`」，再進舊的 P1、P2、P3 分流。產出系統的安裝不會設定 `LEGACY_TABLE_CODES_CSV`，所以切片的封裝不受舊分流影響。
- 修改紀錄：`row_edits` 與紀錄變更在同一個交易；`audit_events` 沿用既有的另開連線、失敗不影響原操作的做法（Kit 規範第 5 節），不保證同生共死。

**C. 只是要做的工作（不需決定）**：畫面建立的欄位改為由系統產生欄位鍵、新增發布路由、修正「設定版本時把已發布版本的 is_active 關掉」、畫面上傳改走共同資料入口、修改紀錄改走共同資料入口並以表單與紀錄 id 指認、初始化在建表交易之後呼叫同一個發布服務。

**現在先做**：不受 A 類影響的第 1 組（畫面建立並發布、畫面上傳匯入、修改與稽核、改版新增欄位）。第 2 組與關聯等 A 類的回覆。

**已知、不在切片範圍**：刪除表單會留下實體表，也還沒有「已發布且有紀錄只能停用」（契約 7.2）。

### 2026-11-17 檢查點三第 1 組：畫面建立並發布、畫面上傳、修改與稽核、改版（D209）

不受「需要決定」五項影響的部分，先做完。第 2 組（P2、工作式匯入）與關聯等回覆。

開發內容：

- `generic-forms-kit`（`routes_generic_forms.py`）：
  - 設定欄位（`PUT /api/forms/{code}/schema`）改為存成草稿，不再把已發布版本的 `is_active` 關掉。欄位鍵由系統產生（`field_1`、`field_2`…），各版本之間依畫面送回的欄位鍵或欄位名稱沿用；欄位格式統一為 `fieldKey`、`sourceName`、`label`（`name`、`is_key` 暫留給尚未改寫的讀取端）。存草稿時就檢查定義，不合規 422。
  - 新增 `POST /api/forms/{code}/publish`，呼叫發布服務；放進既有的 `forms.design` 入口。
  - `GET /api/forms` 多回傳版本狀態與「目前使用的版本」。
  - 上傳到已發布的表單，經共同資料入口寫進表單自己的資料表，限制在呼叫者的資料範圍內（可以表單欄位 `scope_code` 指定）。整份檔案不是全成功就是全不寫：值不符型別、必填缺漏、唯一鍵已被登記（不論在哪個範圍，訊息相同），都列出列號、整份拒絕（第 8 節第 7 題）；不允許重複。定義以外的欄位存進 `extras`。
  - 舊的四條路由（舊的紀錄清單、刪除紀錄、匯入預覽、匯入確認）遇到已發布的表單回 409，避免紀錄被寫進或讀自舊的通用紀錄表、繞過資料範圍。
- `audit-edit-kit`（`routes_edit.py`）：新增 `PATCH /api/edit/form-records/{station_id}/{record_id}`，放進既有的 `edit.record_edit` 入口。先讀修改前的值、經共同資料入口修改、在同一個交易寫入 `row_edits`（以表單識別碼與紀錄識別碼指認，只記實際改變的欄位），再寫稽核事件。範圍外 404；改範圍、未知欄位、不符型別、修正原因無效 422；唯一鍵衝突 409。舊的修改路由遇到已發布表單回 409。不含明細列的修改。
- 畫面：表單頁加上發布按鈕、版本狀態、日期時間型別；已發布表單的紀錄改由 `/api/form-records` 讀取、修改視窗改呼叫新路由（以欄位鍵送出）；上傳被拒時逐列顯示原因；已發布表單不顯示舊的刪除按鈕。
- 契約與登錄檔各加一項能力（`forms.publish`、`form-records.edit`）。

測試方式與結果：

- 資料庫測試（VM，PostgreSQL 16.6，重新組裝的後端）：69 項通過、136 個子測試。第 1 組 10 項（`services/dbtests/test_group_one.py`），全部經真實入口中介層與真實路由以 HTTP 進行：存草稿與系統產生的欄位鍵、發布前不能寫入、發布建表；兩個範圍各自上傳各看各的；整份拒絕並列出列號（別的範圍的鍵、檔內重複、型別錯誤、必填缺漏、缺鍵欄位）；未定義欄位存入 `extras` 與指定範圍；在範圍內修改並寫入修正紀錄、範圍外 404 與不存在相同、改範圍與不合規修改被拒；改成已被使用的鍵 409 且不留修正紀錄；改版新增欄位後舊紀錄讀到空值、新紀錄寫在新版本；刪欄位或改型別的版本發布被拒、表單維持原樣；舊路由對已發布表單一律 409；送回不屬於這張表單的欄位鍵或重複名稱被拒。
- 變異檢查（每輪從空資料庫開始）：17 處，16 處被抓到。存活的「兩個欄位可共用一個欄位鍵」證明那段檢查多餘（緊接著的定義檢查同樣回 422），已刪除；刪除後重跑 69 項全過。
- 本機：typecheck 通過；`npm.cmd test` 結束碼 0（vitest 1093 過、1 略過）；系統包 77 項；CHANGELOG 一致；12 個 Kit 的 Python 測試全過。
- 畫面：組裝出產出系統的前端後，以 repo 的 TypeScript 檢查型別，改動的兩個檔沒有錯誤；其餘 8 個錯誤都是產出系統前端自己的翻譯套件（`i18next`、`react-i18next`）不在 repo 裡，與這次無關。產出系統的建置只跑 `vite build`，不做型別檢查。

如實列出：

- **工作式匯入（`/api/v2/import`）對已發布的表單仍會寫進舊的通用紀錄表**，屬第 2 組，等回覆後一起做；在那之前不要用工作式匯入已發布的表單。
- 畫面沒有在瀏覽器操作過，排在檢查點四。
- 資料庫測試有一則 pandas 的未來棄用提示（空白轉空值的寫法），與既有上傳程式同一寫法，固定版本下行為不變。

### 2026-11-17 稽核角色也拿到預設範圍（契約第 10 節）

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

目的：user 2026-11-17 的決定（契約第 10 節）。初始化時 `default` 範圍也指派給內建的 audit，與 manager、operator 相同；audit 不設為不受範圍限制。

開發內容：

- 併入契約第 10、11 節（`docs/data-model-contract` 9433aac），提交 c1b9fe7，沒有衝突。
- `entry-permission-kit` 的 `create_admin.seed_builtins`：`default` 範圍指派給 audit、manager、operator。
- `services/dbtests/test_scopes.py`：初始化的測試改為預期三個角色持有 `default`、重複執行後仍是三筆。原本用 audit 證明「沒有範圍的角色什麼都看不到」的那一段改用沒有範圍的自訂角色證明（HTTP 層回空清單；範圍解析層原本就有一項用自訂角色的測試）。新增一項：內建 audit 看得到 `default` 範圍的紀錄，別的單位的紀錄仍是 404。
- 手冊 `manuals/kits/entry-permission-kit/0.1.0/mis.md` 更新說法。

測試方式與結果：

- 資料庫測試（VM，PostgreSQL 16.6，以目前程式重新組裝的後端，12 個 Kit、不含 analytical-four）：70 項通過、136 個子測試（原 69 項）。
- 變異檢查 1 處：把 audit 從指派清單拿掉，初始化的測試與新增的 audit 測試都失敗。
- Kit 測試 entry-permission 74 項通過。

如實列出：

- **CHANGELOG 沒有改。** `kits/entry-permission-kit/CHANGELOG.md` 是由 `scripts/kit-changelog.mjs` 依流程描述的節點變更產生的，不可手改；這次沒有節點變更，沒有可補的一筆。
- `docs/decision-log.md` 的 D209 一列仍寫「預設範圍給 manager 與 operator」，那是當時的決議紀錄，沒有改寫；現行規則以契約第 10 節為準。
- entry-permission 的端對端測試與 npm 測試在這一步沒有單獨跑，與下一步一起跑，結果記在下一節。
- 本機沒有 account2 用的 Python 環境，我在暫存資料夾另建了一個（Python 3.13；`asyncpg` 0.29.0 在 3.13 沒有預編譯檔，本機環境改裝 0.32.0，只用於組裝時的檢查與不連資料庫的 Kit 測試，沒有動任何需求檔）。資料庫測試仍在 VM 的 Python 3.12.8 容器以釘選版本執行。

### 2026-11-17 檢查點三第 2 組與關聯：內附 P2、工作式匯入、表單關聯（D209）

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

目的：契約第 5 節、7.3 與第 11 節。帶明細的案例表單（P2）由 Kit 內附、初始化時發布，以工作式匯入寫入，並與第 1 組那張由畫面建立的表單有一條關聯；兩端的讀取都限制在登入者的資料範圍內。

開發內容：

- `platform-core-kit`：
  - `form_data/publish.py`：發布時寫入衍生的 `table_registry` 與 `schema_versions`（契約 3.1），匯入工作才有東西可指。代碼在整個部署唯一：代碼已被另一張已發布的表單持有時發布被拒；沒有任何已發布表單持有的既有列（初始化為相容清單建立的那種）直接沿用。同一組欄名只登記一列，改版只改顯示名稱時更新那一列，不新增。
  - `form_data/bundled.py`（新）：讀取 `app/form_definitions/*.json`，逐一建立草稿並呼叫同一個發布服務。可重複執行：目前版本的欄位與定義檔相同就不動，不同就存成新版本並依一般改版規則發布（只能新增欄位）。定義檔的鍵必須剛好是 `code`、`name`、`recordFields`、`itemFields`、`uniqueKeyFields`，多帶任何東西（例如資料列）就拒絕並指名檔案。
  - `form_data/entry.py`：`_new_scope` 改名為 `new_scope`，讓匯入工作在建立時用同一條規則決定範圍。
- `station-data-link-kit`：
  - `app/form_definitions/p2.json`（新）：P2 的合成定義。紀錄欄位 `lot_no_raw`（文字）、`winder_number`（整數），兩者合為唯一鍵；明細欄位 `production_date_yyyymmdd`、`trace_lot_no`、`sheet_width`、`thickness1` 至 `thickness7`、`appearance`、`rough_edge`、`slitting_result`，名稱與型別取自 `P2Record`、`P2ItemV2`。只有欄位定義，沒有資料值。
  - `models/form_link.py`、`services/form_links.py`、`api/routes_form_links.py`（新）：`form_links`（來源表單、目的表單、`flow_code`、規則、序號；唯一鍵含流程與序號）。介面四條：`GET`、`POST /api/form-links`，`DELETE /api/form-links/{link_id}`，`GET /api/form-links/{link_id}/records/{record_id}`（`direction` 為 forward 或 backward）。規則只接受兩端表單定義的紀錄欄位、型別須相同；明細欄位、`extras`、固定欄位、定義以外的名稱一律 422。同一條流程內形成循環回 409。取相連的紀錄一律經共同資料入口：起點紀錄不在範圍內回 404（與不存在相同），另一端只回傳並計入範圍內的紀錄，任一邊為空值不相連，符合的全部回傳。舊的 `station_links` 與 `/api/dataflows/links` 沒有動，新程式沒有匯入或讀寫它們。
  - 契約加兩個入口：`form_links.read`（admin、manager、operator、audit）、`form_links.manage`（admin、manager）。登錄檔、流程描述加四個節點兩條連線、CHANGELOG 第 2 筆、手冊。
- `import-pipeline-kit`：
  - `import_jobs` 新增 `scope_code` 與 `started_by`。
  - `services/form_import.py`（新，不連資料庫）：把匯入列排成紀錄與明細。有明細的表單依唯一鍵分組，同組的列合成一筆紀錄、每列一筆明細、依檔案順序；紀錄欄位取第一列，同組內不一致就整組列為錯誤並寫出列號。沒有明細的表單一列一筆。空白儲存格一律視為沒有值。
  - `services/import_v2.py`：驗證與提交都先問「這個代碼是不是已發布到自己資料表的表單」，是的話只走新路徑，之後才輪到相容清單與通用紀錄表。提交以工作上記的範圍經共同資料入口寫入；工作沒有範圍就拒絕；任何一列讀不出來或任何一個唯一鍵已存在，整個工作失敗、列出是哪幾列、什麼都不寫。
  - `api/routes_import_v2.py`：建立工作（含由上傳工作建立）時決定範圍並記下啟動者；只有一個範圍可省略，多個須指定，沒有或不屬於自己的範圍回 422。有範圍的工作只有持有該範圍的人看得到與操作，其他人查詢、看錯誤列、提交、取消都回 404（與工作不存在相同）；提交還要求該範圍仍在呼叫者可寫的範圍內，所以範圍被停用後連不受範圍限制的管理者也不能提交。
- `services/package/templates/system_init.py`：建表的交易結束後呼叫 `publish_bundled`。
- 組裝註冊表加 `routes_form_links`；動作目錄加兩個動作（設定表單關聯、查看相連的紀錄），71 改 73；預覽路由數 18 改 19。
- `services/dbtests/`：`test_group_two.py`（新，20 項）；`run.sh` 補上匯入模組需要的兩個測試用設定值；README 更新。

測試方式與結果：

- 資料庫測試（VM，PostgreSQL 16.6、Python 3.12.8 容器，以目前程式重新組裝的後端，11 個 Kit）：90 項通過、150 個子測試（原 70 項）。新增 20 項全部經真實入口中介層與真實路由以 HTTP 進行：
  - 內附表單 5 項：執行真正的初始化步驟（`app.system_init.initialize`，並設定 P1、P2、P3 相容清單）後 P2 已發布、資料表欄位與型別正確、唯一索引是租戶加批號加收卷機號，再執行一次不重複發布；發布會登記匯入用的表，檔案欄名相符時不指定代碼也找得到；定義檔改動成為新版本、舊紀錄的新欄位讀到空值、刪欄位被拒且不留下任何東西；代碼已被別的已發布表單持有時被拒；沒有人持有的既有登記列被沿用。
  - 工作式匯入 10 項：四列成為三筆紀錄四筆明細、明細依檔案順序、紀錄落在啟動者的範圍、工作記下範圍與啟動者、舊的通用紀錄表與 P2 舊表都沒有資料；兩個範圍各看各的；唯一鍵已被別的範圍持有時整個工作失敗並列出列號、訊息不含範圍、好的列也沒寫入、同範圍重匯同樣被拒；讀不出來的列在提交前就列出（分組不一致、型別錯誤、缺必填、缺鍵），提交後什麼都沒寫；範圍規則四種拒絕；別的範圍對工作的四種操作都是 404；範圍停用後不能提交；工作沒有範圍就不寫；代碼在相容清單內也不會被導去舊表；匯入的紀錄可在範圍內修改並留下修正紀錄，範圍外 404。
  - 關聯 5 項：第 1 組表單（畫面建立並發布）與 P2 以批號相等建立一條關聯，依關聯取資料時各自只看到自己範圍的紀錄、不受限的呼叫者拿到全部符合的紀錄、以別人的紀錄為起點回 404 且與不存在相同、反方向可取、沒有用到 `station_links`；空值不相連、多組配對須全部成立；六種不合規的規則、與自己相連、未發布或不存在的表單都被拒；同流程循環 409、別的流程可以、同一對可用不同序號建立多筆、查詢與刪除；設定是獨立的入口授權，別的租戶的表單與關聯在這裡不存在。
- 變異檢查：
  - 資料庫層（每一處都從空資料庫開始）：43 處，42 處被抓到。其中「表單可以與自己相連」第一次存活，原因是測試用的規則本來就不合規，改成合規的規則後被抓到。存活的一處是「背景作業改用不受範圍限制的身分寫入」：寫入時明確指定工作上記的範圍，結果完全相同，屬等價變異，沒有可觀察的差別。
  - Kit 層（不連資料庫）：21 處全部被抓到（匯入排列 9、關聯規則與循環 7、定義檔讀取 5）。
- 本機：`npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0（vitest 78 檔 1095 過、1 略過，預覽 14、案例庫 38 與 10、thesis-s4 16、雙帳號 11）；系統包 node 測試 77 項；CHANGELOG 一致。Kit 測試：platform-core 117（原 104）、import-pipeline 40（原 32）、station-data-link 53（原 39）、entry-permission 74、generic-forms 5、audit-edit 24、upload-validation 47、query-traceability 24、analytics 29、logs-ops 15、mod-subscription 27。
- VM 端對端（entry-permission，初始化有改動）：啟動檢查 6 項、49/49、27/27、29/29，伺服器紀錄零錯誤。
- VM 每次執行後清掉自己建立的容器、網路、資料卷與資料夾，可用空間 6.4G；沒有動 `s4-baseline-*`。

如實列出：

- **測試不是全部先於實作寫成。** 測試與實作同一輪寫成，第一次執行多數就通過；它們的效力由上面的變異檢查證明，不是由「先紅後綠」證明。實際先紅的有三處：失敗工作的列號清單在背景作業的失敗處理中被蓋掉（已修）、匯入模組在測試環境缺設定值、初始化樣板用了系統包測試禁止的字樣。
- **`npm.cmd test` 第一次執行有兩項 vitest 逾時（5000 毫秒）**：`localData.test.tsx` 與 `shell.test.tsx`，當時同一台機器正在跑別的檢查；單獨重跑全部通過。兩個檔都不在這次的改動範圍。
- **VM 上出現過兩次不明的停頓，沒有重現**：一次是測試中途連資料庫逾時 60 秒，一次是單一測試耗時 40 秒（單獨執行 4 秒）。以時間戳記逐行比對同一批測試，沒有找到被卡住的程式；之後兩次完整執行（90 項）各約兩分鐘通過。原因未查明。
- **未驗證**：
  - 由上傳工作建立匯入（`/api/v2/import/jobs/from-upload-job`）對已發布表單的路徑：與一般建立工作共用同一個函式，但沒有測試實際走過。
  - 一個工作多個檔案時的列號標示（檔名加列號），以及 xlsx 檔。
  - 兩個安裝程序同時執行初始化時的內附表單發布。
  - 刪除表單時 `form_links` 的連動刪除（資料庫外鍵設定了連動，沒有測試）。
  - 含 `factory-core-kit` 或 `analytical-four-kit` 的系統的初始化；這兩個 Kit 的測試這一輪沒有跑（沒有改到它們，本機環境也沒有它們的相依）。
  - 打包後的安裝、重啟後表與資料仍在、畫面操作：屬檢查點四。
- **沒有畫面**：關聯的設定與依關聯取資料只有介面。
- 本機用自己另建的暫存 Python 環境（3.13，`asyncpg` 0.32.0）做組裝檢查與不連資料庫的 Kit 測試；資料庫測試在 VM 的 3.12.8 容器以釘選版本執行。資料庫測試用的 Recipe 是 11 個 Kit（不含 `analytical-four-kit` 與 `factory-core-kit`，後者是因為這次有一項測試執行真正的初始化步驟），account2 當時用的 Recipe 我不知道。

與契約的接點（我的處理，請確認；沒有在程式裡繞過契約）：

1. **舊的資料流連結路由沒有擋下已發布的表單。** 契約第 11 節第 3 題說並存期間不得為已發布的表單建立 `station_links`，但這次的指示是舊路由保留不動，所以 `POST /api/dataflows/links` 仍然可以為已發布的表單建立舊連結。提案：比照第 1 組對舊紀錄路由的做法，讓這條舊路由遇到已發布的表單回 409。需要協調者決定後才動。
2. **舊的 `/api/import`（P1、P2、P3 相容匯入）沒有擋。** 它寫的是舊的 `records` 等表，不是通用紀錄表，所以不違反「不得寫進舊的通用紀錄表」的字面；但一張已發布的 P2 仍可能經這條路被寫進舊表。提案同上，回 409。
3. **代碼在整個部署唯一，不分租戶。** `table_registry` 沒有租戶欄位，所以兩個租戶不能各自發布同一個代碼的表單；第二個會被拒。產出系統只有一個租戶，實務上不衝突。
4. **P2 的唯一鍵與既有模型的差異。** 既有模型是「一筆紀錄對一個收卷機、明細也以收卷機為鍵」；契約把收卷機號放進紀錄的唯一鍵，所以明細欄位不再含收卷機號，同一批號同一收卷機的多列成為同一筆紀錄的多筆明細。
5. **批號沒有正規化。** 定義檔只有原始批號（`lot_no_raw`），關聯以原始值相等比對，寫法不同的同一批號（例如連字號與底線）不會相連。契約 3.6 的固定解析器不在切片範圍。
6. **定義檔的匯入欄名是合成的英文名稱**（`lot_no`、`winder_number`、`sheet_width` 等）。來源檔案的實際欄名不可讀，檢查點四或 Recipe 帶定義時需要換成實際欄名，否則實際檔案的欄位會全部落進 `extras` 並因缺必填而被拒。
7. **依關聯取資料的函式放在 `station-data-link-kit`**（`app.services.form_links.linked_records`），沒有放進共同資料入口本身：平台不能反過來匯入關聯 Kit。契約 3.5 寫的是由入口提供並呼叫 3.6，請確認這樣的擺法。
8. **匯入工作本身也依範圍隱藏。** 契約只規定紀錄；但工作的暫存列就是紀錄內容，所以我讓不持有該範圍的人看不到工作。這是我加的解讀。
9. **有明細但沒有唯一鍵的表單**：契約沒寫，我讓每一列各成一筆紀錄帶一筆明細。有唯一鍵而該列的鍵是空的，列為錯誤。
10. **不在定義內的欄位**：有明細的表單放進該列明細的 `extras`，紀錄的 `extras` 為空。
11. **以欄名自動辨識表單的既有限制**：兩張表單的欄名完全相同時，不指定代碼的匯入會在既有的查詢上出錯（既有程式假設最多一筆）。這不是這次造成的，但表單由使用者自訂之後更容易發生；指定代碼的匯入不受影響。

沒有做（依指示）：明細列的修改、其他 Kit 的改寫、移除舊表、分析、查詢的案例相容規則、完整的範圍管理畫面、刪除表單時處理實體表、另一家客戶的寫死流程（`dataflow_orchestrator.py`、`flow_runs` 等四張表、`routes_generic_forms.py` 讀領域實體表的那段都沒有動，也沒有新增對它們的依賴）、檢查點四。

### 2026-11-17 兩個舊路由擋下已發布的表單（契約第 11 節第 3 題）

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

目的：user 2026-11-17 的決定。已發布到自己資料表的表單只用新的路徑；前一節「與契約的接點」第 1、2 點列出的兩個舊路由仍會接受這種表單。

開發內容：

- `generic-forms-kit`（`routes_generic_forms.py`）：`POST`、`PUT /api/dataflows/links` 任一端的表單有 `form_tables` 時回 409，訊息指向 `/api/form-links`。兩端都未發布時行為不變。
- `station-data-link-kit`（`routes_import.py`，提交 bfd7bda 與 7b5c3f1）：`POST /api/import` 依它自己的檔名規則（`p1_`、`p2_`、`p3_` 開頭，其餘視為 P1）決定目標代碼，該代碼屬於已發布的表單時回 409，訊息指向工作式匯入。判斷放在找到上傳工作之後、檢查工作狀態之前，所以驗證沒過的工作也得到同一個回答。未發布的代碼行為不變。
  - 只擋會寫入紀錄的 `/api/import`。同一組的 `/api/upload` 只驗證並保存上傳工作，新的 `/api/v2/import/jobs/from-upload-job` 也用它，沒有擋。
  - 舊表（`records` 等）沒有租戶欄位，代碼在整個部署只會被一張表單發布（`table_registry`），所以只看代碼、不看租戶。
- `docs/decision-log.md` 的 D209 一列改為與契約第 10 節一致（預設範圍也給內建 audit；指派金鑰範圍的管理介面延後），只改這兩處文字。

測試方式與結果：

- 先寫 HTTP 層的測試（`services/dbtests/test_group_two.py` 兩項），對未修改的路由在 VM 上執行：10 個斷言失敗，全部是該回 409 卻回 200。實作後通過。
- 資料庫測試（VM，PostgreSQL 16.6、Python 3.12.8 容器，重新組裝的 11 個 Kit 後端）：92 項通過、160 個子測試（原 90 項）。
- 變異檢查 11 處全部被抓到：舊關聯路由只看來源端、只看目的端、兩端都發布才擋、一律擋；舊匯入不檢查、表單存在就算已發布、沒有前綴的檔案不當成 P1、所有檔案都當成 P1、前綴分大小寫、回 400 而不是 409、判斷放在工作狀態檢查之後。
- 測試為此在資料庫裡發布一張代碼為 `P1` 的表單，所以與既有的安裝測試一樣，整組測試每次要用新的資料庫（README 原本就這樣要求）。

如實列出：

- `/api/import` 既有的問題沒有動：它的主要區塊把任何 `HTTPException` 包成 500（例如找不到檔案內容時原本要回 400）。這次的判斷放在那個區塊之前。
- 兩個 Kit 的 CHANGELOG 沒有改：由流程描述的節點變更產生，這次沒有節點變更。

### 2026-11-17 來源位址：nginx 覆寫轉送位址，後端只信任 nginx（WP-H 待辦第 1 項，安全待辦 L4）

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

目的：user 2026-11-17 的決定。產出系統的後端在 nginx 之後，看到的都是 nginx 的位址，「依來源位址分開計數」無效，任何人送 5 次錯誤密碼就能擋住指定帳號。不升級 uvicorn、不新增依賴。

先查證的事實（VM，nginx 1.28.0 加 uvicorn 0.30.6 的最小堆疊，回傳後端看到的用戶端位址）：

| nginx 的寫法 | 後端信任的對象 | 區網用戶端 | 用戶端自帶 `X-Forwarded-For: 1.2.3.4` |
|---|---|---|---|
| 附加（原樣） | 預設（只有 127.0.0.1） | 看到 nginx 的位址 | 看到 nginx 的位址 |
| 附加 | 全部（`*`） | 真實位址 | **看到 1.2.3.4（可冒充）** |
| 覆寫 | 只有 nginx 的固定位址 | 真實位址 | 真實位址 |
| 覆寫 | 全部（`*`） | 真實位址 | 真實位址；但繞過 nginx 直連後端的容器可以冒充 |

- uvicorn 0.30.6 的信任清單是位址字串的完全比對（讀原始碼確認，`uvicorn/middleware/proxy_headers.py`），不支援網段與主機名稱；沒有指令列參數時讀環境變數 `FORWARDED_ALLOW_IPS`。設為 `*` 時取最左邊一筆，也就是用戶端可以自己填的那一筆。
- 第一次試驗就失敗：給 nginx 固定位址 `.2`，但後端先啟動、自動取得 `.2`，nginx 起不來（Address already in use）。所以自動配發的範圍必須排除 nginx 的位址。

開發內容（做法：compose 網路裡給 nginx 固定位址）：

- `services/package/templates/nginx.conf`：`X-Forwarded-For` 設為 `$remote_addr`，不再附加用戶端帶來的值。
- `services/package/templates/docker-compose.yml`：`edge` 網路固定為 `10.255.77.0/29`，自動配發只用 `.2`、`.3`（`ip_range`），nginx 固定在 `.6`；後端的環境加 `FORWARDED_ALLOW_IPS` 等於這一個位址。前三碼可用 `EDGE_NETWORK_PREFIX` 更換。`backend.Dockerfile` 沒有改。
- `services/installer/engine/install.py`：`EDGE_NETWORK_PREFIX` 列為選填的公開值，不是私有網段就拒絕；`.env.example`、部署說明、安裝操作手冊補說明。
- `services/package/e2e/client_address_e2e.py`（新）：把證明固定成可重跑的腳本，對運作中的系統以兩個來源位址執行。
- Kit 沒有改：`routes_ep_auth.py` 仍然用連線的對端位址，由 uvicorn 在對端是 nginx 時換成 nginx 看到的位址。

在真實堆疊上的證明（VM，檢查點四的七個 Kit 系統包，nginx 1.28.0、後端、PostgreSQL 16.6；兩個來源位址是 VM 本機經 `127.0.0.1` 與經區網位址，nginx 的存取紀錄分別記為 `10.255.77.1` 與 `192.168.200.63`）：

| 檢查 | 原本的範本 | 改後 |
|---|---|---|
| 位址 A 失敗 5 次後，第 6 次密碼正確仍回 429（T1） | 通過 | 通過 |
| 同一帳號從位址 B 可以登入（T4） | **失敗（429）** | 通過 |
| 位址 A 帶 `X-Forwarded-For` 無法脫離計數 | 通過 | 通過 |
| 每次換一個 `X-Forwarded-For` 的失敗仍然合併計數 | 通過 | 通過 |
| 從位址 B 冒用位址 A 的失敗不會算到位址 A | **失敗（A 被擋）** | 通過 |
| 合計 | 7/9 | 9/9 |

「原本的範本」是在同一個堆疊上把 nginx 改回附加、拿掉 `FORWARDED_ALLOW_IPS` 後執行的。兩項失敗正好是要解決的兩件事。

**T4 的說法更新**：先前紀錄寫「T4 用同一個容器的兩個位址，只證明計數鍵會分開位址；產出系統正式量測時 T4 預期不同」。現在產出系統經 nginx 也會依真實的用戶端位址分開計數，T4 在產出系統上實測相同（429、200）。`tools/thesis-s4` 對產出系統的正式量測仍然沒有做（轉接層還沒寫），這一點不變。

測試方式與結果：

- 系統包測試 77 項通過（新增的斷言在既有的範本測試裡）；安裝引擎 102 項（新增 2 項），VM 的 Linux 容器執行 0 失敗、19 略過，開發機上失敗的仍只有兩項 Windows 平台既有項目。
- 變異檢查 8 處，7 處被抓到。存活的一處是「不檢查前三碼的格式」：位址解析本身就會拒絕同樣的輸入，所以那段格式檢查多餘，已刪除。
- 檢查點四的腳本第 8 節在最終的堆疊上重跑這九項，見下一節。

如實列出：

- **VM 本機用 `127.0.0.1` 連線的用戶端，nginx 看到的是 `edge` 網路的閘道位址**（Docker 的埠轉發造成），所以同一台主機上經本機位址連線的人共用一個計數。區網的用戶端各自是自己的位址。
- **`10.255.77.0/29` 是我選的預設值**，理由是避開 Docker 自動配發用的 172.17 至 172.31 與 192.168。現場的網路若使用這一段，Docker 主機會把這八個位址導向容器網路；與另一個 Docker 網路重疊時 `docker compose up` 會直接失敗。兩種情形都以 `EDGE_NETWORK_PREFIX` 更換。這是新的現場設定項目，請確認預設值與做法。
- 附加加上「只信任 nginx 的固定位址」依原始碼的讀法也是安全的（uvicorn 由右往左取第一個不在信任清單的位址），這個組合沒有實測；採用覆寫是 user 的決定，也讓後端看到的標頭不含用戶端填的內容。
- 沒有做替代方案：應用層自行判斷對端是不是 nginx（要在容器內解析 nginx 的位址，並多一段自寫的信任判斷）、nginx 與後端共用網路命名空間（後端重啟時 nginx 必須跟著重建）。
- 既有安裝沒有升級步驟：`edge` 網路的設定改變，已安裝的系統要先 `down` 再 `up` 才會重建網路。

### 2026-11-17 垂直切片檢查點四：打包上 VM、兩個帳號、重啟後資料與表都在（D209）

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

目的：契約第 5 節第 4 項。以手寫的 Recipe 組裝並打包系統，在 VM 上以容器起整個堆疊（nginx、後端、PostgreSQL、前端建置結果），全部經 nginx 以 HTTP、用兩個不同資料範圍的帳號走過兩組表單，再停掉整個堆疊、保留資料卷後重新啟動，證明紀錄、明細、關聯、實體表與登記都在，可見範圍不變，可以繼續新增與改版。

開發內容（都在 `services/package/e2e/vertical-slice/`，沒有改產品程式）：

- `recipe.json`：七個必要 Kit（platform-core、entry-permission、station-data-link、upload-validation、import-pipeline、generic-forms、audit-edit）。不含 `analytical-four-kit`，沒有需要 torch 的東西。
- `data/*.csv`：九個合成檔。批號以 `L2611` 開頭，每次執行換成該次專用的前綴。P2 檔的欄名是定義檔裡合成的英文名稱。
- `run.sh`（開發機）：`build`（組裝加前端建置）、`ship`、`license`（臨時的根金鑰、24 小時子金鑰、綁定這台 VM 硬體來源雜湊與這個系統包的授權）、`start`、`check`、`address`。
- `up.sh`（VM）：以 guard 容器同樣的方式讀硬體來源雜湊；產生環境檔與秘密檔；放入授權；依安裝引擎 `db-init`、`migration`、`guard-up`、`compose-up` 四步的順序下相同的 compose 指令。
- `make_input.py`、`make_env.py`（VM）：見下方「安裝輸入到後端容器」。
- `slice_e2e.py`（VM，只用標準函式庫）：八節 84 行通過或失敗，節號對應派工的八項；失敗時結束碼非零。
- `README.md`：做法、位置、移除方式、沒有涵蓋的部分。

VM 上的操作步驟（從開發機執行；VM 不安裝任何東西、不使用 sudo）：

```text
bash services/package/e2e/vertical-slice/run.sh build
bash services/package/e2e/vertical-slice/run.sh ship
bash services/package/e2e/vertical-slice/run.sh license
bash services/package/e2e/vertical-slice/run.sh start
bash services/package/e2e/vertical-slice/run.sh check --lan http://192.168.200.63:18080
```

環境：Docker Compose v5.6.0、nginx 1.28.0、PostgreSQL 16.6、Python 3.12.8、uvicorn 0.30.6、fastapi 0.136.3。系統包由提交 7b5c3f1 的程式組裝（200 個檔加前端建置結果），後端映像 505MB。

逐項結果（最終的堆疊，連續執行兩次，數字相同）：

| 項 | 內容 | 結果 |
|---|---|---|
| 1 | 初始化後內附的 P2 已發布、紀錄表與明細表存在；`default` 範圍存在，manager、operator、audit 各持有 `default` 且受範圍限制，admin 不受限 | 通過（12/12） |
| 2 | 第 1 組：建立不是 P1、P2、P3 且沒有明細的表單、設定欄位（系統產生欄位鍵）、發布前不能上傳與讀取、發布建表、兩個單位上傳、讀取（值有型別）、修改並留下一筆修正紀錄（修改前後的值）、別的單位持有的鍵整份拒絕並指出列號、改版新增欄位後舊紀錄讀到空值、每筆紀錄保留寫入時的版本 | 通過（14/14） |
| 3 | 第 2 組：工作式匯入 P2 檔，四列成為三筆紀錄，其中一筆帶兩筆明細且依檔案順序；兩個單位各看各的；含已存在鍵的檔案整個工作失敗、列出列號、訊息不含範圍、好的列也沒寫入；與第 1 組表單以批號相等建立一條關聯，正向、反向都取得到，別的單位的相連紀錄不出現也不計入，admin 取得到 | 通過（12/12） |
| 4 | 資料範圍：兩個帳號各列出自己的紀錄、admin 列出全部；別的單位的紀錄讀取、修改、作為關聯起點都回 404 且內容與不存在完全相同；別的單位的匯入工作讀取、錯誤列、提交、取消都回 404 且與不存在相同 | 通過（6/6） |
| 5 | 重啟：`docker compose down`（容器與網路移除、資料卷保留）後重新啟動。資料庫內比對前後完全相同：`form_tables`、三張實體表存在、紀錄與明細筆數、每一筆明細（所屬紀錄、順序、內容）、`form_links`、`row_edits` 筆數、每個表單版本與狀態。三個帳號看到的內容前後完全相同（紀錄、P2 紀錄、依關聯取得的紀錄、404 與否、等待中的匯入工作）。重啟後繼續：上傳一筆新紀錄、提交重啟前建立而未提交的匯入工作、表單再改版新增一個欄位、所有舊紀錄在新版本下可讀 | 通過（20/20） |
| 6 | 兩個舊路由在真實堆疊上對已發布表單回 409 並指向新路徑；舊關聯表與舊紀錄表都沒有寫入 | 通過（5/5） |
| 7 | 十個登入嘗試設定：安裝引擎寫出的環境檔含十個名稱且值與安裝輸入相同；後端容器內十個值相同；設定生效（失敗 5 次回 401、第 6 次回 429；目前密碼錯誤回 401 而不是預設的 400；帳號鎖定關閉時 5 次錯誤後仍可從另一個位址登入） | 通過（5/5），範圍見下 |
| 8 | 來源位址：在這個堆疊上重跑 `client_address_e2e.py` 的九項 | 通過（10/10，含腳本結束碼） |
| 合計 | | 84/84 |

安裝輸入到後端容器（第 7 項的做法與範圍）：

- 沒有執行安裝引擎的 `apply`（需要 sudo、會改動系統）。`make_env.py` 原樣執行引擎裡不需要特權的兩段：`private_input`（輸入的驗證與名稱白名單）與 `Installer.run_step` 的 `env-secrets` 步驟（寫進 `.env` 的名稱與格式、有哪些秘密檔）。引擎的執行器換成「以目前使用者執行引擎自己的 `fsops.py`、不設定擁有者」的版本；把秘密檔交給後端使用者（UID 10001）的那一步改在容器內做。
- 實測走通的路：安裝輸入（含 `docs/thesis-case/form-analysis-install-settings.example.json` 的十個值）→ 引擎的驗證 → 引擎寫的 `.env` → 部署範本的 `${名稱:-}` → 後端容器的環境變數 → 行為。
- **未驗證**：引擎自己執行的步驟（`docker-ensure`、`trust-store`、`images-load`、`network-volumes`、`license-install`、`health-check`）、引擎產生的 compose 覆寫檔（標籤、映像識別、不建置）、還原、簽章過的安裝包。映像是在 VM 上以 compose 建置的，不是從安裝包載入。這些上一次完整執行是 Kit 矩陣驗證，在這個分支的改動之前。

敏感度（這支腳本會不會失敗）：把腳本副本的 `down` 改成 `down -v`（重啟時刻意刪掉資料卷）執行一次，第 5 節 6 項中 4 項失敗（資料卷不在、後端起不來、帳號無法登入、資料表不存在），腳本以非零結束。

過程中發現並處理的事：

- 舊的 `/api/import` 的 409 原本排在上傳工作狀態檢查之後。在真實堆疊上，舊的上傳路由對它讀不懂的檔案會留下未驗證的工作，這時得到的是「請先驗證」而不是 409。已改為找到工作後立刻回答（提交 7b5c3f1），資料庫測試補上兩種狀態。
- 腳本第一次連續執行兩次時，第二次在第 7 節失敗一項：前一次第 8 節把測試帳號在本機位址上的失敗次數用完，60 秒內再執行就還在限流中。已改為登入遇到 429 時等時間窗過去再試；改後連續兩次都是 84/84。
- **最終的堆疊不是全新安裝一次到位的。** 第一個堆疊是全新安裝（84/84，當時的程式是第 A、B 步完成後的版本）。之後在它上面做了上述的敏感度測試，資料卷被刪掉。我原本要整個移除後重新安裝，移除指令被 Claude Code 的自動模式判定為破壞性操作而拒絕，所以改為不刪除任何東西的做法：把重新組裝的系統包覆蓋到原資料夾、重新簽發授權、重建映像、對空的資料庫重新執行安裝的初始化步驟與建立管理員、重新建立容器。資料庫與資料卷的狀態等同全新安裝；差別是 VM 上留有第一次建置的舊映像層，以及 `~/slice4/private/accounts.before-reinit.json`（已不存在的帳號的舊密碼）。上表是這個最終堆疊的結果。

未驗證（如實列出）：

- **畫面沒有在瀏覽器操作**。第 2 組的表單是經畫面使用的同一組路由建立的，不是經畫面本身。堆疊留在 VM 上供檢查。
- 安裝引擎的 `apply` 與上面列出的各步驟。
- 明細只在資料庫裡查證，因為沒有讀取明細的路由（見下）。
- 稽核事件（`audit_events`）沒有檢查，只檢查了修正紀錄（`row_edits`）。
- 重啟只做了「整個堆疊停掉再起」一種；沒有做主機重開機、只重啟資料庫、或在寫入進行中停掉。
- 兩個來源位址都來自 VM 本機（本機位址與區網位址）；另由開發機（區網上的另一台）在最小堆疊上確認後端看到的是開發機自己的位址，沒有用它跑完整的九項。

契約與現實不合之處與提案（沒有在程式裡繞過）：

1. **沒有讀取明細的路由。** 契約 3.5 的共同資料入口有取明細的函式，但沒有任何 HTTP 路由用它，所以畫面與外部都看不到一筆 P2 紀錄的明細，只能從資料庫查。提案：在 `generic-forms-kit` 的 `routes_form_records.py` 加 `GET /api/form-records/{station_id}/{record_id}/items`，放進既有的 `forms.read` 入口；協調者從畫面檢查 P2 時會直接遇到這一點。
2. **`EDGE_NETWORK_PREFIX` 是新的現場設定**，預設網段 `10.255.77.0/29` 是我選的（前一節）。請確認。
3. **契約 9 的接點 7（現場自檢不檢查動態表）仍然成立**：重啟後表都在是由這支腳本證明的，不是由系統自己的自檢發現的；刪掉資料卷時後端的健康檢查不通過，原因是整個資料庫是空的；只少掉表單自己的表時自檢不會發現。
4. **舊的上傳路由（`/api/upload`）沒有擋已發布的表單**（依第 A 步的界定只擋會寫入紀錄的 `/api/import`）。它仍會為 P2 檔名的檔案建立上傳工作，只是之後的匯入一律 409。要不要連上傳也擋，請決定。

VM 上留下的堆疊：compose 專案 `slice4`（容器 `slice4-postgres-1`、`slice4-guard-1`、`slice4-backend-1`、`slice4-proxy-1`，資料卷 `slice4_database`、`slice4_files`、`slice4_permissions`、`slice4_guard`，映像 `slice4-backend`、`slice4-init`、`slice4-guard`），對外 `http://192.168.200.63:18080`。帳號 `admin`、`slice_alice`（範圍 `line-a`）、`slice_bob`（範圍 `line-b`）、`slice_probe`（範圍 `line-a`，登入限流檢查用）；密碼在 VM 的 `~/slice4/private/accounts.json`（權限 0600），安裝時的秘密值在同資料夾的 `install-input.json`。登入限流是開的（60 秒內 5 次失敗），從瀏覽器輸錯密碼會被擋一分鐘。

### 2026-11-17 讀取明細的路由、容器網路網段的更換說明（user 決定「六題都照建議」中的兩題）

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

目的：檢查點四的提案 1 與 2。畫面與外部看不到一筆帶明細紀錄（例如內附的 P2）的明細；`EDGE_NETWORK_PREFIX` 的預設值獲得接受，手冊要寫明何時與如何更換。

開發內容（讀取明細）：

- `generic-forms-kit` 的 `routes_form_records.py`：新增 `GET /api/form-records/{station_id}/{record_id}/items`，經共同資料入口的 `list_items` 讀取，回應 `{"items": [{"id", "row_no", "values", "extras"}, ...]}`，依 `row_no`（檔案順序）排序，值的轉換與同檔的紀錄路由相同（數值以文字表示）。拒絕的對應沿用同檔的 `_answer`：無法判斷範圍 403；表單不存在、紀錄不存在或在範圍外 404，後兩者的回應與紀錄路由完全相同。
- **沒有明細的表單回 422「這張表單沒有明細」**。這是共同資料入口既有的行為：它在找紀錄之前就拒絕，所以不論紀錄是自己的、別的單位的或不存在的，回應都相同，不透露紀錄是否存在。有明細的表單裡一筆沒有明細的紀錄回 200 與空清單。
- `kit.contract.json`：能力 `form-records.items.list`，放進既有的 `forms.read` 入口；`config/registry/generic-forms-kit.json` 補上對應的三筆。路由模組沒有增加，預覽的路由模組數（18）與組裝的路由登記不變。動作目錄沒有改（既有的兩條讀取紀錄路由也沒有對應的動作），CHANGELOG 沒有改（由流程描述的節點變更產生，這次沒有節點變更）。
- `routes_generic_forms.py`：`GET /api/forms` 的每張表單多回一個 `has_items`，畫面據此決定要不要提供明細。
- 畫面（`FormsPage.tsx` 的「紀錄查詢」）：有明細的已發布表單，每列多一個「明細」按鈕，按下後在表格下方列出該筆紀錄的明細（序號加各欄位，依檔案順序），再按「收起明細」關閉；只能查看。沒有新增頁面或元件。另修一處讓這個檢視可用的既有問題：Kit 內附的表單（P2）欄位只有欄位鍵、沒有 `name`，紀錄表格的欄名是空的、兩欄顯示同一個值；改為經既有的 `normalizeField` 取欄名。
- `slice_e2e.py`：第 3 節經這條路由查證明細（資料庫查詢保留作為對照），第 4 節加上別的單位的明細回 404 且與不存在相同、沒有明細的表單回 422，第 5 節重啟前後每個帳號看到的內容加上每筆 P2 紀錄的明細。84 行變成 87 行。
- 手冊：`generic-forms-kit` 使用手冊加一步說明「明細」按鈕。

開發內容（網段說明）：

- 檢查結果：預設網段、更換時機、`EDGE_NETWORK_PREFIX` 三項在安裝操作手冊與 `env.example` 已有，部署說明（`templates/README.md`）沒寫更換時機；**三處都沒有寫已在執行的系統更換後要先停止再啟動**。已補上（安裝操作手冊 3.2 節該項之下三點、部署說明該段、`env.example` 的註解）。
- 補之前在 VM 上以最小的 Compose 專案（nginx 1.28.0、Compose v5.6.0，與範本相同的網路寫法）查證：先 `down` 再以新的前三碼 `up`，網路改為新的網段、代理在新的 `.6`。由 Compose 自己建立的網路，在這個版本直接 `up` 也會重建；由別人先建好的網路不會（見下）。所以手冊寫的是兩種情形都成立的做法（先停止再啟動）。

測試方式與結果：

- 先寫 HTTP 層測試（`services/dbtests/test_scopes.py` 的 `ItemsOverHttpTests` 五項，經真實入口中介層），對未修改的程式在 VM 上執行：5 項全部失敗（路由不存在，入口層回 403）。實作後通過。`test_group_two.py` 另加一處斷言：表單清單的 `has_items` 對 P2 為真、對沒有明細的表單為假。
- 資料庫測試（VM，PostgreSQL 16.6、Python 3.12.8 容器、fastapi 0.136.3，重新組裝的 11 個 Kit 後端，新的資料庫）：97 項通過、160 個子測試（原 92 項）。
- 變異檢查 13 處全部被抓到：路由把明細倒序、丟掉 `extras`、不轉換值、不帶呼叫者的範圍讀取、無法判斷範圍時回空清單、沒有明細的表單回空清單、看不到的紀錄回空清單、回應不包在 `items` 裡、丟掉 `row_no`；共同資料入口不依編號排序、不先確認紀錄看得到；入口宣告裡沒有這條路由；`has_items` 一律為假。
- `npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0（vitest 1095 通過、1 略過）。第一次執行有兩項畫面測試逾時（`localData.test.tsx`、`shell.test.tsx`，5 秒上限，與這次改動無關的檔案），同一份程式重跑全部通過；`node --test services/package/tests` 77 項通過；11 個 Kit 的 Python 測試全部通過（generic-forms 5、platform-core 117、audit-edit 24、station-data-link 53、upload-validation 47、import-pipeline 40、entry-permission 74、query-traceability 24、analytics 29、logs-ops 15、mod-subscription 27）。
- `FormsPage.tsx` 以組裝後的前端原始碼加 repo 的 TypeScript（strict）單獨檢查，無錯誤。Kit 的前端不在 repo 的 typecheck 範圍，這是另外做的。
- 檢查點四的腳本在更新後的 `slice4` 堆疊上連續兩次 87/87（各節 12、14、13、8、20、5、5、10）。另由 VM 上以測試帳號呼叫：`/api/forms` 的 P2 `has_items` 為真、其餘表單為假；對外提供的前端檔含明細檢視的文字。

`slice4` 堆疊的更新方式（資料卷與 `~/slice4/private/` 都保留；步驟寫進 `services/package/e2e/vertical-slice/README.md`）：重新組裝並建置前端、覆蓋到 `~/slice4/pkg`、重新簽發授權（授權綁定系統包清單，清單已變）、重建三個映像、重新建立 guard、backend、proxy 容器。被取代的三個舊映像已移除，其餘映像沒有動。

契約與現實不合之處（沒有在程式裡繞過）：

1. **只換映像不會更新入口宣告，系統會停止服務。** `permissions` 資料卷在第一次建立時由映像的內容填入，之後換新映像不會更新。新的後端啟動時現場自檢發現新路由「沒有任何入口宣告」，全部回 503。這是「沒有升級步驟」這項已知限制的具體表現，自檢的行為是對的。在 `slice4` 上的處理是把新系統包的 `entry_points.json` 複製進資料卷（新舊只差這一條路由，已比對）再重啟後端；被取代的檔案留在 VM 的 `~/slice4/entry_points.before-items-route.json`。產品要支援升級時，這個檔案的更新必須是升級步驟的一部分。
2. **安裝引擎的 `network-volumes` 步驟與固定網段的範本不相容（依程式與 VM 上的模擬判斷，沒有實際執行引擎）。** 引擎先以 `docker network create` 建立 `<專案>_edge`，沒有指定網段（`services/installer/engine/install.py` 的 `network-volumes`）；提交 7cc2283 之後範本要求代理固定在 `<前三碼>.6`。在 VM 上以相同的標籤先建立沒有網段的網路再 `docker compose up`：Compose 沿用既有的網路，建立代理容器時失敗（`no configured subnet contains IP address`）。也就是說，以引擎 `apply` 安裝目前的系統包，預期會在啟動代理的步驟失敗。檢查點四沒有執行引擎的這一步（已列在未驗證），所以沒有被發現。提案：引擎建立 `edge` 網路時帶上與範本相同的網段與配發範圍，或改由 Compose 建立；需要一次真實的 `apply` 驗證。
3. `generic-forms-kit` 的使用手冊沒有跟上 D209（發布、草稿、已發布表單不能刪除紀錄等都沒有寫），這次只加了明細的一步。
4. 編輯視窗（`EditRecordModal`）對 Kit 內附的表單有同一個欄位名稱的問題（欄位沒有 `name`），這次沒有改，P2 紀錄的「編輯」預期無法正確顯示欄位。

未驗證（如實列出）：

- **畫面沒有在瀏覽器操作**：明細檢視與 P2 紀錄欄名的修正只經過型別檢查與建置，並確認對外提供的檔案含這段文字；堆疊留著供協調者檢查。
- 已在執行的系統更換網段的步驟，只在 Compose 直接啟動的最小專案上實測，沒有在引擎安裝的系統上做，也沒有在 `slice4` 上做。「與另一個容器網路重疊時啟動會失敗」沒有實測，沒有寫進手冊。
- 上面第 2 點沒有以真實的 `apply` 重現。
- 明細檢視不顯示 `extras`，欄名是欄位鍵而不是業務名稱：表單清單沒有提供明細欄位的定義，要顯示名稱需要另外提供。

VM 現況：compose 專案 `slice4` 四個容器執行中（`slice4-postgres-1`、`slice4-guard-1`、`slice4-backend-1` 健康，`slice4-proxy-1` 對外 `http://192.168.200.63:18080`），四個資料卷都在，帳號與密碼不變。資料庫測試用的容器、網路與工作資料夾（`dbtests-` 前綴）已清掉。

### 2026-11-18 安裝引擎建立的代理網路沒有網段：以真實安裝重現、修正、再驗證（提交 dcb90c6）

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

目的：前一節「契約與現實不合之處」第 2 點（依程式與模擬判斷，沒有實際執行引擎）。user 2026-11-18 同意在測試 VM 上以 sudo 做一次真實的安裝與還原。

判斷成立，而且以真實的 `apply` 重現：

- 讀程式：`install.py` 的 `network-volumes` 步驟以 `docker network create` 建立 `<專案>_edge`，只帶標籤，沒有網段；部署範本自 7cc2283 起要求代理固定在 `<前三碼>.6`；覆寫檔只給網路名稱與標籤，Compose 沿用既有網路。
- 以未修改的引擎執行 `apply`（VM，七個 Kit 的簽章安裝包，`EDGE_NETWORK_PREFIX=10.255.78`）：前九步完成，`compose-up` 失敗，結束碼 13；當時 `<專案>_edge` 的網段是 Docker 自動配發的 `172.21.0.0/16`。在沒有網段的網路上指定 `10.255.78.6` 啟動容器，Docker 的回答是 `no configured subnet contains IP address 10.255.78.6`。

修法（引擎建網路時帶上網段，沒有改由 Compose 建立）：

- `edge` 網路以 `--subnet <前三碼>.0/29 --ip-range <前三碼>.0/30` 建立，前三碼取安裝輸入的 `EDGE_NETWORK_PREFIX`，沒有就用 `10.255.77`。
- 選這個做法的理由：引擎自己建立資源才能維持既有的兩項保證，即同名資源已存在時拒絕接手、先記下還原意圖再產生副作用；改由 Compose 建立要重寫所有權檢查與還原。代價是網段寫在引擎與範本兩處，由測試從安裝包內的 Compose 檔讀出範本的兩個值來比對。
- 還原不必改：依名稱與標籤移除網路，與網段無關（實測見下）。

真實安裝逐步的結果（VM：Ubuntu 22.04、Docker 29.1.3；引擎以 sudo 執行，用到的是系統的 Compose 2.40.3，不是使用者目錄下的 v5.6.0。專案 `inst5-<安裝代號>`、埠 18085、網段 `10.255.78.0/29`，與執行中的 `slice4` 並存；金鑰、密碼、安裝輸入都在 VM 上權限 0600 的檔案，結束後已刪除）：

| 步驟 | 結果 |
|---|---|
| 建置映像並在映像內執行七個 Kit 與系統層的測試（`bundle-images.mjs`） | 通過（24、74、5、40、117、53、47、系統 67）；兩個基礎映像已在 VM 上，略過 `docker pull` |
| 打包、以臨時根金鑰簽章 | 338,738,876 位元組 |
| `detect` | 無問題；`docker.io` 與 `docker-compose-v2` 已安裝，計畫的套件清單是空的，沒有安裝任何套件 |
| `verify`、`issue-license`（24 小時子金鑰，密碼經 0600 檔）、帶授權的 `verify`、`plan` | 全部結束碼 0 |
| `apply`（修正後的引擎） | 11 步全部完成，結束碼 0，35 秒（映像需載入時 43 秒）；`edge` 為 `10.255.78.0/29`、配發範圍 `/30`，代理 `.6`、後端 `.2` |
| 安裝後檢查（臨時腳本，29 項） | 29/29：四個容器健康；本機與區網位址的 `/healthz`；後端接受授權且硬體相符；前端可取得；容器的映像等於簽章清單的映像；覆寫檔的標籤；環境檔 0600、秘密目錄 0700、秘密檔 0400；管理員登入且被要求先改密碼、改之前其他操作被拒；內附的 P2 已發布；經代理建立表單；十個登入設定在引擎寫的環境檔與後端容器內都與安裝輸入相同，後端只採信 `10.255.78.6`；限流、目前密碼錯誤回 401、鎖定關閉三項行為；`client_address_e2e.py` 九項加結束碼 |
| 重啟一：對整個專案下 Compose 的 `restart` | **代理沒有起來**（見下方第 1 點）；再啟動代理後 23/23 |
| 重啟二：`down`（容器與網路移除、資料卷保留）再依序 `up` | 23/23；重啟前建立的表單還在；網路由 Compose 依範本與覆寫檔重建，標籤仍屬於這次安裝 |
| 在已安裝的系統更換前三碼（環境檔改為 `10.255.79`，`down` 再 `up`） | 網路 `10.255.79.0/29`、代理 `.6`、後端採信 `10.255.79.6`，`client_address_e2e.py` 9/9 |
| `rollback`（引擎） | 結束碼 14（有保留項目，符合設計）：容器、兩個網路（含 Compose 重建過的）、授權檔、信任庫移除；保留四個資料卷、安裝目錄（含環境檔與秘密檔）並逐項警告 |

三次安裝的說明：第一次是未修改的引擎（重現失敗）；第二次是修正後的引擎，但我在打包後只移除了建置映像的標籤，映像本體仍在，引擎判定「已存在」而沒有從安裝包載入；發現後把映像本體也移除，做了第三次，這次引擎記錄後端映像為本次載入。上表的安裝後檢查在第二、三次各 29/29；重啟在第二次、更換前三碼在第三次。

還原前後的系統差異（以同一支快照腳本比對容器、網路與網段、資料卷、映像、`/opt`、`/etc`、`/var/lib` 下的目錄、套件清單雜湊、監聽埠、網路介面）：

- 安裝後多出：四個容器、兩個網路（`172.20.0.0/16` 與 `10.255.78.0/29`）及其兩個橋接介面、四個資料卷、後端映像一個、`/opt/inst5-1.0.0`、`/etc/inst5`、`/var/lib/inst5`、監聽埠 18085、`/tmp/composer-installer.lock`。套件清單沒有變。
- 引擎還原後還在：四個資料卷、`/opt/inst5-1.0.0`、`/var/lib/inst5`（狀態與事件）、空的 `/etc/inst5`、鎖檔；第三次另保留後端映像，原因是 Docker 把 `slice4-backend-1` 算成使用這個映像的容器（兩個映像內容相同的層共用），引擎因此不刪。
- 人工清除這次安裝留下的項目（四個資料卷、映像、三個目錄、鎖檔）後，快照與安裝前逐行相同。`slice4` 全程在執行，`/healthz` 200。

測試：安裝引擎 104 項，VM 的 Linux 容器 0 失敗、19 略過（原 102 項）；開發機仍是那兩項 Windows 平台既有的失敗。`mutations.py` 22 處全部由斷言抓到，新增四處：建立時不帶網段、不理會安裝輸入的前三碼、配發範圍涵蓋代理的位址、把 `edge` 也設成內部網路。`node --test services/package/tests` 77 項通過。

過程中發現的事（如實列出）：

1. **產品缺陷，既有，與網段無關，沒有改**：範本裡只有 guard 有重啟策略。對整個專案 `restart` 時，nginx 比後端先啟動，解析不到 `backend` 就結束，之後不會再起來；主機重新開機後資料庫、後端、代理都不會自己起來（這次開工時 VM 剛開機，`slice4` 就是這個狀態，只有 guard 在執行，已依序啟動回來）。要不要給這三個服務重啟策略牽涉到後端拒絕啟動時的行為與安裝步驟的等待，沒有當成小修；已寫進安裝操作手冊的已知限制，附依序啟動的指令。
2. **引擎的粗糙處，沒有改**：還原後立刻再 `detect`，回報「連接埠已占用」，一分鐘後正常（檢查埠的方式會被剛關閉的連線擋住）。已寫進手冊。
3. **環境造成**：上面映像被保留的情形，只有同一台主機上另有內容相同的映像時才會發生。
4. **我的操作問題**：第二次安裝沒有真的載入映像（見上），已重做。
5. 安裝操作手冊有一句與 7cc2283 之後的行為不符（「所有使用者會共用同一個計數」），已更正。

未驗證：網頁精靈；主機重新開機後引擎安裝的系統（只在 Compose 直接啟動的 `slice4` 上看到）；預設前三碼 `10.255.77` 的真實安裝（被 `slice4` 佔用，只有單元測試）；與既有網路重疊時的失敗訊息；瀏覽器操作。

### 2026-11-18 表單畫面對內附表單的四項缺陷（提交 dbf311b）

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

目的：協調者在瀏覽器實測確認的四點。根因相同：Kit 內附的表單（P2）欄位只有欄位鍵，沒有 `name` 與 `is_key`，而且帶明細；畫面只認得自己建立的表單的欄位格式。

開發內容：

- 後端（`routes_generic_forms.py`）：`GET /api/forms` 每張表單多回 `item_fields`（明細欄位定義）與 `unique_key_fields`（唯一鍵的欄位鍵）。沒有新增路由，契約與登錄檔不變。
- 1 編輯視窗：畫面在一處（`fieldsOf`）把表單的紀錄欄位整理成都有欄名、顯示名稱與識別鍵標記，紀錄表格與編輯視窗用同一份。視窗因此以欄位鍵讀到現值，標題顯示「批號」「收卷機號」，送出的是欄位鍵（視窗原本就以 `fieldKey` 送出，只是先前拿不到欄名）。`EditRecordModal.tsx` 沒有改。順帶把傳給視窗的欄位清單固定下來：原本每次畫面重繪都是新的清單，視窗會把輸入中的值重設。
- 2 欄位定義頁：帶明細的表單在這一頁**唯讀**。顯示「紀錄欄位」（標出識別鍵，取自 `unique_key_fields`）與「明細欄位」兩個表，沒有新增、移除、儲存、發布。選唯讀而不是「草稿保留明細」的理由：這條路由只能描述紀錄欄位，定義來自 Kit 的檔案，安裝時會再比對一次。後端同時拒絕：`PUT /api/forms/{code}/schema` 對帶明細的表單回 409（原本會存下一份沒有明細、永遠無法發布的草稿，而且之後畫面顯示的就是那份草稿）。這是比契約第 9 節第 4 點更早一步的拒絕，不是繞過。
- 3 紀錄清單第一欄：已發布的表單標題為「資料範圍」；尚未發布的表單這一欄顯示的確實是識別鍵，維持原標題。**這一頁沒有第二種語言的字串**（整頁是寫在程式裡的中文，沒有經過翻譯檔），所以只有一處。
- 4 明細表欄名：改為 `item_fields` 的顯示名稱。`p2.json` 的十三個明細欄位原本就有合成的中文顯示名稱（生產日期、追溯批號、寬度、厚度一至七、外觀、毛邊、分條結果），沒有改檔，也沒有讀來源專案的任何檔案。

測試方式與結果：

- 先寫資料庫層的測試（`test_group_two.py` 兩項加一處斷言）。資料庫測試（VM，PostgreSQL 16.6、Python 3.12.8、fastapi 0.136.3）：99 項通過、160 個子測試（原 97 項）。
- 變異檢查 7 處全部被抓到：不拒絕、回 422、不回明細欄位、把紀錄欄位當成明細欄位、不回唯一鍵、唯一鍵順序顛倒、明細的顯示名稱等於欄位鍵。
- 11 個 Kit 的 Python 測試全部通過，數字不變。`npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0（vitest 1095 通過、1 略過）；`node --test services/package/tests` 77 項通過。
- `FormsPage.tsx` 與它引用的編輯視窗，以組裝後的前端原始碼加 repo 的 TypeScript（strict）檢查無錯誤，並完成建置。Kit 的前端沒有單元測試，這四點在畫面上的結果沒有自動化檢查。

`slice4` 堆疊已更新到這份程式（做法同切片 README：覆蓋系統包、移除被取代的一個前端檔、重新簽發授權、重建三個映像、重新建立 guard 與 backend；資料卷與 `~/slice4/private/` 保留）。入口宣告檔這次沒有變（沒有新路由，雜湊相同），不需要更新資料卷裡的那一份。被取代的三個舊映像已移除。檢查點四腳本的結果見本節末尾的補記。

沒有改、請知悉：

- 紀錄表格的欄名仍是欄位名稱（P2 是 `lot_no_raw`、`winder_number`），不是顯示名稱；派工只要求明細表。
- 「上傳資料」頁的欄位提示對內附表單仍是空白的（同一個根因，沒有列在四點內）；而且這一頁對 P2 上傳會寫入沒有明細的紀錄。P2 的資料應走工作式匯入，目前沒有對應的畫面。
- 尚未發布的表單上傳時，訊息是英文且含路由名稱。
- 左側清單對內附表單仍有刪除按鈕。

未驗證：**沒有在瀏覽器操作**。

### 2026-11-18 表單 Kit 的三份手冊跟上 D209（提交 218ddeb）

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

- `user.md`：整份重寫為現行流程。草稿與發布的差別；第一次發布後才能上傳與查看；發布後只能新增欄位，以及違反時畫面的訊息；上傳整份全有或全無與被拒時的訊息；資料範圍下各人看到的紀錄；修改紀錄要選原因並留下修正紀錄；檢視明細；內附表單與畫面建立的表單的差別。只用業務語言，不含資料表與程式名稱。
- `mis.md`：更正「修改欄位定義會建立新版本並停用舊版本」（現在是草稿，發布才生效）、補發布步驟與整份拒絕、已發布的表單不要刪除。
- `developer.md`：補上契約已宣告的路由、草稿與發布、帶明細表單的 409、表單清單的兩個新欄位、已發布表單的上傳與紀錄路由的回應。

手冊如實寫出的現況：尚未發布就上傳時顯示英文的技術訊息；持有多個資料範圍的帳號無法在這一頁選擇範圍；內附表單的資料匯入沒有操作畫面；編輯視窗、唯讀的欄位定義頁、明細欄名三項尚未以瀏覽器確認。

補記（`slice4` 更新後）：檢查點四的腳本在更新後的堆疊上 87/87（各節 12、14、13、8、20、5、5、10）。另由 VM 以管理員帳號呼叫：`/api/forms` 的 P2 回傳兩個唯一鍵與十三個明細欄位（含顯示名稱），其餘表單的 `item_fields` 為空；對 P2 儲存欄位定義回 409；對外提供的前端檔含「資料範圍」「明細欄位」「欄位定義只能查看」。

VM 現況（2026-11-18 收工時）：compose 專案 `slice4` 四個容器執行中，對外 `http://192.168.200.63:18080`，資料卷、帳號與密碼不變；`s4-baseline-*` 三個容器維持停止，沒有動。這次安裝（`inst5`）的容器、網路、資料卷、映像、目錄與金鑰，以及資料庫測試用的容器、網路與工作資料夾都已清掉。`df -h /` 可用 5.4G。VM 上另有三個 13 小時前留下、沒有標籤的映像（不是這次產生的），沒有動。

### 2026-11-18 紀錄清單的欄名、帶明細的表單在「上傳資料」頁的寫入

本節由協調者 composer-refactor-81 派出的子代理在 account2 暫停期間接手完成。

目的：前一節「沒有改、請知悉」的前三點，user 2026-11-18 決定修。照畫面操作的人在「上傳資料」頁對內附表單（P2）上傳，會得到沒有明細的紀錄；紀錄清單的欄名是程式用的名稱。

任務二的選擇：(a)，讓這條上傳對帶明細的表單走與工作式匯入相同的分組規則。

- 分組規則原本在 `import-pipeline-kit` 的 `app/services/form_import.py`（`plan`，純函式，不碰資料庫，只依賴 `app.form_data.definition`）。`generic-forms-kit` 與 `import-pipeline-kit` 在 Kit 清單中互不相依、都是選用，表單 Kit 直接匯入它會成為沒有宣告的相依：不選匯入 Kit 的系統會在啟動時失敗。
- 所以把這個函式原樣搬到 `platform-core-kit` 的 `app/form_data/rows.py`（兩個 Kit 都相依的共同資料入口旁），兩邊匯入同一個函式；沒有複製任何邏輯。它的 8 項單元測試跟著搬到 `platform-core-kit/tests/test_form_rows.py`，斷言沒有改。`ImportRefused`（只有匯入工作使用）移到 `import_v2.py`。工作式匯入的行為與訊息不變。
- 沒有選 (b) 的理由：(a) 的改動小（上傳路由多一個分支與一個二十行的函式），而且使用者在同一頁就能完成，不需要另一個畫面；專案裡既有的「檔案上傳」頁沒有動。

開發內容：

- 後端 `POST /api/forms/{code}/upload`：已發布且帶明細的表單，檔案中唯一鍵相同的各列合成一筆紀錄、每一列一筆明細、依檔案順序編號，經共同資料入口寫入呼叫者的資料範圍（規則與沒有明細的表單相同：只有一個範圍時自動帶入，多個時須指定）。整份全有或全無：有任何一列讀不出來（型別不符、必填沒有值、同一筆紀錄的各列紀錄欄位不一致）時不嘗試寫入、逐列回 422；鍵已存在時回 409，該紀錄的每一列各列一筆，訊息與別的單位持有該鍵時相同。回應格式與沒有明細的表單相同（`detail.message`、`detail.errors[{row, errors}]`），`imported` 是列數。沒有明細的已發布表單走原本的程式，行為不變（只多一層縮排）。
- 尚未發布就上傳：訊息改為「這張表單尚未發布，還不能上傳資料。請先在「欄位定義」頁儲存欄位定義，再按「發布」。」（帶明細的表單則是「這張表單由系統提供，請洽管理者。」），狀態碼仍是 422。
- 畫面「紀錄查詢」：欄名改為 `columnTitle`。欄位沒有自己的名稱時（內附表單，`fieldsOf` 以欄位鍵充當名稱）顯示顯示名稱（批號、收卷機號）；畫面建立的表單仍顯示使用者取的欄位名稱。
- 畫面「上傳資料」：欄位提示改由 `fieldsOf` 取得，每個欄位顯示匯入檔欄名，欄位名稱與它不同時一併顯示。帶明細的表單分成「紀錄欄位的檔案欄名」與「明細欄位的檔案欄名」，上方說明分組方式、全有或全無、已存在的紀錄不會被覆寫或補上明細；結果的「匯入」改標為「匯入列數」。
- 三份手冊、`services/dbtests/README.md`、切片 README 跟著更新。

請知悉的行為差異：

- 「上傳資料」頁的提示對畫面建立的表單也改了：原本顯示欄位名稱（例如 `lot`），但檔案的欄名其實是「CSV 對應欄位」（例如「批號」），提示與實際要求不符；現在顯示檔案欄名，後面附欄位名稱。這不在派工的字面範圍內，是同一段程式的同一個缺陷。
- 帶明細的表單，檔案有讀不出來的列時不會同時回報「鍵已存在」的列（與工作式匯入相同，先回報讀不出來的列）；沒有明細的表單兩種會一起回報。
- 已有紀錄的識別鍵不能用再上傳一次的方式補上明細（整份拒絕）。明細的新增與修改仍不在切片範圍（契約第 11 節末）。

測試方式與結果：

- 先寫測試再實作。`test_group_two.py` 新增 `ScreenUploadTests` 四項（經真實入口中介層與路由，PostgreSQL）：檔案成為紀錄與明細，並與另一個單位以工作式匯入同樣內容得到的紀錄與明細逐項相同；鍵已存在整份拒絕並列出該紀錄的每一列，同一檔案內同鍵的兩列是一筆紀錄兩筆明細；讀不出來的列整份拒絕並逐列列出；資料範圍須明確且在呼叫者的範圍內。`test_group_one.py` 的尚未發布上傳加上訊息的斷言。實作前在未修改的程式上執行：`ScreenUploadTests` 2 項失敗、2 項通過（鍵已存在在加入同鍵兩列之前、資料範圍兩項的行為新舊相同），訊息的斷言失敗。
- 資料庫測試（VM，PostgreSQL 16.6、Python 3.12.8、fastapi 0.136.3）：103 項通過、164 個子測試（原 99 項、160 個）。
- 變異檢查 13 處全部被抓到：不分組、寫入時不帶明細、忽略讀不出來的列、被拒絕後仍提交、鍵已存在只列第一列、忽略指定的資料範圍、鍵已存在時靜默略過、分組只看第一個鍵欄位、明細順序顛倒、定義以外的欄位被丟掉、同一筆紀錄各列不一致時取第一列、尚未發布的訊息改回英文含路由、訊息沒有說明下一步。還原後基準通過。
- 11 個 Kit 的 Python 測試全部通過：`platform-core-kit` 125（原 117，多了搬來的 8 項）、`import-pipeline-kit` 32（原 40），其餘不變（5、24、53、47、74、24、29、15、27）。
- `npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0（vitest 1095 通過、1 略過，與先前相同）；`node --test services/package/tests` 77 項通過。
- `FormsPage.tsx` 以組裝後的前端原始碼加 repo 的 TypeScript（strict）檢查無錯誤，並完成建置。Kit 的前端沒有單元測試，兩項畫面改動沒有自動化檢查。
- 檢查點四腳本新增五行（共 92 行）：尚未發布的拒絕訊息；經「上傳資料」頁的路由上傳三列的 P2 檔案、成為兩筆紀錄且第一筆有依序的兩筆明細、本次執行的 P2 紀錄沒有一筆沒有明細、鍵已存在的檔案整份拒絕並列出該列。新增一個合成的資料檔 `data/p2_screen_upload.csv`。

`slice4` 堆疊已更新到這份程式（做法同切片 README：覆蓋系統包與腳本、移除被取代的前端檔與搬走的 `app/services/form_import.py`、重新簽發授權、重建映像、重新建立 guard 與 backend；資料卷與 `~/slice4/private/` 保留）。入口宣告檔沒有變（沒有新路由，雜湊相同）。更新後檢查點四腳本 92/92（各節 12、15、17、8、20、5、5、10），連續兩次（第二次是修正上傳頁說明文字的空白與名稱取法後重新部署）。堆疊資料庫中 P2 共 32 筆紀錄，沒有一筆沒有明細。

未驗證：**沒有在瀏覽器操作**（紀錄清單欄名、上傳頁的提示與說明都只有型別檢查與建置）。檢查點四新增的五行沒有做變異檢查（沒有在舊堆疊上確認它們會失敗）。持有多個資料範圍的帳號仍無法在這一頁選擇範圍（既有限制，後端接受 `scope_code`，畫面沒有欄位）。

沒有改、請知悉：

- 已發布的表單勾選「允許重複匯入」會被拒絕，核取框仍在。
- CSV 無法解析、表單不存在等其餘訊息仍是英文（`Cannot read CSV`、`Form ... not found`）；舊路由的 409 訊息仍含路由名稱。
- 編輯視窗的欄位標題用的是儲存當時的顯示名稱；畫面建立的表單改過欄位名稱後，視窗標題會是舊名稱（既有行為，這次紀錄清單與上傳頁沒有沿用這個取法）。
- 左側清單對內附表單仍有刪除按鈕。
- 契約文件沒有改。第 11 節第 1 題的分組規則現在有兩個入口（工作式匯入與「上傳資料」頁），由同一個函式執行；是否在契約補一句由協調者決定。

VM 現況（收工時）：compose 專案 `slice4` 四個容器執行中，對外 `http://192.168.200.63:18080`，資料卷、帳號與密碼不變；`s4-baseline-*` 沒有動。資料庫測試用的 `dbtests-` 容器、網路與工作資料夾已清掉。被這次取代的映像（前一版的三個與它們的中間層、這次第一次建置的兩個）已移除；先前就在的三個沒有標籤的映像（2026-11-17 21:58）沒有動。`df -h /` 可用 5.4G。

### 2026-11-18 協調者的交接：user 的決定與留給 account2 的清單

本節由協調者 composer-refactor-81 在 account2 暫停期間寫下。接手的工作到此為止，之後由 account2 接續。

user 於 2026-11-18 的決定（「四項都照建議」，建議內容由協調者提出）：

- 上傳頁的欄位提示改為顯示檔案欄名（對畫面建立的表單也是），保留。
- 分組規則有兩個入口，已記入契約第 12 節（已併入本分支）。
- 已存在的唯一鍵不能以再次上傳補上明細，維持整份拒絕。
- 下列表單畫面的小問題不由協調者逐項接手，留給 account2 一次處理：
  1. 已發布表單的「允許重複匯入」核取框還在，勾選後會被拒絕。
  2. `Cannot read CSV`、`Form ... not found` 等訊息仍是英文；舊路由的 409 訊息仍含路由名稱。
  3. 持有多個資料範圍的帳號無法在上傳頁選擇範圍。
  4. 編輯視窗的欄位標題用儲存當時的顯示名稱，畫面建立的表單改過欄位名稱後會是舊名稱。
  5. 左側清單對內附表單仍有刪除按鈕；刪除表單會留下實體表。
  6. 修改紀錄時送來的值與原值相同，仍會寫一筆空的修正紀錄；讀取修改前的值與實際修改之間沒有鎖。

user 先前已決定、尚未動工的事項：

- 安裝操作手冊要明寫目前只支援全新安裝：只換映像不會更新入口宣告檔，也不會補上新的資料表與欄位，新版本增減路由時系統會整個停止服務。
- 另開兩個工作項並先做設計，不在切片內：重啟策略（主機重開機後只有授權守護會自己啟動）、升級功能。
- 切片暫不併入 main。併入前要先併入最新的 main。

請 account2 先審閱協調者接手期間的提交（c1b9fe7 之後），把意見與發現的問題回報給協調者，再處理上面的清單。

### 2026-11-18 account2 審閱協調者接手期間的提交（c1b9fe7..12b72b2）

c1b9fe7 到 bd47a51 先前已審過三次，意見由 user 轉給協調者。本節只逐行看 bd47a51 之後的 7 個提交
（b3bd31b、7830bfc、59cc5d4、3bc8370、92f3d29、b6b7a56、12b72b2），並列出前三次審閱中仍未處理的項目。

重跑：`kits/platform-core-kit/tests` 在本機 105 項通過（含搬過來的 `test_form_rows.py`）；`test_bundled_forms.py`、
`test_constants.py` 需要 sqlalchemy 與 fastapi，本機虛擬環境沒有，**未跑**。VM 上的資料庫測試與端對端未重跑。

同意的部分：

- 檔案列轉紀錄的規則搬到 `app.form_data.rows`，兩條匯入路徑共用一份；`ImportRefused` 留在匯入 Kit，相依方向正確。
- 帶明細的表單從上傳頁寫入時，每筆紀錄在 `begin_nested` 保存點內，某筆撞鍵不會中斷後面的紀錄，最後整份回復，符合全有或全無。
- `ScreenUploadTests` 用工作式匯入的結果當對照，能抓到兩條路徑分歧；不寫入任何舊表也有檢查。
- CSV 一律以文字讀入（`dtype=str`），批號前導 0 不會遺失。

發現的問題（依影響排序）：

1. `ScreenUploadTests.test_the_scope_is_the_callers_and_must_be_clear` 對四種情況都只要求 403 或 422 之一。
   「別的單位的範圍」與「不存在的範圍」若回不同代碼，就等於告訴呼叫者該範圍存在，違反「範圍外與不存在一樣」的原則，
   但這個測試抓不到。建議每種情況釘死一個代碼，並斷言前兩者的代碼與訊息相同。
2. 上傳結果的 `imported` 在帶明細的表單是列數，在其他表單是紀錄數，同一個欄位兩種意思；畫面以「匯入列數」補救。
   API 的其他呼叫者看不出差別。建議回應另加紀錄數，或在 API 說明寫明。影響小。
3. 共同資料入口的衝突訊息是「鍵已存在，無法寫入」，上傳頁改寫成「…無法匯入」並靠字串比對判斷是否全是撞鍵（`duplicates_only`）。
   之後入口改字，判斷就會失準。建議以例外型別判斷，不比對字串。影響小。
4. 表單 Kit 的畫面仍用 emoji（鑰匙、勾、叉）當標記，DESIGN.md 規定不用 emoji。這是基線版原有，這次只是搬動；
   列出來供決定是否在第 2 項的畫面修正中一併處理。

前三次審閱仍未處理的項目：

- P2 定義檔（`station-data-link-kit/.../form_definitions/p2.json`）的欄名是自造的英文，`appearance`、`slitting_result`
  等三欄定為整數；真實檔案這三欄是 `OK`/`NG` 文字，會整份被拒。影響之後的量測。
- `EDGE_NETWORK_PREFIX` 只檢查 `is_private`，127、169.254、0 開頭的網段也會通過。程式在 `services/installer/engine`，
  依協調者交代本分支不動，交給升級分支或另開項目。
- `npm.cmd test` 在完整套件下的逾時不穩定。

重啟策略已由協調者在 `feature/restart-policy`（D212）完成，不再列入。

### 2026-11-18 account2 處理交接清單：審閱回覆、六項畫面問題、手冊（af67448..71f209e）

協調者以跨工作階段訊息回覆審閱並派工，每完成一個提交即回報；以下為同樣內容。全部未推送。

| 提交 | 內容 |
|---|---|
| af67448 | 上傳頁範圍測試逐一釘死代碼與內容；「別的單位的範圍」與「不存在的範圍」回應完全相同（現行程式已相同，未洩漏，只改測試） |
| 16aa62e | 撞鍵與否改由共同資料入口的 `Conflict` 計數判斷，不比對文字；顯示文字集中為 `KEY_TAKEN` |
| e700462 | 表單 Kit 畫面 12 處 emoji 換成文字（DESIGN.md）；其他 Kit 畫面沒有 emoji |
| afc3029 | 第 2 項：表單畫面看得到的英文訊息改為業務用語；四個舊路由的 409 不再含路由名稱 |
| cee073f | 第 1、3、4 項與讀檔失敗紀錄：已發布表單不顯示「允許重複匯入」；新路由 `GET /api/forms/{code}/upload-scopes`（`forms.upload-scopes.list`，入口 `forms.import`），持有多個範圍時上傳頁要先選範圍；編輯視窗欄名與紀錄表一致；CSV 讀不出時以 warning 記下例外類別與訊息 |
| a583879 | 第 5 項（做法 B）：已發布（`form_tables` 有登記）與內附（`has_items`）的表單刪除回 409，資料表與紀錄不動；清單只對草稿顯示「刪除」 |
| cef1d00 | 第 6 項（(a)(b)）：共同資料入口 `get_record(for_update=True)` 鎖住紀錄到交易結束，修改路由用它；值未變時回滾、不寫修正紀錄，回應多 `unchanged` |
| 71f209e | 手冊第 7 節「沒有升級遷移」補三個後果。協調者在提交後撤回這項派工（`feature/upgrade` 會整段改寫），合併時由協調者處理 |

設計上的選擇：

- 範圍路由不用 `/api/form-records/scopes`：入口中介層要求所有符合的入口都允許，該路徑會被 `forms.read` 的
  `/api/form-records/{station_id}` 樣式同時套到。
- 上傳頁的範圍選單顯示範圍代碼：共同資料入口只給代碼，沒有名稱。
- 原本沒有 logger 的 `routes_generic_forms.py` 新增 `logging.getLogger(__name__)`。

測試（VM，PostgreSQL 16.6、Python 3.12.8，從空資料庫開始；資料庫容器改名 `a2-dbtests-pg` 加網路別名，避免與其他工作階段同名）：

- 資料庫測試最後一次 109 項全過。a583879 那次有一項連線逾時，單獨重跑通過，與改動無關。
- 變異檢查：
  - 改掉 `KEY_TAKEN` 文字，仍回 409，只有比對文字的斷言失敗。
  - 拿掉 `for_update=True`，並行修改的測試失敗，修改前的值為 `[(1, 3), (1, 2)]`。
- 系統包測試 77 項全過。
- 組裝後前端的 tsc 共 8 個錯誤，都在其他檔案；FormsPage、EditRecordModal 沒有錯誤。
- platform-core-kit 測試在本機 105 項通過；`test_bundled_forms.py`、`test_constants.py` 需要 sqlalchemy、fastapi，本機沒有，未跑。

未驗證：

- 畫面都沒有以瀏覽器操作；第 4 項（編輯視窗欄名）沒有自動化測試。
- 「改之前的程式改掉文字會變成 422」是依程式邏輯推得，沒有實際跑。

npm 完整測試逾時紀錄（只記檔名與次數，來自先前兩次完整執行）：第一次 aov、localData、shell；第二次 shell；更早 ExampleLibrary 一次。

交給 user 決定的事（由協調者列出）：上傳結果的 `imported` 在帶明細的表單是列數、其他表單是紀錄數。

### 2026-11-18 上傳結果新增 imported_records 與 imported_items（協調者派工 A，user 同意照建議；不是新決議）

- `POST /api/forms/{code}/upload` 的 `UploadResult` 保留 `imported`，語意不變：帶明細的已發布表單是列數，其他表單是紀錄數。
- 新增 `imported_records`（寫入的紀錄數）與 `imported_items`（寫入的明細列數）：
  - 沒有明細的表單：`imported_records` 等於 `imported`，`imported_items` 為 0。
  - 帶明細的表單：`imported_records` 是合成後的紀錄數，`imported_items` 是列數。
- 三個回傳點都已改：空檔案、舊式表單、已發布表單。`CommitResult`、匯入工作與活動紀錄都沒動。
- 畫面改讀新欄位：帶明細時顯示「匯入：N 筆紀錄、M 列明細」，其他顯示「匯入：N 筆紀錄」，以純文字呈現。使用者手冊與開發者手冊各同步一句，這部分不在派工範圍內，回報時已說明。
- 測試：
  - 帶明細：4 列合成 3 筆紀錄，斷言 `imported` 4、`imported_records` 3、`imported_items` 4。
  - 沒有明細：兩次上傳分別斷言 (2, 0) 與 (1, 0)。
  - VM 資料庫測試 109 項通過；FormsPage 型別檢查沒有錯誤。
- 變異檢查：把 `imported_records` 改回列數，測試失敗（回 4，應為 3）。
- 未驗證：沒有用瀏覽器操作過。

### 2026-11-18 併入 feature/upgrade（D212、D213）與併入後重跑（協調者派工 B）

- A 的提交原本是 6ee4ced。依 user 的長期規則（提交不加 Claude 署名，規則記在 account1 的記憶，由協調者轉達），以 `--amend` 拿掉署名，新編號為 8897686。
- 合併提交 0e93f87：`git merge --no-ff feature/upgrade`，feature/upgrade 的最後提交是 679f100。
  - 唯一的衝突在 `docs/installation-operations-manual.md` 第 7 節「沒有升級遷移」，以 feature/upgrade 為準，合併後與 feature/upgrade 完全相同。本分支 71f209e 改的那一段因此不再存在。
  - 合併提交沒有署名；`git log e69e2f7..HEAD --format=%B | grep -ci co-authored` 為 0。
- 尚未處理：12b72b2..e69e2f7 的 10 個提交帶有署名，要不要改寫等 user 決定。8a 的 feature/form-tiered-edit 從 e69e2f7 分出，所以目前不 rebase、不 amend。
- 併入後重跑：

| 項目 | 結果 |
|---|---|
| 資料庫測試全套（VM，PostgreSQL 16.6，空資料庫） | 123 通過，0 失敗（含 test_schema_versions） |
| 系統包測試逐檔（11 檔） | 80 通過，0 失敗 |
| 安裝引擎測試（VM，Linux 容器，uid 10001，無網路） | 150 項，OK，19 略過 |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | exit 0；vitest 1095 通過、1 略過，其餘 node 測試全過 |
| 各 Kit 測試（以合併後組裝的後端為模組路徑，本機 integ-venv2） | 12 個 Kit 全過：platform-core 131（含 test_schema_revisions）、entry-permission 74、station-data-link 53、upload-validation 47、import-pipeline 32、factory-core 31、analytics 29、mod-subscription 27、audit-edit 24、query-traceability 24、logs-ops 15、generic-forms 5；analytical-four 缺 sentence_transformers，收集失敗，未跑 |
| slice4 檢查（現有系統，未重裝） | 92/92 通過（run 658F） |

- 資料表結構版本：本分支沒有新增或修改資料表。test_schema_revisions 與資料庫測試「逐版執行後與模型相同」都通過。
- 未驗證：
  - slice4 跑的是先前部署的版本，不含本分支與 feature/upgrade 合併後的程式。
  - 表單畫面沒有用瀏覽器操作過。
  - analytical-four-kit 的測試沒有跑。

### 2026-11-20 提交編號對照（拿掉 Claude 署名後的新編號）

- 原因：user 於 2026-11-20 決定改寫帶 `Co-Authored-By` 署名的提交。改寫只拿掉訊息中的署名行，程式內容、作者與時間都不變。由協調者執行。
- 改寫後的驗證（account2）：
  - HEAD c899f33 的 tree 與原本的 fd8fc41 相同。
  - `12b72b2..HEAD` 的 co-authored 數量是 0。
- 舊提交保留在 `refs/backup/pre-attribution-rewrite/` 下，不要刪除。
- 合併提交的第二個父提交 679f100（feature/upgrade）沒有變動。
- feature/form-tiered-edit 已同步移到 01981fd。
- 本 thread 前文引用的是舊編號，沒有逐一改，請以下表對照。

| 舊 | 新 | 內容 |
|---|---|---|
| 7e18652 | 05cb98b | 審閱協調者接手期間的提交 |
| af67448 | 878c84b | 上傳頁範圍測試 |
| 16aa62e | 8bfc031 | 撞鍵改由 Conflict 判斷 |
| e700462 | 2710ead | 表單畫面 emoji 換成文字 |
| afc3029 | d008213 | 第 2 項：業務用語訊息 |
| cee073f | 9c9e7f6 | 第 1、3、4 項與讀檔失敗紀錄 |
| a583879 | ea03e79 | 第 5 項：已發布表單不能刪除 |
| cef1d00 | e6a8165 | 第 6 項：修改時鎖住紀錄 |
| 71f209e | aa803ac | 手冊第 7 節（合併時由 feature/upgrade 取代） |
| e69e2f7 | 01981fd | 交接清單完成紀錄 |
| 8897686 | 0ade5fe | A：imported_records、imported_items |
| 0e93f87 | cc7fca8 | 合併 feature/upgrade（父提交 0ade5fe、679f100） |
| fd8fc41 | c899f33 | 併入後重跑紀錄 |

### 2026-11-20 analytical-four-kit 測試（協調者派工；user 核准只在測試環境安裝 sentence_transformers）

以 1dea370 為準，在本機（Windows 11，沒有用 VM）執行。repo 內的 requirements、lock 檔與設定都沒動，這次沒有程式變更。

環境：
- 建在 repo 外的暫存資料夾 `E:\Users\yucheng\.claude\jobs\b124311d\tmp\a4-venv`。沒有用專案的 `.venv`，也沒有用 Analytical-Four 專案的 `.venv`。
- 基底是 Python 3.13.15，因為本機沒有 3.12；釘選檔是照 Linux 上的 Python 3.12 寫的。
- 安裝照三份檔案的釘選版本：`services/preview/requirements.txt`、Kit 的 `requirements.txt` 與 `requirements-test.txt`。torch 用 CPU 版（2.14.1+cpu）。
- 實際版本：fastapi 0.136.3、sentence-transformers 5.6.0、numpy 2.1.3、pandas 2.2.3。
- 與釘選的唯一偏差：asyncpg 0.29.0 沒有 Windows／Python 3.13 的預先編譯版本，現場編譯需要 Visual C++ 編譯工具，所以第一次安裝失敗。改在暫存資料夾裡的 preview requirements 副本把它換成 0.30.0，與先前 integ-venv2 用的版本相同。這些測試不連資料庫。

指令與結果：

| 次 | 指令 | 結果 |
|---|---|---|
| 1 | `a4-venv\Scripts\python -B -m pytest -p no:cacheprovider -q -rs kits/analytical-four-kit/tests` | 179 通過、1 略過、0 失敗 |
| 2 | 同上，加上 `A4_BACKEND=<sys-a4>\backend`（以 `services/package/assemble-system.mjs` 從 1dea370 組裝，recipe 包含全部 Kit，沒有用預覽樹） | 185 通過、0 略過、0 失敗 |

- 第 1 次略過的原因：`test_imported_records_routes.py`（6 項）需要合併後的後端（`app.api.deps` 與其他 Kit 的紀錄模型）。第 2 次以組裝後的後端執行，這 6 項都通過。
- 資料只用測試內建的合成資料（`seed_demo`）。`services/frontend/base` 沒有留下 node_modules，工作樹乾淨。

未驗證：
- 測試沒有載入 SentenceTransformer，e5 模型的嵌入與 RAG 路徑沒有被執行。本機的模型快取是先前就有的，這次沒有下載。
- 沒有在 Linux／Python 3.12、也沒有在建好的後端映像裡執行，與發布閘門的環境不同。
- asyncpg 用的是 0.30.0，不是釘選的 0.29.0。

### 2026-11-20 slice_e2e.py 第 6 節兩項預期跟上 d008213 的訊息（協調者派工）

- 來源：8a 用 1dea370 在 VM 全新部署（專案 t8a、埠 18087）跑同一套檢查，結果 90/92。失敗的兩項都在第 6 節：
  - 路由確實回 409，資料也沒有寫入。
  - 但腳本仍要求訊息含有 `/api/form-links`（原第 384 行）與 `/api/v2/import`（原第 393 行）。
  - 原因是 d008213（原 afc3029）把這兩則訊息改成業務用語，腳本沒有跟著改。
  - slice4 是舊部署，所以先前的 92/92 沒有測到這件事。
- 修正：預期改成檢查訊息想表達的事，不只檢查 409。

| 位置 | 路由現在回的文字 | 預期 |
|---|---|---|
| 舊關聯路由 | 已發布的表單之間的關聯不在這裡設定，請洽管理者 | 409，含「已發布」與「請洽管理者」，不含 `/api` |
| 舊 P1/P2/P3 匯入 | 此表單已發布，資料請在表單的「上傳資料」頁上傳，或交給匯入工作處理 | 409，含「已發布」、「「上傳資料」頁」與「匯入工作」，不含 `/api` |

- 本機驗證：從腳本原文讀出這兩條判斷式，對 11 種訊息求值，11 種都符合預期。
  - 會通過：路由現在回的兩則訊息。
  - 會失敗：舊的含路由訊息、不再指出去處或原因的訊息、訊息裡另外夾了路由、狀態碼不是 409。
- 狀態：**已修改但未實測**。沒有在 VM 上部署或重跑；協調者會請 8a 在拆掉 t8a 之前，用它的腳本副本套上同樣的修改重跑一次。檢查總數仍是 92 項。
- 實測（2026-11-20，協調者轉達）：8a 在全新部署 t8a（1dea370 加上 2d26436 的兩處修改）上，用它的腳本副本跑出 92/92（run 9009），第 6 節 5 項全過，驗收通過。
  - 那份副本與 2d26436 的腳本相比，只多了 4 處把 slice4 換成 t8a 的地方。
  - 這次實測不是 account2 執行的；account2 這邊沒有上 VM。

### 2026-11-22 再次併入 feature/upgrade（2b712c3：升級實機檢查、D215）

- 依協調者派工併入；user 於 2026-11-21 同意這兩項內容。
- 合併提交 afb6afe，父提交 0e1aa95 與 2b712c3。帶進兩個提交：
  - 9b54f6f：升級的六項實機檢查。
  - 2b712c3：D215，還原時先還原到另一個資料庫、`upgrade-resolve`、手冊 5.2 節、契約 5.1 節。
- 沒有衝突。
  - 合併後相對 0e1aa95 的差異與 `679f100..2b712c3` 完全相同。
  - kits、apps、libs、dbtests 都沒有變動。
  - `12b72b2..HEAD` 的 co-authored 數量是 0。
- 決議編號：D215 已由這次併入的提交使用，下一個空號是 D216。D214 在 feature/form-tiered-edit，尚未併入。
- 測試：

| 項目 | 結果 |
|---|---|
| 安裝引擎測試（VM，Linux 容器，uid 10001，無網路） | 159 項，OK，19 略過 |
| 系統包測試逐檔（11 檔） | 80 通過 |
| `services/package/e2e/upgrade` 的 Python 腳本 | 語法檢查通過 |
| `services/package/e2e/upgrade` 的 shell 腳本 | `bash -n` 通過 |

- 沒有重跑：
  - 資料庫測試、npm 測試、各 Kit 測試：這次沒有後端或前端程式變更。
  - 升級的六項實機檢查本身：檢查與紀錄由協調者在 VM 上完成。

### 2026-11-22 併入 fix/form-upload-batch（5cccec9，D216）、測試與經 nginx 的上傳量測

- 依協調者派工併入；user 於 2026-11-22 同意這個修法。
- 合併提交 f0769e2，父提交 e56aa8a 與 5cccec9，沒有衝突。
  - `git diff e56aa8a HEAD` 與 `git diff e56aa8a 5cccec9` 完全相同。
  - `12b72b2..HEAD` 的 co-authored 數量是 0。
- 併入前讀過程式差異，與本分支先前的改動沒有衝突：
  - 撞鍵仍以 `Conflict` 型別判斷。
  - `KEY_TAKEN` 與 `imported_records` 都還在。
  - 資料範圍不能用時，仍是每一列各回一筆錯誤。

| 測試 | 結果 |
|---|---|
| 資料庫測試全套（VM，PostgreSQL 16.6，空資料庫） | 132 通過，0 失敗 |
| 各 Kit 測試（以合併後組裝的後端為模組路徑，本機 integ-venv2） | 12 個 Kit 全過：platform-core 138、entry-permission 74、station-data-link 53、upload-validation 47、import-pipeline 32、generic-forms 5、audit-edit 24、analytics 29、factory-core 31、logs-ops 15、mod-subscription 27、query-traceability 24。analytical-four 這次沒跑 |
| 系統包測試逐檔 | 80 通過 |
| 垂直切片檢查（VM 全新部署 a2slice，埠 18088，網段 10.255.78，合併後的程式） | 92/92 通過（run F7A3） |

- 全新部署的方式：把 `services/package/e2e/vertical-slice` 複製到 repo 外，把 slice4 換成 a2slice，repo 路徑改成絕對路徑，`make_input.py` 加上 `EDGE_NETWORK_PREFIX`。repo 內的腳本沒動。
- 量測：經 nginx（127.0.0.1:18088），上傳頁 `POST /api/forms/{code}/upload`，畫面建立並發布的三欄表單，合成批號，帳號持有一個範圍。

| 量測 | 第 1 次 | 第 2 次 | 第 3 次 | 對照 | 兩次上傳之間先 ANALYZE |
|---|---|---|---|---|---|
| 空表 2 萬筆 | 0.88 s | 1.05 s | 0.96 s | 1.11 s | 0.83 s |
| 已有 2 萬筆時再 1 萬筆 | 4.05 s | 3.91 s | 4.13 s | 3.97 s | 0.50 s |

- 發現：第二次上傳穩定慢了約 8 倍；在兩次上傳之間對該表執行 ANALYZE 之後降到 0.50 秒，與 8a 在本機量到的 0.5 秒一致。
  - 推論：大量寫入後，統計資料還沒更新，查鍵（每 1000 筆一次的 IN 查詢）選了較差的計畫。
  - 這只會發生在大量寫入之後、自動更新統計之前。
  - 沒有用 EXPLAIN 確認計畫，也沒有改程式。要不要處理交給協調者與 user。
- 收尾：
  - a2slice 已整套移除（down -v、刪除本地映像、刪除 `~/a2slice`），slice4 四個容器仍健康。
  - VM 可用空間從部署前的 3842M 變成 2911M。我建的映像、容器、資料卷、網路都已不在，建置快取是 0，差距的來源沒有查明。依先前交代沒有做 prune。
- 未驗證：
  - analytical-four-kit 這次沒有重跑（它不使用上傳路徑）。
  - npm 測試沒有跑，因為沒有前端變更。
  - 上傳頁沒有用瀏覽器操作。

### 2026-11-22 現有系統的極限（只量、不改程式；協調者依 user 指示派工）

環境：
- VM 上的全新部署 a2slice（程式同 e4e9930，埠 18088），量完後留著。
- 所有請求都經代理（nginx，`client_max_body_size 10m`，`proxy_read_timeout` 用預設的 60 秒）。
- 只用合成資料，以持有 line-a 的帳號上傳。
- 量測腳本在 repo 外（`limits.py`、`limits_20k.py`、`measure_upload.py`），沒有進 repo。
- 「次」是量測次數。

**1. 上傳頁寫入空表**（已發布的三欄表單，每次用一張新表單）

| 列數 | 檔案大小 | 秒數 |
|---|---|---|
| 20 000 | 0.55 MB | 0.96、0.88（2 次） |
| 50 000 | 1.38 MB | 2.43、2.14（2 次） |
| 100 000 | 2.76 MB | 4.23、4.52（2 次） |
| 200 000 | 5.51 MB | 8.79、8.43（2 次） |
| 350 000 | 9.65 MB | 15.49（1 次） |

- 30 秒與 60 秒的門檻：在 10MB 上限內量不到。這種欄寬每列約 28 bytes，10MB 約 37 萬列，最大的一次才 15.5 秒。
- 超過 60 秒時用戶端看到什麼、伺服器有沒有寫入：未量到，因為在上限內無法穩定讓上傳頁超過 60 秒。
- 依前端程式，代理回的 504 不是 JSON，畫面應顯示「上傳失敗（504）」。這是讀程式推得的，沒有在瀏覽器確認。

**3. 檔案大小上限**
- 上傳頁 380 000 列（10.47 MB）與 600 000 列（16.54 MB）都在 0.01 秒內被代理回 413，各 1 次。
  - 回應是 nginx 的英文 HTML「413 Request Entity Too Large」，沒有寫入任何一列。
  - 依前端程式，畫面應顯示「上傳失敗（413）」，沒有在瀏覽器確認。
- 匯入工作送 11.44 MB 的 P2 檔，同樣被代理回 413（1 次）。
- 後端的上限：
  - 上傳頁本身沒有檔案大小上限（整份讀進記憶體）。
  - 匯入工作每檔上限是 `max_upload_size_mb`，預設 10（範圍 1 到 100），但超過時會先被代理擋下。

**5. P2（帶明細）經上傳頁，20 000 筆紀錄、每筆 2 列明細（1.91 MB）**
- P2 兩張表從未被自動統計時：46.03、8.50、12.71、19.87 秒（4 次）。
  - 當時兩張表已有 4 萬筆紀錄、8 萬列明細，`autoanalyze_count` 是 0。
  - 自動統計是開的（`autovacuum` on，naptime 1 分鐘），其他 13 張表已處理過，只是還沒輪到這兩張。
  - 46 秒已接近代理的 60 秒。
- 手動 ANALYZE 這兩張表之後：4.62、4.23 秒（2 次）。

**4. 匯入工作（import_v2，逐列寫入），P2，每筆 1 列明細**

| 情況 | 上傳與檢查 | 提交到完成 |
|---|---|---|
| 2 000 筆，P2 已有 120 007 筆（2 次） | 0.6 s、0.6 s | 6.8 s、6.3 s |
| 20 000 筆，P2 已有 124 007 筆（1 次） | 3.6 s | 53.2 s |
| 2 000 筆，P2 已有 144 007 筆（1 次） | 0.6 s | 4.7 s |
| 2 000 筆，P2 已有 146 007 筆（1 次） | 0.6 s | 9.5 s |

- 量不了「空表」與「已有 2 萬筆」的情況：
  - 匯入工作只接受 `TableRegistry` 登記的表單（P1、P2、P3），畫面建立的表單不能用。
  - 量測前 P2 已因第 5 項有 12 萬筆，P2 是共用的，所以沒有清空它。
- 在 12 萬到 14.6 萬筆之間，看不出隨表變大而變慢，但同條件下有 4.7 到 9.5 秒的差異。
- 匯入工作在背景執行，用戶端輪詢狀態，不受代理 60 秒的逾時影響。

**2. 表已有大量資料時再上傳 10 000 筆（三欄表單）**

先以 SQL 灌到 200 000 筆，期間關閉該表的自動統計：

| 狀態 | 秒數 |
|---|---|
| 統計未更新 | 0.71、0.75（2 次） |
| ANALYZE 之後 | 0.65、0.44（2 次） |

查鍵（每批 1000 個鍵）的 EXPLAIN：
- ANALYZE 前：Bitmap Heap Scan，只以 tenant_id 走索引，鍵放在 Filter，每批 29.6 ms。
- ANALYZE 後：唯一索引 Index Only Scan，每批 0.88 ms。

以上傳頁寫入 20 000 筆，期間關閉該表的自動統計：
- 計畫：統計未更新時是 Bitmap Heap Scan（2.9 ms）；ANALYZE 後是 Seq Scan（3.7 ms）。
- 再上傳 10 000 筆：統計未更新 0.53 s，ANALYZE 後 0.56 s（各 1 次）。

照原方式重量（自動統計開啟）：20 000 筆後再 10 000 筆是 0.51、0.55 秒（2 次）。

- 結論：先前在已拆除的上一套部署上，5 次量到的「再 10 000 筆約 4 秒」（含 1 次對照）這次沒有重現。
  - 查鍵的計畫在 ANALYZE 前後確實不同，但量到的計畫時間解釋不了 4 秒。
  - 先前「查鍵選了較差的計畫」的推論：**未確認**。
  - 第 5 項（P2 複合鍵）在統計未更新時明顯較慢，這次有量到；但沒有用 EXPLAIN 看 P2 的計畫，原因同樣**未確認**。

其他：
- 量測期間暫時關閉了兩張量測表的自動統計，結束時已恢復。
- 手動 ANALYZE 過 P2 的兩張表（測試環境上的診斷）。
- 量測表單（LM、PF 開頭）與 P2 的合成資料都留在 a2slice。

未驗證（極限量測）：
- 超過 60 秒時的行為：在 10MB 上限內無法穩定讓上傳頁超過 60 秒，所以沒量到。
- 413 與 504 時畫面顯示的文字：只讀了前端程式，沒有在瀏覽器確認。
- 「大量上傳之間隔幾分鐘」是否足夠：沒有實測。實測只確認過對該表執行 ANALYZE 之後會恢復。
- 匯入工作在空表與「已有 2 萬筆」時的時間：沒量到，原因見上。

寫進文件的部分（依協調者修改後的版本）：
- `docs/installation-operations-manual.md` 第 7 節新增「上傳的容量與時間」，共四條，每條寫限制與現場做法，數字取整，開頭寫明量測條件。
- 手冊不寫未確認的原因，也不放 TODO。
- 待辦與上面的未驗證兩項寫在 `TODO.md` 檔尾，每項對應手冊的一條。

### 2026-11-22 analytical-four-kit 補上對 query-traceability-kit 的相依（協調者派工；D217 試合併的 Kit 檢查發現）

- 問題：協調者把 4e38810 與 feature/kit-metadata-schema（91f1858，D217）試合併後執行 `services/package/kit-check.mjs`，結束碼 1。
  - 原因：analytical-four-kit 的 `routes_analytics_records.py` 匯入 `app.api.routes_traceability`（第 852 行、第 1176 行），但 query-traceability-kit 不在它宣告的相依裡。
- 選擇加相依，不改成有防護的匯入。理由：
  - 第 1176 行是客訴分析（`/complaint-analysis`），它先對每個產品編號呼叫 `trace_by_product_id`，找出 P3、P2、P1，再做分析，追溯是第一步。
  - 少了追溯，每個產品都會成為 `trace_error`，客訴分析無法運作。改成有防護的匯入只會讓系統組得出來，功能卻失效。
  - 第 852 行是資料庫查不到追溯批號時的補查。
- 循環檢查：query-traceability-kit 的相依閉包是 platform-core-kit、station-data-link-kit、tenant-auth-kit（已由 entry-permission-kit 取代），不含 analytical-four-kit，所以不會形成循環。
- 修改：45bb2af，`config/kits/overlay.json` 的 `extraDependencies` 加上 `"analytical-four-kit": ["query-traceability-kit"]`。這是 kit-authoring.md 第 3 節第 5 點（D163）的做法；Composer 目錄與預覽組裝都在執行時讀它，沒有需要重新產生的檔案。D217 沒有併入本分支。
- 驗證：

| 項目 | 結果 |
|---|---|
| 試合併 45bb2af 與 91f1858（`git merge-tree --write-tree`、`git archive` 到暫存資料夾、node_modules 用目錄連結），執行 kit-check | 結束碼 0，13 個 Kit 通過 |
| 同樣方式試合併修正前的 4e38810 與 91f1858 | 結束碼 1，重現原錯誤 |
| 試合併的衝突 | 只有 `docs/decision-log.md`（兩邊各加決議列），不影響 kit-check |
| analytical-four-kit 測試（a4-venv，Python 3.13） | 只用 Kit 本身：179 通過、1 略過；以 45bb2af 組裝的後端：185 通過 |
| Composer 目錄測試 `catalog.test.ts` | 5 通過 |
| 系統包測試逐檔 | 80 通過 |
| `npm.cmd test` | 跑 2 次都是 exit 1：第 1 次 2 項失敗（localData、shell），第 2 次 5 項失敗（aov、localData、shell） |

- `npm.cmd test` 的失敗全部是「Test timed out in 5000ms」，沒有斷言錯誤。這三個檔單獨執行都通過（localData 與 shell 10 項、aov 4 項）。這次只改了 overlay.json 的一行，這是先前記錄過的畫面測試逾時不穩定，不是本修正造成的。

### 2026-11-23 併入 feature/form-tiered-edit（D214、D218）與併入後重跑

- 依協調者派工併入；user 於 2026-11-23 同意。
- 合併提交：
  - a53dca2：父提交 807a79a、8c8cf30。
  - 8fa84d5：父提交 a53dca2、9a97344，帶進 8a 之後兩個只改文件的提交 98fcca0、9a97344。
- 兩次都沒有衝突：共同祖先就是本分支的 HEAD，因為 8a 先前已併入本分支。合併後的 tree 分別與 8c8cf30、9a97344 相同。
- `12b72b2..HEAD` 的 co-authored 數量是 0。
- 決議紀錄目前的順序是 D215、D216、D214、D218，這是 8a 分支原本的順序，合併沒有改動。要不要依編號重排，交給協調者決定。
- 測試（在 a53dca2 上跑；8fa84d5 只多了文件）：

| 項目 | 結果 |
|---|---|
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | exit 1：vitest 1094 通過、1 略過、1 失敗。失敗的是 shell.test.tsx 的「Test timed out in 5000ms」，單獨執行 7 項通過 |
| vitest 之後被 `&&` 跳過的六組，逐一補跑 | preview 14、libs/case-store 38、services/case-store 10、thesis-s4 16、dual-account 11、generic-forms-kit 的 node 測試 22，全部通過 |
| 各 Kit 的 Python 測試（以合併後組裝的後端為模組路徑） | 13 個 Kit 全過：platform-core 198、generic-forms 5、entry-permission 74、station-data-link 53、upload-validation 47、import-pipeline 32、factory-core 31、analytics 29、mod-subscription 27、audit-edit 24、query-traceability 24、logs-ops 15、analytical-four 185（a4-venv） |
| 系統包測試逐檔 | 80 通過 |
| services/dbtests（VM，PostgreSQL 16.6，空資料庫），第 1 次 | 158 通過、1 失敗：test_group_one 的 `test_a_file_with_a_taken_key_or_a_bad_value_is_refused_whole_and_names_the_rows`，原因是 asyncpg 連線逾時（TimeoutError），不是斷言錯誤 |
| services/dbtests，第 2 次（加 `-rs`） | 159 通過，0 失敗、0 略過。包含 D218 的兩項與 test_form_limits.py |
| 垂直切片檢查（VM 全新部署 a2slice，程式同 8fa84d5） | 92/92 通過（run F837），之後已整套移除 |

- 更正：第 1 次資料庫測試我一度算成「4 略過」，是計數方式把錯誤訊息的行也算了進去；實際沒有略過。
- 收尾：
  - a2slice 移除後，VM 上只剩停止狀態的 s4-baseline。
  - 可用空間從 6432M 變成 5507M，我建的東西都已不在，差距沒有清理。

### 2026-11-23 併入基礎外殼上傳頁的表單清單（D218 延伸），決議表依編號重排

- d6c4708：`git merge --no-ff e7e99ca`，父提交 92bda0d、e7e99ca，帶進 9a97344 之後的四個提交（1e429c0、87b2daa、24a57bc、e7e99ca）。
  - 沒有衝突。
  - 相對 92bda0d 的差異與 `9a97344..e7e99ca` 完全相同。
- 7e15399：依 user 2026-11-23 的決定重排決議表，只移動列，不改文字。
  - `docs/decision-log.md` 有兩張決議表：「已決議」（D01 至 D115）原本就依序；「2026-10-20：AoV 畫布新增規則」底下那張（D116 至 D218）亂序的有兩處。
  - 只在第二張表內做穩定排序。git 看到的變動只有兩列：第二個 D136 移到第一個 D136 之後（兩列原本的先後不變），D214 移到 D215 之前。
  - 驗證：排序前後整個檔案的行內容完全相同（排序後比對），表外的行沒有任何變動。D136 重號（2 列）與 D151 跳號都維持原樣。
- `12b72b2..HEAD` 的 co-authored 數量是 0。
- 測試：

| 項目 | 結果 |
|---|---|
| `npm.cmd run typecheck` | 通過 |
| `node --test services/package/tests/index.js` | 84 通過、0 失敗 |
| 系統包測試逐檔（12 檔，含新的 upload-page-forms） | 84 通過 |
| `npm.cmd test` | exit 1：vitest 1094 通過、1 略過、1 失敗。失敗的是 shell.test.tsx 逾時（Test timed out in 5000ms），單獨執行 7 項通過 |
| vitest 之後被 `&&` 跳過的六組，逐一補跑 | preview 14、libs/case-store 38、services/case-store 10、thesis-s4 16、dual-account 11、generic-forms node 22，全部通過 |

- 沒有跑：
  - 資料庫測試與 slice_e2e。這次沒有後端變更，只改了基礎外殼的上傳頁、語系檔與 `services/package/frontend.mjs`；兩者在 92bda0d（後端相同）分別是 159 通過與 92/92。slice_e2e 也不操作上傳頁畫面。
  - 瀏覽器操作。
- VM：這次沒有部署。唯讀查到 3 個無標籤映像（63b33d0c17e5、98e21cb3c582、7a74994168ff），各 509MB。
  - 建立時間 2026-11-23 16:44，內容是同一份後端程式，判斷是我上一節部署 a2slice 時留下的，也是那次之後可用空間少約 925M 的可能原因。
  - 我以映像 ID 刪除的指令被本工作階段的權限系統擋下，沒有執行，也沒有繞過。仍留在 VM 上，待 user 決定。

### 2026-12-04 S4 產出系統的轉接層與系統間比對（分支 feature/s4-candidate-adapter）

起因：user 2026-12-04 指示「先修 S4 比較器的判準，其餘依重要性依序補上」。比較器已修並併入 main（0e723b1）；這一節是下一項：寫產出系統那一側的轉接層，實跑 57 個情境，與來源基準比對。

#### 第一階段：調查的結論

- **轉接層的介面**：`adapters/source.mjs` 提供 45 個與系統無關的操作，加上 `setup`、`provision`、`currentToken`、`hasAltAddress`。產出系統要提供同名、同回傳形狀的一組。
- **為什麼一直沒寫**：本檔進度表的「轉接層」停在未開始。先後被 Q1 至 Q8 的待決事項、WP-H、垂直切片（D209）與之後的升級、表單分級排在後面，沒有人回頭做。
- **用哪一套系統**：Q1 的決定是「在 GUI 實際操作後匯出」。符合的是 Composer 走查產出的交付包 `docs/verification/composer-walkthrough-source-system/output/my-system-delivery-13975db28179.zip`（D241 的「使用後」也取自它）：10 個 Kit，沒有 `station-admin-kit`。原樣組裝、併入、安裝，不改任何位元組。
- **怎麼啟動**：既有的 `services/package/e2e/pages/deploy.sh up <名稱>` 加 `PT_DELIVERY`（2026-11-29 驗證過的路徑），部署到測試機；它會把 `docs/thesis-case/form-analysis-install-settings.example.json` 的十個登入設定併入安裝輸入。
- **身分**：照「WP-H 設計」的表。User 對 operator、Manager 對 manager、金鑰加帳號對自訂角色 system_admin（全部入口）、只有金鑰對自訂角色 account_admin（只有使用者管理）。兩個自訂角色由轉接層的 `setup()` 以安裝時的管理員建立。
- **合成輸入**：與來源相同，由 `lib/synthetic.mjs` 當場產生，經同樣的匯入與 PDF 入口送出；結果檔的輸入清單（含 SHA-256）與基準相同，比較器才接受。
- **產出系統沒有對應入口的操作**（照來源的路徑送出，記實際的狀態碼）：管理者解鎖（L7）、原因代碼初始化、單筆紀錄的修改歷史、站點設定的讀與寫（M7、M8，`station-admin-kit` 只有前端）、`/api/v2/ut/*`（X2）、刪除使用者（對到停用，見下）。
- **請求形狀不同的操作**：登入與改密碼（路徑、欄位、Bearer 權杖）、使用者管理（`/api/users`、角色以識別碼表示）、原因代碼（`code`、`label`）、修改紀錄（`reason_id`、`changes`）、稽核事件（`/api/audit/events`、回 `items`、事件名稱不同）。WP-C（把 `audit-edit-kit` 改成來源的請求形狀）沒有做過。
- **安裝時送不進去的設定**：`PDF_SERVER_URL`、`PDF_SERVER_TIMEOUT_SECONDS`、`AUDIT_EVENTS_ENABLED`、`LEGACY_TABLE_CODES_CSV`、`PDF_WINDER_TABLE_CODES_CSV`、分析的輸入路徑。部署樣板沒有這些變數，安裝引擎的白名單也不收（本檔 2026-11-17 已記）。來源基準執行時這些都有設定。

轉接層的三個判斷（不是既有決定，請 user 確認）：

1. 刪除使用者：產出系統沒有刪除的入口。來源的「刪除」實際是停用，所以對到產出系統的停用（`PATCH is_active: false`）。另一種做法是照來源送 DELETE，會得到 405。
2. 新帳號的第一次改密碼：產出系統新建的帳號要先改一次密碼才能做其他事。`setup()` 與 `provision()` 建立的帳號由轉接層代改這一次；情境裡由 Manager 建立或重設的帳號不代改。
3. `whoami` 的 `isAdmin`：產出系統沒有「是否持有管理者金鑰」的欄位，以「是否為內建管理員角色」回答。

#### 第二階段：轉接層、執行與結果

檔案：

- `tools/thesis-s4/adapters/generated.mjs`：產出系統的轉接層，45 個操作與來源的轉接層同名。
- `tools/thesis-s4/run.mjs`：`--system generated`；秘密值改成依系統各自的環境變數（產出系統是 `S4_ADMIN_PASSWORD`、`S4_ADMIN_USER`）。
- `tools/thesis-s4/tests/generated-adapter.test.mjs`：10 個測試，對假的伺服器。已加進 `npm test`。
- `services/package/e2e/pages/deploy.sh`：新增 `PT_ACCOUNTS=none`，部署後不建立測試用的合成帳號，讓系統在比對前沒有人用過（原本的行為不變）。
- `docs/thesis-case/s4-generated-as-installed.json`、`s4-generated-with-settings.json`：兩次執行的結果（只有狀態碼與合成資料）。
- `docs/thesis-case/s4-report-as-installed.{json,md}`、`s4-report-with-settings.{json,md}`：比對報告。

沒有改 `kits/`、比較器、排除清單與來源基準。

環境：測試機（Ubuntu 22.04、Docker）；Composer 走查的交付包原樣組裝（10 個 Kit）、併入、安裝；PostgreSQL 16.6；登入設定用 `form-analysis-install-settings.example.json`。T4 的兩個位址：一次經 SSH 通道、一次從開發機直接連。T6：主階段結束後重啟後端容器，55 秒內補跑。合成輸入的清單與基準相同（比較器已核對）。

做了兩次，各從全新的資料庫開始：

| 執行 | 設定 | 原樣相同 | 事先定義的差異 | 未驗證 | 不同 | 執行錯誤 | 不同的欄位數 |
|---|---|---|---|---|---|---|---|
| 一、安裝後原樣 | 只有安裝引擎送得進去的設定 | 12 | 3 | 2 | 35 | 5 | 292 |
| 二、加上量測用設定 | 另以只供量測的 compose 覆寫檔，在初始化與執行時加上五個設定與假的轉檔服務 | 18 | 6 | 2 | 31 | 0 | 226 |

- 第二次加的五個設定：`PDF_SERVER_URL`（假的轉檔服務）、`PDF_SERVER_TIMEOUT_SECONDS=5`、`AUDIT_EVENTS_ENABLED=true`、`LEGACY_TABLE_CODES_CSV=P1,P2,P3`、`PDF_WINDER_TABLE_CODES_CSV=P2`。來源基準執行時有對應的設定；產出系統的安裝引擎目前送不進這些。第二次是手動介入，不能當作「不靠手改」的結果，只用來看設定補上之後還剩哪些差異。分析的輸入沒有補：來源基準用的分析設定檔在 repo 之外，本次沒有取用。
- 第二次沒有重建映像：清掉資料卷後以同一份映像重新初始化、建立管理員。
- 兩次的結論都是「有未說明的差異」。S4 行為等價不成立。

四筆 `anyCandidate` 的實際回應碼：`L7-管理者解鎖` 與 `PERM-04-解鎖管理者頁籤` 的 `validKey`、`invalidKey`，兩次執行、五種身分都是 401（內容是「Machine API key authentication is unavailable」）。基準是 200 與 401。

兩次都相同的 12 個情境：未登入被拒、PDF 上傳檢查、權限表的準備帳號、登入、查看目前身分、列出使用者，以及連續失敗的 T1 至 T5、T7、T8 與 T6 重啟前。T4（換位址另起計數）在產出系統經 nginx 也成立。

「不同」的原因分類（以第二次為準；括號內是情境）：

1. **安裝送不進設定，所以功能不存在**（只在第一次出現）：三道製程的表單種類沒有登錄，P1 與 P3 的匯入一律「Invalid table code」；轉檔服務未設定回 503；稽核事件不記錄。上傳、查詢、追溯的情境因此幾乎全部不同，三個 PDF 情境與兩個修改紀錄的情境成為執行錯誤（轉檔停在未開始；查不到要修改的紀錄）。補上設定後，P1 與 P3 的匯入、錯誤列、重複與取消、PDF 轉檔錯誤與逾時、批號建議都變成原樣相同。
2. **P2 的匯入行為不同**（合法檔案的驗證與匯入、PDF 轉檔成功、產品追溯、批號查詢、進階查詢、收卷機追溯、NG 明細、分析產出、權限表的查詢與追溯）：來源接受的 P2 合成檔，在產出系統每一列都有 `lot_no` 與 `winder_number` 的驗證錯誤，匯入失敗，後面依賴 P2 資料的查詢與追溯跟著不同。原因沒有追到程式行；推測與產出系統內附並已發布的 P2 表單（D209）有關，匯入走的是那張表單的規則。這是產出系統行為真的不同。
3. **查詢回 500**（進階查詢依規格、NG 明細三項、權限表的分析）：資料庫回報「could not identify an equality operator for type json」。來源基準當時把三張紀錄表的 `extras` 由 `json` 手動改成 `jsonb` 才能跑（`schema-adjust.sql`）；產出系統沒有這項調整。這是產出系統的缺陷。
4. **分析沒有輸入**（執行分析、萃取分析分數、權限表的分析）：回 500「Analytics inputs not found」。產出系統沒有設定分析的輸入路徑，安裝引擎也送不進去。
5. **修改紀錄與原因代碼的介面不同**（修改紀錄與原因代碼、權限表的修改紀錄、修改原因代碼、稽核事件、稽核事件查詢）：WP-C 沒有做。產出系統的操作員不能新增原因代碼（403）、沒有初始化與修改歷史的入口、修改的對象是通用紀錄而不是三道製程的紀錄（404）、新增原因代碼成功回 201（來源 200）、稽核事件只有內建管理員能查（403）。「稽核事件」情境的 `importCommit` 同理：量到的是查詢被拒 403，匯入有沒有寫稽核事件是讀程式得知，不是量到的。
6. **站點設定與外部讀取的入口不存在**（站點設定、權限表的讀取與修改站點設定、外部讀取端點）：`station-admin-kit` 只有前端；`/api/v2/ut/*` 沒有。登入後打不存在的入口，產出系統回 403，不是 404。另外常數入口的分條機 1 回 404：分條機與物料的清單沒有設定。
7. **系統日誌**（系統日誌、權限表的系統日誌）：`app` 這份日誌檔不存在，檢視、搜尋、下載回 404；自訂角色 system_admin 對日誌的六個入口全部 403。
8. **自訂角色拿到全部入口仍被第二層擋下**：system_admin 的入口授權是入口目錄的全部，但日誌、原因代碼這些路由另有「必須是 manager 或內建管理員」的檢查，回 403。「金鑰加帳號」對應到自訂角色的設計因此達不到來源的權限。
9. **使用者管理**（使用者管理、權限表的修改與刪除使用者）：Manager 不能把人升為 Manager（403，來源 200）；重設自己的密碼 403（來源 400）；非內建管理員看不到 Manager 與管理員帳號，清單內容不同；停用最後一位 Manager 回 403（來源 409）；帳號管理者不能停用一般使用者（403，來源 200）。
10. **已決定列為差異、不排除的**：改密碼成功回 200（來源 204，三個情境：自己改密碼、PERM-03、改密碼的其他拒絕）；T6 重啟後仍是 429（來源 401，計數存在資料庫）；改密碼不寫稽核事件（讀程式得知，不是量到的：查詢稽核事件被拒 403，量到的只有「查不到」）。

與審查代理的推算對照：推算是「完全照排除清單表現時原樣相同 38、事先定義的差異 17、未驗證 2」。實測第二次是 18、6、2，差距來自上面第 2 至 9 類。

測試與變異確認：

- `node --test tools/thesis-s4/tests/thesis-s4.test.mjs tools/thesis-s4/tests/generated-adapter.test.mjs`：36 個通過（原 26，新 10）。
- 變異確認：轉接層 18 處逐一改壞（把 200 改寫成 204、身分帶錯帳號、角色授權給錯、不代改第一次密碼、自訂角色回報成 user、欄位沿用來源的名稱、編造原因識別碼、被拒絕回報成沒有紀錄、刪除送成 DELETE、解鎖時帶權杖、查不到紀錄時送零識別碼、少一個操作等），每一處都有測試失敗。
- 沒有跑 `npm test` 全套與 typecheck（這次沒有改 TypeScript；`tools/` 不在 typecheck 範圍）。

測試機：結束後已拆除 `pt-s4c`（容器、資料卷、網路、映像、資料夾），並逐層刪掉這次建置留下的無標籤映像；建置快取 0。剩下的與開始前相同：`s4-baseline` 三個停止的容器、8 個有標籤的映像、兩個 12/3 的無標籤映像（不是這次的）。磁碟可用量與開始前相差 10M 以內。本機暫存的測試金鑰已刪。

沒有做與沒有驗證的：

- P2 匯入被拒的原因沒有追到程式行。
- 分析的四個情境沒有在有分析輸入的情況下比過。
- 兩次執行各只跑一次，沒有重複確認結果穩定。
- 轉接層對回應內容的欄位名稱沿用來源的寫法（Kit 出自同一份程式）；只有實際跑到 200 的操作驗證過欄位對得上，回 4xx 或 5xx 的操作（追溯、分析、修改紀錄）的內容欄位沒有機會驗證。
- 沒有瀏覽器操作（S2）；S5、S6 不在這次範圍。
- 第一次試跑（除錯用）之後才修正腳本並重新部署；正式的兩次都是從沒有人用過的系統開始。

需要 user 決定：

1. 產出系統送不進的設定（三道製程的表單種類、轉檔服務、稽核事件、分析輸入、物料與分條機清單）要不要讓安裝引擎與部署樣板支援。不支援的話，上傳、查詢、追溯、分析四條流程在產出系統都做不到。
2. 上面第 2、3 類（P2 匯入、查詢 500）要不要修。這兩項是產品行為，修了才量得到後面的查詢與追溯。
3. 第 5、6、8、9 類要補 Kit（WP-C、WP-E 當初列了但沒做）、改成排除清單的事先定義的差異，還是照實列為不同。事後改排除清單會破壞「比對前定義」的前提，要改的話應該連同理由與這次的結果一起記錄。
4. 四筆 `anyCandidate` 是否改成明列的 401。
5. 轉接層的三個判斷（刪除對到停用、代改第一次密碼、`isAdmin` 的定義）是否接受。
6. 論文的 C4、RQ3 要怎麼寫：目前的證據是「57 個情境中 18 個原樣相同、6 個事先定義的差異、2 個未驗證、31 個不同」，而且這是補了設定之後的數字。

### 2026-12-04 補記：P2 匯入被拒與查詢 500 的原因（協調者讀程式，沒有重跑）

user 指示先查清楚這兩項。以下由程式與已記錄的錯誤內容推得，沒有在測試機重跑驗證。

**P2 匯入被拒**

- 產出系統安裝時會發布 Kit 內附的 P2 表單（D209，`kits/station-data-link-kit/src/backend/app/form_definitions/p2.json`）。它的兩個必填紀錄欄位，匯入欄名是 `lot_no` 與 `winder_number`。
- `import_v2.py` 驗證時先問「這個代碼是不是已發布的表單」（第 678 行，`published_form`）。是的話只走共同資料入口的 `plan`，不走來源那一套 P2 驗證；`LEGACY_TABLE_CODES_CSV` 蓋不過它（`published_form` 的說明寫明）。
- 來源的 P2 檔，欄名是 `Semi-finished productsLOT NO` 與 `Winder number`。`plan` 用定義檔的匯入欄名取值，取不到，每一列在 `platform-core-kit/.../form_data/rows.py` 第 80 行各得到兩筆「必填欄位沒有值」，整份拒絕。回報的兩個欄位名稱與每列兩筆，和實測吻合；轉接層把訊息歸成 `other`，訊息原文沒有留下。
- P1、P3 沒有內附的已發布表單，所以補上 `LEGACY_TABLE_CODES_CSV` 後走來源那一套，通過。
- 只改欄名不夠：已發布的 P2 寫進表單自己的資料表（`_commit_published` 經 `entry.insert_record`），查詢與追溯的入口（`routes_query_records.py`、`routes_traceability.py`）讀的是 `p2_records` 與 `p2_items_v2`。即使匯入被接受，批號查詢、進階查詢、產品追溯、收卷機追溯、NG 明細仍讀不到 P2。來源的檔名推收卷機、依列順序補收卷機編號、追溯批號的組成，也都只在來源那一套裡。

結論：這不是驗證規則的小差異，是 P2 在產出系統換了一條資料路徑（D209），而查詢、追溯、分析的 Kit 仍讀舊表。

**查詢回 500**

- 出錯的查詢：`routes_query_records.py` 第 1061 行（依規格查詢時對 P2 整列取 `DISTINCT`），整列包含 `extras`。PostgreSQL 的 `json` 型別沒有相等運算子，`DISTINCT` 無法比較。第 2013 行是同一寫法。
- `extras` 為什麼是 `json`：模型 `station-data-link-kit/.../models/base_record.py` 第 56 行宣告 `JSON`；Kit 的遷移檔 `0002_baseline.py` 第 24、41、61 行也是 `sa.JSON()`。
- 來源有同一個問題：模型同樣宣告 `JSON`，只有它的遷移檔寫 `jsonb`，而該遷移在空資料庫上失敗，所以基準當時手動改型別（`schema-adjust.sql`）。Kit 的遷移檔照模型產生，把 `json` 固定了下來。

結論：這是來源就有、Kit 化時帶過來的缺陷；在產出系統上每次依規格查詢與 NG 明細都會發生，與資料多寡無關。

**沒有驗證的部分**：以上沒有重跑；NG 明細三項與分析的 500 沒有逐一對到查詢行，只確認錯誤訊息相同、程式裡有相同寫法。

### 2026-12-05 查詢 500 的修正（D247）與 S4 第三次執行（P2 走舊路徑）

user 2026-12-04 指示：「先修查詢 500，P2 照方向 1 重跑」。

#### 查詢 500 的修正（提交 c45f562，D247）

- 改了 `kits/station-data-link-kit` 的模型 `base_record.py` 與結構版本檔 `0002_baseline.py`（三處），`extras` 由 `JSON` 改 `JSONB`。
- 沒有新增結構版本檔。D213 第一階段的升級只允許新增（`schema_migrations/runner.py` 的 `ALLOWED_OPERATIONS`），改型別的版本檔工具不會寫、系統也拒絕執行。所以這項修正只對之後全新安裝的系統有效；先前安裝的系統欄位仍是 `json`，升級不會轉換。目前這類系統只有測試機上的。
- 確認過沒有程式依賴 `extras` 是 `json`：查詢用的 `_json_key_text` 本來就先轉成 `JSONB`；其餘都是整欄讀出後在 Python 處理。SQLite 上的 Kit 測試靠 `core/database.py` 既有的 `JSONB` 編譯規則，不受影響。
- 測試 `services/dbtests/test_legacy_record_search.py`（兩項，真的 PostgreSQL，經真實入口中介層）：三張表的 `extras` 是 `jsonb`；依規格查詢 P2 回 200 並找到那一筆。
  - 修正前的程式（以修正前的 Kit 組裝的 `query` 組合）：兩項都失敗，查詢那一項的錯誤是「could not identify an equality operator for type json」。
  - 修正後：資料庫測試全套 188 通過、4 略過（修正前是 186 通過、4 略過，略過的是既有的）。其中 `test_schema_versions.py`（全新安裝與逐版執行得到相同結構）通過。
- Kit 測試（測試機的 Python 3.12 容器，組裝後的後端）：`station-data-link-kit`、`query-traceability-kit`、`import-pipeline-kit` 共 127 通過、2 失敗。失敗的兩項是 `import-pipeline-kit/tests/test_upload_limit.py`，它讀 Kit 的原始碼檔，這次只把測試資料夾送上測試機，原始碼不在那個位置；與本修正無關，沒有在完整的原始碼樹上重跑確認。
- `npm.cmd run typecheck` 通過；`npm.cmd test` 跑到最後一組都通過。

#### 第三次執行與前兩次的差別

與第二次相同：同一份交付包原樣組裝（10 個 Kit）、同樣的五個量測用設定與假的轉檔服務、全新的資料庫、沒有分析輸入。另外三項：

1. **程式含 D247**（這是產品修正，不是手動介入）：三張紀錄表的 `extras` 是 `jsonb`。初始化後在資料庫查過。
2. **手動介入：不發布內附的 P2 表單**。只在初始化那一步，把一個空資料夾掛在 `app/form_definitions` 上，`system_init` 找不到 Kit 內附的表單定義，P2 沒有被發布；初始化後資料庫裡已發布的表單是交付包的 15 張，沒有 P2。P2 的匯入因此與 P1、P3 一樣走舊路徑。產品沒有這個開關，這是只供量測的做法。
3. 第 2 項原本連執行中的後端也一起掛，後端的自我檢查發現兩個檔不在（`form_definitions/__init__.py`、`p2.json`），`/healthz` 回 503、不提供服務。所以改成只在初始化時掛，執行中的後端與交付的檔案完全相同。這也表示：把內附表單從安裝好的系統裡拿掉，系統會拒絕服務。

第三次跑了兩遍，各從全新的資料庫開始。第一遍有一個執行錯誤（`T1-T2-登入連續失敗與過期`，登入請求逾時），其餘 56 個情境的判定與每一個不同的欄位都和第二遍相同。存檔的是第二遍（沒有執行錯誤）。逾時的原因沒有查。

#### 三次並列

| 執行 | 原樣相同 | 事先定義的差異 | 未驗證 | 不同 | 執行錯誤 | 不同的欄位數 |
|---|---|---|---|---|---|---|
| 一、安裝後原樣 | 12 | 3 | 2 | 35 | 5 | 292 |
| 二、加上量測用設定 | 18 | 6 | 2 | 31 | 0 | 226 |
| 三、再加 D247，並且不發布內附的 P2 | 25 | 7 | 2 | 23 | 0 | 174 |

結論仍是「有未說明的差異」。S4 行為等價不成立。第三次含兩類手動介入（設定、不發布內附 P2），不能當作「不靠手改」的結果。

檔案：`docs/thesis-case/s4-generated-p2-legacy.json`、`s4-report-p2-legacy.{json,md}`。比較器、排除清單、來源基準沒有改。

#### P2 相關情境逐一

| 情境 | 第二次 | 第三次 |
|---|---|---|
| 合法檔案的驗證與匯入 | 不同 | 原樣相同 |
| PDF 轉檔成功 | 不同 | 原樣相同 |
| 產品追溯 | 不同 | 原樣相同 |
| 批號查詢 | 不同 | 原樣相同 |
| 進階查詢 | 不同 | 不同（只剩物料選項三個欄位） |
| 收卷機追溯 | 不同 | 原樣相同 |
| NG 明細 | 不同 | 原樣相同 |
| 分析產出 | 不同 | 原樣相同 |
| PERM-08 查詢與追溯 | 不同 | 事先定義的差異（6 個欄位靠排除清單） |

**查詢 500 已消失**：後端紀錄裡沒有「equality operator」；依規格查詢與 NG 明細都回 200，內容與來源相同。第三次後端紀錄裡的 500 只有分析的兩個入口（共 10 次）。

進階查詢剩下的不同：物料的選項清單，來源回三個值，產出系統回空的。清單來自設定（`get_material_list`），產出系統沒有設定，安裝也送不進去。

#### 仍然不同的 23 個情境

1. **分析沒有輸入**（執行分析、萃取分析分數、PERM-10）：回 500。後端紀錄是找不到分析設定檔，預設路徑是來源開發環境的一個絕對路徑（由 `analytical-four-kit` 的 `analytics_external.py` 推得，沿用來源的資料夾慣例）。
2. **修改紀錄、原因代碼、稽核事件**（修改紀錄與原因代碼、稽核事件、PERM-09、PERM-19、PERM-20）：入口不存在或介面不同、稽核事件查詢回 403。
3. **站點設定**（站點設定、PERM-17、PERM-18）：`station-admin-kit` 只有前端。
4. **系統日誌**（系統日誌、PERM-16）。
5. **外部讀取端點**（外部讀取端點、PERM-21）。
6. **使用者管理的規則**（使用者管理、PERM-13、PERM-14）。
7. **改密碼的回應**（自己改密碼、PERM-03、改密碼的其他拒絕）：回應碼 200 對 204、只有金鑰的身分也能改；稽核事件那一欄量到的是查詢被拒 403，「改密碼不寫稽核事件」是讀程式得知，不是量到的。
8. **物料選項清單**（進階查詢）。
9. **重啟後計數是否清空**：來源 401，產出系統 429（失敗計數存在資料庫，重啟不清空）。

#### 沒做或沒驗證

- 分析情境仍沒有在有輸入的情況下比過。
- D247 沒有在「先前安裝、欄位仍是 `json`」的系統上驗證升級後的行為；依規則它不會被轉換。
- 第一遍的登入逾時沒有查原因。
- 「不發布內附的 P2」要成為產品行為，需要設計（開關放在哪、與 D209 的關係），這次沒有做。
- 測試機：`pt-s4c` 已移除（容器、資料卷、網路、映像、資料夾），資料庫測試與 Kit 測試的容器與資料夾已移除，當場產生的金鑰已刪。測試機上另有一個網路 `p2c-probe_default` 與一個沒有名稱的資料卷，不是這次建立的，沒有動。

### 2026-12-05 審查後的補記（審查代理，結論「修完再合併」，沒有 P1）

**計數依賴兩個尚未核定的轉接層判斷。** 三次執行的數字都要連同這兩點一起讀：

1. `whoami` 的 `isAdmin`：產出系統沒有這個欄位，轉接層以「是否為內建管理員角色」推得，違反檔頭「不補造」的原則，列為例外、待 user 核定。「L-登入與權杖」判為事先定義的差異，依賴這個值。照原則改回 `null` 的話，第三次的計數是原樣相同 25、事先定義的差異 6、未驗證 2、不同 24（已把第三次結果的這個值改成 `null` 後用同一個比較器算過，沒有重跑系統）。這次沒有改行為。
2. 刪除使用者對到停用：`M1-M5` 的 `delete`、`PERM-14` 的 `manager` 與 `keyAndAccount` 三個欄位是語意對應後才 200 對 200。照來源送 DELETE 會是 405（依路由推得，沒有量過），「不同的欄位數」因此少算 3（第三次是 174，照來源送會是 177）。

這兩點沒有寫進三份結果檔的 `meta.notes`：`compare.mjs` 只讀 `meta.inputs`、`meta.label`、`meta.partial`，備註不會進報告；結果檔是執行的原始輸出，事後手改也不合適。只記在這裡與轉接層的檔頭、註解。

其他修正：

- 轉接層測試加一項：內建管理員角色時 `isAdmin` 為真（原本把判斷改成恆為假，10 個測試全過；現在有 1 個失敗）。
- 上面第二階段第 10 類「四個情境」更正為三個；「改密碼不寫稽核事件」與 `importCommit` 標明是讀程式得知。
- D247 補上對已安裝系統的限制與 `jsonb` 的鍵順序（見決議紀錄）。
- `test_legacy_record_search.py` 的結構查詢加上 `table_schema = current_schema()`。改後只做了語法檢查，沒有在資料庫上重跑。
- `deploy.sh` 在 `PT_ACCOUNTS=none` 時不再印帳號檔的路徑。只做了 `bash -n`，沒有重新部署。
