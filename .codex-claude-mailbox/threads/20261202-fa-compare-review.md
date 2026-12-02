# 審查 fa-compare 分支（2026-12-02）

派工：協調者「aov composer 骨架文件」，經 leader（composer-refactor-a2）轉派給 account2。user 已決定交給 account2（2026-12-02）。
記錄分支：`review/fa-compare`（從 main 03a9ac4 開出）
工作樹：`C:\Users\gslab\Desktop\composer-refactor-worktrees\fa-compare-review`（node_modules 是 junction）

這是三件任務中的第 3 件，也是最後一件。

## 共通規則

- git 一律加 `-c safe.directory=*`。commit 用約定式提交、純文字、不加 Co-Authored-By 或任何 Claude 署名。交件前 `git -c safe.directory=* log main..HEAD --format=%B | grep -iE "Co-Authored|Claude"` 要是 0 筆。
- 不合併、不推送、不刪分支。
- 不可動：
  - 基線版 `C:\Users\gslab\Documents\New project\form-system-kit-composer`（只能讀）。
  - `Desktop\侑特資料`（只能用 `侑特資料-去識別化`）。
  - `docs/spec-index.md` 不可刪。
- 只用 mock 或去識別化資料；秘密值不落地。
- 需要新的決議編號先問 leader，不要自己配號。
- 回報與 thread 說明一律用繁體中文（台灣用語）。Fail loud：沒查的部分要寫明。

## 對象

- 分支 `feature/form-analysis-aov-compare` 上 1 個未合併的提交：`1a3039f`「docs(thesis-case): compare Form-analysis as an AoV before and after AoV plus Kits」。
- 2026-11-30 提交。8 個檔案，+12597 行，其中 3 個 `.aov.json` 佔大部分。分叉點是 `05afa14`。
- 現有的 worktree 在 `composer-refactor-worktrees/fa-compare`，那是別人的工作樹，不要在裡面寫入。
- 讀內容可以直接在你自己的工作樹執行 `git show 1a3039f:<路徑>` 或 `git diff main...feature/form-analysis-aov-compare`，不必讀工作目錄外的檔案。
- 不要在 `feature/form-analysis-aov-compare` 上加提交；記錄寫在本分支 `review/fa-compare`。

## 要查的事

1. 是哪個 session 寫的、是否已完成。用 ListAgents 找相關的工作階段直接問，不要猜；問不到就寫「問不到」以及問過哪些。
2. 內容與 `docs/project-spec.md`、`docs/decision-log.md` 是否一致（引用的決議編號、名詞、數字）。
3. 是否含有未去識別化的資料。特別檢查 `.aov.json` 與 `comparison.md` 有沒有真實客戶名、人名、料號或製程參數。去識別化的對照可參考 `Desktop\侑特資料-去識別化` 與 `tools/ut-deidentify`。
4. 能否乾淨地接到目前的 main：用 `git merge-tree --write-tree main feature/form-analysis-aov-compare` 檢查衝突；必要時在暫存分支試合併後跑 `npm.cmd run typecheck` 和 `npm.cmd test`。暫存分支用完要刪掉，並在 thread 寫明。

## 完成條件

- thread 寫出結論：可合併／需修改哪些／不建議合併，並附理由。
- commit 到 `review/fa-compare`。
- 用 SendMessage 回報 leader 結論。

## 做法

1. 來源：以 ListAgents 列出工作階段，詢問 `composer-refactor-5d`（已送達，至寫入本節時沒有回覆）；向 `composer-refactor-67` 發問時被本工作階段的權限分類器擋下（Unsanctioned Communication），沒有再試。之後 leader 轉達協調者查本機工作階段紀錄的結果，採用該結果（見結果第 1 項）。
2. 一致性：讀 `git show 1a3039f` 的 README 與 `comparison.md`，對照 `docs/decision-log.md`（D199、D200、D204、D205、D230）、`docs/thesis-source-inventory.md` 的章節（第 2、3.3、3.4 節與 S1 至 S6）、`docs/verification/composer-walkthrough-source-system/README.md` 的數字。
3. 去識別化：以 node 走過四個 JSON 檔（`delivery-workflow.aov.json`、`form-analysis-after.aov.json`、`form-analysis-before.aov.json`、`delivery-system.recipe.json`）的每個字串與數值，逐一人工檢視（扣掉 id、連線端點與座標後 298 個字串）；對照 `tools/ut-deidentify/README.md` 的轉換規則。
4. 交付包抽出檔：在 scratchpad 解開 main 上的 `my-system-delivery-13975db28179.zip`，比對 sha256 與位元組。
5. 合併：`git merge-tree --write-tree main feature/form-analysis-aov-compare`；再開暫存分支 `tmp/fa-compare-merge-check`（自 main 03a9ac4）試合併，跑 `npm.cmd run typecheck`、`npm.cmd test`。
6. leader 加查的「產生檔跟得上資料」：在試合併的分支上以 `THESIS_CASE_UPDATE=1` 重新產生三個產生檔，看 `git status`；再分別改壞 `form-analysis-before.aov.json`、`comparison.md`、來源 `delivery-workflow.aov.json`，確認測試失敗後以 `git checkout --` 還原。
7. 暫存分支 `tmp/fa-compare-merge-check`（試合併提交 2828347）用完已刪除，`git branch --list "tmp/*"` 為空。`feature/form-analysis-aov-compare` 與別人的工作樹 `fa-compare` 都沒有動。

## 結果

結論：**需修改一項後可合併**。內容、資料與測試都沒有擋合併的問題，但這份比較是新的論文案例材料，目前沒有決議記錄它（README 自己也寫「沒有取決議編號」），應先補一筆決議再合併。另有一項待 user 決定（存進案例庫），不擋合併。

1. 作者與完成狀態（協調者查工作階段紀錄，經 leader 轉達）：作者是工作階段「Form-analysis-server-specify-kit 與 AOV 架構」（紀錄檔 9e8d9aae，11/29 至 11/30 活動），11/30 11:55 提交後沒有再活動。比較文件與兩份 AoV 已完成，當時 typecheck、npm test 通過，兩份都在瀏覽器匯入 Composer 驗證過。未完成的只有「存進案例庫」：案例庫要求每個節點有物料流類別，兩份流程各 6 個生產邏輯（共 12 個）全被擋；作者沒有硬填，把「改案例庫存檔條件，或只用匯入方式查看」留給 user，user 尚未回答。README 寫的「6 個生產邏輯各自被擋下」指每份各 6 個，與「共 12 個」一致。
2. 與規格、決議的一致性：
   - 數字一致：52 步、42 條連線、39 步有動作、13 步沒有，與走查 README 第 39 列相同；交付包 7 個生產邏輯、15 張表單、1 條關聯，移除「製造數據分析」後剩 6 個邏輯，與走查 README 第 36 列相同。第 2 節對應程度 29＋10＋7＋6＝52。
   - 引用一致：凍結清單第 2 節（52 步）、第 3.3 節（來源分頁）、第 3.4 節（刻意差異）、S1 至 S6 都存在；第 8 節的 Q4（2026-11-12）、2026-11-17 的 user 決定取自 main 上既有的 `form-analysis-exclusions.json`，由程式讀出，不是手抄。移除的 analytical-four 邏輯在測試中以名稱「製造數據分析」核對，與 D199、D205 的 22 步流程是同一個 Kit。
   - 名詞：沿用「生產邏輯」「業務節點」「功能」「設定交付包」等畫面用語，沒有發現與 decision-log 衝突的新名詞。
   - **需修改**：決議中「使用 AoV 前後」的論文案例只有 D200（以 analytical-four 為標的），而 D204 把 analytical-four 前後比較改列未來項目。這份是以 Form-analysis 為標的的新前後比較，決議記錄沒有涵蓋它，`docs/thesis-aov-case.md` 也沒有提到 Form-analysis。建議由 leader 配號補一筆決議（範圍、與 D200／D204 的關係、存進案例庫待決），或請 user 確認這份比較是否屬於論文範圍。本次沒有配號、沒有修改 decision-log。
3. 去識別化：**沒有發現未去識別化的資料**。
   - 三份 AoV 只有步驟名稱、表單欄位名稱（P1 62 欄、P2 22 欄、P3 24 欄的表頭）、佔位參數（「執行時取得」、`winderNumber` 為 1）。表頭依 `tools/ut-deidentify` README 的「表頭原樣保留」規則本來就保留，不含值。
   - 沒有任何批號、日期、人名、量測值或樣本資料列；人名欄只有欄名（`Qaulity inspecrion`、`Qaulity control`、`operator`）。
   - `delivery-system.recipe.json` 有 `client-a`、`PR04 產品`、上下限 250 至 400 μm：main 上的走查 README 第 24 列已寫明是自訂的示範值與去識別化後的產品代號，而且同一份交付包壓縮檔早已在 main，本分支沒有新增暴露。
   - 兩個交付包抽出檔的 sha256 與 README 記載、與 main 上壓縮檔內的檔案相同（`fc5c228a…`、`97780d19…`），位元組一致。
4. 接到 main：
   - `git merge-tree --write-tree main feature/form-analysis-aov-compare` 結束碼 0，無衝突（樹 2b0bf3b）。分叉點 05afa14 之後 main 改了 66 個檔，與本分支的 8 個新檔沒有重疊。
   - 試合併後 `npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0：Composer vitest 89 個檔、1244 通過、1 略過（`App.test.tsx` 既有的「未涵蓋：授權邊界」刻意略過，與本分支無關），其餘各組 vitest 與 node:test 全部通過、0 失敗。
5. leader 加查：產生檔在目前的 main 上仍跟得上資料。
   - 以 `THESIS_CASE_UPDATE=1` 重新產生後 7 個測試通過，`git status` 沒有任何變更，三個產生檔內容不變。
   - 改壞 `form-analysis-before.aov.json`：測試失敗，訊息「…過期；請以 THESIS_CASE_UPDATE=1 更新」。只在 `comparison.md` 結尾加一行：測試失敗。改來源 `delivery-workflow.aov.json` 的 L6 名稱：3 個測試失敗，訊息「步驟 L6 的名稱不同：登出 與 登出X」。
   - 限制（小問題，不擋合併）：受檢查的產生檔只有 `form-analysis-before.aov.json`、`form-analysis-after.aov.json`、`comparison.md` 三個。leader 轉述的「三份 `.aov.json` 由程式產生」不準確：`delivery-workflow.aov.json` 是交付包原樣解出，不是產生的；它與 `delivery-system.recipe.json` 的 sha256 只寫在 README，測試沒有核對（本次手動核對相符）。若要防止這兩個檔被改，可在測試加 sha256 比對。

## 未涵蓋的部分

- 作者身分沒有由作者工作階段本人確認：`composer-refactor-5d` 沒有回覆；`composer-refactor-67` 的詢問被權限擋下；其他 6 個工作階段沒有問。採用的是協調者查紀錄檔的結果。
- 沒有在瀏覽器匯入兩份 AoV 重新驗證（只依作者的說明）；沒有重跑第 8 節的產出系統比對（文件自己也寫明本次未重跑）。
- 去識別化只檢查本分支新增的 8 個檔案；沒有檢查 main 上的交付包壓縮檔其他內容（手冊、檢查報告），也沒有讀 `Desktop\侑特資料` 原始資料做逐格外洩比對（規則不允許讀原始資料）。
- 沒有檢查 `thesisFormAnalysisCompare.ts` 的程式品質（只看了測試與產出）。
- 「存進案例庫」的處理方式仍待 user 決定。
