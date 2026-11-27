---
id: 20261127-system-forms-from-composer
title: Composer 的表單自動建立到產出的系統（D229）
status: ready_for_review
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

## 2026-11-27 協調者對計畫的回覆（摘要）

- 問題 1：照暫定做法，組裝時拒絕；寫成容易換成「發布並列出未帶入規則」的單一位置。讓系統支援這三種規則不在 D229 內，列為後續。
- 問題 2：`form_data/delivered.py` 不算修改基線 Kit 副本（`form_data/` 是 56c61f4、D209 新增的）；在 `kits/BASELINE.md` 補一行。
- (a) 第三級以上的差異不可強行發布，與衝突同樣處理，要有測試。
- (b) 確認顯示名稱有帶進定義；欄位鍵顯示在畫面的問題（TODO.md 第 13 項）不在 D229 內，寫進未驗證或後續項目。
- (c) 確認流程文件實際的 id 符合代碼的限制，不符合時不得靜默改寫。

## 2026-11-27 結果

### 做了什麼

- `services/package/delivered-forms.mjs`（新）：流程文件的表單轉成系統的表單定義，對應規則同計畫。
  - 所有問題一次列出才拒絕。
  - 不支援的規則由 `UNSUPPORTED_RULES`（目前 `'refuse'`）決定；改成 `'list'` 時，表單照樣帶出，規則記在 `system-manifest.json` 的 `delivery.notCarried`。這是唯一要改的地方（問題 1）。
- `services/package/merge-delivery.mjs`：併入交付包時呼叫上面的轉換。
  - 定義檔放在 `backend/app/form_definitions_delivered/<代碼>.json`，角色 `delivered-form`，代碼與 SHA-256 記在 `delivery.forms`。
  - 沒有表單時不加任何檔案或欄位。
  - 所有檢查都在寫入任何檔案之前做完。
- `kits/platform-core-kit/src/backend/app/form_data/delivered.py`（新）：`publish_delivered`，規則同計畫。
  - 交付的定義變了、現場沒改時，以 D214 的 `classify` 判斷等級，只有全屬第一級才發布；第二級（例如改為必填、收緊上下限）與工程師級（刪欄位、改型別、改唯一鍵）都當衝突，並以 `describe` 寫出差異（要求 (a)）。
  - 第二級也擋下是 Claude 的判斷：安裝時沒有人能看與確認影響檢查，強行發布等於跳過 D214 的保護。若要放行第二級，改 `_plan` 的 `tier_of(changes) != 1` 一處即可。
- `services/package/templates/system_init.py`：在 `publish_bundled` 之後呼叫 `publish_delivered`。
- `services/package/e2e/pages/deploy.sh`：選用的 `PT_DELIVERY`。Recipe 取自交付包，必須是 `pt-<組合>` 而且 Kit 相同；打包前端後先併入交付包再送上測試機。
- `docs/verification/system-forms-from-composer/`：`make_delivery.py`（產生驗證用的交付包）、`upload_only.py`（只檢查與上傳，不建立任何表單）、`results/upload.json`。
- `kits/BASELINE.md` 一行（問題 2）、`docs/decision-log.md` D229、`docs/project-spec.md` §12。
- 要求 (c)：系統對表單代碼沒有字元格式的限制，只有 1 到 20 字、前後不可有空白（`bundled.read_bundled` 與 `stations.code` 的長度）。`form-1` 這種含連字號的 id 可以用，測試機上實際以 `form-1`、`form-3`、`form-7` 上傳成功。超過 20 字的 id 在組裝時拒絕並指出表單，不改寫。
- 要求 (b)：顯示名稱帶進定義的 `label`。測試機上被拒絕的檔案，訊息顯示的是「Slitting machine」「last A size」，不是欄位鍵；其他畫面是否顯示欄位鍵沒有逐頁看過（見未驗證）。

### 驗證

| 項目 | 結果 |
|---|---|
| `services/package/tests/merge-delivery.test.mjs` | 12 通過（新 5 項：轉換與清單、沒有表單時不變、不支援的規則、不能用的代碼或欄位鍵、上下限與可選值的限制） |
| `services/dbtests/test_delivered_forms.py`（測試機，PostgreSQL 16.6） | 8 通過：第一次發布、重跑不重複、現場改過且交付未變時保留、現場改過且交付變了時失敗且整批不寫、代碼被占用、只加欄位會發布新版本、第二級與工程師級的變更會失敗並寫出差異、沒有表單時不做事 |
| 變異檢查 | 拿掉「現場改過」的判斷，或拿掉等級判斷，各自讓對應的測試失敗 |
| 資料庫測試全套 | 第一次完整執行 180 項中 176 通過，失敗的 4 項都是交付表單的測試：表單代碼在整個部署須唯一，測試卻共用同一個代碼。改成每個測試用自己的代碼後，交付表單的 8 項通過。併入 main 70b45c4 後重跑全套：180 通過、0 失敗、0 略過 |
| typecheck（併入 main 70b45c4 後） | 通過 |
| `npm.cmd test`（併入 main 後） | exit 0：vitest 86 檔 1183 通過、1 略過，其餘 node 測試全過 |
| 系統包測試逐檔（併入 main 後） | 13 檔 154 通過 |
| platform-core-kit、generic-forms-kit 的 Python 測試 | 198、5 通過 |

端對端（完成條件 1 至 3），測試機 base 組合：
- 交付包由 `make_delivery.py` 產生：流程文件取自走查交付包，15 張表單；form-1、form-3、form-7 為第 9 節「照提醒修改」的定義。
- 以 `PT_DELIVERY` 部署：組裝、打包前端、併入交付包、部署，共 178 秒。
- 沒有執行任何建立表單的腳本。

| 項目 | 結果 |
|---|---|
| 系統裡的表單 | 流程文件 15 張全部已發布，欄位名稱、型別、必填、識別欄位、檔案中的欄名與流程文件一致（`upload_only.py` 逐欄比對，差異 0） |
| P1 → form-1 | 14 檔中 14 檔被接受（14 筆） |
| P2 → form-3 | 14 檔中 13 檔（260 筆）；被拒的 1 檔是分條機的值為文字（「1 Points」） |
| P3 → form-7 | 100 檔中 99 檔（354 筆）；被拒的 1 檔是「last A size」的筆誤（「0-514」） |
| 合計 | 126 檔（628 筆），與 `docs/verification/ut-deidentified-system-run/README.md` 第 9 節「照提醒修改」相同；被拒的原因也與第 8.2 節相同 |
| 第二次執行安裝步驟（`python -m app.system_init`） | 結束碼 0；15 張交付表單仍各只有 1 個版本（`created_by composer-delivery`），`form_tables` 16 筆（15 張加 Kit 內附的 P2） |

- 用完已拆除：容器、資料卷、網路、映像與 `~/pt-base` 都不在了，沒有新的無標籤映像。
- ssh 轉埠已關閉。停止背景工作時 ssh 本身沒有結束，已另外結束 pid 2548，確認 18090 沒有程序在聽。
- 取回的帳號檔已刪除。測試機只剩停止狀態的 s4-baseline。

### 沒有驗證的事

- 交付包不是由 Composer 的畫面產生的：`make_delivery.py` 依交付包格式組成。流程文件通過 `schemas/aov.schema.json` 的檢查，但沒有經過 Composer 的輸出頁。
- 在部署上沒有重現「現場改過再升級」與「第二級以上的變更」：這兩種情況只在 PostgreSQL 的資料庫測試中驗證；部署上只驗證了重跑安裝步驟不新增版本。
- 表單畫面與紀錄清單是否顯示欄位鍵（`field_3` 這類）沒有逐頁看過；這是 TODO.md 第 13 項的畫面問題，不在 D229 內。
- 交付的表單之後在畫面上修改、再上傳，沒有實測。

### 後續項目

1. 讓系統支援 `maxLength`、`minimumDate`、`maximumDate`（改契約 13.2）。之後 `UNSUPPORTED_RULES` 的拒絕就可以移除。
2. 第二級變更在升級時要不要放行：需要一個能在安裝時看到並確認影響檢查的方式，或由 user 決定直接放行。
3. TODO.md 第 13 項：畫面顯示欄位鍵的問題。交付的表單欄位鍵是 `field_N`，人看不懂。
4. 由 Composer 畫面產生交付包後，再走一次端對端。
5. 安裝引擎以受控的結構化方式帶出初始化失敗的表單代碼、名稱與原因（不改輸出保護，不帶出秘密值）。決議編號由協調者分配。目前是 D229 的已知限制：首次安裝由工程師手動重跑初始化查看，升級無法在現場取得原因（安裝維運手冊第 6 節）。

## 2026-11-27 Codex 掃描的修正（4 項 P1、2 項 P2，提交 a130dcc）

協調者接受「第二級也擋下」，保留。修法、測試與實測如下。

| 項目 | 問題 | 修法 | 測試 |
|---|---|---|---|
| P1-1 | 代碼只檢查長度就當檔名：`../../../../outside` 會寫到組裝目錄外，`nested/form` 會被初始化略過，`con` 是 Windows 保留名稱 | `delivered-forms.mjs`：<br>(1) 有表單時，先以 `schemas/aov.schema.json`（Ajv 2020）驗證整份流程文件。<br>(2) 代碼須為 `^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$` 且不是 con、prn、aux、nul、com0-9、lpt0-9。<br>`merge-delivery.mjs`：<br>(3) 寫入前確認解析後的位置就在 `backend/app/form_definitions_delivered` 目錄內。<br>(4) 撞名以正規化並不分大小寫的路徑比。<br>都是拒絕並指出表單，不改寫 | merge-delivery：三種輸入各一項，都確認沒有寫入任何東西，也沒有出現目錄外的檔案 |
| P1-2 | 每張表單各自 commit；另一租戶已有已發布的同代碼表單時，前面的表單留在資料庫，錯誤也沒指出是哪張 | `publish.py`：<br>- `publish()` 加 `commit` 參數，預設 True，畫面與 Kit 表單的行為不變；False 時由呼叫端控制交易。<br>`delivered.py`：<br>- 整批一個 session、一個交易，只 commit 一次，任何例外都 rollback。<br>- 發布的例外補上表單名稱與代碼。<br>- 預檢加上「同代碼已被其他租戶的已發布表單使用」 | dbtests：<br>- 第二張發布失敗時，第一張不存在，錯誤指出第二張。<br>- 他租戶占用代碼時，在寫入前就是衝突 |
| P1-3 | 預檢與寫入之間沒有重新確認現場狀態 | 同一個交易裡依代碼排序逐一處理：<br>- 先取該代碼的 advisory lock（`code_lock`），兩個初始化不會同時處理同一個代碼。<br>- 既有表單再取 `lock_key(station_id)`，就是畫面發布用的那把鎖。<br>- 取鎖之後才讀版本與名稱、做判斷、寫入，最後一次 commit 放鎖 | dbtests：兩個連線，現場先持有表單的鎖並發布 v2，初始化等鎖後重讀，判定「現場已改過」，不寫入；版本為 v1 交付、v2 現場 |
| P1-4 | Kit 內附表單與交付表單同代碼時互相接管 | 雙向擋下：<br>- 組裝時：`merge-delivery.mjs` 讀組裝目錄的 `backend/app/form_definitions/*.json`，交付代碼與其中任何代碼相同就拒絕並列出。<br>- 安裝時：`system_init.py` 在任何發布之前呼叫 `check_overlap()`。<br>- `publish_bundled`：遇到有交付版本的表單就拒絕並指出表單 | merge-delivery：Kit 代碼相同時拒絕。<br>dbtests：`check_overlap` 拒絕；Kit 的發布不接管已交付的表單，版本數不變 |
| P2-5 | 只改表單名稱時記為成功但名稱不變 | 名稱變了也算更新：寫入新版本並把 `stations.name` 改成新名稱。<br>現場改名的判斷：以上次交付的欄位定義加上目前的表單名稱算出指紋，與記錄的不同，就算現場改過 | dbtests：<br>- 只改名稱會套用，重跑不再動。<br>- 現場改名而交付未變時保留現場名稱。<br>- 現場改名後交付又變了，是衝突（「名稱改為『現場取的名稱』」） |
| P2-6 | `upload_only.py` 比的是頂層欄位（可能是草稿），差異只印出 | 改比對 `in_use` 的欄位與唯一鍵；表單不存在、沒有使用中的版本或有差異時，以非零結束碼失敗 | 測試機重跑：15/15 使用中版本一致，結束碼 0 |
| 補 | 沒有表單時只驗結構 | 依 D229 之前的合併方式算出預期的檔案清單：每個檔的路徑、SHA-256、位元組數、角色，以及三個鍵的 `delivery`；逐一比對，並重新計算每個檔的雜湊 | merge-delivery：`{}` 與空 `forms` 的流程文件各一次 |

驗證：

| 項目 | 結果 |
|---|---|
| `merge-delivery.test.mjs` | 16 通過 |
| services/dbtests 全套（測試機，PostgreSQL 16.6，空資料庫） | 185 通過、0 失敗、0 略過（交付表單 13 項） |
| 變異 | 三項各自讓對應的測試失敗：<br>- 拿掉對既有表單取鎖：「等鎖時的現場修改」失敗。<br>- 每張表單各自提交：「後面那張失敗」失敗。<br>- 拿掉改名：「新名稱」失敗 |
| 系統包測試逐檔 | 13 檔 158 通過 |
| typecheck、`npm.cmd test` | 通過；vitest 1183 通過、1 略過 |
| platform-core-kit 的 Python 測試 | 198 通過 |
| 測試機 base 部署加上傳（同一份交付包，144 秒，沒有執行任何建表腳本） | 15/15 使用中版本與流程文件一致；P1 14/14（14 筆）、P2 13/14（260 筆）、P3 99/100（354 筆），合計 126 檔 628 筆，不變 |
| 第二次執行安裝步驟 | 結束碼 0；15 張仍各 1 個版本，`form_tables` 16 筆 |

收尾：
- 部署已拆除，沒有新的無標籤映像。
- 轉埠已結束：停止背景工作後 ssh 仍在，已另外結束 pid 55756，確認 18090 沒有程序在聽。
- 帳號檔已刪除。測試機只剩停止狀態的 s4-baseline。
- `results/upload.json` 已換成這次的結果。

仍沒有驗證：
- 交付包不是 Composer 畫面產生的。
- 在部署上重現「現場改過再升級」與「並行初始化」：只在 dbtests 驗證；並行只測了「現場持有鎖時初始化等候並重讀」，沒有實際跑兩個初始化。
- 畫面是否顯示欄位鍵（TODO 第 13 項）。

## 2026-11-27 Codex 第二輪掃描的修正（提交 6a1a8ec）

| 項目 | 問題 | 修法 | 測試 |
|---|---|---|---|
| P1 | 畫面儲存草稿（`set_schema`）不取表單的發布鎖：安裝判定「沒有草稿」後，畫面存下的草稿會被交付版本蓋在後面；`_plan()` 先讀 Station 才等鎖，等鎖期間提交的改名看不到 | `routes_generic_forms.py`：`set_schema` 在讀版本之前取 `lock_key(station.id)`，只加取鎖（沒有另設逾時，等候上限沿用資料庫設定）。<br>`delivered.py`：<br>- 取得表單鎖後以 `populate_existing` 重新載入 Station。<br>- 判定為「新建」的表單，寫入時若發現畫面剛建了同代碼的表單（建立表單不取發布鎖），拒絕並指出表單，整批不寫 | dbtests：<br>- 安裝判定完、寫入前暫停，經 HTTP 實際呼叫 `PUT /api/forms/{code}/schema`；草稿等候安裝提交，結果為 v1 退役、v2 交付發布、v3 草稿。<br>- 現場持有表單鎖時改名並提交，安裝等鎖後判定「名稱改為『現場取的名稱』」，不寫入 |
| P2-a | 取鎖逾時拋出原始資料庫錯誤 | `publish_delivered` 接住 SQLSTATE 55P03 與 `Busy`，回滾後改拋 `Busy`：「表單「名稱」（代碼）正在被使用……等候逾時；這次沒有寫入任何表單，請稍後再執行一次」 | dbtests：代碼鎖被另一連線持有、既有表單的發布鎖被持有，兩種各一次（`lock_timeout_ms=200`）；都指出那張表單，另一張無害的表單也沒有寫入 |
| P2-b | 代碼規則擋下流程文件允許的 `-form`、`form-` | `delivered-forms.mjs`：`SAFE_CODE` 改為 aov.schema 的 `^[a-z0-9-]+$`；長度、保留名稱與寫入位置在目錄內的檢查不變 | merge-delivery：`-form`、`form-` 兩個代碼原樣成為定義檔與表單代碼 |
| P2-c | 初始化失敗時，原因只在被引擎丟棄的子程序輸出裡 | 沒有改安裝引擎的輸出保護。查證結果見下方，依派工停在查證並回報，沒有寫手冊 | 測試機重現一次 |
| P3 | `readdir(folder).catch(() => [])` 把所有錯誤當成「沒有內附表單」 | 只有 ENOENT 算沒有；其他錯誤拋出「無法讀取所選功能內附的表單定義（路徑）：錯誤碼 訊息」 | merge-delivery：內附表單資料夾的位置是一個檔案時，合併停止並指出路徑與 ENOTDIR，沒有寫入 |
| 補 | 整批回滾後只確認了版本與表單 | 「後面那張失敗」的測試另外確認：第一張發布時建立的實體資料表不存在（`to_regclass` 為空）、`table_registry` 沒有該代碼、`schema_versions` 沒有該版本的登記 | 同左 |

P2-c 查證（測試機 192.168.200.63，Docker 的日誌驅動為 json-file，沒有 daemon.json）：

- 安裝引擎以 `docker compose --profile init run --rm -T ... init python -m app.system_init` 執行安裝步驟（`install.py` migration 步驟、`upgrade.py` INIT），子程序的 stdout、stderr 由 `Runner.run` 收下後丟棄，事件紀錄只寫「外部命令失敗：docker」。
- 以同樣方式（`compose run --rm`，輸出收下丟棄）讓一個容器帶著標記字串失敗後查看：專案沒有任何容器留下（`--rm` 已移除），`docker compose logs` 沒有內容，`/var/lib/docker/containers` 沒有含標記的日誌檔，系統 journal 唯一的命中是 sudo 記下的查詢指令本身。
- 結論：失敗原因（例如交付表單的衝突說明）目前不會留在任何地方。依派工停下回報，沒有寫「初始化失敗時到哪裡看原因」。
- 可選的做法供協調者決定（未實作）：(1) 手冊寫明由工程師在部署目錄手動再執行一次同一個安裝步驟，原因會印在終端機上（安裝步驟可重複執行，交付表單衝突時整批不寫）；(2) 後續項目：引擎以受控的結構化方式帶出表單代碼、名稱與原因。

驗證：

| 項目 | 結果 |
|---|---|
| services/dbtests 全套（測試機，PostgreSQL 16.6） | 188 通過、0 失敗（交付表單 16 項，新增 3 項） |
| 變異 | 三項各自只讓對應的新測試失敗：<br>- 拿掉 `set_schema` 的取鎖：「畫面儲存草稿」失敗。<br>- 取鎖後不重新載入 Station：「等鎖時的改名」失敗。<br>- 不轉譯 55P03：「表單被占用太久」兩個子測試都失敗 |
| `merge-delivery.test.mjs` | 18 通過；變異（還原舊代碼規則、還原 `catch(() => [])`）各讓對應的新測試失敗 |
| 系統包測試逐檔 | 13 檔 160 通過 |
| platform-core-kit 的 Python 測試 | 198 通過 |
| typecheck、`npm.cmd test` | 通過；vitest 1183 通過、1 略過 |
| 測試機 base 部署加上傳（同一份交付包，213 秒） | 交付路徑的程式有改（`publish_delivered` 每次安裝都會執行），所以重跑。15/15 使用中版本與流程文件一致；P1 14/14（14 筆）、P2 13/14（260 筆）、P3 99/100（354 筆），合計 126 檔 628 筆，與前次相同 |
| 第二次執行安裝步驟 | 結束碼 0；16 張表單各 1 個版本，`form_tables` 16 筆 |

收尾：部署已拆除，沒有新的無標籤映像；停止背景工作後 ssh 仍在，已另外結束 pid 72100，確認 18090 沒有程序在聽；帳號檔已刪除；測試機只剩停止狀態的 s4-baseline。P2-c 的重現用的暫存資料夾與容器都已清除。`results/upload.json` 已換成這次的結果。

仍沒有驗證：
- `set_schema` 沒有另設取鎖逾時：安裝持有鎖期間，畫面儲存會等到安裝提交（安裝本身的等候上限為 5 秒，寫入時間另計）。
- 實際跑兩個並行的初始化。

## 2026-11-27 P2-c 協調者決定：手冊寫明手動重跑，結構化帶出列為後續

- 手冊第 6 節新增「初始化步驟失敗、只顯示『外部命令失敗：docker』時」：
  - 原因不會留在任何紀錄裡。
  - 首次安裝時，由工程師在安裝目錄以引擎相同的方式先起資料庫、再執行 `python -m app.system_init`（指令列沒有秘密值）；這一步可重複執行，表單衝突時整批不寫。
  - 升級時，引擎會自動還原並移除新目錄，無法在現場重跑新版的初始化。手冊註明不要以新版手動初始化資料庫（等於在引擎之外升級）。
- 第 7 節已知限制加一項；D229 一列註明已知限制，後續項目第 5 項，決議編號未分配。

仍沒有驗證：
- 手冊的手動重跑指令沒有在部署上實際執行過：依 `install.py` 的 migration 步驟寫出。引擎還原失敗步驟後，資料庫容器與網路能否直接使用也未實測。手冊旁已註明。
- 升級的情況，我判斷原因在現場取不到（新目錄已移除）。這是依 `upgrade.py` 的還原流程推論，沒有實測。
