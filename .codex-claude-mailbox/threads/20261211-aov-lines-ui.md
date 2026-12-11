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

## 下拉位置與原建議的出入

核定的建議是「工具列放下拉選單」。仍在工具列，但放在第二組第一列「顯示填寫提示」右側、沒有「檢視產線」標題。原因：放在按鈕列並帶標題時，視窗寬 1440、1536 會讓工具列多一列、畫布下移 60px，違反 D239。已請協調者轉告 user。

## 第一輪的驗證

typecheck 通過；vitest 1441 通過、1 跳過。突變五項各讓一項測試失敗：模擬接線（App 傳產線給 FlowPage）、唯讀停用群組、切換產線時退層、解除條件不誤報、連線標字。

## 審查後修正（2026-12-11）

- P2-1：補「改動事件送到了也不寫入」的測試（欄位 change、拖放、節點移動、連線，並查 React Flow 的拖動、連線、改接旗標）。拿掉 `commit` 的產線檢查、打開三個旗標，各讓它失敗。
- P2-2：`commit` 加第二道防護 `losesLineData`：新文件少了 `lines`，或仍在的節點少了 `childGraphByLine`（展開結果的樣子）就不寫入並說明。只拿掉第一道時文件仍不變；兩道都拿掉文件被寫壞（以臨時測試確認）。刻意清空用 `lines: []`、`childGraphByLine: {}`，不算遺失；Q3、Q1 的修改必須從原始文件計算。
- P3-1：定位請求只作用一次（元件外的 `WeakSet`，因為畫布換步驟會重新掛載，元件內的 ref 記不住）。補測試。

修正後：vitest 1444 通過、1 跳過，node 測試 0 失敗。
