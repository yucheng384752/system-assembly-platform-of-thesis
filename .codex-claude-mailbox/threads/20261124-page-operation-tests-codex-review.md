# Codex 審查原文：頁面操作測試（D219，c76102a..e2ccb91）

日期：2026-11-24。以下為 Codex 的輸出原文，未經改寫；處理情況記在 `20261124-page-operation-tests.md`。

審查範圍為 `c76102a..e2ccb91`，目前分支與 HEAD 均符合指定。建議先修正前兩項資源誤刪風險，再把測試結果作為回歸驗證依據。

以下路徑除另註外，均相對於 `services/package/e2e/pages/`。風險情境是依程式流程推導，沒有實際操作 VM。

1. **高：部署被拒絕後，矩陣仍可能拆除既有部署。**  
   **位置：** [matrix.sh:15](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/matrix.sh:15)、第 23 行；`deploy.sh:55–61、115`。  
   **問題：** 若 VM 已有 `pt-base`，`up base` 會保護性拒絕；但矩陣不論原因都接著 `down base`，後者執行 `down -v`，會刪除原有部署與資料卷。這直接抵銷了部署前檢查。  
   **建議：** 本次執行取得部署目錄所有權後才允許自動清理，例如以唯一執行識別碼與原子建立目錄記錄歸屬；前置檢查拒絕時不得呼叫 `down`。  
   **信心：高。**

2. **高：部署前映像快照不能證明新映像屬於本次部署。**  
   **位置：** [deploy.sh:124](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/deploy.sh:124)，另見第 73–75 行。  
   **問題：** `comm -23` 選出的是「快照之後出現的所有 dangling 映像」。期間其他工作建立、後來失去標籤的映像也會入選。Docker 拒絕刪除容器正在使用的映像，不能保護尚未使用但仍有用途的映像。  
   **建議：** 移除這段全 VM 的差集刪除；僅清除可由本次建置標籤或明確記錄的 ID 證實歸屬的資源。無法辨識歸屬的映像只列出，不自動刪除。  
   **信心：高；其他工作是否並行屬情境假設。**

3. **高：失敗 trace 會留下登入秘密，刪除帳號檔不足以清除。**  
   **位置：** [playwright.config.mjs:24](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/playwright.config.mjs:24)、`lib/stack.mjs:39–46`、`run.sh:21`。  
   **問題：** tracing 涵蓋登入。已追讀本機 Playwright 實作，其 trace 會附帶請求本文，因此非預期失敗留下的 trace 可能包含登入密碼與回應中的 token；清理僅移除帳號 JSON。這與「只保留一輪執行期間」的秘密值描述不符。  
   **建議：** 若要維持秘密不落地的承諾，先關閉此組測試的 trace。若必須保存，將其明確視為秘密檔案，限制存取、訂定刪除期限並修正文書；不能只遮蔽畫面密碼欄位。  
   **信心：高；未開啟任何實際 trace 或秘密檔案。**

4. **中：五個 `test.fail` 都可能掩蓋其他原因的失敗。**  
   **位置：** [03-upload.spec.mjs:36](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/specs/03-upload.spec.mjs:36)、第 63 行；`06-query.spec.mjs:15`；`07-analytics.spec.mjs:17、30`。  
   **問題：** 標記都在登入與準備之前。登入斷言失敗、建表失敗、上傳筆數不符，以及 analytics 的其他 API 拒絕，都可能被算成預期失敗。`summary.mjs:6` 只印出截短錯誤，沒有驗證原因；`matrix.sh:18` 又只取最後的計數。過去人工核對正確，不能保證下一輪仍正確。  
   **建議：** 先讓登入與資料準備以一般失敗處理，再限定已知缺陷的單一步驟。只有觀察到精確的已知回應／狀態才標記預期失敗；其他狀態正常失敗。保留最終成功斷言，使產品修好時仍出現非預期通過。  
   **信心：高。**

5. **中：上傳案例有未宣告的資料相依，且修好產品後互相矛盾。**  
   **位置：** [03-upload.spec.mjs:62](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/specs/03-upload.spec.mjs:62)，另見第 8、35–59、74–84 行。  
   **問題：** 「同一檔案都是重複」依賴前一案例真的寫入 B01、B02，並非註解所說只依賴第一個表單。目前前案在預覽就失敗，資料根本不存在。產品修好後，最後一案卻仍要求同一表單為零筆，與已匯入兩筆矛盾。  
   **建議：** 各案使用自己的表單；重複案例自行建立兩筆資料。將 `today` 案例的退場條件與產品修復綁定，不能保留為永久規格。  
   **信心：高。**

6. **中：矩陣失敗沒有反映在退出碼，還可能引用舊報告。**  
   **位置：** [matrix.sh:17](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/matrix.sh:17)，第 18–24 行。  
   **問題：** 測試退出碼只被印出；部署失敗、拆除失敗也沒有累積成最終失敗。通常最後仍退出 0。若 `run.sh` 在產生報告前失敗，固定名稱的舊 JSON 仍可能被拿來計數。  
   **建議：** 累積任何部署、測試、報告解析與清理失敗，最後明確 `exit 1`；每輪採用唯一報告目錄，且只讀本輪確實產生的報告。  
   **信心：高。**

7. **中：清理註冊過晚，部署流程也沒有中斷清理。**  
   **位置：** [run.sh:16](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/run.sh:16)，第 17–21 行；`matrix.sh:13–24`；`deploy.sh:72–105`。  
   **問題：** 帳號檔寫出後，到 trap 註冊前仍有失敗窗口，例如 `chmod` 失敗會直接退出並留下檔案。`matrix.sh` 沒有退出／訊號清理，直接執行 `deploy.sh up` 途中失敗也會留下已建立資源。若失敗發生在 `.env` 或 `up.sh` 就緒之前，現有 `down` 還可能先失敗，無法刪除目錄。  
   **建議：** 在第一個秘密檔或背景程序建立前註冊清理，處理 `EXIT/INT/TERM`，並對 SSH PID 執行 `kill` 後 `wait`。部署拆成可辨識階段，清理只能針對本輪擁有的資源，也須能處理尚未形成完整 Compose 部署的狀態。  
   **信心：高；訊號在 Git Bash 的實際行為未重現。**

8. **中：秘密檔案的路徑、權限與保留期限沒有完整約束。**  
   **位置：** [run.sh:11](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/run.sh:11)，第 14–17 行；`deploy.sh:84–87`；`.gitignore:1–3`。  
   **問題：** 帳號檔先依現行 umask 建立，再改成 0600；固定檔名也會讓同組合的並行執行互相覆寫／刪除。`pass.txt` 沒有限制權限且一直保留。`PT_OUT` 沒有阻止設在 repo 內；`PT_WORK` 設在 repo 時，passphrase 會先寫出，才由後續私鑰產生器拒絕。Git Bash 的 `chmod` 也不能直接當成 NTFS ACL 已受限的證據。  
   **建議：** 先驗證絕對路徑在 repo 外，再建立每輪專用私密目錄；POSIX 使用 `umask 077`，Windows 明確限制 ACL。替重用金鑰與 passphrase 提供明確清理方式。  
   **信心：高；實際讀取權限取決於主機 ACL／umask。**

9. **中：分頁預期值與產品共用同一映射，可能一起錯、一起通過。**  
   **位置：** [lib/stack.mjs:8](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/lib/stack.mjs:8)，第 25–26 行。  
   **問題：** 測試直接匯入組裝程式的 `KIT_PAGES`。若產品映射誤刪某個 Kit 的頁面，測試預期也跟著刪除；`hasPage` 還會跳過該頁測試，無法守住「選了 Kit 就應有其頁面」。  
   **建議：** 在測試資料中固定各組合應有的頁面清單，作為獨立驗收契約；不要由正在驗證的產品映射推導是否跳過。  
   **信心：高。**

10. **中：`all` 不包含 analytical-four，與「全部加上」不一致。**  
    **位置：** [configs.json:25](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/configs.json:25)；[docs/decision-log.md:332](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/docs/decision-log.md:332)。  
    **問題：** `all` 只有十個 Kit，缺少 `analytical-four-kit`。因此 `all` 的成功不能代表包含製造數據分析的整合成功，其兩案仍被略過。thread 的數字有如實反映此點，但 D219「全部加上」沒有。  
    **建議：** 將該 Kit 納入真正的 `all`；若十個 Kit 是有意保留的較小組合，重新命名並另外提供完整組合，同步修正文書。  
    **信心：高。**

11. **中：整列文字斷言會把日期當成數量，錯誤案例也未核對具體原因。**  
    **位置：** [02-forms.spec.mjs:61](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/specs/02-forms.spec.mjs:61)，第 69–72、92 行；`04-dataflows.spec.mjs:82`；`05-edit-reasons.spec.mjs:28–31`。  
    **問題：** `toContainText('11')` 即使 qty 錯誤，也可由同列 `2026-11-01` 滿足；更新後的 `'21'` 也可能來自其他欄位或時間。錯誤檔只檢查有一個 `li`，未確認重複鍵、錯誤型別及列號；資料流只要求任意 alert；重複原因接受任何 ≥400 的字串訊息，包括非預期伺服器錯誤。  
    **建議：** 依欄位定位 cell 並精確比對數值；逐一斷言預期錯誤列號與原因。重複原因限定 409 及對應代碼，資料流限定已發布表單的拒絕訊息。  
    **信心：高。**

12. **中：零筆斷言可能在資料尚未載入時就通過。**  
    **位置：** [03-upload.spec.mjs:49](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/specs/03-upload.spec.mjs:49)、第 84 行。  
    **問題：** 產品 `FormsPage.tsx:216–218` 選表時先把紀錄與總數設為零，之後才非同步查詢。因此「預覽未寫入」即使實際已寫入，也可能先看到初始 `共 0 筆` 而通過；讀取失敗同樣可能留下零筆。  
    **建議：** 點入紀錄頁前先等待該表單紀錄請求，確認成功並完成畫面更新，再斷言零筆與沒有錯誤。以明確載入完成狀態取代單純等待零值出現。  
    **信心：高。**

13. **中：日誌篩選的空集合會讓逐列斷言無條件通過。**  
    **位置：** [08-logs.spec.mjs:35](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/specs/08-logs.spec.mjs:35)、第 47 行。  
    **問題：** 沒有結果時，空狀態列沒有第 3／4 個 cell，`allTextContents()` 得到空陣列，迴圈零次就通過。層級測試也沒先證明原資料存在其他層級，因此篩選失效仍可能通過。  
    **建議：** 篩選後先確認本案建立的已知日誌仍存在、結果非空，再核對每列；層級測試需要可區分的正例與反例。不要只比較會受其他活動影響的全域總數。  
    **信心：高。**

14. **中：部分「頁面正常」檢查仍不足以驗證宣稱的操作結果。**  
    **位置：** [07-analytics.spec.mjs:45](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/specs/07-analytics.spec.mjs:45)、第 63 行；`01-shell.spec.mjs:44–58`；`09-analytical-four.spec.mjs:13–28`。  
    **問題：** 趨勢等待只匹配路徑，可能接到初始或前一次請求，未核對日／週／月參數；CSV 只要求第一列逗號分割超過三欄，錯誤表頭仍通過。頁面巡覽只監聽 HTTP response，網路失敗未必有 response；標題與非空 panel 也不代表資料載入成功。shell 對已知 409 的豁免還涵蓋整輪所有頁面。  
    **建議：** 趨勢等待限定表單及 `granularity`，再驗證畫面結果；CSV 精確核對表頭與已知資料。為頁面指定載入完成條件，記錄非預期 `requestfailed`，已知豁免只限 analytics 的特定請求。  
    **信心：高；具體競態是否發生未重現。**

15. **中：SSH 就緒判斷可能接到既有埠；傳輸管線缺少失敗傳遞。**  
    **位置：** [run.sh:22](/C:/Users/gslab/Desktop/composer-refactor-pagetest-wt/services/package/e2e/pages/run.sh:22)，第 23–26 行；`deploy.sh:26、75–79`。  
    **問題：** 先測 TCP、後測 SSH 存活，既有監聽者可能讓迴圈先成功，即使新 tunnel 已開啟失敗；重試耗盡也沒有明確停止。部署腳本只有 `set -eu`，`tar | ssh` 或 `docker images | sort` 的前段錯誤可能被末段成功遮蔽。  
    **建議：** 明確確認本輪 tunnel 存活及埠就緒，逾時立即失敗；Bash 管線啟用 `pipefail`，遠端管線也明確傳遞失敗，不能把失敗的映像盤點當作有效快照。  
    **信心：高。**

另有兩點需要同步處理：

- `lib/stack.mjs:36` 的預設 `runId` 在各程序載入時以時間產生。worker 因非預期失敗重啟後，相依案例可能換成不存在的表單代碼。建議在 `run.sh` 啟動時產生並匯出一次 `PT_RUN`，再以 fixture 明確管理相依資料。**信心：高。**
- thread 第 55 行已明載失敗建置容器不會由 `down` 清除；這仍是現有清理缺口。`deploy.sh:136` 不宜無條件宣稱全部移除。此外 D219 的「帳密只放 VM」應改為包含本機暫存與診斷產物的實際生命週期。**信心：高。**

未發現本次新增受追蹤檔案含實際密碼或私鑰；VM 端 `accounts.py` 使用 0600 建檔，正常摘要也不主動列印密碼。但失敗時會輸出原始回應本文，建議對認證相關錯誤先遮蔽敏感欄位；實際是否回顯秘密尚未證實。

全程唯讀，未修改、提交、連線或部署，也未執行瀏覽器測試。完成原始碼交叉核對與 `git diff --check`；VM、Git Bash 訊號清理及 a4 實機行為未驗證。
