# D259 段 1 與 D249 條件邊：流程文件 version 9

- 分支：`feature/aov-version-9`（自 main 3149033 開出）。
- 目的：D249 的邊條件與 D259 的產線、各產線子流程同一次升為 `composer-aov-list` version 9；第 8 版無損載入。
- 內容：
  - `schemas/aov.schema.json` 新增 `v9`：文件 `lines`（產線代碼英數與連字號）、節點 `childGraphByLine`、先後連線 `condition`（`pass`、`fail`）。第 8 版以前的文件不接受這三項。
  - `workflowGraph.ts`：型別、`childGraphIdsOf`、結構檢查（產線代碼唯一；各產線子流程的產線要宣告、圖要存在、一張圖只被一個節點加產線引用；層數與圖數上限把各產線的圖算進去；條件只在一般節點的先後連線，出線沒有條件或剛好一條通過加一條不通過）、第 8 版到第 9 版載入與匯出。
  - `lines.ts`：`resolveLine(doc, lineCode)`、`lineCodesOf`、`hasLineSubflows`。
  - `canvasEditing.ts`：刪節點連各產線的子流程一起刪；刪掉分支的一條線、移動端點、刪終點節點後，剩下那條的條件解除（`settleConditions`）。
  - `libs/aov-integration/canvasToProject.ts`：有條件分支的生產邏輯回報「尚未支援」，不轉換。
  - 全部寫死 version 8 的地方改 9（匯入入口、整合包、交付包、範例、論文案例檔重新產生、消融基準）。
- 還沒做（段 2）：排序、甘特圖、模擬、`convertCanvas`、畫布檢視改吃展開後的文件（更正：`deriveKits` 的輸入 `graphActionIds` 走全部的圖，交付包是各產線 Kit 的超集，不是只認預設子流程），編輯器的產線切換與子流程替換，條件的編輯畫面與模擬、甘特圖的分支。畫面目前不能產生 `lines`、`childGraphByLine`、`condition`，只能由匯入的檔案帶入；帶入時 `orderedNodes`、`canvasView` 只認預設子流程。
- 測試：`apps/composer-gui/src/lines.test.ts`（展開、結構檢查、8 到 9 無損、schema、條件、刪除清理）、`libs/aov-integration/canvasToProject.test.ts`（條件分支不轉換）；既有測試的版本期望改為 9。
- 給 a6：論文裡「流程文件」的定義多了產線維度與邊的條件；`lines` 缺省等於單線，行為與以前相同。

## 審查後修正（2026-12-11，協調者 composer-refactor-79 補送的結果）

- 已併入 main 5eb0f0d。
- P1-1 已修：`reworkCheck.ts` 的子流程走訪與往上找父節點改用 `childGraphIdsOf`，各產線取聯集（偏保守：回鍋規則對整份文件檢查一次，不分產線）。補兩個重現情境的測試。
- P2(5) 已修：`resolveLine` 用 `Object.hasOwn`，產線代碼叫 `constructor`、`toString` 不再讀到原型。
- P2(1) 這次修：畫布上任何編輯讓條件被解除時，用訊息列出受影響的連線（`clearedConditions`）。
- P2(2) 這次修：因條件被拒絕加線時，訊息說明分支來自匯入的流程檔、畫面還不能編輯條件。
- P2(3) 甘特圖把 pass、fail 當一般分支：留段 2。
- P2(4) 畫面看不到產線專用子流程、排序與模擬不含它、`inferCandidates` 把這些表單排在最上游（候選方向可能相反）：留段 2。
- P3 已修：產線代碼不分大小寫須唯一、產線名稱不可重複、空的 `lines` 與 `childGraphByLine` 不寫出、某產線專用子流程（含其下層）不可再指定別條產線的子流程、舊版本號帶第 9 版內容時訊息說明原因、資料流連線略去表單有測試、`linkedFlow` 測試資料改回第 8 版、整合包 schema 說明改為第 5 至 9 版、消融在乾淨提交上重跑。
- 已知範圍（不改）：子流程裡的條件分支不擋專案轉換，因為轉換只讀最上層的生產邏輯，子流程本來就不進專案檔。

