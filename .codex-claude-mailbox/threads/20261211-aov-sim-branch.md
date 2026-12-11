# D249 逐站模擬的分支選擇（D259 段 2 的最後一項）

分支 `feature/aov-sim-branch`（自 main 6c06e10）。依 `docs/aov-conditional-edge.md` 第 5 節。

- `simulation.ts`：`outcomes`（畫面狀態）、`branchesAt`、`walkedStations`（沒走的連線與只能經它到達的站，含子流程）。
- `WorkflowSimulation.tsx`：分支站三顆處置按鈕、表單先檢查、Enter 不替人選、未走到的站不能完成、改處置作廢之後的站、前置檢查只看走到的那一邊。
- 回鍋入庫：模擬看不到節點細項的入庫方向，回鍋入庫在模擬裡就是不通過那一邊的一般站，走到結束就停，不自動開下一張工單（與設計一致，沒有另外的特殊處理）。
- 驗證：`SimulationBranch.test.tsx` 7 項；突變八項各讓一項失敗（特採走通過、子流程一起未走到、Enter、未走到不能完成、前置只看走到的邊、改處置作廢、改值清處置、表單先檢查）。版面量測在 `DESIGN.md`。

typecheck 通過；vitest 1467 通過、1 跳過，node 測試 0 失敗。
