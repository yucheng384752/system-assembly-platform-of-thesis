# 表單上傳改為整批寫入（D216）

日期：2026-11-22
分支：`fix/form-upload-batch`（從 `feature/thesis-form-analysis-reproduction` 的 e56aa8a 分出），工作樹 `C:\Users\gslab\Desktop\composer-refactor-uploadbatch-wt`
決議：D216（協調者指派；composer-refactor-45 原本也要取 D216，已改 D217）
狀態：實作完成，待協調者驗收。未推送。

## 1. 起因與 user 的決定

- 協調者在 VM 實測（七個 Kit）：空表上傳 2 萬筆約 41 秒；表內已有 2 萬筆時再上傳 1 萬筆超過 37 秒；測試用戶端 30 秒逾時後伺服器仍把整份寫完，重傳被「鍵已存在」整份拒絕。
- 原因調查原本記在 `feature/form-tiered-edit` 的 thread `20261120-form-tiered-edit.md` 第 8 節（提交 dc8fe8f），摘要搬到下面第 2 節。
- 2026-11-22 user 回覆「照建議」（協調者轉達）：採整批寫入；接受「檢查與寫入之間被另一個上傳搶走相同的鍵時，整份回 409、不列列號」。不在範圍：`import-pipeline-kit` 的 `import_v2.py`、nginx 範本的逾時、伺服器端的逾時與斷線處理；既有 `insert_record` 的行為不改。

## 2. 原因（e56aa8a 的程式）

已發布表單的上傳 `_upload_published` 逐列呼叫 `entry.insert_record`，整份一個交易。每列查兩次表單對照（`cache.mapping`）、一組 SAVEPOINT、INSERT、RELEASE，寫完再以 `get_record` 讀回（上傳用不到）。讀回的查詢是 `id = ? AND tenant_id = ? AND scope_code IN (...)`：上傳當下資料表的統計值還是空表，規劃器選 `(tenant_id, scope_code)` 索引再以 id 過濾，掃過同一範圍的所有列，所以每列成本隨表內筆數成長，整份是平方成長。統計值更新後同一查詢走主鍵，0.015 毫秒。

本機在共同資料入口這一層的量測（PostgreSQL 16.6，合成資料）：現行做法 2 萬列 57.5 秒（每千列 2.33 漸增到 3.73 秒）；不讀回只留 SAVEPOINT 18.9 秒持平；一次查已存在的鍵再多列 INSERT 0.4 秒。`EXPLAIN ANALYZE`：同交易寫入 2 萬列後讀回走 `ix1`、`Rows Removed by Filter: 19999`。

## 3. 改了什麼

- `kits/platform-core-kit/src/backend/app/form_data/entry.py`
  - 新增 `insert_records(db, access, station_id, records, *, scope_code, cache)`：全部或全不。每筆照 `insert_record` 的規則判斷（型別、表單定義以外的欄位、明細格式、資料範圍）；同一批內較晚出現的相同鍵、表內已有的鍵（同租戶任何範圍，與唯一索引一致；鍵有空的部分則不受唯一鍵約束）都是 `Conflict`。回傳 `{}` 表示全部寫入，否則回傳 `{序號: Rejected 或 Conflict}` 且一筆都不寫。已存在的鍵每 1000 個查一次，寫入每 1000 筆一個多列 INSERT（明細同批），不讀回、只查一次表單對照。檢查後寫入時唯一索引失敗（另一個寫入者搶先）則丟出 `Conflict(RACE)`，這一批都不寫。
  - 單筆的列組裝抽成 `_new_rows`，`insert_record` 與 `insert_records` 共用，判斷規則只有一份；`insert_record` 的行為不變（同樣的檢查順序、同樣的訊息，訊息字串改為常數 `TAKEN`）。
- `kits/generic-forms-kit/src/backend/app/api/routes_generic_forms.py`
  - `_upload_published`（沒有明細）：必填檢查照舊逐列做，通過的列一次交給 `insert_records`，回來的問題對回列號；錯誤依列號排序，回應格式不變（409 或 422，`detail.message` 與 `detail.errors`）。
  - `_insert_with_items`（有明細）：`plan` 分組後一次交給 `insert_records`，一筆紀錄的問題列出它的所有列，與之前相同。
  - 被搶走鍵時回 409，`detail` 是一句話（上傳頁原樣顯示，前端不用改）：「上傳時另有資料同時寫入了相同的鍵，整個檔案都沒有寫入。請重新整理紀錄清單，確認後再上傳。」
  - 上傳成功後的 `_record_activity`（操作紀錄與稽核事件）呼叫位置與內容都沒動。
- 不新增依賴，不改資料表結構，不需要結構版本檔。

## 4. 測試

- Kit 單元測試 `kits/platform-core-kit/tests/test_form_entry_batch.py`（7 項，不連資料庫，以替身 session 記錄敘述句）：2500 筆只有 3 次查鍵、3 次寫入且不讀回；值不合、同批重複鍵、表內已有的鍵各自被指出且一筆都沒寫；整數鍵 "07" 與 "7" 視為同一個；鍵有空的部分不受約束；資料範圍不明時每筆都被拒；明細與紀錄同批寫入且歸屬正確；寫入時被搶走鍵丟出 `Conflict(RACE)`。七處變異（有問題仍寫入、不查同批重複、忽略表內已有的鍵、空的鍵部分也受約束、整份一批、吞掉搶寫、丟掉範圍錯誤）各讓至少一項失敗。
- 資料庫測試（`services/dbtests`，真的 PostgreSQL 16.6）：
  - `test_entry.py` 新增 `BatchTests` 6 項：被拒的批次指出每一筆且一筆都不寫（含另一單位持有的鍵，訊息不洩漏範圍）；好的批次與 `insert_record` 存成一樣的值、型別、範圍與額外欄位，無鍵的紀錄不受約束；整數鍵以欄位型別比對；超過一批（2500 筆）時跨批找出已有的鍵，修正後全部寫入；含明細的批次一起寫入、被拒的紀錄連明細都不寫；另一個寫入者在檢查與寫入之間寫入同一鍵（未提交、讓本批等待，再提交）時整批 `Conflict(RACE)` 且沒有寫入一半。
  - `test_group_one.py` 新增 3 項（經 HTTP、真的路由）：同一份檔案再傳一次整份 409、每列都列出、沒有寫入第二次；兩個上傳同時搶同一鍵得到 409，`detail` 是一句話、沒有路由或資料表名稱，被拒的檔案一筆都沒寫；成功的上傳只記一次操作紀錄，內容與之前相同（`forms.upload`、`form=<代碼> imported=2`、`imported`、`skipped`、`error_count`），被拒的上傳不記。
  - 同樣這 3 項在修改前的程式（e56aa8a 的上傳路徑）上：再傳一次、操作紀錄兩項通過（行為與記錄內容沒變），搶寫那項失敗（舊程式逐列 SAVEPOINT，能列出列號，回應是物件），符合這次接受的行為改變。
  - 全套：132 通過（含新增 9 項）。

## 5. 量測（經 HTTP 上傳路由）

做法：與資料庫測試相同的環境，以 httpx 的 ASGI 傳輸在同一個行程裡打真的上傳路由（含讀 CSV、權限與資料範圍、提交），不經 nginx 與網路。合成資料，三欄（批號、數量、日期），唯一鍵是批號。測試檔只放在暫存資料夾，不進 repo。

| | 修改前（e56aa8a 的上傳路徑） | 修改後 |
|---|---|---|
| 空表上傳 2 萬列 | 484.3 秒 | 1.0 秒（重跑 0.9 秒） |
| 表內已有 2 萬列時再上傳 1 萬列 | 226.2 秒 | 0.5 秒（重跑 0.6 秒） |

環境：Windows 開發機的 Docker Desktop，`postgres:16.6-bookworm` 與 `python:3.12.8-slim-bookworm`，2026-11-22。修改前的數字比 VM 實測（41 秒、37 秒以上）與共同資料入口層的量測（57.5 秒）都大得多，原因沒有追查；量測期間 Docker Desktop 也帶起了其他專案的容器（Elasticsearch、Kibana 等，非本專案），修改後的第二次量測時這些容器的 CPU 使用率低於 3%。修改前後在同一個資料庫容器、同一份測試、同一個環境下各跑，兩者的差距可以比，絕對值不能直接拿來和 VM 比。

## 6. 未處理與未驗證

- 未處理：工作式匯入 `kits/import-pipeline-kit/src/backend/app/services/import_v2.py` 仍逐筆呼叫 `insert_record`，預期有同樣的成長，沒有量測，留待之後決定。nginx 範本的逾時、伺服器端逾時與用戶端斷線後仍寫完，都不在這次範圍；改為整批後 2 萬列約 1 秒，實際已不會碰到逾時。
- 未驗證：沒有在 VM 上以整套系統（nginx、容器）重量；量測經 ASGI 在同一行程，不含網路。上傳頁畫面沒有在瀏覽器操作（被搶走鍵時的訊息只確認回應格式是上傳頁會原樣顯示的字串）。
