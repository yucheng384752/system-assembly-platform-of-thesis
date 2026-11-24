# 資料模型現況盤點（2026-11-13）

盤點對象：分支 `feature/thesis-form-analysis-reproduction` 的 `d7cd1c0`。只讀程式，沒有執行任何系統，也沒有改任何 Kit。

起因：user 提出新的資料模型方向（一種表單一張表、表之間的關聯由一個 Kit 處理、有選權限管理時各資料表加權限欄位並由後端過濾、所有 Kit 都要改）。本檔列出現況，供設計使用。權限欄位的內容與粒度、處理關聯的 Kit 是哪一個、與復現案例的先後、既有資料是否遷移，都還沒決定，本檔不做假設。

取得方式與限制：

- 資料表與外鍵：搜尋 `__tablename__`、`ForeignKey(`、`Table(`、`CREATE TABLE`。
- 寫死 P1、P2、P3 的數量：以正規表示式計算命中行數（`P1`、`'P2'`、`P3Record`、`p2_items` 等寫法），是近似值，註解與說明文字也算在內。
- 端點清單：以一支唯讀腳本解析各路由檔的語法樹，列出每條路由的相依項、函式（含同檔被呼叫的函式）是否用到 `tenant_id`、用到哪些資料表模型。腳本看不到路由呼叫的服務模組內部，這類端點另外人工查過並註明。
- 以下「事實」都是讀程式碼所得，未在資料庫上驗證。

## 1. 資料表清單

共 47 張表（不含分析引擎自己的檔案）。分類是我依用途做的歸類。

### 1.1 一種表單一張表（寫死的三道製程）

全部在 `station-data-link-kit`。

| 表 | 用途 | 外鍵 |
|---|---|---|
| `p1_records` | P1 紀錄，一個批號一筆 | `tenants` |
| `p2_records` | P2 紀錄，批號加收卷機一筆 | `tenants` |
| `p2_items_v2` | P2 明細，量測值是實體欄位（厚度 1 至 7、外觀、毛邊、分條結果），另有 `row_data` | `p2_records`、`tenants` |
| `p3_records` | P3 紀錄，批號加機台、模具、生產日一筆，帶 `product_id` | `tenants` |
| `p3_items_v2` | P3 明細 | `p3_records`、`tenants` |
| `records` | 第一版的紀錄表，三種表單共用，以 `data_type` 區分 | 無（沒有租戶欄位） |
| `p2_items` | 第一版的 P2 明細 | `records` |
| `p3_items` | 第一版的 P3 明細 | `records` |

`p1_records`、`p2_records`、`p3_records` 共用 `base_record.py` 的欄位：`tenant_id`、`lot_no_raw`、`lot_no_norm`、`schema_version_id`、`extras`。

第一版的三張表（`records`、`p2_items`、`p3_items`）仍被兩處使用：`station-data-link-kit` 的 `POST /import`，以及 `query-traceability-kit` 的產品追溯與收卷機追溯。

### 1.2 通用紀錄表類

| 表 | Kit | 用途 | 外鍵 |
|---|---|---|---|
| `stations` | generic-forms-kit | 表單種類的定義（代碼、名稱、是否有明細） | `tenants` |
| `station_schemas` | generic-forms-kit | 表單的欄位定義版本（紀錄欄位、明細欄位、唯一鍵、CSV 對應） | `stations`、`edit_reasons` |
| `station_links` | generic-forms-kit | 兩種表單之間的關聯 | `tenants`、`stations`（兩個） |
| `generic_records` | platform-core-kit | 所有表單種類共用的紀錄，內容放在一個 JSON 欄位 `data` | `tenants`、`stations`、`station_schemas` |
| `generic_record_items` | platform-core-kit | 上表的明細列，內容也是 JSON | `generic_records`、`tenants` |
| `table_registry` | platform-core-kit | 匯入作業認得的表單代碼 | 無 |
| `schema_versions` | platform-core-kit | 上表的欄位定義版本 | `table_registry` |

模型放在 `platform-core-kit`，但 `generic_records` 的外鍵指向 `generic-forms-kit` 的 `stations`、`station_schemas`。

表單代碼有兩套登記：`stations`（通用表單）與 `table_registry`（匯入作業），兩者沒有外鍵相連。

### 1.3 系統自身的表

| Kit | 表 | 用途 | 外鍵 |
|---|---|---|---|
| platform-core-kit | `tenants`、`tenant_users`、`tenant_api_keys` | 租戶、租戶使用者、機器金鑰 | 後兩者指向 `tenants`；金鑰另指向 `tenant_users` |
| entry-permission-kit | `ep_users`、`ep_roles`、`ep_role_entry_points`、`ep_user_entry_point_overrides` | 帳號、角色、角色可用的入口、個人的入口例外 | 帳號指向角色；其餘指向角色或帳號。四張表都沒有租戶欄位 |
| audit-edit-kit | `row_edits`、`edit_reasons`、`audit_events` | 修改前後的值、修改原因、稽核事件 | `tenants`；`row_edits` 指向 `edit_reasons`；`audit_events` 指向 `tenant_api_keys` |
| import-pipeline-kit | `import_jobs`、`import_files`、`staging_rows` | 匯入作業、檔案、暫存列 | `tenants`、`table_registry`、`schema_versions`、`tenant_api_keys`、彼此 |
| import-pipeline-kit | `flow_runs`、`flow_key_aliases`、`trace_chains`、`trace_chain_steps` | 跨表單的流程與追溯鏈 | `tenants`、`import_jobs`、`import_files`、彼此 |
| upload-validation-kit | `upload_jobs`、`upload_errors`、`pdf_uploads`、`pdf_conversion_jobs` | 上傳作業、驗證錯誤、PDF 上傳與轉檔 | `tenants`、`tenant_api_keys`、彼此 |
| mod-subscription-kit | `mod_subscriptions`、`mod_subscription_events` | 訂閱與事件 | `tenants`、彼此 |
| logs-ops-kit | `system_logs` | 系統日誌（直接下 SQL 建表，沒有模型） | 無外鍵，有 `tenant_id` 欄位 |
| factory-core-kit | `plans`、`forms`、`parameter_sets`、`parameter_decisions`、`work_orders`、`alarms`、`alarm_acks`、`alarm_notices` | 排程、參數、工單、警報 | 彼此 |

沒有資料表的 Kit：

- `analytical-four-kit`：設定、執行紀錄、回饋、資料庫版本都存成檔案（`data_dir()` 下）。搬入的分析路由讀 1.1 的表。
- `analytics-kit`、`query-traceability-kit`：只讀別人的表。
- `station-admin-kit`、`tenant-auth-kit`：沒有後端程式（前者只剩樣式檔，後者已廢除）。

`factory-core-kit` 不在本案 Recipe 的十一個 Kit 內，它的八張表是另一個領域；「所有 Kit 都要改」是否包含它，需要 user 確認。

## 2. 寫死 P1、P2、P3 的地方

### 2.1 後端（不含測試、引擎、示範資料）

| Kit | 檔數 | 命中行數 | 主要位置 |
|---|---|---|---|
| analytical-four-kit | 9 | 約 330 | `services/analytics_data_fetcher.py` 106、`services/traceability_flattener.py` 99、`api/routes_analytics_records.py` 42、`services/analytics_external.py` 31、`config/analytics_field_mapping.py` 31。全部是 WP-G 自來源搬入 |
| query-traceability-kit | 2 | 約 305 | `api/routes_query_records.py` 176、`api/routes_traceability.py` 129。全部是 WP-B 自來源搬入 |
| station-data-link-kit | 11 | 約 130 | `api/routes_import.py` 79、`services/production_date_extractor.py` 17、八個模型檔 |
| import-pipeline-kit | 2 | 約 75 | `services/import_v2.py` 73：依表單代碼分三段寫入（869 至 1190 行、1193 至 1300 行），另有 P2、P3 專用的批號、產品編號、生產日期函式 |
| platform-core-kit | 5 | 約 50 | `services/csv_field_mapper.py` 44：`CSVType` 只有三個值，欄位對應表寫死 |
| upload-validation-kit | 4 | 約 22 | `services/validation.py` 16：以檔名判斷種類，P3 走不同的批號擷取；預設種類是 P1 |
| generic-forms-kit | 1 | 1 | 只有註解 |

合計約 910 行，其中約 635 行是本案（WP-B、WP-G）新搬入的。

### 2.2 設定

- `LEGACY_TABLE_CODES_CSV`（`platform-core-kit` 的 `core/config.py` 305 行）：WP-A 用它做分流。
  - `import_v2.py` 1476 至 1490 行：代碼在清單內時，即使有同代碼的通用表單，也不走 `generic_records`，改寫 1.1 的表。
  - `services/package/templates/system_init.py` 36 至 45 行：依清單在 `table_registry` 建立代碼。
- `PDF_WINDER_TABLE_CODES_CSV`：`upload-validation-kit` 的 `services/pdf_conversion.py` 342 行。
- `USE_GENERIC_SCHEMA`（`core/config.py` 300 行）：只有基線的參考檔讀它，現行程式沒有使用。
- `kits/form-analysis.kit-manifest.json` 427 行：子功能「P1/P2/P3 相容層」宣告上述兩個清單的值。

### 2.3 前端

- 各 Kit 的頁面程式（`.ts`、`.tsx`）沒有寫死 P1、P2、P3（搜尋結果為零）。
- `services/frontend/base/src/locales/zh-TW/common.json` 有 18 行、`en/common.json` 有 13 行文字提到（欄位名稱如「P1.機台編號」、查詢頁的說明文字）。
- `kits/query-traceability-kit/src/frontend/src/styles/query-page.css` 有 5 行樣式名稱。

### 2.4 另一組寫死的表單

`import-pipeline-kit` 的 `services/dataflow_orchestrator.py` 38 至 44 行，把另一家客戶的五個步驟（`daihui_entry` 等）與各自的關聯鍵欄位寫死在程式裡。這不是 P1、P2、P3，但屬於同一類問題。

## 3. 通用紀錄表的使用處

| 位置 | 讀或寫 | 說明 |
|---|---|---|
| generic-forms-kit `routes_generic_forms.py` | 讀、寫、刪 | 表單的紀錄清單、上傳、匯入預覽與確認、刪除紀錄、刪除表單時一併刪除 |
| import-pipeline-kit `services/import_v2.py` | 寫 | 有同代碼的通用表單且不在相容清單內時寫入 |
| audit-edit-kit `routes_edit.py` | 讀、寫 | 修改紀錄**只認**通用紀錄表：以表單代碼找 `stations` 與欄位定義，再改 `generic_records.data` |
| query-traceability-kit `routes_query_v2.py` | 讀 | 依批號查詢、依關聯追溯，**只認**通用紀錄表 |
| platform-core-kit `core/db_capabilities.py` | 讀 | 透過功能間呼叫提供資料 |
| services/preview `assemble.mjs`、`smoke.mjs` | — | 預覽的組裝與冒煙測試 |

前端頁面呼叫的全是通用這一邊：`FormsPage`、`DataflowPage`、`AnalyticsPage` 呼叫 `/api/forms`；`QueryPage` 只呼叫 `/api/v2/query/lot` 與 `/api/v2/query/trace`；`EditRecordModal` 呼叫 `/api/edit/records`。

因此現況是兩套並存：

- 畫面、修改紀錄、Kit 原有的查詢，走通用紀錄表。
- 相容清單內的匯入、本案搬入的查詢、追溯、分析，走 1.1 的三道製程表。這些路由目前沒有畫面。

`analytics-kit` 的三條路由不直接查表（檔內沒有 `select`），它實際讀哪些資料我沒有往下追，未確認。

## 4. 現有的「關聯」怎麼表達

共有四種做法，彼此沒有接在一起。

1. **設定式，存在資料表**（generic-forms-kit）
   - `station_links` 一列代表「來源表單到目的表單」，`link_type` 目前只寫入 `sequential`。
   - `link_config` 是 JSON，內含 `flowCodes`（屬於哪幾條流程）與 `keyMappings`（兩邊用哪些欄位對應）。
   - 由 `/api/dataflows/links` 四條路由與 `DataflowPage` 管理，新增時檢查是否形成循環。
   - 使用者：`routes_query_v2.py` 的追溯。
   - 初始值：`query-traceability-kit` 的 `core/seed_stations.py` 讀同資料夾的 `customer-form-schema.json`、`customer-dataflows.json` 建立表單與關聯。
2. **寫在程式裡的欄位比對**（三道製程）
   - 沒有資料表層級的外鍵把 P1、P2、P3 連起來。
   - 靠 `lot_no_norm`、P2 的收卷機號、P3 的 `product_id`、`p2_items_v2.trace_lot_no`，以及 P3 明細 `row_data` 內的來源批號與來源收卷機，在 `routes_traceability.py`、`routes_query_records.py`、`traceability_flattener.py`、`analytics_data_fetcher.py` 內各自比對。
   - 產品編號的組成規則在 `station-data-link-kit` 的 `services/product_id_generator.py`。
3. **寫在程式裡的流程步驟**（import-pipeline-kit）
   - 2.4 的五個步驟；執行結果存 `flow_runs`、`flow_key_aliases`、`trace_chains`、`trace_chain_steps`。
4. **功能之間的資料存取**（platform-core-kit）
   - `core/db_capabilities.py` 與 `/api/kit/call`，是 Kit 對 Kit 的讀取介面，不是表單之間的關聯。

`station-data-link-kit` 名稱是「站點資料連結」，但它目前的內容是三道製程的模型、第一版的匯入路由、生產日期與產品編號的規則；設定式的關聯在 `generic-forms-kit`。

## 5. 回傳資料列的端點與目前的過濾

入口授權的做法（事實）：`entry-permission-kit` 的 `entry_permission/middleware.py` 是一個攔在所有 `/api` 請求前的檢查，依各 Kit 契約宣告的入口決定某個方法加路徑是否放行；由產出系統的 `services/package/templates/main.py` 掛上。它只決定「能不能呼叫這條路由」，不看回傳內容。所以下表的「入口」欄對所有有宣告入口的路由都成立，表內不重複寫。

租戶的取得方式有兩種：多數路由用 `get_current_tenant`；`upload-validation-kit` 從請求狀態取 `tenant_id`。

### 5.1 回傳業務資料列

| Kit | 端點 | 讀的表 | 租戶過濾 |
|---|---|---|---|
| generic-forms-kit | `GET /api/forms/{code}/records` | `generic_records` | 有 |
| generic-forms-kit | `GET /api/forms`、`GET /api/dataflows/links` | `stations`、`station_schemas`、`station_links` | 有 |
| query-traceability-kit | `GET /api/v2/query/lot/{lot_no}`、`/trace/{lot_no}` | `generic_records`、`station_links` | 有 |
| query-traceability-kit | `GET /api/v2/query/lots/suggestions`、`/options/{field_name}`、`/records`、`POST /records/dynamic` | 三道製程表 | 有 |
| query-traceability-kit | `GET /api/traceability/product/{product_id}`、`/winder/{lot_no}/{winder_number}` | 三道製程表與第一版三張表 | 三道製程表有；第一版的 `records` 沒有租戶欄位，無法過濾 |
| analytical-four-kit | `POST /api/v2/analytics/analyze`、`/complaint-analysis`、`/extraction-analysis` | 三道製程表（在 `analytics_data_fetcher.py` 內） | 有（人工確認：查詢都帶 `tenant_id`） |
| analytical-four-kit | `GET /api/v2/analytics/flatten`、`/flatten/monthly` | 三道製程表（在 `traceability_flattener.py` 內） | 沒有：路由沒有取租戶，服務檔內也沒有 `tenant_id` |
| analytical-four-kit | `GET /api/v2/analytics/artifacts/{key}/resolve-input` | 三道製程表 | 有 |
| analytical-four-kit | `GET /api/v2/analytics/artifacts*` 其餘五條 | 分析產出檔 | 沒有（檔案不分租戶） |
| analytical-four-kit | `GET /api/analytical-four/runs*`、`/feedback`、`/uploads*`、`/library/versions`、`/data-check` | 檔案 | 沒有（檔案不分租戶） |
| analytics-kit | `GET /api/analytics/trend`、`/upload-history`、`/upload-history/export` | 未確認 | 有取租戶；實際查詢未往下追 |
| station-data-link-kit | `POST /api/import` | 第一版三張表、`upload_jobs` | 程式內有用到 `tenant_id`，但路由沒有取租戶的相依項；未細查 |

### 5.2 回傳系統資料列

| Kit | 端點 | 讀的表 | 過濾 |
|---|---|---|---|
| audit-edit-kit | `GET /api/audit/events` | `audit_events` | 租戶 |
| audit-edit-kit | `GET /api/edit/reasons` | `edit_reasons` | 租戶 |
| upload-validation-kit | `GET /api/upload/{id}/status`、`/edits`、`GET /api/validate`、PDF 的狀態與輸出 | `upload_jobs`、`upload_errors`、`row_edits`、`pdf_*` | 租戶（`GET /api/validate` 的函式內沒有出現 `tenant_id`，未細查） |
| import-pipeline-kit | `GET /api/v2/import/jobs/{id}`、`/errors` | `import_jobs`、`staging_rows` | 租戶 |
| logs-ops-kit | `GET /api/logs/`、`/summary` | `system_logs` | 租戶 |
| logs-ops-kit | `GET /api/logs/files`、`/view`、`/stats`、`/search`、`/download` | 日誌檔 | 沒有（檔案不分租戶） |
| entry-permission-kit | `GET /api/users`、`/api/roles`、`/api/entry-points`、`/api/auth/me` | `ep_*` | 依登入者與角色；這四張表沒有租戶欄位 |
| mod-subscription-kit | `GET /api/mod/subscriptions/{id}`、`/entitlements` | `mod_subscriptions` | 租戶 |
| platform-core-kit | `POST /api/kit/call/{capability}` | 依被呼叫的能力 | 由被呼叫方決定 |

完整的逐條清單（145 行，含寫入的路由）是腳本輸出，沒有放進 repo；需要時可重新產生。

## 6. 判斷

以下是我的判斷，不是事實；都未驗證。

### 6.1 會消失或變形的待決題

- **Q10（修改紀錄支援三道製程）**：變形。現在的問題是修改紀錄只認通用紀錄表。若每種表單各有一張表，修改紀錄就必須能對「任一種表單的表」運作，Q10 原本的「相容清單內照來源、其餘照 Kit」這個分支不再需要，改成「修改紀錄如何依表單種類找到對應的表與可改欄位」。來源的角色放寬要不要照搬，仍然要決定。
- **Q13（還原三張舊表的完整定義）**：變形。若三道製程各一張表是正式形態而非相容層，就不是「要不要還原」，而是「三種表單的表各有哪些欄位、由誰定義」。X2 需要的欄位仍要補，差別在補在哪一張表。
- **WP-A 的分流**：很可能消失。`LEGACY_TABLE_CODES_CSV` 的用途是在兩套儲存之間選一套；只剩一套時不需要選。但 `system_init.py` 依清單在 `table_registry` 建代碼的那一段，要看表單代碼最後登記在哪裡（現在有 `stations` 與 `table_registry` 兩套）。
- **WP-C**：範圍變大。除了 Q6 至 Q8、M9，修改紀錄的儲存對象整個要改。
- **X2**：不會消失，取決於三種表單的表最後長什麼樣。

### 6.2 新方向本身帶出的問題（目前沒有題號）

1. **通用紀錄表的去留**。現在所有畫面、Kit 原有的查詢與修改紀錄都建在 `generic_records` 上。「一種表單一張表」若適用於使用者在畫面上新建的表單，系統就要在執行期間建立資料表，這是現況沒有的能力；若只適用於安裝時已知的表單，使用者新建的表單要放哪裡需要另外決定。這一點影響最大，建議優先問。
2. **本案搬入的約 635 行寫死程式**。WP-B 與 WP-G 是依「有來源搬來源」搬進來的，內容就是寫死三道製程。新方向要解決「綁死 P1、P2、P3」，與「行為等同來源」之間要怎麼取捨，需要 user 決定：照搬的程式是保留為這三種表單專用的實作，還是要改寫成依設定運作。
3. **四種關聯做法要收斂成哪一種**。第 4 節的 1（存在資料表的設定）最接近 user 說的「由一個 Kit 處理關聯的設定」，但它現在在 `generic-forms-kit`，而且 `keyMappings` 只能表達欄位對欄位；三道製程的關聯有一部分是組合規則（產品編號、收卷機號從批號拆出），不是單純欄位相等。
4. **權限欄位與現有過濾的關係**。現在的過濾只有租戶一層，而且有缺口（5.1 的 `flatten` 兩條沒有租戶過濾；第一版的 `records` 沒有租戶欄位；檔案類的資料不分租戶）。`ep_*` 四張表沒有租戶欄位，權限欄位若放角色或使用者，要先確定帳號與租戶的對應。
5. **`factory-core-kit` 是否在範圍內**（見 1.3）。
6. **分析 Kit 的資料不在資料表**。執行紀錄、回饋、分析產出都是檔案，「各資料表加權限欄位」套不到它們身上；要不要另外處理需要決定。

### 6.3 不受影響的

- **WP-H**（登入身分、節流、鎖定）：只動 `ep_*` 與登入流程，與業務資料表的形態無關。唯一的接點是 6.2 第 4 點的帳號與租戶對應。
- **Q12**（設定怎麼進產出系統）：仍然需要；`LEGACY_TABLE_CODES_CSV` 可能不再需要，但其餘設定項不變。
- **Q15**（分析設定檔與產出檔的來源）、**VM**、**Q9、Q16**（畫面）、**Q14**（顯示名稱）、GUI 匯出由誰操作：都不受影響。
- **Q11**（站點設定 Kit）：部分受影響。它要還原的兩張表與二十條路由是「站點與欄位定義的管理」，與「表單種類登記在哪裡」直接相關，建議等新模型定案後再做，避免重工。

### 6.4 順序上的觀察

復現案例的 S4（行為比對）量的是對外行為。資料模型改動若在復現之前做，WP-A、WP-B、WP-G 已完成的部分要跟著改；若在之後做，復現的量測結果在改動後要重量一次。兩種順序都有重工，量大約在第 2.1 節的 910 行與第 5 節的端點數。這是 user 的決定，我沒有傾向。
