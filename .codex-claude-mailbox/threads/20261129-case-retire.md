---
id: 20261129-case-retire
title: 案例的淘汰與還原（D233）
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-11-29
---

# 案例的淘汰與還原（D233）

user 2026-11-29：AoV 管理原先要的「刪除案例」改為「標記為淘汰，不真的刪」。編號 D233（協調者分配）。分支 `feat/case-retire`（自 `main` 2ccfa42），worktree `composer-refactor-worktrees/case-retire`。

## 目的

用不到的案例要能離開日常的清單，但版本史是交付內容的紀錄（D177 只增不改），不能為此刪除或修改任何東西，而且要能還原。

## 資料模型（先定）

`case_lifecycle(seq, case_id → flow_case, state active|retired, reason 1..2000, at)`，只增不改，與 `node_lifecycle`、`combo_lifecycle` 同一種做法（D178）。案例最新一筆事件是它的狀態。案例庫 schema 第 2 版；沒有改 `flow_case` 與 `flow_version`。

## 做了什麼

- `libs/case-store/migrations.ts`：第 2 步 migration。
- `libs/case-store/index.ts`：`retireCase`、`restoreCase`；`listCases` 帶出狀態、原因與時間；已淘汰的案例不能存新版本。
- `libs/case-store/backup.ts`：備份多一張表；第 1 版 schema 的備份仍可匯入。
- `services/case-store/src/handler.ts`：`POST /cases/:id/retire`、`/restore`，以及兩個新錯誤碼的 HTTP 狀態（409）。
- `apps/composer-gui/src/CaseRetirement.tsx`（新）、`CaseLibraryPage.tsx`、`caseStoreClient.ts`：清單預設隱藏已淘汰的案例、淘汰與還原的表單、已淘汰時停用保存。
- 文件：`docs/decision-log.md` D233、`docs/aov-case-store.md` 第 9 節、`services/case-store/README.md`。

沒有新增依賴。

## 驗證（2026-11-29）

| 項目 | 結果 |
|---|---|
| typecheck | 通過 |
| `libs/case-store` 測試 | 45 項通過（新 6 項：事件只新增且版本原樣可讀；已淘汰不能存版本、還原後接續版本號；原因與狀態的拒絕不留事件；資料庫自己拒絕修改、刪除、取代與無效的事件；第 1 版資料庫升級後資料不變；備份往返與第 1 版備份） |
| 原有的 3 項 migration 測試 | 原本寫死「正式 schema 是第 1 版」，改成以目前的 migration 數為準；測的事情不變 |
| `services/case-store` 測試 | 15 項通過（新 2 項） |
| `CaseLibraryPage.test.tsx` | 39 項通過（新 4 項：預設隱藏與標示；淘汰要原因、呼叫服務、留在畫面並可還原；服務拒絕時顯示且不變；全部淘汰時的說明） |
| `caseStoreClient.test.ts` | 原有 3 項因案例列多了狀態欄位而失敗，測試資料補上後通過；新增淘汰與還原的路由，以及「沒有狀態或狀態不明的案例列不被當成使用中」 |
| `npm.cmd test` | 通過：vitest 87 檔 1201 項通過、1 項略過（原有），案例庫 45、服務 15，其餘各組 0 失敗 |
| 變異 | 20 項都被擋下（資料庫層 11、服務 3、畫面與用戶端 6）。第一輪有 1 項沒被擋下：畫面測試沒先把保存表單填好，按鈕本來就是停用的；補上後擋下 |

## 沒有驗證的事

- 沒有在瀏覽器對真的案例庫服務操作一次。
- 沒有對既有的實際案例庫檔案（user 機器上的）做升級；只測了以第 1 版 schema 建立的資料庫。
- 誰可以淘汰沒有管制（案例庫沒有身分機制）。

## 2026-11-29 Codex 掃描的修正（2 項 P2、2 項 P3）

| 項目 | 問題 | 修法 | 測試 |
|---|---|---|---|
| P2 | 別人先淘汰了案例，這一頁再淘汰時只顯示錯誤、不重讀狀態，仍是淘汰表單；保存被拒（案例已淘汰）後「重新載入」只重讀版本 | 兩種情況都重新讀取案例清單：淘汰或還原被回 `E-CASE-STATE` 時顯示「狀態已被其他人變更，已重新讀取」；保存被回 `E-CASE-RETIRED` 時顯示原因並出現還原表單。兩個錯誤碼補上中文說明 | 頁面測試 2 項 |
| P2 | 獨立 AoV 畫布頁的「保存到案例庫」仍列出已淘汰的案例，填完才被拒絕 | 只列使用中的案例，並說明有幾個已淘汰的不在清單內；全部都已淘汰時說明要先還原或建立新案例 | `CanvasCaseSave.test.tsx` 1 項 |
| P3 | 舊版服務回的案例沒有狀態欄位，畫面只說「服務尚未啟動」 | 回覆讀不懂時，說明改為「尚未啟動，或服務的版本與這個畫面不符」，並請更新後重新啟動。兩種情況用戶端分不出來（都是讀不懂的回覆），所以並列 | 頁面測試 1 項 |
| P3 | 淘汰、還原的請求內容不是物件時回 404（路由不存在） | 先比對路由再檢查內容，回 400 | 服務測試補 `null`、陣列、文字 |

Codex 確認沒有問題的部分：migration 在同一個交易內、失敗會回到第 1 版；外鍵有開啟；UPDATE、DELETE、以 rowid 指定的 REPLACE 都被擋下，新表不比其他事件表弱；狀態檢查與寫入在同一個交易；備份依 schema 版本驗證、匯入順序正確。

修正後：typecheck 通過；`npm.cmd test` 通過（vitest 87 檔 1205 項通過、1 項略過，案例庫 45、服務 15）。這一輪的修正沒有另外跑變異。

## 2026-11-29 第二輪掃描：Codex 額度用完，沒有完成

Codex 在讀完最後一次提交後停止（額度到 22:24 才恢復），沒有產出發現。停止前只留下兩句未經確認的提示，已自行核對並處理：

- 保存被拒（案例已被別人淘汰）後重新讀取清單，整頁重畫，錯誤訊息與填好的表單都不見了。處理：在頁面上留一句「案例已被其他人淘汰，這次沒有保存；還原後才能保存新版本」。表單內容不保留（案例已淘汰，本來就不能保存）。
- 獨立畫布頁：已選的案例在重新載入後若已淘汰，選項消失但仍被當成已選。處理：重新讀取清單時，已選的案例若不是使用中的，就取消選擇。

各補一項測試。`npm.cmd test` 通過。第二輪掃描待額度恢復後重送。
