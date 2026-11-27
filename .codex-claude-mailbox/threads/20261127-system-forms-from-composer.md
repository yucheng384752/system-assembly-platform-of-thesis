---
id: 20261127-system-forms-from-composer
title: Composer 的表單自動建立到產出的系統（D229）
status: in_progress
owner: claude
reviewer: coordinator
updated: 2026-11-27
---

# Composer 的表單自動建立到產出的系統（D229）

派工：協調者「專案下一步方向與任務分派」，user 2026-11-27 指示交給 account2。分支 `feat/system-forms-from-composer`（自 `main` 0d5aa8a），worktree `composer-refactor-worktrees/system-forms`。

## 2026-11-27 計畫（寫程式前）

### 現況

- 流程文件 `composer-aov-list` 的 `forms`（schema `$defs/formsV4`）已帶齊需要的內容：
  - 表單：`id`（`^[a-z0-9-]+$`，最長 100）、`name`、`fields`。
  - 欄位：`id`、`name`、`type`（text、integer、decimal、boolean、date）、`required`、`isKey`、`sourceName`（D228）、`validation`（minimum、maximum、maxLength、allowedValues、minimumDate、maximumDate）。
- 設定交付包把流程文件放在 `aov/workflow.aov.json`；`merge-delivery.mjs` 把它原樣放進系統包的同一路徑（角色 `delivery-workflow`）。
- 系統初始化（`services/package/templates/system_init.py`）只呼叫 `publish_bundled`，發布 Kit 內附的表單（`app/form_definitions/*.json`）。Composer 的表單沒有任何一段會建立；第 8、9 節的量測靠 `load_forms.py` 呼叫畫面的 API 建立。
- `publish_bundled` 的重複執行規則是「與已發布版本不同就存新版本並發布」。這不適合 Composer 的表單：現場在畫面上改過的定義，下次初始化會被交付包的定義蓋掉（完成條件第 3 項）。

### 做法

1. **組裝時轉成系統的表單定義（JS，`services/package/merge-delivery.mjs` 與新檔 `services/package/delivered-forms.mjs`）**
   - 合併交付包時，若 `aov/workflow.aov.json` 有 `forms`，每張表單轉成一個定義檔 `backend/app/form_definitions_delivered/<code>.json`，格式與 Kit 內附的定義相同（`{code, name, recordFields, itemFields: null, uniqueKeyFields}`，欄位為契約 7.1 的單一格式），記入 `system-manifest.json` 的檔案清單（角色 `delivered-form`）與 `delivery.forms`（代碼與 SHA-256）。
   - 放在 `backend/` 底下，是因為後端映像只複製 `backend/`；初始化在後端映像內執行。
   - 沒有表單的流程文件（或交付包沒有流程文件）：一個檔都不加，`system-manifest.json` 與現在位元組相同。
2. **對應規則（資料契約）**

| Composer | 系統的欄位定義 | 說明 |
|---|---|---|
| 表單 `id` | `code` | 原樣。超過 20 字元就拒絕（系統代碼上限 20）。小寫，不會與 Kit 內附的 P1、P2、P3 撞名 |
| 表單 `name` | `name` | 原樣 |
| 欄位 `id` | `fieldKey` | 連字號換成底線（`field-3` 變成 `field_3`）。不合系統欄位鍵規則（小寫英文字母開頭，最長 48）或轉換後重複就拒絕。用欄位 id 而不用順序，是為了日後版本插入欄位時，舊欄位的鍵不變 |
| 欄位 `name` | `label` | 顯示名稱 |
| `sourceName` | `sourceName` | 有填就用；沒填就是欄位名稱（D228：沒填就與欄位名稱相同） |
| `type` | `type` | text→string，其餘同名 |
| `required` | `required` | 原樣 |
| `isKey` | `uniqueKeyFields` | 依欄位順序；可以沒有（系統允許沒有唯一鍵） |
| `validation.minimum`、`maximum` | `min`、`max` | 只限數字欄位，寫成十進位文字（契約 13.2） |
| `validation.allowedValues` | `options` | 只限文字欄位 |
| `validation.maxLength`、`minimumDate`、`maximumDate` | 無 | 系統的欄位定義沒有這三種規則（契約 13.2 只有數字上下限與文字選項）。暫定：組裝時拒絕並列出表單、欄位與規則，不靜默丟掉。**待決，見下方問題 1** |

3. **初始化時發布（Python，新檔 `kits/platform-core-kit/src/backend/app/form_data/delivered.py`，`system_init.py` 在 `publish_bundled` 之後呼叫）**
   - 發布走同一個發布服務（D209、D214 的分級規則照舊），不自己建表。
   - 每個由交付包建立的版本，記 `created_by = "composer-delivery"`、`reason_text = "delivery sha256:<定義的 SHA-256>"`，作為「上次依哪一份定義建立」的紀錄。畫面建立的版本，`created_by` 是操作者，不會混淆。
   - 規則（先全部檢查，有衝突就整批不寫、列出所有衝突的表單後失敗；沒有衝突才逐張寫入）：

| 情況 | 做什麼 |
|---|---|
| 系統裡沒有這個代碼 | 建立並發布 |
| 有，且交付包的定義與上次建立時相同 | 不動（現場改過也不動） |
| 有，交付包的定義變了，現場沒改過（已發布的就是上次交付包建立的版本，之後沒有別的版本或草稿） | 存新版本並發布，受 D214 規則限制；被拒絕時失敗並指出表單 |
| 有，交付包的定義變了，現場改過 | 衝突：失敗並指出表單，不覆寫 |
| 有，但不是交付包建立的（畫面建立或 Kit 內附的同代碼） | 衝突：失敗並指出表單 |

   - 重啟不會重新執行初始化；升級（D213）會執行，規則同上。
4. **測試與驗證**
   - `services/package/tests/merge-delivery.test.mjs`：
     - 有表單時轉出定義並記入清單。
     - 沒有表單時系統包與現在相同。
     - 不支援的規則、過長的代碼、無效的欄位鍵都會被拒絕，而且不寫入任何東西。
   - `services/dbtests/test_delivered_forms.py`（PostgreSQL）：
     - 第一次安裝會發布。
     - 重跑不重複建立。
     - 現場改過、交付包未變時，保留現場的版本。
     - 現場改過、交付包變了，失敗並指出表單，所有表單都不變。
     - 代碼被畫面建立的表單佔用時，失敗。
     - 只加欄位的新版交付包，會存新版本。
   - 端對端（完成條件 1、2）：
     - `deploy.sh` 加一個選用的 `PT_DELIVERY`（解開的交付包目錄）：組裝與打包前端之後先合併交付包，再送上測試機。
     - 交付包用的流程文件取自走查交付包（`docs/verification/composer-walkthrough-source-system/output/`），三張表單換成第 9 節「照提醒修改」的定義。
     - 部署 base，不跑任何建表腳本，直接上傳去識別化資料，對照第 9 節的 126 檔（628 筆）。
     - 交付包是依 manifest 格式以腳本組成，沒有經過 Composer 畫面；這一點會寫在未驗證的部分。
5. **文件**：`docs/decision-log.md` 的 D229、`docs/project-spec.md` 對應段落、本 thread 的結果。

### 不需要的事（計畫內確認）

- 沒有新增依賴。
- 流程文件與交付包都不升版本：用的是已有的屬性。
- 不改基線 Kit 原有的檔案：
  - `delivered.py` 是 D209 新增的 `form_data/` 底下的新檔。
  - `system_init.py`、`merge-delivery.mjs`、`deploy.sh` 都是本專案自己的檔案。
  - `bundled.py` 不改，Kit 內附表單的規則照舊。

### 問題（已送協調者）

1. 系統沒有對應的三種驗證規則（`maxLength`、`minimumDate`、`maximumDate`）。暫定組裝時拒絕。另一個做法是照樣發布、在系統包裡列出未帶入的規則。要哪一種？若要系統支援這三種規則，是另一件事（改契約 13.2）。
2. 在 `kits/platform-core-kit/.../form_data/` 新增 `delivered.py`：這個資料夾是 D209 為本專案新增的，不是基線原有的檔案，我判斷不算「修改基線 Kit 副本」，請確認。
