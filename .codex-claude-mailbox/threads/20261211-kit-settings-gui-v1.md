# D264 至 D266 Kit 設定樣板的 GUI 編輯第一版（D259 段 5a 加段 6）

- 協調者：composer-refactor-79
- 執行：account2（session「Leader session 待辦工作交接」）
- 依據：`20261211-kit-settings-gui-feasibility.md` 的 account2 分析（做法 1，S1 至 S4）
- user 2026-12-11 晚核定：第 1 題指 B；第 2 至 7 題照協調者建議（原話：「三項都同意，照建議執行」）

## user 已定的範圍

1. 對象：Kit 宣告的設定樣板，以及每條產線在樣板上的值（D259 產線設定組）。
2. 操作者：開發者在 Composer 為每條產線事先填好，隨交付包交出。現場上線後調整不在範圍。
3. 保存：與 Recipe 相同，工作階段內編輯、下載成檔、之後匯入。不做 Composer 內的持久保存。
4. 先用虛構 Kit 與 `config/lines/examples` 做機制；真實 Kit 宣告樣板會改 `kits/`，另案逐項請 user 核准，本工作不碰 `kits/`。
5. 預覽確認點（S5，段 5b）放第二階段，本工作不做。
6. 值格式超出子集：由 `kit-check` 在宣告時擋下，要求 Kit 作者簡化。不提供「直接編輯 JSON」退路，也不做 `x-form: raw`。
7. 每個值格式欄位強制有業務語言的 `title` 與 `description`，`kit-check` 檢查。

## 決議編號

- D264：值格式驅動表單與子集（含 `kit-check` 新規則、`docs/kit-authoring.md` 更新）。
- D265：動作到樣板的對應（`schemas/action-catalog.schema.json`、`config/actions.json` 的 `requiresTemplates` 或你提出的替代）。
- D266：交付包帶出產線設定組與站別順序檔（段 6，`schemas/package-manifest.schema.json`）。

## 開工前先交計畫

在本 thread 寫「實作計畫」一節後 SendMessage 通知協調者，等協調者回覆再寫程式：
- 子集的明確清單（支援哪些構造、擋哪些），並說明與分析中 3.1 的差異。
- D265 對應表放在哪、格式、為何。
- 段 6 站別順序檔格式；有條件分支的流程第一版如何處理（D259 3.4：不產生，要明確回報，不靜默略過）。
- 分段與提交切分（建議 S1、S2、S3、S4 各自可驗證），預計檔案清單、時間範圍。

## 硬性限制

- 秘密值不落地：表單不出現密碼或連線字串欄位，`secret_ref` 只收引用識別碼；疑似秘密值即時擋下，不進工作階段儲存或匯出檔。
- 節點選單只列該產線展開後、且動作由該 Kit 實作的節點；不可排序；存檔前一律跑 `checkLineProfile`。
- 使用者只看得到業務語言；錯誤訊息翻譯成業務語言。
- D239：錯誤與缺口清單不推動主畫面，用抽屜、疊層或框內捲動；需要瀏覽器量測時由你執行並把數字寫進 `DESIGN.md`。
- 授權相關測試標為「未涵蓋」（Composer 沒有身分機制）。
- 不加依賴、不改 `kits/`、不 merge、不 push；約定式提交、純文字、不含 co-authored、claude、anthropic。
- 不讀 Desktop 的 侑特資料*、daihui_project、Analytical-Four。
- 分支 `feature/kit-settings-gui`，worktree 放 `Desktop\composer-refactor-worktrees\`。
