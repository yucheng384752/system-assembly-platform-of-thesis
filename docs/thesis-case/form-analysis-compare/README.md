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

存進案例庫：尚未完成。案例庫保存版本時要把一個生產邏輯轉成專案並通過規則編譯，這一步要求每個節點都有物料流類別（領料、填單、入庫或出庫）；兩份流程的 6 個生產邏輯各自被擋下（使用前與使用後都是 52 個節點各一條「還沒有設定物料流類別」）。來源系統的步驟不是物料流，沒有替節點編類別。處理方式待 user 決定。
