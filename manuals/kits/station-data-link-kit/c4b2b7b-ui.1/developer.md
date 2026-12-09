---
kitId: station-data-link-kit
kitVersion: c4b2b7b-ui.1
role: developer
status: draft
sources:
  - kits/form-analysis.kit-manifest.json
  - kits/station-data-link-kit/manifest.json
  - kits/station-data-link-kit/kit.contract.json
---

## 用途

provides.db 宣告 db.tables.resolve、db.forms.list、db.records.search、db.records.trend；provides.api 為已發布表單之間的關聯：form-links.list、form-links.create、form-links.delete、form-links.records（D209）。

## 前置條件

consumes.db 為 db.tenants.read。基線套件清單依賴 platform-core-kit 與 tenant-auth-kit；不得將舊權限相依視為已完成替代串接。

## 可設定項目

manifest.runtimeEnv 為空。功能清單有站點模型及相容層宣告；本 Kit 未提供 src，無法由此確認設定的執行行為。

## 操作步驟

表單關聯的資料表是 form_links，路由在 routes_form_links.py，規則檢查與依關聯取紀錄在 services/form_links.py；紀錄一律經共同資料入口讀取，不得自行查詢表單的資料表。內附表單的定義放在 app/form_definitions/，由初始化呼叫發布服務。設定交付包帶入的關聯（D256）由 services/delivered_links.py 處理：read_delivered 嚴格讀取 app/form_links_delivered/form-links.json（鍵必須完全相符；沒有檔案時回 None，apply_delivered_links 隨即結束、不開交易，links 為空清單時才會刪除先前交付帶入的關聯），plan 是比對交付與現有關聯的純函式，apply_delivered_links 在一筆交易內、取得以租戶為鍵的 advisory lock 後檢查並寫入，由系統包的 system_init.py 在交付表單發布之後呼叫。form_links.created_by（結構版本 station_data_link_kit_0004）標記來源：composer-delivery 為交付帶入，空值為現場建立；只有前者會被初始化更新或刪除。舊的 station_links 與 /api/dataflows/links 屬通用表單功能，不得為已發布的表單新增對它們的依賴。其餘模型與服務的擴充與測試步驟尚未提供；其他 Kit 應依公開 capability 契約接續。

## 輸入輸出

資料 capability 的參數及回傳結構尚未提供。

## 常見錯誤與復原

錯誤碼、復原及測試程序尚未提供。

