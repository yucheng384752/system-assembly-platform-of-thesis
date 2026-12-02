# Form-analysis 使用 AoV 加 Kit 前後比較：檔案說明

日期：2026-11-30
分支：`feature/form-analysis-aov-compare`（自 `main` 的 05afa14 開出）
性質：論文案例材料。沒有修改產品程式、契約或 Kit。2026-12-02 由 D241 納入論文範圍（user 決定：屬於論文範圍，而且是重要比較）。

| 檔案 | 內容 | 怎麼來的 |
|---|---|---|
| `comparison.md` | 比較說明（主文件） | 產生檔 |
| `form-analysis-before.aov.json` | 使用前：來源系統 52 步照實轉成的 AoV，沒有 Kit 動作、表單與設定 | 產生檔，來源是 `../form-analysis-source.json` |
| `form-analysis-after.aov.json` | 使用後：Composer 以 AoV 加 Kit 建出的流程，移除生產邏輯「製造數據分析」 | 產生檔，來源是下一列 |
| `delivery-workflow.aov.json` | 走查交付包內的流程規格，原樣解出 | `docs/verification/composer-walkthrough-source-system/output/my-system-delivery-13975db28179.zip` 的 `aov/workflow.aov.json`，sha256 `fc5c228aee49a331b8de76434f5b37876ca0910dadca874c67fc1f2a0e627b29`（與交付包 `package-manifest.json` 記載的相同） |
| `delivery-system.recipe.json` | 同一份交付包的系統設定檔，原樣解出（用來取分頁順序） | 同上壓縮檔的 `config/system.recipe.json`，sha256 `97780d195662d9823605ff501b50515256f69359d8f23b180ec985586068d8cd` |

產生與檢查：`apps/composer-gui/src/thesisFormAnalysisCompare.test.ts`，已在 `npm test` 內。產生檔過期時測試失敗；更新方式寫在 `comparison.md` 最後一段。

兩份 AoV 都可以在 Composer 的「匯入流程規格」載入畫布查看。

存進案例庫（2026-12-02，D242）：兩份流程的步驟是登入、上傳、查詢這類操作，沒有物料流，所以沒有替節點編物料流類別（領料、填單、入庫或出庫）。保存時開啟「這份流程沒有物料流」，整張畫布的流程（6 個生產邏輯、52 個節點）存成一個版本，版本內的專案是空的，並記下這項宣告。做法：在 Composer 的「案例庫」各建立一個案例；在 AoV 畫布以「匯入流程規格」載入檔案，展開「保存到案例庫」，選案例、開啟開關、填專案名稱與識別碼、修改原因與作者後保存。2026-12-02 已用暫存的資料檔實際存入並讀回（紀錄在 `.codex-claude-mailbox/threads/20261202-fa-compare-case-store.md`）；正式的案例庫資料檔 `data/case-store.sqlite3` 已於 2026-12-02 存入這兩份流程（user 指示，作者 yucheng）：案例「Form-analysis 使用 AoV 前」與「Form-analysis 使用 AoV 加 Kit 後」各一個版本，版本內專案識別碼為 `form-analysis-before`、`form-analysis-after`；以產品的匯入與打包函式組出整合包，經案例庫服務寫入後讀回，作者、修改原因、宣告紀錄、6 個生產邏輯與 52 個節點、內容雜湊都相符。這次沒有在畫面上實際點擊。
