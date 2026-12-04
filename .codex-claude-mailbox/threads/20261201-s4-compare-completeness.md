---
id: 20261201-s4-compare-completeness
title: S4 比對器拒絕漏跑必要情境的結果，不再判成全部相同
status: ready_for_review
owner: claude
reviewer: coordinator
updated: 2026-12-01
---

# S4 比對器拒絕漏跑必要情境的結果，不再判成全部相同

來源：`Claude outputs/codex-full-scan-20261201.md` 第 3 項。分支 `fix/s4-compare-completeness`（自 `main` 87eb287），worktree `composer-refactor-worktrees/s4-complete`。沒有配決議編號。

## 目的

`tools/thesis-s4` 是論文 S4（行為等價）的證據工具。原本比對器以基準檔內已有的情境為全集，沒有核對凍結情境清單：

- 兩邊都漏跑 T6 重啟後階段（只跑 main 階段時 `partial` 仍是 false），其餘相同時 CLI 結束碼 0。
- 兩份空清單得到 `total=0, same=0`，也滿足成功條件。
- 候選結果的重複情境編號被 Map 蓋掉，只比到最後一筆。

誤判會直接變成「全部相同」的論文結論。

## 做法

- `lib/compare.mjs`
  - `assertCompleteRun(run, label, frozen = SCENARIOS)`：對照凍結情境清單 `lib/scenarios.mjs`，核對每個情境都在（含 `after-restart` 階段）、沒有清單外的編號、編號不重複、對應步驟一致、每筆只有 `observed` 或 `error` 其中之一。問題全部列出後丟錯。
  - `compareRuns` 一開始拒絕任一邊的重複編號（不再被 Map 蓋掉）。
  - `allSame(report)`：至少比了一個情境且全部相同才算成功。
- `compare.mjs`（正式比對入口）：在 `assertSameInputs` 之後對兩份結果呼叫 `assertCompleteRun`，不完整時結束碼 2；成功判定改用 `allSame`。
- 只跑錯（只有 `error`）的情境仍算完整，交給比對判為「執行錯誤」，結束碼 1。

沒有改 `run.mjs`：補跑重複追加會產生重複編號，現在比對時會被拒絕；只跑 main 階段會因缺少 T6 重啟後情境被拒絕。沒有新增依賴。

## 檔案

- `tools/thesis-s4/lib/compare.mjs`
- `tools/thesis-s4/compare.mjs`
- `tools/thesis-s4/tests/thesis-s4.test.mjs`（新增 3 項；既有的凍結基準測試加一行確認凍結基準本身是完整結果）

## 驗證（2026-12-01）

| 項目 | 結果 |
|---|---|
| `node --test tools/thesis-s4/tests/thesis-s4.test.mjs` | 19 項通過（原 16 項） |
| 新測試：以子程序執行 CLI | 完整基準與自己比結束碼 0；兩邊共同缺 `T6-重啟後-計數是否清空`、兩份空清單、比對對象重複一筆，結束碼皆非 0，訊息指出缺少或重複的情境 |
| 移除修正後重跑（拿掉 CLI 的兩個 `assertCompleteRun`、成功判定改回 `same === total`、拿掉 `assertUniqueIds`） | 2 項失敗（CLI 測試、比對器重複編號測試），恢復後 19 項通過 |
| 凍結基準 `docs/thesis-case/s4-baseline-source.json` | 57 個情境，與凍結清單一致，通過完整性檢查 |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | Vitest 88 檔 1217 通過、1 略過；其餘 node 測試段全部通過 |
| Codex 審查（`review --base main --scope branch`） | 第 1 輪：未發現缺陷 |

## 待確認

- `run.mjs` 只跑 main 階段時 `meta.partial` 仍為 false；比對端已擋下，未改執行端的標記。

## 判準修正：靠排除清單的情境不再算「相同」（2026-12-04，分支 fix/s4-compare-criteria）

起因：user 2026-12-04 要求以第一性原理重新分析論文與專案（分支 `docs/first-principles-review`）。Codex 的那一份指出比較器的盲點，協調者照它給的程式重現：把來源基準複製一份，只把「L7-管理者解鎖」的 `validKey` 從 200 改成 500，以本案例的排除清單比對，結果是 57 個情境全部相同、`allSame` 為真。原因有兩個：排除清單 23 筆中有 4 筆是 `anyCandidate`（比對對象的值事先無法得知），它接受任何值，包含伺服器錯誤；而且差異被排除之後，情境直接判為「相同」，與觀察結果原樣相同的情境混在同一個數字裡。user 指示先修這一項。

改了什麼（`tools/thesis-s4/lib/compare.mjs`、`tools/thesis-s4/compare.mjs`）：

1. `anyCandidate` 的條目不接受 500 以上的回應碼：「不知道會回什麼」不包含「壞掉了」，這種值照常列為不同。
2. 情境的結果從五種變七種：`same` 只指觀察結果原樣相同；差異全在排除清單內時，兩邊的值都事先寫明的是 `declared`（事先定義的差異），用到 `anyCandidate` 的是 `unverified`（未驗證）。摘要多了這兩個計數。
3. `allSame` 的意思變嚴：每個情境都原樣相同才成立。新增 `noUnexplained`：每個情境不是原樣相同，就是差異全在排除清單內。
4. 命令列入口的結束碼 0 改為 `noUnexplained`，並多印一行結論，分清楚「全部原樣相同」與「沒有未說明的差異，但不是全部相同」。
5. Markdown 報告的摘要列出七個計數並附讀法；最後多一節，逐筆列出靠排除清單才沒有列為不同的欄位與兩邊實際的值。

對研究結論的影響：排除清單的 23 筆條目涉及 19 個情境，這些情境最好的結果是「事先定義的差異」或「未驗證」，不會是相同。審查代理以基準加排除清單推算：產出系統若完全照排除清單表現，結果是原樣相同 38、事先定義的差異 17、未驗證 2。另外，先前的決議把改密碼的回應碼（204 對 200）與 T6 列為差異、不排除，所以正式比對照預期還會有「不同」，結束碼是 1，連「沒有未說明的差異」都達不到。這是推論，轉接層還不存在，沒有實跑。論文不能寫「57 個情境全部相同」（論文草稿沒有動）。`docs/handoff-product-and-thesis.md` 第 78 行的 S4 通過條件仍寫「全部相同（預期不同處列入排除清單）」，與現在的 `allSame` 不同義；那份文件是 user 核定過的判準，這裡沒有改，待 user 決定怎麼改寫。

測試（`node --test tools/thesis-s4/tests/thesis-s4.test.mjs`，24 個通過，原 22 個）：新增兩個，改三處既有斷言（被排除的情境原本預期 `same`，現在是 `declared` 或 `unverified`，這是判準本身的改變）。新增的測試之一用本案例的基準與排除清單：把解鎖情境的回應碼改成 500 必須判為不同；改成 404 判為未驗證，結論不是全部相同。

沒有做的：

- 四筆 `anyCandidate` 沒有改成明列的值。產出系統在沒有對應端點時回什麼，要等復現系統的轉接層寫好、實際跑過才知道；到時應把它們改成明確的 `candidate`，讓「未驗證」歸零。
- `anyCandidate` 只擋回應碼形式的伺服器錯誤（數字 500 以上）。欄位若不是回應碼（例如一段內容），仍接受任何值；目前四筆都是回應碼。
- 沒有檢查比對對象「缺欄位」被 `anyCandidate` 接受的情形：欄位不存在時值是 undefined，仍判為未驗證。
- 復現系統的轉接層仍不存在，S4 沒有跑過；這次只改比較器。
- `apps/composer-gui/src/thesisFormAnalysisCompare.ts` 只讀排除清單、不讀比對報告，沒有改。

### 審查與補修（2026-12-04，審查代理，對象 968f1ad）

Codex 用量到上限，由審查代理審（只審不改，實際重現）。沒有 P1；`allSame` 找不到能騙過的反例；`noUnexplained`（結束碼 0）仍可被四筆 `anyCandidate` 放行。已補修：

1. `anyCandidate` 原本只擋「數字且 500 以上」：缺欄位、字串 `'500'`、物件、null、布林、0、負數都判為未驗證。現在只接受 100 到 499 的整數回應碼，其餘照常列為不同。
2. 無效的金鑰（基準 401）在比對對象得到 200 會判為未驗證。現在基準是拒絕（4xx）時，比對對象也必須是 4xx；來源拒絕而比對對象成功是權限放行，列為不同。
3. 萬用字元 `*` 的條目不再對上根路徑（整個結果不是物件時）。
4. 報告表格的格子把直線跳脫、換行換成空白。
5. 測試：原本六處改壞沒有測試失敗（結束碼改回 `allSame`、結束碼一律 0、結論文字、混合情境、明細漏掉執行錯誤或不同）。新增命令列入口的三種結論、報告明細、十二個 `anyCandidate` 欄位（含萬用字元展開的）逐一變異的測試。

結果：26 個通過。變異確認十一項（上面六處加：接受非回應碼、放行拒絕變成功、根路徑、表格跳脫、混合情境）各有一至二個測試失敗。

上一節「沒有做的」第二、三條（非回應碼欄位、缺欄位被接受）已由第 1 點關掉；第一條（四筆 `anyCandidate` 改成明列的值）仍要等轉接層跑過。這一輪補修沒有再複審。併入 main 後 typecheck 與 npm test 全套通過。

