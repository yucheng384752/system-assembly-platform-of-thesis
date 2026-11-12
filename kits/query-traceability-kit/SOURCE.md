# 自來源系統搬入的程式

依論文主案例（`docs/handoff-product-and-thesis.md` 第 4 節、決定 Q2「全部要補」、Q3「有來源搬來源」）自來源系統搬入。來源：`Form-analysis-server-specify-kit`，commit `362cc7cdd6253b01886e75f9ad3ab273950ad7a7`，路徑相對於 `form-analysis-server/backend/app/`。只搬程式碼，沒有讀取或搬入任何資料檔、`.env`、`uploads/`、`test-data/`。

| 本功能的檔案 | 來源檔 | 改動 |
|---|---|---|
| `src/backend/app/api/routes_query_records.py` | `api/routes_query_v2.py` | 只刪不改：保留批號建議、條件選項、紀錄查詢、多條件查詢四條路由。`query_records_advanced_v2` 被紀錄查詢與多條件查詢呼叫，保留函式但拿掉它的路由宣告。刪除五條路由（`/lots`、`/advanced`、`/records/stats`、`/records/{record_id}`、`/trace/{trace_key}`）與只被它們用到的類別、函式與匯入。檔名改為 `routes_query_records.py`，因為本功能已有同名的 `routes_query_v2.py` |
| `src/backend/app/api/routes_traceability.py` | `api/traceability.py` | 刪除 `/lot/{lot_no}` 路由。讀取舊版資料列的三個轉換函式與一處指派，對本專案舊版資料表沒有的欄位（`source_winder`、`created_at`、`material_code`）改用 `getattr(..., None)`，共 11 處；其餘不變。檔名加上 `routes_` 前綴，組裝才會掛載 |

沒有搬入的路由與理由：

- `/lots`、`/advanced`、`/records/advanced`（作為路由）、`/records/stats`、`/records/{record_id}`、`/api/traceability/lot/{lot_no}`：不在凍結的來源步驟清單內（`docs/thesis-source-inventory.md` 第 2 節），來源的畫面也不呼叫。
- `/trace/{trace_key}`：與本功能既有的 `GET /api/v2/query/trace/{lot_no}` 路徑相同，無法並存；不在凍結清單內。

相依：三道製程的紀錄與明細模型、`product_id_generator` 在 `station-data-link-kit`；批號正規化、稽核事件寫入、材料清單在 `platform-core-kit` 與 `audit-edit-kit`。

產生方式：以 AST 依函式名稱刪除定義，再刪除剩餘程式不再引用的頂層定義與匯入；沒有手動改寫保留下來的函式內容（上表列出的 `getattr` 除外）。

尚未驗證：這兩個檔還沒有在真的資料庫上執行過。
