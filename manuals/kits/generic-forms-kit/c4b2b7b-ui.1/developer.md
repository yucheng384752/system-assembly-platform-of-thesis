---
kitId: generic-forms-kit
kitVersion: c4b2b7b-ui.1
role: developer
status: draft
sources:
  - kits/generic-forms-kit/kit.contract.json
  - kits/generic-forms-kit/manifest.json
  - kits/generic-forms-kit/src/backend/app/models/station.py
  - kits/generic-forms-kit/src/backend/app/api/routes_generic_forms.py
  - kits/generic-forms-kit/src/backend/app/api/routes_form_records.py
  - kits/generic-forms-kit/src/frontend/src/pages/FormsPage.tsx
---

## 用途

### 契約宣告
forms.list：GET /api/forms；forms.records.list：GET /api/forms/{code}/records；form-records.list、form-records.get、form-records.items.list：GET /api/form-records/{station_id}、/{record_id}、/{record_id}/items；forms.publish：POST /api/forms/{code}/publish；另宣告 db.forms.list、db.records.search。API 與現有來源相符；資料 capability 的 adapter 在本 Kit 尚未提供可核對實作。

目前原始碼另實作建立／刪除表單、儲存 schema、上傳、匯入預覽／提交、背景工作查詢及 dataflow links，列於 kit.contract.json 的 entryPoints，未全部列於 provides.api。

## 前置條件

consumes.db 宣告 db.tenants.read、db.edit-reasons.validate；set_schema 直接呼叫後者。模型 Station、StationSchema、StationLink 分別保存站點、版本及關聯；尚未發布的表單其紀錄在 GenericRecord。已發布的表單經 platform-core-kit 的共同資料入口（app.form_data）讀寫自己的資料表，並依呼叫者的資料範圍過濾。

## 可設定項目

FieldDef 包含 name、type、fieldKey、label、required、is_key、sourceName。fieldKey 由系統在欄位第一次儲存時指定，之後的版本沿用；畫面對已知欄位回傳它，新欄位不帶。SchemaIn 要求 fields 與 reason_id。原始碼另讀 GENERIC_FORMS_ASYNC_THRESHOLD_MB（預設 1），manifest.runtimeEnv 未列出。

GET /api/forms 每張表單回傳最新版本（草稿或已發布）的 fields、status、published_version、has_items，以及 item_fields（明細欄位定義，格式同 fields，沒有明細時為 null）與 unique_key_fields（唯一鍵的欄位鍵）。Kit 內附的表單欄位只有 fieldKey、sourceName、label、type、required，沒有 name 與 is_key；畫面以 fieldKey 作為欄名、以 unique_key_fields 判斷識別鍵、以 item_fields 的 label 作為明細欄名。

## 操作步驟

PUT /api/forms/{code}/schema 只建立草稿（status 為 draft、is_active 為 false），不影響紀錄。POST /api/forms/{code}/publish 發布最新的草稿，是唯一建立或變更表單資料表的動作；之後的版本只能新增欄位，刪除欄位、改型別、更改唯一鍵或增減明細回 422。帶明細的表單（has_items）對 PUT schema 回 409：這條路由只能描述紀錄欄位，存下的草稿會沒有明細且永遠無法發布。

FormsPage 呼叫 POST /api/forms/{code}/upload。表單已發布時走共同資料入口，整份全有或全無。帶明細的表單（item_fields 不為 null）以 platform-core-kit 的 app.form_data.rows.plan 把列分組成紀錄與明細，與 import-pipeline-kit 的工作式匯入是同一個函式（契約第 11 節第 1 題）：有任何一列讀不出來時不嘗試寫入、逐列回報；鍵已存在時該紀錄的每一列各回一筆。imported 沿用舊語意（帶明細的表單是列數，其他表單是紀錄數）；另有 imported_records（寫入的紀錄數）與 imported_items（寫入的明細列數，沒有明細的表單為 0），畫面讀這兩個。後端另有 /forms/{code}/import/preview、/import/commit 與 /import-jobs/{job_id}；後者工作狀態為單一程序記憶體字典。關聯 API 禁止自連及同流程循環；任一端為已發布表單時 /api/dataflows/links 回 409，改用 /api/form-links。

## 輸入輸出

尚未發布的表單：一般上傳回傳 total、imported、skipped、errors；預覽回傳 preview_rows、duplicate_count、valid_count；提交回傳 error_count 與可選 job_id；GET /api/forms/{code}/records 回傳 total、page、page_size、records。

已發布的表單：上傳成功回傳 total、imported（skipped 為 0）；有任何一列不能寫入時不寫入任何一列，回 409（全部是鍵已存在）或 422，detail 為 {message, errors: [{row, errors}]}；allow_duplicate 為真時回 422。GET /api/forms/{code}/records 回 409。紀錄由 GET /api/form-records/{station_id} 讀取（limit、offset、sort），回傳 total、records，每筆含 id、scope_code、schema_version_id、values（以 fieldKey 為鍵）、extras；明細由 /{record_id}/items 讀取，回傳 items，每筆含 id、row_no、values、extras，依 row_no 排序。

## 常見錯誤與復原

表單不存在回傳 404、重複代號回傳 409、尚未發布（沒有使用中的欄位定義）就上傳或 CSV 無法解析回傳 422；前者的 detail 是給使用者看的中文說明，不含路由。已發布表單的紀錄路由：無法判斷資料範圍回 403；表單不存在、紀錄不存在或在範圍外回 404（後兩者回應相同）；沒有明細的表單讀取明細回 422。DELETE /api/forms/{code} 只刪尚未發布的表單（連同舊式紀錄），還原尚未提供；form_tables 有登記的表單與 has_items 的內附表單回 409，資料表與紀錄都不動；擴充需核對版本與來源欄位對應。

資料庫層的測試在 services/dbtests（需要真實的 PostgreSQL），不在本 Kit 的 tests 目錄。
