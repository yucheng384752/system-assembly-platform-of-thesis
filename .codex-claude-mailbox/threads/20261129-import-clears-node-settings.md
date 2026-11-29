---
id: 20261129-import-clears-node-settings
title: 換掉畫布上的流程時，清除舊流程的節點物料流設定
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-11-29
---

# 換掉畫布上的流程時，清除舊流程的節點物料流設定

user 2026-11-29 同意修正。分支 `fix/import-clears-node-settings`（自 `main` 23f67ed），worktree `composer-refactor-worktrees/node-settings`。D230 記下的已知限制；沒有取新的決議編號。

## 問題

節點細項（步驟 02）裡每個節點的物料流設定，是依節點識別碼存放的（`ProjectDetails.nodes`）。匯入流程規格檔或載入範例會換掉整張畫布，但節點細項原封不動。節點識別碼在不同流程之間會重複（`node-1`、`node-2`），所以舊流程的設定會套到新流程裡同識別碼的節點上，使用者在步驟 01 看不到，之後跟著進交付包與案例庫的版本。D230 已讓整合包的匯入「一律取代或清空」，其他兩個入口沒有處理。

## 做法

- 匯入的檔案只帶流程（流程規格檔、專案檔、Kit 流程）或載入範例時，清除 `details.nodes`。**物料型別與表單庫保留**：它們不依節點對應，留著不會被誤套。
- 有東西被清掉時才說：匯入成功的訊息多一行「節點細項裡原本 N 個節點的物料流設定已清除…物料型別與表單庫保留」；載入範例的確認區多一行「節點細項裡 N 個節點的物料流設定也會清除…」。沒有設定時不顯示。
- Composer 與獨立 AoV 畫布頁都改。整合包的匯入不變（D230）。

與 D230 的差別：整合包沒有可還原的專案內容時，節點細項與表單庫整個清空；這裡只清節點設定。理由是整合包是「換成另一份專案」，而流程規格檔只換流程，使用者建好的物料型別與表單庫沒有理由一起丟。這是 Claude 的判斷，user 當時同意的是「比照 D230 清掉並提示」。

## 檔案

- `libs/aov-integration/projectDetails.ts`：`withoutNodeSettings`。
- `apps/composer-gui/src/WorkflowTransfer.tsx`、`ExampleLibrary.tsx`：`nodeSettings` 屬性與提示文字。
- `apps/composer-gui/src/App.tsx`、`AovCanvasApp.tsx`：兩個入口的接線。
- `apps/composer-gui/src/nodeSettings.test.tsx`（新，Composer 2 項）、`AovCanvasApp.test.tsx`（3 項）。

## 驗證（2026-11-29）

| 項目 | 結果 |
|---|---|
| typecheck | 通過 |
| 新測試 | 5 項通過：同一份流程檔再匯入一次（節點識別碼相同）後設定全空並顯示清掉幾個；沒有設定時不顯示；載入範例前有提示、取消則保留、確認後清除；物料型別保留 |
| 變異 | 7 項都被擋下：Composer 與畫布頁各自在匯入、載入範例時不清；匯入不提示；沒有設定也提示；載入範例前不提示。第一輪有 2 項沒被擋下（範例的節點識別碼不同，畫面本來就是空的），測試改成「接著再匯入一次時沒有東西可清」後擋下 |
| `npm.cmd test` | 見下方 |

## 沒有驗證的事

- 沒有在瀏覽器實際操作一次；只有元件測試（jsdom）。
- Recipe 設定檔的匯入（輸出頁）不換流程，沒有改。
