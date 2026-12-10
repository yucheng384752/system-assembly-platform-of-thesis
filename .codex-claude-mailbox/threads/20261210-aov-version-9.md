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
- 還沒做（段 2）：排序、甘特圖、模擬、`deriveKits`、`convertCanvas`、畫布檢視與 `reworkCheck` 改吃展開後的文件，編輯器的產線切換與子流程替換，條件的編輯畫面與模擬、甘特圖的分支。畫面目前不能產生 `lines`、`childGraphByLine`、`condition`，只能由匯入的檔案帶入；帶入時 `orderedNodes`、`canvasView` 只認預設子流程。
- 測試：`apps/composer-gui/src/lines.test.ts`（展開、結構檢查、8 到 9 無損、schema、條件、刪除清理）、`libs/aov-integration/canvasToProject.test.ts`（條件分支不轉換）；既有測試的版本期望改為 9。
- 給 a6：論文裡「流程文件」的定義多了產線維度與邊的條件；`lines` 缺省等於單線，行為與以前相同。
