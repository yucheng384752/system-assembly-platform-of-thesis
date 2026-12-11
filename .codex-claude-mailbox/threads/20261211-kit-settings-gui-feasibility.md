# 可行性分析：在 Kit 設定中以 GUI 操作設定

- 協調者：composer-refactor-79
- 執行：account2
- 類型：只做分析，不寫程式、不開功能分支
- user 2026-12-11 原話：「讓account2分析"在kit設定中使用GUI的方式操作設定"的可行性」

## 要回答的問題

1. 現況：Kit 的設定目前怎麼定義、怎麼被修改、存在哪裡。至少涵蓋：Kit 契約的 settingTemplates 與產線細部設定（D259 段 3、4，libs/line-profile、x-nodeList）、Composer 參數設定頁已能用 GUI 改的部分、仍要手改 JSON 或檔案的部分、交付包與組裝時如何帶出設定（段 5、6 尚未做）。列出檔案與行號。
2. 範圍界定：「Kit 設定」可能指哪幾種東西（Kit 契約層、Kit 設定組／產線設定、部署後系統內的設定）。逐一說明各自以 GUI 操作的意義；不確定 user 指哪一種時，列成待 user 回答的開放式問題，不要自行選定。
3. 可行做法：以既有 JSON Schema（Ajv draft 2020-12）驅動表單的可行性，schema 中哪些構造（$ref、遞迴、oneOf、x-nodeList、enum、秘密值 secret_ref）好做、哪些難做；與現有 renderer（libs/ui-runtime，D13 預覽與產出共用）能否共用。至少比較兩種做法，給建議與理由。
4. 限制與風險：秘密值不落地（只能填 secret_ref）、順序與適用節點護欄、預覽無副作用、D239 不推動主畫面、kits/ 既有產品程式改動需 user 逐項核准、新依賴需 user 核准（分析中若建議新套件要標明，不可安裝）。
5. 與 D259 段 5、6 的關係：是否重疊、應否合併或排序。
6. 工作量：分段與時間估計（用範圍並說明主要不確定因素）、需要新增的決議與契約變更。
7. 驗證方式：若實作，如何測（單元、元件、瀏覽器量測）。

## 規則

- 只讀與分析；不改程式、不提交程式碼。報告寫在本 thread「account2 分析結果」一節，提交只含本 thread（約定式提交、純文字、不含 co-authored、claude、anthropic），提交前先確認 main 沒有其他人未提交的改動，或改在專用 worktree 分支提交並回報雜湊。
- 不讀 Desktop 的 侑特資料*、daihui_project、Analytical-Four；kits/ 只讀。
- 不 merge、不 push。完成後 SendMessage 通知 composer-refactor-79，附結論摘要與待 user 回答的問題。
