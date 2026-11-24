---
kitId: upload-validation-kit
kitVersion: c4b2b7b-ui.1
role: mis
status: draft
sources:
  - kits/upload-validation-kit/manifest.json
  - kits/upload-validation-kit/kit.contract.json
  - kits/upload-validation-kit/src/backend/app/api/routes_upload.py
  - kits/generic-forms-kit/src/backend/app/api/routes_generic_forms.py
  - kits/form-analysis.kit-manifest.json
  - kits/upload-validation-kit/src/frontend/src/pages/UploadPage.tsx
---

## 用途

「檔案上傳」頁的後端：先預覽 CSV 檢查結果，再確認寫入。預覽與匯入實際走通用表單的介面，所以本功能需要「通用表單」，後者又需要「稽核與修正」；這兩項相依已在 Kit 目錄宣告，只選必要功能即可組出系統包並安裝。

## 前置條件

相依系統基本功能與入口權限。使用者至少要能讀取表單並匯入資料。使用者要有表單與欄位定義才能上傳。

### 進階
manifest 要求 python，安裝順序為 40。

## 可設定項目

沒有必須設定的項目。

### 進階
宣告環境設定 VALID_MATERIALS_CSV、VALID_SLITTING_MACHINES_CSV；本次沒有驗證它們的作用，允許值與預設值尚未提供。

## 操作步驟

驗收時先在「通用表格」發布一張表單，再用兩個小 CSV：兩列都正常的檔案，預覽應顯示「共 2 列，檢查通過，可匯入 2 筆紀錄」，此時「紀錄查詢」仍是 0 筆，按「匯入 2 筆」後才有 2 筆；含一列型別錯誤與一列鍵已存在的檔案，預覽應顯示「2 列無法匯入」並列出兩列的列號與原因，沒有匯入按鈕，紀錄筆數不變。這些步驟由 `services/package/e2e/pages/specs/03-upload.spec.mjs` 在測試機上自動操作。

紀錄仍在舊資料表的表單沿用原來的逐列規則：三列的小 CSV（一列型別錯誤）預覽顯示「可匯入 2 筆、有錯誤 1 筆」，匯入後「新增 2 筆」，再預覽同一檔案顯示「重複 2 筆、可匯入 0 筆」。

## 輸入輸出

已發布的表單：預覽與匯入都是 POST /api/forms/{代號}/upload，預覽另帶表單欄位 dry_run=true。預覽與匯入由同一段程式判斷，預覽在最後復原而不寫入，也不留操作紀錄；帳號有多個資料範圍時帶 scope_code。可寫入的資料範圍由 GET /api/forms/{代號}/upload-scopes 取得。

紀錄仍在舊資料表的表單：預覽為 POST /api/forms/{代號}/import/preview，匯入為 POST /api/forms/{代號}/import/commit。預覽只回傳摘要、錯誤列與最多 10 列可匯入資料，不寫入。這兩條路由拒絕已發布的表單。

### 進階
consumes 宣告 import.job.create 與 db.tenants.read。

## 常見錯誤與復原

- 只有欄名沒有資料列的檔案：已發布的表單預覽回 0 筆，頁面說明檔案裡沒有資料列；舊資料表的表單顯示 0 筆的摘要與「沒有可匯入的資料」。真正的二進位檔會回 422。
- 預覽或匯入進行中，表單、檔案與資料範圍都不能改，按鈕不能再按；所以匯入送出的一定是剛才預覽的那一份。
- 取不到可寫入的資料範圍（連線失敗或被拒絕）時頁面說明原因，不能預覽；重新選擇表單會再問一次。帳號沒有任何資料範圍時頁面直接說明，不能預覽。
- 型別錯誤訊息使用「整數、數值、是否、日期」，不是型別代碼。
- 這些匯入不會出現在「資料分析」的「上傳紀錄」清單。
- 日誌位置與整批復原尚未提供。
