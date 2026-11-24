# 批號查詢與追溯讀得到已發布表單的紀錄（D221）

日期：2026-11-24
分支：`fix/query-published-forms`（從 `feature/upload-page-in-kit` 分出，含 D220），工作樹 `C:\Users\gslab\Desktop\composer-refactor-queryfix-wt`
決議：D221
狀態：實作完成，query 組合在 VM 實測通過。未推送、未併入 main。

## 1. 起因

頁面操作測試（D219）發現：`query-traceability-kit` 的批號查詢與追溯只讀 `generic_records`。畫面上建立的表單發布後，紀錄存在自己的表（D209），所以在新系統上傳的批號一律「查無資料」。這是 user 排定順序中的第二項（第一項是 D220）。

## 2. 做了什麼

只改後端一個檔案：`kits/query-traceability-kit/src/backend/app/api/routes_query_v2.py`。畫面沒有改，回應格式沒有改。

- 新增 `_published_records_for_lot`：列出租戶已發布的表單，逐張經由共同資料入口（`app.form_data.entry`，在 platform-core-kit）查詢。所以只看得到呼叫者資料範圍內的紀錄，不需要相依 generic-forms-kit。
- 哪些紀錄算這個批號的：唯一鍵欄位中文字型別的欄位，值與批號完全相同。鍵是批號加其他欄位時，列出該批號的每一筆。
- `data` 以紀錄清單的欄名（顯示名稱，沒有時為欄位名稱）為鍵；停用的欄位不列。
- `search_lot`、`trace_lot` 改用 `_lot_records`：舊表的紀錄加上已發布表單的紀錄。追溯把後者列為節點，連線仍只依 `StationLink`。
- 租戶沒有已發布的表單時不問資料範圍，行為與以前完全相同；有而無法判斷資料範圍時回 403。

### 取捨

- 完全相同才算，不做部分比對：共同資料入口的 `contains` 會讓「L1」查到「L10」，批號查詢不該這樣。也不做舊表的正規化比對，自己的表沒有正規化欄。
- 追溯不依表單關聯（已發布表單之間的關聯，契約第 12 節）連線。那需要讀關聯的欄位對應並跨表比對值，是另一件事；這次只讓紀錄出現在圖上。
- 每張表單、每個文字鍵欄位一次查詢，最多 500 筆。表單很多時查詢次數隨之增加，沒有量測。

## 3. 測試

| 檢查 | 內容 |
|---|---|
| `kits/query-traceability-kit/tests/test_query_trace.py` | 既有 12 項改為以替身提供已發布表單的紀錄；新增 2 項：舊表與已發布表單的結果並列、只在已發布表單的批號能追溯並依站點關聯連線 |
| `services/dbtests/test_query_published.py`（新檔，3 項，需以含查詢 Kit 的系統組裝，否則略過並計為略過） | 經 HTTP 與真正的入口中介層：上傳到已發布表單的批號查得到、值與欄名正確；別的單位的紀錄與不存在的批號回應相同；管理者看得到；部分批號查不到；鍵是批號加捲號時列出兩筆，數字「1」不算批號；追溯有節點，別的單位得到空圖 |
| `services/package/e2e/pages/specs/06-query.spec.mjs` | 拿掉預期失敗的標記；追溯那一項從「不報錯」改為「看得到這筆紀錄與它的值」 |

## 4. 結果與沒有驗證的

| 檢查 | 結果 |
|---|---|
| Kit 單元測試 | 26 通過 |
| 資料庫測試（VM 上的 PostgreSQL，以 query 組合的系統組裝） | 165 通過：原有與 D220 的 162 項一次跑完；本分支新增的 3 項第一次因輔助函式與基底類別同名而失敗，改名後單獨重跑 3 項通過。165 項沒有在同一次執行中一起跑過 |
| 頁面操作測試，query 組合（VM 實機，41 項） | 32 通過、0 預期失敗、9 略過、0 失敗（原 27 通過、3 預期失敗） |

`06-query` 的預期失敗已消失。all 與 analytics 組合這次沒有跑；資料分析頁的 2 項預期失敗是下一個分支的事。

沒有驗證的：

- 追溯的連線在瀏覽器裡沒有操作過（測試的表單之間沒有設定站點關聯）；資料庫測試也只驗證了節點。連線的邏輯沒有改，單元測試以替身驗證過已發布表單的紀錄會依站點關聯連線。
- 同時有舊表紀錄與已發布表單紀錄的系統（升級後的系統）沒有在實機上查過，只有單元測試。
- 表單數量多時的查詢時間沒有量測。
- 這個分支沒有請 Codex 掃描。

## 5. 文件

- `docs/form-table-data-contract.md` 第 16 節、`docs/decision-log.md` D221。
- `manuals/kits/query-traceability-kit/c4b2b7b-ui.1/user.md`、`mis.md`。
- `services/dbtests/README.md`、`services/package/e2e/pages/README.md`。
