# 表單分級修改（待開發）

日期：2026-11-20
分支：`feature/form-tiered-edit`（基底 `feature/thesis-form-analysis-reproduction` c899f33），工作樹 `C:\Users\gslab\Desktop\composer-refactor-tiered-wt`
決議編號：D214（協調者確認，2026-11-18）；2026-11-22 寫入 decision-log
狀態：2026-11-22 開工，只做第一、二級。第 1 步（契約與決議）完成，待協調者審閱第 10 節後進第 2 步。（較早：user 於 2026-11-20 指示先記錄、列為待開發，先完成未完成的測試。）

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

（2026-11-22：第 1 題答「只做第一、二級」；第 3 題因此不用回答；第 2、4 題未回答，暫用協調者的預設，見第 10 節。）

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

## 10. 開工：第一、二級的契約與實作計畫（2026-11-22）

### 10.1 決定與預設

- user 於 2026-11-22 決定第一版只做第一、二級（協調者轉達）。第三級不做，後果照第 3 節：D209 第 3.3 節不推翻，第三級項目全部歸「需要工程師處理」；不需要排程元件，第 4 節第 3 題不用回答。
- 第 2、4 題 user 沒有回答，用協調者的預設，已寫進 D214 並標「協調者的預設、待 user 確認」：限制只加數值上下限與選項清單；執行者沿用能發布表單的那個權限。
- 讀程式確認權限是單一的：存草稿 `PUT /api/forms/{code}/schema` 與發布 `POST /api/forms/{code}/publish` 都在 `kits/generic-forms-kit/kit.contract.json` 的入口 `forms.design`（admin、manager）；`kits/platform-core-kit/src/backend/app/config/endpoint_permissions.json` 是 `{}`，沒有第二層。
- 契約：`docs/form-table-data-contract.md` 第 13 節。決議：`docs/decision-log.md` D214。
- `docs/executable-plan-contract.md` 不需要改：計畫的表單登錄（第 12 項 (o)）是以內容雜湊指名的另一份定義，與通用表單的對應仍未決；計畫的 guard 求值的是 artifact 屬性，不引用通用表單的欄位。

### 10.2 讀程式時發現、需要協調者知道的事

1. **guard 與運算式**：產出系統裡目前沒有會引用通用表單欄位的 guard 或運算式。會保存欄位引用的只有 `station-data-link-kit` 的 `form_links.rules`。所以第二級影響檢查的「引用」只涵蓋關聯；契約寫明之後若有 guard 引用欄位，須加進這項檢查。分析（`analytics-kit`）的欄位是每次查詢時帶的參數，不保存，不算引用。
2. **限制放在共同資料入口，會讓入口多出拒絕**（第 5 節「共同資料入口的既有行為沿用」）：既有的鎖列、`unchanged`、409 都不動；新增的是值不符上下限或選項、寫入停用欄位、修改時把必填改成空值這三種拒絕。原因：上傳（`routes_generic_forms.py`）、工作式匯入（`import_v2.py` 經 `insert_record`）、修改紀錄（`audit-edit-kit` 的 `routes_edit.py` 經 `update_record`）只有入口是共同的，放在路由要寫三份。其中「修改時檢查必填」是現況沒有的，若不要可拿掉，不影響其他部分。
3. **關聯的檢查跨 Kit**：`form_links` 屬於 `station-data-link-kit`，`generic-forms-kit` 與平台核心都不依賴它。做法是 `station-data-link-kit` 以既有的 `DB_CAPABILITIES` 註冊一項「哪些關聯引用這張表單的這些欄位」，發布服務查得到就用、查不到（未選用該 Kit）就當沒有關聯。不新增 Kit 相依。
4. 不需要新的資料表或欄位：屬性存在 `station_schemas.record_fields`（JSON）裡；影響檢查的結果寫進既有的操作紀錄與稽核事件。所以沒有結構版本檔。

### 10.3 實作計畫（第 2 步，待協調者看過）

Data-First 的順序，每項一個提交：

1. **定義**（`platform-core-kit/.../form_data/definition.py`）：`read_definition` 驗證四個屬性（13.2）；`FieldSpec` 加 `label`、`min`、`max`、`options`、`disabled`（皆有預設，既有呼叫不變）；新增 `check_value(spec, value)`，訊息用顯示名稱。
2. **分級**（新檔 `form_data/tiers.py`，純函式、不連資料庫）：`classify(published, draft)` 回每一項改變與級別；`impact(...)` 組影響檢查的查詢（筆數），結果有穩定的識別值（正規化後的雜湊）。
3. **入口**（`tables.py`、`entry.py`）：對照表多帶目前發布版本的欄位屬性（快取已在讀目前版本的 id，改為一併讀 `record_fields`；發布會加版本戳記，快取照舊重建）；`insert_record`、`insert_records`、`update_record` 依 13.3 檢查。
4. **讀檔**（`rows.py`、`routes_generic_forms.py` 的 `_map_row` 與 `_upload_published`）：停用欄位不讀、不檢查必填，檔案中的該欄進 `extras`。
5. **發布**（`publish.py`）：發布前分級；需要工程師處理的拒絕訊息改寫；第二級需要確認識別值，與重算結果不同回 409；被關聯引用的停用回 409 並列出關聯。
6. **關聯的引用查詢**（`station-data-link-kit`）：註冊 `db.form-links.fields-in-use`。
7. **路由**（`routes_generic_forms.py`）：`FieldDef` 加四個屬性，`set_schema` 存入；新增 `GET /api/forms/{code}/publish-check`（放在入口 `forms.design`）；發布路由接受確認識別值；操作紀錄與稽核帶影響結果。`kit.contract.json`、`config/registry/generic-forms-kit.json` 各加一項能力。
8. **畫面**（`FormsPage.tsx`，抽出 `PublishCheck` 元件與 `formFields.ts` 的純函式）：欄位編輯加上下限、選項、停用；發布前顯示分級與影響、要求確認；被擋下時說明原因。

第 3 步（第 7 節的缺口）與第 4 步（第 9 節三項）在第 2 步之後，各自一個或數個提交。

### 10.4 預計修改的檔案

- 平台核心：`kits/platform-core-kit/src/backend/app/form_data/definition.py`、`tables.py`、`entry.py`、`rows.py`、`publish.py`，新增 `tiers.py`。
- 通用表單：`kits/generic-forms-kit/src/backend/app/api/routes_generic_forms.py`、`kit.contract.json`、`config/registry/generic-forms-kit.json`、`src/frontend/src/pages/FormsPage.tsx`、`formFields.ts`，新增一個畫面元件。
- 關聯：`kits/station-data-link-kit/src/backend/app/services/form_links.py`（或同 Kit 的能力註冊處）。
- 工作式匯入：`kits/import-pipeline-kit/src/backend/app/services/import_v2.py` 只在它自己的必填判斷會把停用欄位當必填時才改（讀程式後確認）。
- 測試：`kits/platform-core-kit/tests/` 新增分級、定義、入口限制的單元測試；`services/dbtests/` 新增真的 PostgreSQL 上的影響筆數、關聯擋下、確認識別值過時、各入口的限制；`kits/generic-forms-kit/tests/` 畫面純函式的測試；HTTP 測試放 `services/dbtests/test_group_one.py` 或新檔。
- 不動：部署範本、安裝引擎、`system_init`、`selfcheck`、`form_*` 資料表的既有欄位；不加新相依。

### 10.5 測試與變異檢查

每個提交附：該層的單元測試、`services/dbtests` 全套（Docker 上的 PostgreSQL 16.6）、`npm.cmd test` 與 `npm.cmd run typecheck`；分級、限制檢查、影響筆數、確認識別值、關聯擋下各做變異檢查。沒跑的會寫明。只用合成資料。

### 10.6 第 1 步的驗證

這一步只改文件（契約第 13 節、D214、本節、第 4 節的狀態），沒有程式，沒有測試要跑。

### 10.7 協調者審閱（2026-11-22）

同意方向與 10.2 的 a 至 d（「修改時必填不能改成空值」保留，與第二級「選填改必填」一致）。依要求改契約第 13 節與 D214 四處：

1. 確認用的識別值不含筆數，只由改變的項目、各項級別、擋下的引用算出；發布的回應與操作紀錄帶發布當下重算的筆數。我同意：筆數不擋下，沒有必須被確認的理由。
2. 停用欄位的欄不靜默：上傳回應與匯入工作結果（`import_jobs.error_summary`，既有 JSON 欄）列出，值仍存 `extras`。
3. 上下限在定義 JSON 存成十進位字串，以 `Decimal` 比較，JSON 浮點數拒絕；測試要有 `0.1` 的邊界。
4. 改匯入欄名的後果（讀程式確認的現況）：必填欄位上傳頁整份 422「檔案缺少必填欄位：新欄名」、工作式匯入每列「必填欄位沒有值」，都改為加說明「匯入欄名已由舊改為新」；選填欄位舊欄名那一欄現況靜默存入 `extras`，改為照第 2 點列出。依檔頭找表單在改名後是否仍找得到，實作時以測試確認。

第 2 步的額外要求：入口與快取的提交要測試「發布新版本後下一次寫入用新限制」並做變異檢查；影響筆數查詢在 35 萬筆的表上量時間記在這裡；`generic-forms-kit` 與 `platform-core-kit` 不在檔案開頭匯入 `station-data-link-kit` 的模組（main 的 `services/package/kit-check.mjs`，切片分支還沒有）。

## 11. 第 2 步：第一、二級的實作（2026-11-22 至 23）

環境：Windows 開發機的 Docker Desktop，`postgres:16.6-bookworm` 與 `python:3.12.8-slim-bookworm`，以 vertical-slice 的 7 個 Kit 組裝後端（`services/package/e2e/vertical-slice/recipe.json`）。資料庫測試每次用新的資料庫：同一個資料庫跑第二次，會因表單代碼在整個部署唯一而有 3 項失敗，與改動無關。改動前的基準：Kit 單元測試（platform-core）138、資料庫測試 132。只用合成資料。

| 提交 | 內容 | 測試 | 變異 |
|---|---|---|---|
| 099e88d | 欄位定義：`min`、`max`（十進位字串轉 `Decimal`，JSON 浮點數拒絕）、`options`、`disabled`；`check_value`，訊息用顯示名稱 | Kit 166；資料庫 132 | 10 項全抓到（第一輪漏「下限以浮點數比較」，補上浮點分不出的邊界值後抓到） |
| f5e7e52 | 分級純函式 `tiers.py`：`classify`、`tier_of`、`fingerprint`（不含筆數）、`conditions` | Kit 189 | 17 項全抓到 |
| 372203d | 入口與快取：快取依版本戳記一併讀目前發布版本的定義；新增與修改都檢查限制；停用欄位不能寫入或修改；修改時必填不能改成空值；`services/dbtests/test_form_limits.py` | 資料庫 138 | 8 項全抓到，含「快取不依版本戳記重建」 |
| c07d49c | 讀檔：停用欄位不讀、該欄進 `extras`；上傳回應的 `stored_only` 與匯入工作的 `error_summary.stored_only` 列出停用的欄與改名前的舊欄名；缺必填欄時說明欄名已改 | Kit 225（含 import-pipeline 32）；資料庫 142 | 12 項全抓到（另有一項證明工作式匯入驗證步驟的英文分支只用在未發布的表單，原本加在那裡的程式已拿掉） |
| 9d25d12 | 發布閘門與關聯查詢：`publish(tiered=True, confirm=...)`、`check`；需要工程師處理的拒絕；停用被關聯引用（兩端都算）的欄位擋下；第二級要確認識別值；`db.form-links.fields-in-use` | Kit 226；資料庫 150 | 10 項全抓到 |
| 3ee43c8 | 路由：存草稿接受四個屬性（空白的上下限視為沒有）；`GET /api/forms/{code}/publish-check`（入口 `forms.design`）；發布接受 `confirm`、被擋下回 409 並帶目前的檢查；操作紀錄帶級別與筆數；契約與登錄檔各加一項 | 資料庫 153；`npm.cmd test` 結束碼 0（vitest 1095 通過、1 略過）；typecheck 0 | 9 項全抓到（第一輪漏「檢查路由不在入口」，補上只有 `forms.design` 的角色後抓到） |
| 7c549e2 | 畫面：欄位編輯加上下限、選項、停用；發布前顯示分級與影響並要求確認；上傳結果列出只保存的欄；`formFields.ts` 讓四個屬性來回不遺失（原本會在重新儲存時被丟掉，等於放寬）；`publishCheck.ts`、`PublishCheckPanel.tsx` | node 測試 11 項（`form-changes.test.mjs` 6、`form-fields.test.mjs` 5）；`npm.cmd test` 0；組裝後前端 `tsc -p tsconfig.app.json` 只有 repo 未安裝的 i18next 三個套件找不到 | 12 項全抓到 |

計畫的第 5、6 項合成一個提交（9d25d12）：關聯查詢照既有做法放在平台核心的 `app/core/db_capabilities.py`，在函式內才匯入 `station-data-link-kit` 的模型（找不到就當作沒有關聯），不是由 `station-data-link-kit` 自己註冊。平台核心與 `generic-forms-kit` 都沒有在檔案開頭匯入 `station-data-link-kit` 的模組。這項能力沒有宣告在任何 Kit 契約，所以 `/api/kit/call` 叫不到，只供發布服務使用。

### 影響筆數的量測（35 萬筆）

做法：同上的環境，一張五欄表單以 SQL `generate_series` 寫入 350,000 筆合成紀錄（2.5 秒），草稿同時含六項第二級修改（兩個欄位改必填、下限 0.5、上限 90、移除一個選項、停用一個欄位），以 `publishing.check` 量五次。筆數在一次掃表內以 `count(*) FILTER (WHERE ...)` 算出。腳本在 session 暫存資料夾，未進 repo。2026-11-23。

| 狀態 | 五次（秒） |
|---|---|
| 寫入後未分析（統計值是空表） | 0.26、0.07、0.07、0.07、0.07 |
| `ANALYZE` 之後 | 0.04、0.04、0.04、0.04、0.04 |
| 帶確認的分級發布（含重算一次） | 0.05 |

筆數與合成資料的預期相符（低於下限 1,750、高於上限 34,650、移除選項 116,667、停用欄位有值 175,000、改必填而為空 350,000 與 0）。量測時其他專案的容器 CPU 使用率都在 2% 以下。不到 1 秒，不需要回報。

### 未驗證與未做

- 畫面沒有在瀏覽器操作：只有純函式的 node 測試與型別檢查，元件本身（`PublishCheckPanel`、欄位編輯的輸入框）沒有渲染測試。
- 沒有選用 `station-data-link-kit` 的系統（關聯查詢回空清單那條路）：測試用的 7 個 Kit 含這個 Kit，沒有測到。
- 沒有在 VM 上以整套系統（nginx、容器）跑。

## 12. 第 3、4 步：舊版本紀錄的編輯視窗與三項畫面問題（2026-11-23）

環境與基準同第 11 節。

| 提交 | 內容 | 測試 | 變異 |
|---|---|---|---|
| 0cfa737 | 第 7 節的缺口：表單清單多回傳 `version_fields`（已發布與已停用的版本各自的欄位鍵）；編輯視窗依紀錄的 `schema_version_id` 只顯示那一版的欄位，停用的欄位不顯示；不知道版本時照舊依 values 的鍵。紀錄 API 形狀不變。`form-fields.test.mjs` 的 known gap 改為預期不列出 | node 13；資料庫 154 | 6 項全抓到 |
| 1119d96 | 第 9 節第 1 項：值不符型別的訊息改為「「數量」的值「abc」不是整數」（顯示名稱、收到的值、業務語言的型別）；工作式匯入被拒時的訊息補上欄名 | Kit 196；資料庫 80（四個相關檔） | 由新測試的完整字串比對涵蓋 |
| 1b3c898、043ef00 | 第 9 節第 3 項：表單清單上方加搜尋框，依名稱或代號、不分大小寫與前後空白（`matchingForms`） | node 15 | 4 項，第一輪漏「不分大小寫」，補上大寫的查詢後抓到 |
| 36eb056 | 第 9 節第 2 項 a（協調者確認是「列」的順序）：紀錄清單排序改為 `-created_at` 加識別鍵欄位遞增（`recordsSort`，只改前端；API 本來就接受多個鍵，伺服器最後一定加上紀錄 id）。資料庫測試：同一次上傳的 7 筆（created_at 相同）分三頁讀兩次，順序相同、不重複不遺漏，有識別鍵與沒有識別鍵的表單各一 | 資料庫 test_group_one、test_entry 通過 | 「拿掉伺服器最後的 id 鍵」沒有被抓到：7 筆的小表上 PostgreSQL 一直照存放順序回傳，試過在翻頁之間修改紀錄也一樣。這個保證來自 D209 起就有的 id 鍵（`entry.list_records`），不是這次改的；測試只證明現在的順序固定、翻頁不重複不遺漏 |
| b3171e0 | 第 9 節第 2 項 b（協調者選 b1）：欄位編輯加「顯示名稱」一欄，表頭、編輯視窗、上傳訊息都用顯示名稱；改欄位名稱時，顯示名稱原本與名稱相同就跟著改；顯示名稱與名稱不同時，該欄下方直接寫出「與欄位名稱「x」不同，表頭與訊息顯示「y」」。契約 13.4 補一段：「顯示名稱」就是 `label` | node 16；資料庫 test_group_one 24 | 3 項全抓到 |
| 5ad2b51 | 協調者要的「沒選用 station-data-link-kit 的系統」：這樣的系統組裝不出來（`generic-forms-kit`、`audit-edit-kit`、`import-pipeline-kit` 都依賴該 Kit，組裝器拒絕），所以改用單元測試讓該模型匯入失敗：關聯查詢回空清單、不碰資料庫；若是別的模組缺少則照樣丟出 | Kit 198 | 2 項全抓到 |

**d329381 那項測試反過來的原因**：原本測的是「畫面上改過名的欄位，編輯視窗顯示目前的名稱，不用第一次儲存時留下的標籤」，因為當時標籤在畫面上看不到也改不了。D214 起欄位編輯有「顯示名稱」一欄可看可改，紀錄清單、編輯視窗、上傳訊息都用同一個顯示名稱，所以改為以顯示名稱為準；舊資料中標籤與名稱不同的情況，編輯畫面會直接標出。

全部做完後：`npm.cmd test` 結束碼 0（vitest 1095 通過、1 略過，node 測試全過），typecheck 0；Kit 測試 230（platform-core 198、import-pipeline 32）；資料庫測試 157；組裝後前端 `tsc -p tsconfig.app.json` 只有 repo 未安裝的 i18next 三個套件找不到。

未驗證：畫面仍沒有在瀏覽器操作（接著在 VM 部署給協調者操作）；元件沒有渲染測試。

### VM 部署（2026-11-23，給協調者以瀏覽器操作）

- 測試 VM 192.168.200.63，Compose 專案 `t214`（容器 `t214-*`、資料卷 `t214_*`），資料夾 `~/t214`，埠 18093，網段 `10.255.93`（`EDGE_NETWORK_PREFIX`）。以 c3bc96b 組裝（vertical-slice 的 7 個 Kit），用 vertical-slice 腳本的副本（放在 session 暫存資料夾），只改專案名稱、資料夾、埠與網段，repo 內的腳本未改；`slice4`、`a2slice`、`s4-baseline` 沒有動。
- `slice_e2e`：92 of 92（run 5B1B）。
- D214 的冒煙檢查（暫存資料夾的 `d214_smoke.py`，經 nginx）：建表單、帶上限與顯示名稱發布、上傳三筆、收緊上限、影響檢查為第二級且 1 筆不符、未確認回 409、確認後發布且回應帶筆數、超過新上限的值以顯示名稱被拒、表單清單有兩個版本的欄位：10 of 10。
- 帳號：`admin`、`slice_alice`、`slice_bob`、`slice_probe`（合成，測試當場產生），密碼在 VM 的 `~/t214/private/accounts.json`（0600），訊息與 repo 都不寫。
- 移除：`ssh <vm> 'sh ~/t214/e2e/up.sh compose --profile init down -v --rmi local; docker run --rm -v $HOME:/h python:3.12.8-slim-bookworm rm -rf /h/t214'`。

### 協調者瀏覽器驗收後的五處修正（2026-11-23）

協調者以 Chrome 經 ssh 轉埠操作 t214（表單 DC58A66），主流程全部通過，要修五處：

| 提交 | 修正 | 測試 | 變異 |
|---|---|---|---|
| c17a554 | 1. 新欄位輸入欄位名稱時，顯示名稱被填入同樣的字（看起來仍是空的），接著輸入變成「grade等級」並被發布。改為：新欄位的顯示名稱保持空白（輸入框以欄位名稱作提示），儲存時才以欄位名稱補上；「名稱相同就跟著改」只用在已儲存、兩者相同的欄位。2. 「與欄位名稱不同」的說明改成一般說明文字的顏色，內容不變。4. 上傳頁的欄位對應不再列出已停用的欄位（`readColumns`） | node 18 | 3 項全抓到（第 2 項是顏色，沒有測試） |
| 74cea25 | 3. 需要工程師處理的清單「「數量」改型別：integer → string」改為「整數 → 文字」（欄位編輯用的字）。也檢查了影響檢查與拒絕訊息的其他項目：其他改變的說明都用顯示名稱與業務用語；`read_definition` 裡仍帶欄位鍵的訊息（型別不支援、唯一鍵不是欄位、欄位鍵重複）只在不經畫面送出時才會出現，畫面上的選單與檢查先擋下，沒有改 | Kit、資料庫 test_group_one | 1 項抓到 |
| d2da6af | 5. `test_another_missing_module_is_not_taken_for_a_missing_kit` 依賴組裝後才有的模組，在只有 platform-core-kit 的環境失敗。改為直接讓匯入關聯模型時丟出「別的模組不存在」，兩種環境都成立 | platform-core 198：組裝後的後端與只有 `kits/platform-core-kit/src/backend` 各跑一次 | 原有 2 項仍抓到 |

全套：Kit 230、資料庫 157、`npm.cmd test` 結束碼 0、typecheck 0、組裝後前端 tsc 只有 i18next。

協調者另外觀察到、不必改的一件事：把欄位型別改成文字並存草稿時，上限 50 從草稿消失，畫面沒有提示（`forSaving` 只送該型別可用的限制）。接著發布會因改型別而被拒（需要工程師處理），所以目前沒有實際影響；若之後允許某些型別改變，要先處理這個提示。

### 驗收完成與待辦（2026-11-23）

協調者複查五處全部通過，D214 驗收完成（f160a54）。分支不推送、不併入切片分支，等 user 決定。

VM 上的 `t214` 已移除：容器、資料卷（`t214_database`、`t214_files`、`t214_guard`、`t214_permissions`）、網路（`t214_data`、`t214_edge`）、專用映像（`t214-backend`、`t214-guard`、`t214-init`）與 `~/t214`（含帳號檔）。`s4-baseline`、`~/kv`、基礎映像、一個不屬於 t214 的匿名資料卷都沒動。剩下的 `<none>` 中間層與建置快取無法分辨屬於 t214 或 s4-baseline，清掉要用影響整台機器的指令，沒有做。

**待辦（協調者觀察，不在 D214 範圍）：有未發布草稿時，畫面顯示的是草稿的欄位。** DC58A66 已發布版本 6 的「數量」是整數，草稿版本 7 改成文字，上傳頁的欄位對應顯示「數量 文字」，伺服器卻照已發布版本檢查。原因：`GET /api/forms` 回傳的 `fields` 是最新的版本（含草稿，`list_forms` 用 `_latest_schema`，註解「the design screen edits」），畫面的 `recordFields = fieldsOf(selected)` 同時用在欄位編輯、上傳頁的欄位對應、紀錄清單的表頭與編輯視窗。這是 D214 之前就有的行為：來自 429f445（2026-11-17，D209 垂直切片的第一組），D214 沒有改它。影響不只上傳頁：草稿改了顯示名稱或停用欄位時，紀錄清單的表頭與上傳頁也會先顯示草稿的內容。修法方向：表單清單另外回傳已發布版本的欄位（例如 `published_fields`），上傳頁、紀錄清單與編輯視窗用它，欄位編輯仍用最新版本。

## 13. user 的決定與 D218（2026-11-23）

### user 的決定（協調者轉達）

user 於 2026-11-23 回「都照建議」，同意三項原為協調者預設的做法：

- (a) 欄位限制第一版只做上下限與選項（契約 13.2）。
- (b) 改表單沿用 `forms.design`（admin、manager），不依級別分角色（契約 13.6）。
- (c) 欄位編輯畫面加「顯示名稱」一欄，不開放中文欄位名（契約 13.4，第 12 節的 b1）。

已寫入 `docs/decision-log.md` 的 D214 與契約第 13 節。

更正：上次回報 VM 上 `s4-baseline` 三個容器「現在在跑」不對。2026-11-23 實際查到（`docker ps -a --filter name=s4-baseline`）：`s4-baseline-backend-1`、`s4-baseline-db-1`、`s4-baseline-fakepdf-1` 都是 `Exited (255) 7 days ago`。

### D218：有草稿時畫面讀哪一個版本

user 於 2026-11-23 同意修第 12 節最後的待辦，決議編號 D218（協調者給號）。契約第 14 節。

**讀「最新版本」與定義的地方，逐一判斷（2026-11-23 讀程式）。** 伺服器端不經表單清單，各自查 `station_schemas`：

| 位置 | 讀哪一個 | 判斷 |
|---|---|---|
| `routes_generic_forms.list_forms`、`set_schema` 的回應（`fields`、`item_fields`、`unique_key_fields`、`schema_version`、`status`） | 最新（含草稿） | 給欄位編輯，不變；另加 `in_use` |
| `routes_generic_forms._draft_of`（影響檢查、發布） | 最新的草稿 | 正確，要比對的就是草稿 |
| `routes_generic_forms._upload_published`、`_earlier_fields` | 發布；較早的各版 | 正確（較早的各版只用來找以前的匯入欄名） |
| `routes_generic_forms.upload_csv`（舊表）、`list_records`、`_version_fields` | `is_active`；發布與退役 | 正確 |
| `platform-core` `TableCache.mapping`（`tables.py`）、`publish.py`、`bundled.py` | 發布 | 正確；內附表單的草稿在同一個交易裡發布或整個復原，不會留下 |
| `platform-core` `db_capabilities.py`、`audit-edit-kit` `routes_edit.py`、`import_v2._get_active_station_schema_for_station` | `is_active` | 正確：發布時只有發布的版本 `is_active`（`publish.py` 第 233 至 236 行） |
| `import_v2.published_form`、`_former_names` | 發布；全部版本 | 正確（同上，全部版本只用來找以前的匯入欄名） |
| `station-data-link-kit` `form_links.record_fields` | 經 `TableCache`，發布 | 正確 |

畫面端讀 `GET /api/forms` 的地方：

| 位置 | 改讀 | 說明 |
|---|---|---|
| `FormsPage` 欄位編輯（`selectForm`、儲存後的 `setEditFields`） | 最新 | 不變 |
| `FormsPage` 內附表單的唯讀定義（欄位定義分頁） | 最新 | 不變，與欄位編輯同一頁 |
| `FormsPage` 上傳頁：欄位對應、明細欄名、必填說明、「開始上傳」是否可按 | `in_use` | 改 |
| `FormsPage` 紀錄清單：表頭、各欄的值（`loadRecords` 以欄位名稱取值）、明細欄名、排序用的識別鍵（`recordsSort`） | `in_use` | 改；排序鍵若取草稿改過的識別鍵，伺服器會收到不存在於發布版本的鍵 |
| `FormsPage` 編輯視窗（`editWindowFields`） | `in_use` | 改 |
| `FormsPage` 左側清單的「v版本」、欄位定義頁的「版本 N 為草稿」 | 最新 | 不變：說的就是草稿 |
| `generic-forms-kit` `DataflowPage`、`analytics-kit` `AnalyticsPage` | 只用代號與名稱 | 不受影響 |

**拿不準、沒有改的：** `services/frontend/base/src/pages/UploadPage.tsx`（基礎外殼的上傳頁）以 `schema_version !== null` 決定列出哪些表單，所以只有草稿的表單也會列出；選了它上傳會被伺服器以「這張表單尚未發布，還不能上傳資料」拒絕。這一頁不顯示欄位，不在「草稿欄位」的問題裡，但「只有草稿的表單不應出現可上傳的欄位」的精神可能也涵蓋它；它在基礎外殼、不在 generic-forms-kit，要不要改成看 `in_use`，請協調者決定。

**一個判斷（依程式，不是猜）：** 紀錄仍在舊 `generic_records`、沒有自己的表的表單（`query-traceability-kit` 種入，`is_active` 為真、`status` 仍是 draft），`published_version` 是 `null`，但舊的上傳路由照它的啟用版本收資料。`in_use` 照上傳路由的選法（`upload_csv`）取版本，所以這類表單的上傳頁照常顯示欄位，不會被當成「從沒發布」。

**提交：** b358911 契約第 14 節與 D218（含上面的清單）、a7555cc 表單清單與存草稿的回應加 `in_use`、8c8cf30 畫面改讀 `in_use`。

**測試（2026-11-23，本機 Docker，PostgreSQL 16.6）：**

| 項目 | 結果 |
|---|---|
| 資料庫測試新增 2 項：只有草稿時 `in_use` 為 `null`；發布後存草稿（改顯示名稱、停用、加欄位），`in_use` 仍是發布版本、存草稿的回應與清單一致、上傳照發布版本寫入；舊表（`is_active`、無自己的表）的 `in_use` 是啟用版本 | 全套 159 通過 |
| 後端變異 4 項（清單改回讀最新、存草稿的回應不帶、舊表回 `null`、有表時取最新的非退役版本） | 4 項全抓到 |
| 前端 `form-in-use.test.mjs` 4 項：上傳與紀錄、編輯視窗與排序、只有草稿、`FormsPage` 只在欄位編輯讀最新版本（讀原始碼列出每一處） | 通過，已加入 `npm.cmd test` |
| 前端變異 9 項（頁面六處各改回讀草稿、`inUse` 三種改法） | 9 項全抓到 |
| Kit 235（含 generic-forms-kit 的 5 項）、`npm.cmd test` 結束碼 0、typecheck 0、組裝後前端 tsc 只有 i18next 的 6 個錯誤 | 通過 |

**沒有驗證：** 沒有部署到 VM、沒有用瀏覽器看畫面（協調者說不需要 VM 就不部署）。「這張表單尚未發布，還不能上傳資料」的文字沒有測試抓（改回舊文字不會失敗）。

## 14. 基礎外殼的上傳頁只列可以上傳的表單（D218 的延伸，2026-11-23）

user 於 2026-11-23 同意改第 13 節拿不準的那一項（協調者轉達，不另給決議編號）。

**動手前查的：**

- 誰用這一頁：`services/frontend/base/src/pages/UploadPage.tsx` 只在選了 `upload-validation-kit` 時組進系統前端（`services/package/frontend.mjs` 的 `KIT_PAGES` 與 `UPLOAD_ONLY`），而組裝規定選它就一定要選 `generic-forms-kit`。沒有別的系統或 Kit 匯入這一頁；Composer 畫面讀 `/api/forms` 的是 `apps/composer-gui/src/live/previewApi.ts`，只用代號、名稱與欄位數，不經過這一頁。
- 誰供應表單清單：全 repo 只有 `generic-forms-kit` 的 `routes_generic_forms.py` 定義 `GET /forms`（掛在 `/api`）。預覽後端（`services/preview`）組裝的是同一支路由，不是另寫的假後端。`/api/factory/forms` 是另一條路徑，這一頁不讀。回應模型 `StationRead` 有 `in_use` 欄位，`list_forms` 每一列都給值（版本或 `null`），所以清單一定帶這個欄位。沒有找到不帶 `in_use` 的供應者，因此沒有需要回報的例外。
- 一個限制：前端只認 `null` 為不可上傳。若將來有後端回的清單整個沒有 `in_use` 欄位，這些表單會照樣列出（不會被藏），上傳時由伺服器決定收不收。

**改了什麼：**

- 契約第 14 節加一段：上傳頁以 `in_use` 是否為 `null` 決定列不列、空狀態、清單的唯一供應者。
- 新檔 `services/frontend/base/src/pages/UploadPageForms.ts`：`uploadableForms` 只留 `in_use` 不為 `null` 的表單。放在不含 JSX 的檔案，測試才能直接匯入。已加入 `UPLOAD_ONLY`，沒選上傳 Kit 時不進系統前端。
- `UploadPage.tsx` 改用它，取代 `schema_version !== null`。
- 空狀態沿用該頁原有的 `<p role="status">` 與語系鍵 `uploadImport.noForms`，只改文字：「目前沒有可以上傳資料的表單。表單要先在「通用表格」定義欄位並發布，才會出現在這裡。」英文同步。
- 紀錄仍在舊 `generic_records` 的表單（`in_use` 是啟用版本）照常列出，與它的上傳路由一致。
- decision-log 只在 D218 那一列補一句，沒有動列的順序。

**提交：** 1e429c0 契約、87b2daa 上傳頁與測試、24a57bc decision-log。

**測試（2026-11-23，本機）：**

| 項目 | 結果 |
|---|---|
| 新增 `services/package/tests/upload-page-forms.test.mjs` 4 項：只有草稿的表單不列（雖然有 `schema_version`）、舊表照列、全部不可上傳時頁面顯示空狀態且文字說到發布、頁面經 `uploadableForms` 而不再看 `schema_version`（讀原始碼） | 通過，已加入 `services/package/tests/index.js` |
| 變異 6 項：`uploadableForms` 改看 `schema_version`、頁面改回 `schema_version !== null`、頁面不過濾、`UploadPageForms.ts` 拿出 `UPLOAD_ONLY`、中文空狀態改回舊文字、空狀態拿掉 | 6 項全抓到（各 1 至 2 項失敗），還原後 16 項全過 |
| `node --test services/package/tests/index.js` | 84 通過、0 失敗 |
| `npm.cmd run typecheck` | 結束碼 0 |
| `npm.cmd test` | 結束碼 0（vitest 1095 通過、1 略過，略過的那一項不是這次加的；generic-forms 的 node 測試 22 通過） |
| 組裝後前端（最小組合含上傳 Kit）以 `tsconfig.app.json` 跑 tsc | 只有 i18next 找不到的 6 個錯誤，與 D218 時相同；新檔與匯入沒有錯誤 |

**沒有驗證：** 沒有部署到 VM、沒有用瀏覽器看畫面（不需要 VM，所以沒有部署）。沒有跑資料庫測試：這次沒有改後端，`in_use` 為 `null` 的回應已由第 13 節的資料庫測試涵蓋。英文空狀態只檢查有沒有說到 publish，沒有逐字檢查。
