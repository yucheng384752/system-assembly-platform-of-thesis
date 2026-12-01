---
id: 20261201-package-semantic-validation
title: 設定交付包不論有無場域設定，都跑相同的 Recipe 與流程規格檢查
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-12-01
---

# 設定交付包不論有無場域設定，都跑相同的 Recipe 與流程規格檢查

來源：`Claude outputs/codex-full-scan-20261201.md` 第 8 項。分支 `fix/package-semantic-validation`（自 `main` 47b31a6），worktree `composer-refactor-worktrees/pkg-validate`。沒有配決議編號。

## 目的

`buildDeliveryPackage` 只有在帶場域設定時才呼叫 `importRecipe`；不帶場域時只檢查 Recipe schema，支援版本、必要功能、相依功能、子功能與覆寫都沒有檢查。流程規格在任何情況下都只有 schema 檢查。同一份錯誤輸入，有場域會被擋、沒場域可以打包。

## 做法（`apps/composer-gui/src/deliveryPackage.ts`）

- Recipe：schema 通過後，對要放進包裡的原文呼叫一次 `importRecipe`，失敗記為「系統設定檔未通過檢查：原因」。場域分支沿用這次的結果做場域限制檢查，不再自己呼叫。
- 流程規格：schema 通過後，要求 version 6，並跑畫布輸出用的同一組規則 `integrityErrors` 與 `graphErrors`，失敗記為「流程規格尚未完成：第一個原因」（與 `exportAovGraph` 同一句型）。
- 所有失敗照舊合併成一個「設定交付包未產生」錯誤。

## 正常 GUI 路徑不變

`OutputPage.tsx` 傳入的是 `exportRecipe(linked, catalog)`（內部已跑 `importRecipe`，同一個 catalog）與 `exportAovGraph(workflow)`（內部已跑同兩組規則，輸出 version 6），所以新檢查在這條路徑上一定通過。行為改變只在直接呼叫此函式時：

- 帶場域時，Recipe 語意錯誤的訊息前綴由「場域檢查未通過」改為「系統設定檔未通過檢查」。
- 非 version 6 的流程規格（列表版、version 4、5）不再能打包。GUI 只輸出 version 6，現有呼叫者沒有其他版本。

## 檔案

- `apps/composer-gui/src/deliveryPackage.ts`
- `apps/composer-gui/src/deliveryPackage.test.ts`
  - 新增一項：三份錯誤輸入（不支援的 Recipe 版本、缺相依子功能、節點沒接到開始與結束的流程規格），每份都在有場域與無場域下各打包一次，兩次都要被擋且原因相同。
  - 修改既有「手冊依選項與流程」一項的輸入：它原本只選一個有相依的子功能、覆寫也沒記版本，是語意不合法的 Recipe，只因沒帶場域才通過。現在補上相依子功能與覆寫版本，測試意圖（手冊只列已選選項、不含使用者覆寫值）不變。

## 驗證（2026-12-01）

| 項目 | 結果 |
|---|---|
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | 88 檔，1218 通過、1 略過（略過的是既有的身分授權「未涵蓋」） |
| 還原 `deliveryPackage.ts`、保留測試 | 新增那一項失敗（無場域時打包成功） |
| 只拿掉流程規格那段檢查 | 新增那一項失敗（流程規格的案例打包成功） |

## 沒有驗證的事

- 沒有開瀏覽器走輸出頁；依上節的呼叫路徑推論 GUI 行為不變，輸出頁的元件測試全數通過。

## Codex 掃描

2026-12-01 送審三次都沒有結果：前兩次回「Reviewer failed to output a response」，第三次顯示 Codex 用量已達上限（約 18:13 後可再試）。本分支尚未經 Codex 掃描，併入前須補跑 `review --base main --scope branch`。

額度重置後補跑一輪（main 已在 c425f8b，分支與 main 的共同祖先仍是 47b31a6，審查只看本分支的差異，未合併 main）：沒有發現。Codex 因沙箱禁止建立暫存目錄而未跑測試，結論是靜態審查。
