# D259 段 2 畫面：分支條件（Q4）與產線切換（Q2）

分支 `feature/aov-lines-ui`（自 main 22cca52）。

user 2026-12-11 回覆「按照66建議繼續修改」（經協調者 composer-refactor-79 轉達），即畫面問題 Q1 至 Q5 照建議，內容記在 decision-log D259。

## 這一段做了什麼

- `BranchSettings.tsx`、`canvasEditing.setBranch`：節點兩條出線時設定通過與不通過；畫布連線標字（`CanvasViewElements.tsx`、`canvasView.ts` 的 `ViewEdge.condition`）。
- `LineSwitch.tsx`、`WorkflowCanvas.tsx`：檢視產線（`resolveLine`），唯讀（`commit` 擋下所有修改，設定停用），切換時保留還存在的層級，從錯誤訊息定位時回到預設流程。
- `App.tsx` 持有所選產線；`FlowPage.tsx`、`WorkflowSimulation.tsx` 的逐站模擬走同一條；`GanttPanel.tsx` 的標題與下載圖寫明產線。獨立的 AoV 畫布頁自己持有。
- 原本「畫面還不能顯示或編輯條件」的訊息改為指向「分支條件」。

## 驗證

- `LineCanvas.test.tsx` 8 項（含從匯入到逐站模擬的一條路徑）；既有畫布測試改了訊息期望。
- 瀏覽器量測值寫在 `DESIGN.md` 2026-12-11 一節。

## 還沒做

Q1 產線管理、Q3 各產線子流程的建立與移回、逐站模擬的分支選擇。目前產線只能由匯入的檔案帶入。沒有動 `NodeForm.tsx`、`NodeRelations.tsx`。
