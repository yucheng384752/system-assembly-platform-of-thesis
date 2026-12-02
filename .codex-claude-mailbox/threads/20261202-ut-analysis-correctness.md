---
id: 20261202-ut-analysis-correctness
title: UT 資料分析的正確性與一致性測試（第一階段，本機）
status: ready_for_review
owner: claude
reviewer: coordinator
updated: 2026-12-02
---

# UT 資料分析的正確性與一致性測試（第一階段，本機）

派工：協調者「專案下一步方向與任務分派」，2026-12-02。決議 D244（協調者配號）。
分支 `test/ut-analysis-correctness`（自 `main` 03a9ac4），worktree `composer-refactor-worktrees/ut-analysis`（node_modules 是 junction）。
沒有合併、沒有推送、沒有跑 Codex 審查、沒有連測試機。沒有修改 `kits/` 與產品程式碼。

## 目的

user 的定義：「用 UT 的去識別化資料為基礎，比較加入 analytical 後的系統在使用分析時的輸出正確性與一致性」。這一輪做本機可以完成的部分：設計、獨立參考實作、比對與重跑腳本，並直接呼叫 Kit 的分析引擎實跑。

## 做了什麼

- 設計文件與結果：`docs/verification/ut-analysis-correctness/README.md`。輸入、每一項的定義、容許誤差、預期輸出在執行 Kit 之前寫好並先提交（6aad1f7），結果是之後填的。
- `reference.py`：獨立參考實作。不匯入 `kits/`，不用 pandas 與 scikit-learn；主成分用特徵分解。
- `run_kit.py`：直接呼叫引擎（不經 HTTP）。`compare.py`：逐項比對。`repeat.py`：重跑、列順序打亂、分批與差異分類。
- `docs/decision-log.md` 補 D244。

## 測試方式與結果

環境：repo 之外另建的 Python 3.13.15 虛擬環境（`%TEMP%\ut-analysis-env`），裝釘選版本；沒有動全域套件，repo 沒有新增依賴。輸入的校驗碼見 README 第 2 節。

正確性（`results/correctness.md`）：可驗算項目 52 個（資料整理 4、第一層 44、第二層每日模式 4），比對 8235 個值（審查修正後；修正前 7770）。

| 結果 | 項目數 |
|---|---:|
| 通過 | 46 |
| 不符 | 5 |
| 形狀不符 | 1 |

不符的都在自 Analytical-Four 複製來的引擎程式，而且都是事前讀程式時就寫下會不符的：

1. `correlation_comparison.json` 的 `corr_normal` 與 `corr_abnormal` 內容對調，`delta_corr` 正負號與欄位說明相反（A16、A17、A18）。呼叫端把基準傳給 abnormal、把待查樣本傳給 normal。後續只取絕對值，特徵重要性不受影響。
2. `ut_bou_spe_t2_extraction_result.json` 的 `t2_score`、`spe_score`、`final_raw_score` 把所有樣本都累加，不只異常樣本（A36、A37）。判定存成文字，`"False"` 也被當成真。這個檔目前沒有被後面的階段使用。
3. 沒有變異的特徵，`skewness` 回傳 4 個值，定義是 3 個（A11，值本身相符）。

觀察：加權排名的權重不起作用（權重除以 100 後永遠小於下限 0.01）；第二層把佔位代碼 `0` 當成一種不良代碼。

一致性（`results/consistency.md`）：45 次分析，沒有執行失敗。

- 同一輸入重跑 20 次：10 個結果檔有 7 個每次逐位元相同（統計、超界、T2 與 SPE、加權排名、分布庫）。不同的是事件的時間戳與隨機識別碼、鍵與元素的先後（集合的走訪順序隨行程的雜湊種子改變），以及 `cumsum_ratio` 中同分特徵的值互換。固定雜湊種子後只剩時間戳與識別碼。
- 列順序打亂 5 種：判定全部相同；浮點差異最大相對差 1.7e-11；但 T2、SPE 特徵的名次與前 10 名成員、加權前 5 名、第二層分布庫的 `t2_profile` 會改變。原因是輸入中有內容完全相同的欄位（`Actual Temp_C1`、`C2`；`Top`、`Mid`、`Bottom`），同分的先後被浮點誤差決定。拿掉重複欄位後重跑，這類差異是 0 個。
- 分批（客訴模式，基準固定）：分 3 批時各樣本結果相同，只有 `global_weight(%)` 不同；每列一批時另有同分特徵互換。

其他：Kit 自己的測試在同一環境 179 通過、1 略過、0 失敗。`npm.cmd run typecheck` 通過；`npm.cmd test` 通過（vitest 88 檔 1237 通過、1 略過）。

## 沒有做的

- 經由部署後的系統（HTTP 與頁面）的比對：第二階段，步驟與預估時間在 README 第 10 節（約 35 至 80 分鐘）。
- 第二層客訴模式的推估、第三層全部（含 LLM）：UT 的去識別化資料沒有不良代碼、拓樸、SOP 與案例。
- Linux 與 Python 3.12 上的數值。
- 沒有修任何一項不符。

## 需要 user 決定的

README 第 11 節共 9 項。最主要的三項：引擎與定義不符的幾處要不要修；內容相同的欄位造成排名隨執行與列順序改變要怎麼處理（會影響第二層的分布庫）；第三層要用自編的示意知識檔測，還是改用 Kit 內附的合成示範資料量一致性指標。

## 審查後的修正（2026-12-02）

Codex 審查的三項 P2 都已修正，另加提交，沒有 amend 或 rebase：

1. `compare.py` A28、A29：先驗前 10 名的個數，再驗高於第 10 名的特徵都在、輸出的特徵不低於第 10 名，才放寬同分互換。
2. `compare.py` A39、A40：替補特徵要用標準答案算出的加權分數確認與第 5 名同分才接受，接受後其餘欄位照驗；另驗特徵不重複。
3. `repeat.py`：只有 `all_features`、`selected_features` 可以用「元素相同、先後不同」的規則，其餘陣列逐位置比較。

驗證：空的 `T2_feature`（A28 報 10 個不符）、第 5 名換成低分特徵（A39、A40 各 1 個不符）、`bound` 與 `range` 上下對調（各 2 個「其他」）都被報出；有同分互換的結果檔仍通過。以既有結果檔重新比較：52 個項目的結果與各分類的個數都沒有變，只有比對的值由 7770 增為 8235。`npm.cmd run typecheck` 通過。細節在 README 第 9 節。

## 第二階段（2026-12-02，測試機，經 HTTP）

user 同意使用測試機後執行；細節在 README 10A 節。畫面核對這一輪略過。

- 部署 `deploy.sh up a4`（既有組合，沒有改 `configs.json`）962 秒；容器是 Linux、Python 3.12.8，套件版本與本機相同。
- 正確性（`results/vm-correctness.md`）：48 項（第二層沒有經系統跑），42 通過、5 不符、1 形狀不符，每一項與第一階段相同。
- 與本機結果的值比較（`results/vm-vs-local.md`）：摘要統計、界限、超界、相關係數完全相同；主成分相關的值最大相對差 5.1e-12；判定相同；同分特徵互換造成 49 個「其他」，原因與第一階段列順序打亂時相同。
- 經系統重跑 20 次（`results/vm-consistency.md`）：只有事件的時間戳與隨機識別碼不同。同一個服務行程內沒有排序類差異；重啟後端後再跑一次才出現（`results/vm-after-restart.md`）。
- 耗時：部署約 16 分鐘、20 次分析共約 67 秒、拆除 20 秒，合計約 19 分鐘。
- 拆除後測試機的映像、資料卷、網路、家目錄與磁碟可用空間和部署前逐行相同。原本就在的 `s4-baseline`（已停止）沒有動。帳號檔與轉埠已清掉。

## 給審查者

- 請先看 README 第 3、6 節（定義與預期）與提交 6aad1f7，確認標準答案是在執行 Kit 之前定下的；之後對 `reference.py` 的唯一修改是多輸出一個欄位（README 第 9 節）。
- `results/` 不含資料列、產品編號與個別量測值；Kit 的結果檔與分析輸入都在 repo 之外（`%TEMP%\ut-analysis-work`）。
