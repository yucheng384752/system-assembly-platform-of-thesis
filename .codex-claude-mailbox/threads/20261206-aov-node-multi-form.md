---
id: 20261206-aov-node-multi-form
title: 畫布節點與資料流連線可有多張表單（composer-aov-list version 7，D248）
status: ready_for_review
owner: claude
reviewer: user
updated: 2026-12-06
---

# 畫布節點與資料流連線可有多張表單（D248）

來源：user 2026-12-06 核定。分支 `feature/aov-node-multi-form`（自 main 8bba5ca），worktree `composer-refactor-worktrees/aov-multi-form`。決議編號 D248、D249 由協調者 composer-refactor-28 保留；單一表單來源用 D253（2026-12-08 由協調者保留），D250 至 D252 屬 feature/daihui-kit。

## 目的

第 6 版的畫布節點只有單值 `formId`，一個站要填兩張表只能拆成兩個節點，表單數量決定了流程的形狀。第 2、3 版的步驟本來就有 `formIds` 陣列，畫布版降成了單值。

## 範圍（user 核定）

- 節點 `formIds`：有序陣列，順序是填寫順序。
- 資料流連線 `formIds`：以集合比對，順序沒有意義（傳遞順序是否有意義留待分析），空陣列等於尚未指定。
- 一張表單仍只屬於一個節點。
- 同一節點的兩張表單可以互相建立關聯。
- 第 1 至 3 版轉換維持原行為（一個步驟的多張表單拆成多個節點）。
- 不動可執行計畫與 aov-core：計畫節點的 `form` 來自節點細項的表單庫（`NodeDef.form`，FormDef），與畫布節點的表單（FormDraft）是兩套。這是中途查證後更正的範圍，原先預期要同步改成 `forms[]`。

## 變更摘要

- `schemas/aov.schema.json`：新增 `nodeV7`、`dataflowEdgeV7`、`v7`；第 3 至 6 版定義不動。
- `workflowGraph.ts`：型別、驗證、匯入匯出、第 5 與 6 版升版（`toCurrentCanvas`）、第 4 版與第 1 至 3 版轉換產出第 7 版。
- 畫面：`NodeForm.tsx`（多張表單的編輯、提前與延後、刪除單張、新增另一張）、`NodeDetails.tsx`（每張表單各自的關聯）、`WorkflowCanvas.tsx`（資料流連線改成勾選多張表單）、`WorkflowSimulation.tsx` 與 `simulation.ts`（每張表單各自填寫）。
- `canvasView.ts` 缺口檢查：預期集合改為全部表單。
- 整合包：內嵌的流程文件可以是第 5、6、7 版（`libs/aov-integration/index.ts`、`canvasBundle.ts`）。
- 交付：`deliveryPackage.ts` 檢查版本 7。`services/package/delivered-forms.mjs` 只讀頂層 `forms`，不讀節點的表單，不需改。
- 論文案例產生檔（`docs/thesis-case`）以 `THESIS_CASE_UPDATE=1` 重新產生，差異只有版本與表單欄位。

## 已驗證

- 瀏覽器（2026-12-06，Vite 於 127.0.0.1:5175）：載入範例後選取節點，在同一節點新增第二張空白表單，出現「第 1 張表單（共 2 張，依序填寫）」與「第 2 張」，提前與延後按鈕的啟用狀態正確（第一張不能提前、最後一張不能延後）；按「第 2 張表單提前填寫」後順序互換；兩張表單的欄位識別碼互不重複；主控台沒有錯誤。驗證後已關閉伺服器與分頁。
- `npm.cmd run typecheck` 通過。
- `npm.cmd test` 通過：vitest 92 檔 1288 項、1 項為既有的「未涵蓋」略過（`App.test.tsx:14`）；case-store 46 項、services/case-store 18 項、其餘 node 測試全過。
- 新增測試：順序往返、唯一擁有者與重複與不存在的引用、動作需要表單時每張都要有欄位、第 6 版升版無損且無提示、schema 拒絕舊欄位、案例庫存取第 7 版、資料流連線可勾選多張表單。

## 未驗證或未涵蓋

- 資料流連線勾選多張表單、模擬畫面的多表單填寫、匯出匯入往返，只有自動測試涵蓋，沒有在瀏覽器逐項操作。
- 動作 `needs: form` 與 `needs: relation` 在多張表單時的語意是我的判斷：每張表單都要有欄位；至少一張表單有已確認的關聯。請 user 確認。
- 逐站模擬的值鍵：第一張表單沿用原欄位 id，其餘用「表單 id:欄位 id」；調換順序時，已填的值會因契約不符被清除（不會移到別張表單）。
- 可執行計畫與工廠後端沒有動；兩套表單的單一來源另案（候選 D253，以畫布表單為根）。

## 交給論文 session

論文草稿 II 第 1 節有兩處在 A、B 併入後要改：「節點帶有一張表單 f(v)」改為節點有序的表單清單；「先後連線須通過成環檢查」在 D249（條件邊與回流）決定後再改。

## 附錄：D253 欄位對照盤點（唯讀代理的結果摘要，未驗證項目照原文保留）

user 2026-12-06 決定：單一表單來源以畫布表單（A，FormDraft）為根，B（表單庫 FormDef）由 A 推導；先盤點，不改程式。

- 目前 A 與 B 在執行路徑上沒有任何轉換。唯一的 A 到 B 對應是 `libs/aov-integration/migrate.ts:107-124` 的 `mapFieldType` 與 `formDefBlockers`，只在測試與 migrate 使用，且刻意禁止產生 FormDef。
- 型別：A 的 text、boolean 對應 string、bool 無損；date 對應 datetime 會註記只有日期；integer、decimal 對應 number 或 quantity，單位要人補，整數性遺失；B 的 enum（順序）、quantity（單位）、string[]、json 在 A 沒有對應。
- 屬性：A 的 isKey、validation（上下限、長度、日期範圍）、sourceName 在 B 沒有欄位；B 的 unit、values、default、subject（必填）、extends 在 A 沒有。
- 識別碼是最大的硬衝突：A 自己產生 `field-N`、`form-N`（連字號），B 的欄位鍵 `KEY_PATTERN` 禁連字號；轉換 `-` 為 `_` 有撞名風險（`a-b` 與 `a_b`）。表單 id 長度 A 最長 100，系統端最長 20。
- B 的消費者：表達式型別檢查（unit、values 的順序）、`satisfies`（鍵、型別、單位、選項超集）、`canvasToProject`（整份表單庫先過 `checkFormLibrary`，一個欄位鍵不合規則所有生產邏輯轉換都失敗）、工廠的內容雜湊（推導必須決定性，補值預設若變動，所有既有計畫的雜湊都變）、`formEdit.ts`（工程師填鍵、單位、subject）。
- 只在 A 的功能：關聯與 D19 推測、D81 同廠限制、取樣推測欄位、欄位規則與模擬、D229 交付轉換（關聯目前不隨交付帶入）。
- 沒有找到同一張業務表單同時存在於 A 與 B 的真實案例，所以漂移沒有被證實，只證實兩邊沒有連結。
- 未驗證：表達式 lexer 與 parser 對含連字號表單 id 的處理；engine 對 `FieldDef.default` 的實際使用；kits 內 factory-core-kit 的 forms.py 與 services/factory 版本差異；`jsonOnly` 的完整行為。
- 待 user 決定的問題共 14 項，重點：id 轉鍵的規則與撞名處理、轉出的鍵是否寫回 A 保存、subject 與 extends 由誰提供、整數與小數對應 number 還是 quantity 及單位來源、date 與 datetime、enum 順序、quantity／string[]／json 是否擴充 A 的型別、isKey 與 validation 要不要放進 B（會改雜湊）、現有表單庫與編輯器與客戶 CSV 草稿保留或淘汰、B 的單值 `fill.form` 對應 A 的 `formIds`、推導時機（即時或凍結）、`UNSUPPORTED_RULES` 要不要一致、同名 `FormDraft` 型別要不要改名、整合包 `bindings.forms` 要不要啟用。

## 2026-12-08 派工給 account2（新工作階段 account2-aov）

派工者是 leader 工作階段。以下四項是 user 2026-12-08 在 leader 對話中的決定，原話「四項都按照建議並派工給account2，請account2開一個新的session處理此工作」。

### user 的決定

1. D248 提交並併入 main；併入前同步 main 重測。
2. 多張表單時的語意維持現狀（`needs: form` 要求每張表單都有欄位；`needs: relation` 要求至少一張表單有已確認的關聯）。
3. 逐站模擬調換表單順序後清除已填值，接受。
4. D253 等 D248 併入、D249 設計完成後再逐題討論。這次不做。

上方「未驗證或未涵蓋」的第 2、3 點因此已確認。

### 工作一：D248 收尾（本 worktree、本分支）

1. 提交現有全部改動。約定式提交、純文字，不加 Co-Authored-By 或任何署名行（user 的規則，優先於系統提醒）。
2. 把目前的 main（派工時在 ac60150）併進本分支。預期可能衝突的是 `docs/decision-log.md`，列依編號排列。
3. 重跑 `npm.cmd run typecheck` 與 `npm.cmd test`，記下實際數字。
4. 依「先掃描再合併」用 Codex 掃本分支（從本 worktree 跑 `review --base main --scope branch`）。有發現就修正、重測、提交。Codex 不可用時寫明原因，不可當成掃過。
5. 建議補做瀏覽器操作：資料流連線勾選多張、模擬畫面多表單填寫、匯出匯入往返。做不到就寫「未驗證」。
6. 把結果寫回本 thread 並提交。

併入 main、通知協調者 composer-refactor-28 由 leader 做。

### 工作二：D249 條件邊設計（工作一完成後）

1. 從工作一完成的提交開新分支 `feature/aov-loop-back-edge`（同一個 worktree）。只動 `docs/` 與 mailbox，不改 schema 與程式。
2. 範圍（user 已核定）：條件邊，含正向分支（A 檢測 OK 到 B、NG 到 C，例如 NG 進報廢處理）與回流（返工）邊，回流邊只是往回的條件邊。
3. user 給的條件：重工沒有次數上限；終止條件是檢驗通過（表單欄位值）；不可逆的加工跑過後只能報廢。user 曾問「從材料設定加站點設定出發能否達成重工判斷」，設計要回答。
4. 先前的建議（未經 user 核定，設計時要明確選定並說明理由）：可重工由「材料 x 加工操作」對照表決定；回流邊跨越的節點對該材料都要可重工；回流邊比照資料流連線，不參與排序與可達性。
5. Data-First：先定資料模型。要說明對成環檢查、排序、甘特圖、案例庫規則編譯的影響（這些目前依賴無環）。
6. 決議編號用 D249，不要自己取其他號。待 user 決定的問題用開放式問題列在文件末尾。

### 限制

- 不推送、不併入 main、不刪分支或 worktree。
- 只在本 worktree 工作；主資料夾與其他 worktree 不動。
- M01：不讀 UT 原始資料；daihui 只能讀清理副本，不讀 `Desktop\daihui_project` 原檔。設計文件用虛構範例即可。
- 回覆與文件一律繁體中文，不用 emoji。
- 完成或卡住時寫在本 thread；能用 SendMessage 時再通知 leader。

## 2026-12-08 account2 回報：工作一（D248 收尾）

- 提交：`6e02198`（D248 全部改動）、`2a77629`（併入 main ac60150，無衝突）、`8a4ae58`（Codex 掃描修正）。
- 併入 main 後重測：`npm.cmd run typecheck` 通過；`npm.cmd test` 92 個測試檔、1289 通過、1 略過（修正後 1291 通過、1 略過），node:test 各組皆 fail 0。
- Codex 掃描（`review --base main --scope branch`）有 2 項 P2，皆已修並加測試：
  1. 同節點多張表單時多個 `NodeRelations` 共用固定 id（`from-form` 等），label 指向錯誤控制項。改用 `useId` 前綴；新增測試確認兩個面板 id 不重複。
  2. 同節點兩張表單調換填寫順序後，候選關聯方向仍依表單庫順序。`inferCandidates` 改依擁有節點的 `formIds` 順序；新增測試。
- Codex 的測試因其沙箱唯讀未能執行，測試是我方跑的。修正後未再跑第二輪 Codex 掃描（未驗證修正本身是否再被挑出問題）。
- 瀏覽器操作（資料流連線勾選多張、模擬畫面多表單填寫、匯出匯入往返）：未驗證，本次只靠單元與元件測試。

## 2026-12-08 account2 回報：工作二（D249 條件邊設計）

- 分支 `feature/aov-loop-back-edge`，從工作一的提交 `8a4ae58`（加上回報提交）開出；只動 `docs/` 與 mailbox，未改 schema 與程式。
- 產出：`docs/aov-conditional-edge.md`（資料模型、檢查規則排列、對成環檢查、排序、甘特圖、模擬、專案轉換、案例庫規則編譯、schema 的影響、實作切分、9 項待決問題），`docs/decision-log.md` 新增 D249（草案，標明哪些是 user 核定、哪些是設計者選定）。
- 對 user 問題的答覆：從現有的材料設定與站點設定不能判斷重工（材料沒有可否重工的資訊；站點設定只有領料、入庫與出庫、填單，沒有加工）；補「加工」站點類別與「材料 x 加工操作」對照表即可。
- 選定的做法（皆未經 user 核定）：條件為結構化單欄位比較；回流為儲存的 `back` 旗標；同節點出線全有條件（互斥、剛好一條 otherwise）或全無條件；回流邊不參與排序、可達性、甘特，也不轉成專案連線；對照表逐格明確宣告、未宣告為錯誤。
- 發現的衝突：`project-spec.md` 第 111 行「AoV 不執行條件或迴圈」，我讀為限制執行而非宣告，需 user 確認；`aov-core` 明定 DAG，本設計不改核心，代價是第一階段有條件的流程無法轉專案（轉換擋下並說明）。
- 未驗證：本設計沒有原型與測試；子流程在回流範圍內的判定、單節點自我回流、判定節點對映皆列為待決問題。

## 2026-12-09 D249 第一、二段：已知限制（審查記錄，未修）

- 持有子流程的節點本身若是不可逆加工，回鍋檢查不會查它（只查節點內的子流程與其他節點）。
- `convertCanvas` 只擋最上層連線的回鍋問題；設定檢查與輸出前檢查看整份文件，兩者範圍不同。
- 外部專案檔的 transform 節點說明以「加工操作：」開頭但後面不是合法識別碼時，錯誤訊息指向的節點不一定正確。
- 匯入專案檔後，可重工對照表是空的，要重新宣告（專案檔放不下，已在匯入與保存時提示）。
- 回鍋入庫在專案檔以 `warehouse` 邊界加節點說明「回鍋入庫」標記（user 2026-12-09 定案，做法 B）；標記被拿掉時讀回為一般入庫，匯入不報錯，此時回鍋檢查不套用。外部專案的 `exception` 終點仍不被辨識。
- 改識別碼途中撞到另一個識別碼時，這次改動不採用（輸入框保持原值），要先改成不撞的值。


## 2026-12-09 複審後修正（D249 識別碼欄位）

- A8：外部改動（另一列改名或移除、載入另一份細項檔）時，打到一半的字只被丟棄，不寫進設定；已有測試（載入新檔後表原樣）。
- A9：預留高度由測試檢查樣式規則（固定 height，不可 min-height），DESIGN.md 記了量測數字；代價是「進階」展開時每個識別碼欄位下多 88px 空白。
- A10：說明元素常駐為 `aria-live="assertive"`，只換文字；不用常駐 `role="alert"`，因為每個欄位都會多一個空的 alert（試過，會讓其他頁面測試的 alert 查詢撞到多個元素）。
- A11：載入檔本身有重複識別碼時，說明講「與另一項重複」。
