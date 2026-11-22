# 表單分級修改（待開發）

日期：2026-11-20
分支：`feature/form-tiered-edit`（基底 `feature/thesis-form-analysis-reproduction` c899f33），工作樹 `C:\Users\gslab\Desktop\composer-refactor-tiered-wt`
決議編號：D214 預留（協調者確認，2026-11-18）；尚未寫入 decision-log
狀態：待開發。user 於 2026-11-20 指示先記錄、列為待開發，先完成未完成的測試。

## 1. 目標與 user 已定的方向

- 目標「最大彈性」：減少工程師修改的內容與系統停機時間。
- 2026-11-18 user 決定：照 D209（一種表單一張實體表，`extras` 只存不查），不改用 JSONB 儲存變動欄位；先做表單分級修改。
- 夜間（非工作時間）停機可接受，但只安排可自動化的項目在夜間執行。
- 沿用既有需求（記憶與 spec §3）：client 可加欄位、改標籤、調上下限、改欄位名稱、刪欄位；低與中危險度的修改 guard 不得失效；舊紀錄永遠以舊定義顯示，不轉換。

## 2. 現況（以 c899f33 為準，讀程式與文件確認，未執行）

- 欄位定義只有 `fieldKey`、`name`、`label`、`type`、`required`。沒有上下限、選項清單，「改上下限」須先擴充欄位定義（Data-First）。
- D209 §3.3：之後的發布只允許新增可空欄位；顯示名稱可隨時改、欄位鍵不可改；改欄位鍵、改型別、刪欄位一律拒絕。
- spec §3 的可修改項目 metadata 9 項，只實作 `allowed_roles`、`risk`、`change_level`，且只用在 Composer 的子功能選項；`impact`、`restart_required`、`migration_required`、`breaking_change`、`rollback_strategy`、`editable` 未實作。
- 「Requires Developer Extension」的標示在程式碼中不存在。
- 專案沒有排程元件；升級（D213）由工程師下指令，實測停機約 40 秒。

## 3. 分級草案（未經 user 核定）

| 級別 | 執行時機 | 修改項目 | 前置檢查 |
|---|---|---|---|
| 一 即時 | 發布當下 | 改顯示名稱、說明、排序、必填改選填、放寬上下限、新增選項、新增可空欄位 | 只驗證定義 |
| 二 即時加影響檢查 | 發布當下 | 選填改必填、收緊上下限、移除選項、停用欄位（新紀錄不顯示，舊紀錄照常顯示） | 列出不符的舊紀錄筆數與引用該欄位的 guard、關聯、運算式；會讓 guard 失效即擋下 |
| 三 夜間自動 | 非工作時間排程 | 改欄位鍵（新欄位、複製值、保留對照）、無損改型別、新增唯一鍵、實際移除已停用的欄 | 排程前先試算（例如唯一鍵是否重複），不通過不排入 |
| 四 需工程師 | 不排入夜間 | 有損改型別、唯一鍵有重複、引用無法自動改寫 | 說明原因，顯示需要工程師處理 |

衝突：第三級推翻 D209 §3.3「改欄位鍵、改型別、刪欄位一律拒絕」。做第三級需新決議修正 D209；不做則第三級項目全部歸第四級。

## 4. 待 user 回答

1. 第一版做到第三級，或只做第一、二級？
2. 上下限、選項以外，客戶還會改哪些欄位限制（小數位數、單位、預設值、格式等）？
3. 夜間窗口由誰設定、如何設定？作業失敗自動還原後，隔天由誰、從哪裡得知？
4. 各級由哪些角色執行（可用 entry-permission-kit 強制）？

## 5. 開工前的界線（協調者轉達，2026-11-18）

- 修改路由已用共同資料入口 `get_record(for_update=True)` 鎖列；送出原值回 `unchanged` 且不寫修正紀錄；已發布與內附的表單刪除回 409。分級修改沿用這些行為，不另寫一套。
- 表單資料表 `form_*` 由發布服務建立，不歸 Alembic 版本檔管轄，不得用版本檔修改。
- 新增系統自身的 ORM 資料表或欄位（例如夜間作業佇列）須同時新增結構版本檔，用 `services/package/schema_revision.py` 產生，規則在 `docs/kit-authoring.md` 第 11 節。
- 改部署範本、安裝引擎、`system_init`、`selfcheck` 前先告知協調者。
- 夜間排程須當成新元件提出，並先確認是否需要新依賴。候選：既有工作佇列加時間判斷（無新依賴），或主機排程觸發。

## 5a. 未完成測試的處理（2026-11-20）

### b 編輯視窗欄名的自動化測試（提交 d329381，rebase 到 0e1aa95 後為 a24ac6f）

user 的決定（協調者轉達，原話）：「收下 d329381 並加旗標」。下一個提交在 `package.json` 的這支測試加上 `--experimental-strip-types`，不改 engines、不加相依；下方「Node 版本限制」所說的 22.13 至 22.17 會失敗，由這個旗標解除（依據是官方發行說明，沒有在這幾個版本上實測）。Node 20 沒有這個旗標，帶旗標會以「不認得的選項」結束，不在這次範圍內。

加旗標並 rebase 到 0e1aa95 之後重跑（開發機 Node 24.15.0）：`npm.cmd test` 結束碼 0（vitest 1095 通過、1 略過；node 測試 14、38、10、16、11、4 全過）；`npm.cmd run typecheck` 結束碼 0；`node --test services/package/tests` 80/80；帶旗標執行這支測試 4/4，Node 24 沒有印出實驗性功能的警告（22.13 至 22.17 預期會印 ExperimentalWarning，未實測）。12 個 Kit（platform-core、entry-permission、station-data-link、upload-validation、import-pipeline、factory-core、analytics、mod-subscription、audit-edit、query-traceability、logs-ops、generic-forms）的組裝成功；組裝後前端 `tsc -p tsconfig.app.json` 只有 i18next 三個套件找不到的錯誤（repo 未安裝，與改動無關，其餘 0 個錯誤），`bundle-frontend` 建置成功。

以下為 d329381 當時的紀錄：

- user 原話：「3. 按照建議執行測試」。採我提的做法：把 `fieldsOf`、`columnTitle`、`normalizeField` 與編輯視窗欄位的計算搬到 `kits/generic-forms-kit/src/frontend/src/pages/formFields.ts`（無 JSX、無 import），測試 `kits/generic-forms-kit/tests/form-fields.test.mjs` 以 `node --test` 執行，`package.json` 的 test 串上這一支。動檔前沒有先給 user 看檔案清單；協調者轉達的版本是「對組裝後的前端樹跑 jsdom 行為測試、先給清單」，兩者衝突已報給 user。
- 四個測試：畫面上改過名的欄位顯示目前名稱；Kit 內附表單顯示顯示名稱而非欄位鍵；新增欄位前寫入的紀錄只顯示它當時的欄位；未發布表單的紀錄顯示全部欄位。
- 五處變異（視窗沿用舊標籤、內附表單顯示鍵、一律用標籤、舊紀錄不篩、忽略表單層的鍵標記）各讓至少一個測試失敗；還原後 4/4。
- 行為沒變的確認：從 HEAD~1 取出原本四段程式與 formFields.ts 比對，差別只有 `export` 與 `fieldsOf` 參數型別（`FormType` 改為只含 `fields`、`unique_key_fields` 的 `FormFields`）；`editingFields` 的邏輯原樣搬進 `editWindowFields`，useMemo 相依不變。
- 執行結果：`npm.cmd test` 結束碼 0（vitest 1095 通過、1 略過；其餘 node 測試 14、38、10、16、11、4 全過）；`node --test services/package/tests` 80/80；`npm.cmd run typecheck` 結束碼 0；以 vertical-slice 的 7 個 Kit 組裝後，前端 `tsc -p tsconfig.app.json` 只報 repo 未安裝的 i18next 三個套件找不到，改動的檔案無錯誤，`bundle-frontend` 建置成功。未做 12 個 Kit 的組裝。
- **Node 版本限制**：測試直接 import `.ts`，靠 Node 的型別剝除。依 Node 官方 v22.18.0 發行說明，型別剝除自 22.18.0（及 23.6.0）起預設開啟；22.6 至 22.17 需加 `--experimental-strip-types`，Node 20 沒有此功能。所以在 repo 宣告可用、案例庫也可用的 22.13 至 22.17（以及 20.19 起的 20 版）上，這支測試會以不認得 `.ts` 副檔名失敗，`npm test` 結束碼非 0（它排在串接的最後，前面的測試仍會先跑完）。開發機是 24.15.0，不受影響。要支援這些版本，可把 `package.json` 的 engines 改成 >=22.18，或改用 jsdom 方案，由 user 決定。

### c 以最新基底全新部署並跑檢查點四

- 基底 1dea370，用 `services/package/e2e/vertical-slice` 的副本（放在 session 的暫存資料夾），只改專案名稱 `t8a`、資料夾 `~/t8a`、埠 18087、網段 `10.255.79`（`EDGE_NETWORK_PREFIX`）；repo 內的腳本未改，`slice4` 與 `s4-baseline` 沒有動。
- 結果 90/92（run 622F）：第 1 至 5、7、8 節全過，第 6 節 3/5。兩個失敗都是腳本落後：系統回 409、沒有寫入，但腳本第 384、393 行要求訊息含 `/api/form-links`、`/api/v2/import`，而 d008213 已把訊息改成業務語言。協調者已派 account2 修腳本。
- account2 的修正 2d26436 只套到部署用副本（比對 2d26436 版本，除換行外只差 slice4 改 t8a 的四處），對同一個 t8a 重跑：92/92（run 9009），各節 12、15、17、8、20、5、5、10，第 6 節五項全過。

### d analytical-four-kit

- 由 account2 完成（協調者驗收 86592af），本 session 停手。本機 Python 3.13 無法建置 asyncpg 0.29 的嘗試已放棄，暫存環境已刪除。

### a 表單畫面的瀏覽器操作

- 待 user 在 Chrome 對 t8a 登入（Claude 不在非本機開發主機上輸入密碼）。t8a 是在 d329381 之前（1dea370）組裝的，畫面程式是搬移前的版本。

## 6. 開工順序

1. user 回答第 4 節後，改契約（欄位定義擴充、分級規則、`docs/executable-plan-contract.md` 的表單綁定方式）並寫 D214。
2. 實作第一、二級（不動資料表結構）。
3. 若核定第三級，提出排程元件設計，經協調後實作。

## 7. 已知缺口：舊版本紀錄的編輯視窗列出後來加的欄位（併入 D214，2026-11-21 user 決定）

- 瀏覽器實測（協調者，t8a，1dea370 的畫面程式）：QC622F 在版本 3 時，版本 1 的紀錄打開編輯視窗，列出了後來才加的 note、verdict 兩個欄位，可以填。
- 原因：`kits/platform-core-kit/src/backend/app/form_data/entry.py` 的 `_row` 以目前發布版本的 `record_fields` 組 `values`，每筆紀錄都帶齊目前所有欄位鍵，紀錄當時沒有的欄位值是 null。前端 `editWindowFields`（`formFields.ts`）以「fieldKey in values」過濾，對這個形狀不會篩掉任何欄位。1dea370 就是如此，不是搬移造成的。
- 現在不改行為：測試改成 API 實際回的形狀，寫明「會列出」是現況、不是目標；另加一項確認「values 裡沒有的鍵不顯示」，以免過濾被拿掉而沒人發現。
- 解法方向（D214 再定）：每筆紀錄已帶 `schema_version_id`，畫面或後端以它取得該版本的欄位定義，只顯示與修改那一版有的欄位；可選後端不回該版本沒有的鍵，或前端依版本定義過濾。D214 完成後，`form-fields.test.mjs` 的「known gap」那一項要改成預期不列出。

## 8. 待修：表單上傳隨表內筆數變慢、逾時後伺服器仍寫完（generic-forms-kit，2026-11-21 user 決定先查原因、不修）

（2026-11-22 補記：已依下面的建議修法實作為 D216，分支 `fix/form-upload-batch` 的 5cccec9，已併入 `feature/thesis-form-analysis-reproduction`，本分支在合併 4e38810 時一併帶入；修法與測試見 `threads/20261122-form-upload-batch.md`。本節保留原始調查。）

現象（協調者在 VM 實測，七個 Kit）：空表上傳 2 萬筆約 41 秒；表內已有 2 萬筆時再上傳 1 萬筆超過 37 秒；用戶端 30 秒逾時後伺服器仍把整份寫完，使用者重傳被「鍵已存在」整份拒絕。資料庫直接寫 19.9 萬筆只要 1.3 秒。

### 原因（讀程式）

已發布表單的上傳 `_upload_published`（`kits/generic-forms-kit/src/backend/app/api/routes_generic_forms.py`）逐列呼叫共同資料入口 `entry.insert_record`（`kits/platform-core-kit/src/backend/app/form_data/entry.py`），整份檔案一個交易、最後才 commit。每一列：

1. `cache.mapping` 查一次 `form_tables` 與 `stations`（比對版本戳記）；
2. `SAVEPOINT`、`INSERT` 一列、`RELEASE`（為了把「鍵已存在」對到列號）；
3. 寫完立刻 `get_record` 讀回：再查一次 `cache.mapping`，再 `SELECT ... WHERE id = ? AND tenant_id = ? AND scope_code IN (...)`。上傳路由用不到讀回的結果。

第 3 步是隨筆數變慢的原因：上傳當下資料表的統計值還是空表（新發布的表或剛寫入大量資料、自動分析尚未執行；交易內未提交的列本來也不會反映在統計值），規劃器對這個查詢選 `(tenant_id, scope_code)` 索引再以 id 過濾，掃過同一租戶同一範圍的所有列，每列成本與表內（含本交易已寫入的）筆數成正比，整份檔案就是平方成長。統計值更新後同一查詢改走主鍵，0.015 毫秒。

逾時後仍寫完：伺服器端沒有逾時，也不因用戶端斷線而停止，整份處理完就 commit。程式中沒有 30 秒的設定：瀏覽器的 fetch 沒有逾時，nginx 範本沒設 `proxy_read_timeout`（預設 60 秒，逾時回 504 但後端照樣寫完）；VM 實測的 30 秒是測試用戶端自己的逾時。

工作式匯入（`kits/import-pipeline-kit/src/backend/app/services/import_v2.py`）同樣逐筆呼叫 `insert_record`，預期有同樣的成長，未量測。

### 證據（本機重現，只用合成資料）

做法：以 vertical-slice 的七個 Kit 從 97fb93e 組裝後端，在本機 Docker 的 `postgres:16.6-bookworm` 與 `python:3.12.8-slim-bookworm` 中，以發布服務建立一張五欄（唯一鍵 lot）的表，模擬上傳路由「一個交易逐列寫、最後 commit」。腳本在 session 暫存資料夾，未進 repo。數字是每 1000 列的秒數。

| 做法 | 2 萬列寫入空表 | 再寫 1 萬列（表內已有 2 萬） |
|---|---|---|
| 現行 `insert_record` | 57.5 秒；每千列 2.33 漸增到 3.73 | 32.4 秒；每千列 3.06 漸增到 3.57 |
| 只 INSERT | （5000 列 1.5 秒，每千列 0.30，持平） | |
| SAVEPOINT 加 INSERT，不讀回 | 18.9 秒，每千列 0.88 至 1.05，持平 | 9.6 秒，持平 |
| INSERT 加讀回（`get_record`） | 30.0 秒；每千列 1.07 漸增到 1.94 | |
| 一次查已存在的鍵，再每 1000 列一個多列 INSERT | 0.4 秒加 commit 0.04 秒 | 0.2 秒 |

`EXPLAIN ANALYZE`：同一交易內寫入 2 萬列後，讀回查詢走 `ix1`（tenant_id, scope_code），`Rows Removed by Filter: 19999`，約 1 毫秒；在已分析的 3 萬列表上走 `pkey`，0.015 毫秒。PostgreSQL 16.6。

### 建議修法（待 user 決定，未實作）

- 共同資料入口新增整批寫入（例如 `insert_records`）：先驗證全部列的型別；檔案內重複的鍵在 Python 端找出；以一個查詢（每 1000 個鍵一批）找出表內已存在的鍵；有任何錯誤就整份拒絕並列出列號（保持 D209 決定 7 的全有或全無、照列回報）；沒有錯誤才以多列 INSERT 寫入（明細表同樣整批）。不讀回、只查一次 mapping。檢查與寫入之間若被另一個上傳搶先寫入同一鍵，多列 INSERT 會因唯一索引失敗，這時整份回 409「鍵已存在，請重新上傳」，但無法指出列號（行為上的差別，需確認可接受）。
- 若只要先止住平方成長、改動最小：`insert_record` 加參數讓上傳路由不讀回，並只查一次 mapping。依上表約為每千列 0.9 秒持平（2 萬列約 19 秒），仍會碰到 30 秒或 60 秒的逾時上限，不建議只做這一步。
- 逾時後仍寫完：整批寫入後 2 萬列約 1 秒，問題實際消失；若仍要處理超大檔案，可再議（例如上傳頁送出後鎖定按鈕並說明「處理中請勿重送」，或大檔改走工作式匯入）。動 nginx 範本要先告知協調者。

會動到的檔案：`kits/platform-core-kit/src/backend/app/form_data/entry.py`（新增整批寫入）、`kits/generic-forms-kit/src/backend/app/api/routes_generic_forms.py`（`_upload_published`、`_insert_with_items` 改用整批）、視決定 `kits/import-pipeline-kit/src/backend/app/services/import_v2.py`；測試 `services/dbtests/test_entry.py`、`test_group_one.py`、`test_group_two.py`（整份拒絕、列號、檔案內重複鍵、明細），以及兩個 Kit 的單元測試。不動資料表結構，不需要結構版本檔。

未驗證：VM 上的數字沒有在本機以 HTTP 路由重量（本機量的是共同資料入口這一層，不含 pandas 讀檔與 HTTP）；工作式匯入未量測；整批寫入的方案只量了寫入速度，錯誤列號與並行搶寫的行為尚未實作與測試。

## 9. 畫面問題三項（併入 D214，2026-11-22 記錄，未修）

來源：協調者 2026-11-22 在 Chrome 經 ssh 轉埠操作 a2slice（4e38810 的畫面）所見。三項都不是 D216 造成的（D216 只改寫入方式，沒有改訊息文字與畫面）。user 決定「都照建議」：現在只記錄，與 D214 一起處理，不改程式。

1. 上傳被拒的訊息出現內部名稱：「欄位 field_2 的值不符合型別 integer」。應顯示欄位的顯示名稱（與紀錄清單的欄位標題一致）與業務語言的型別（例如「整數」）。
   - 訊息產生處（讀程式）：`kits/platform-core-kit/src/backend/app/form_data/definition.py` 第 126 行 `f"欄位 {spec.key} 的值不符合型別 {spec.type}"`，`spec` 是 `FieldSpec(key, type)`，沒有顯示名稱可用；`kits/platform-core-kit/src/backend/app/form_data/rows.py` 第 25 行另有一句 `值不符合型別 {field['type']}`。這兩句是共同資料入口的訊息，單筆寫入、修改紀錄、整批上傳都會用到，要改的話是在入口帶入顯示名稱，或由路由把欄位鍵換成顯示名稱。
2. 紀錄清單的欄位標題是英文欄位名，而且每次順序不固定。
   - 標題來自 `kits/generic-forms-kit/src/frontend/src/pages/formFields.ts` 的 `columnTitle`：在這個畫面命名的欄位顯示作者給的名稱，Kit 內附的表單顯示 label；欄位順序依 `fieldsOf(selected)`，即後端回的 `fields`（`routes_generic_forms.py` 第 166 行 `schema.record_fields`）。英文名稱與順序不固定的原因都還沒查，可能在欄位定義存放或回傳時沒有保留順序，D214 開工時先確認。
3. 表單清單沒有搜尋。
   - `FormsPage.tsx` 的表單清單只有逐項列出，沒有搜尋或篩選。表單多時找不到；要加的話是純前端過濾（名稱、代碼），不需改 API。

未驗證：以上位置與原因只讀程式，沒有在瀏覽器或測試中重現；第 2 項的原因未查。
