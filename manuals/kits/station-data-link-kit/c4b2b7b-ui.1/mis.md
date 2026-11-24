---
kitId: station-data-link-kit
kitVersion: c4b2b7b-ui.1
role: mis
status: draft
sources:
  - kits/form-analysis.kit-manifest.json
  - kits/station-data-link-kit/manifest.json
  - kits/station-data-link-kit/kit.contract.json
  - kits/generic-forms-kit/src/frontend/src/pages/DataflowPage.tsx
---

## 用途

儲存兩張表單之間以欄位串聯的資料流連結，供「資料查詢」追溯使用。畫面「資料流管理」由通用表單功能提供。

## 前置條件

相依系統基本功能與入口權限。至少兩張表單才能建立連結。

### 進階
manifest 要求 Python，安裝順序為 30。

## 可設定項目

manifest 的執行環境變數清單為空，沒有需要設定的項目。連結以資料流名稱、上游表單代號與下游表單代號識別。

## 操作步驟

驗收時建立兩張表單與一條連結：在「資料流管理」新增（上游表單、下游表單、兩邊的欄位），清單應出現「欄位A → 欄位B」；再用連結查詢介面核對。

## 輸入輸出

連結的新增、列出（可依資料流名稱篩選）與刪除走 /api/dataflows/links；資料流名稱留空時使用 default。

### 已發布表單之間的關聯（D209）
已發布到自己資料表的表單改用另一組介面（目前沒有畫面），不使用上面的資料流連結：查詢（GET /api/form-links，可帶 flow_code）、建立（POST /api/form-links：來源表單、目的表單、流程代碼、規則、序號）、刪除（DELETE /api/form-links/{link_id}）、依關聯取相連的紀錄（GET /api/form-links/{link_id}/records/{record_id}，direction 為 forward 或 backward）。規則是「來源表單的紀錄欄位等於目的表單的紀錄欄位」的配對清單，全部成立才算相連；只能用表單定義的紀錄欄位，用到明細欄位、定義以外的欄位或型別不同的兩個欄位會被拒絕。同一條流程內形成循環的關聯會被拒絕；同一對表單可在不同流程或以不同序號建立多筆。取相連的紀錄時兩端都限制在登入者的資料範圍內：起點紀錄不在範圍內時的回應與紀錄不存在相同，範圍外的紀錄不會出現也不計入筆數；任一邊的值為空就不相連；符合的紀錄全部回傳。預設可查看的角色是 admin、manager、operator、audit，可設定的是 admin、manager。

### 內附表單
本功能內附一張 P2 表單的定義（只有欄位定義，沒有資料）：紀錄欄位為批號與收卷機號（兩者合為唯一鍵），其餘為明細欄位。安裝的初始化步驟會以與畫面相同的發布動作建立它的資料表；重複執行初始化不會重複發布。

## 常見錯誤與復原

- 下拉清單為空：尚未建立表單。
- 新增成功沒有提示，以清單出現新列為準。
- 本次沒有驗證欄位名稱不存在時的行為，也沒有驗證刪除表單後連結的去向。
- 建立表單關聯回覆「找不到已發布的表單」：兩端都必須是已發布的表單。
