# 消融測試：只改 AoV，看產出的系統哪裡跟著變（2026-12-02）

派工：協調者「專案下一步方向與任務分派」。決議編號 D243（協調者配號）。
分支：`test/aov-ablation`（自 `main` 的 03a9ac4 開出）
工作樹：`C:\Users\gslab\Desktop\composer-refactor-worktrees\ablation`（`node_modules` 是 junction，指向主資料夾；移除工作樹前要先 `cmd /c rmdir` 拆掉連結）
狀態：第一階段（本機）完成，待協調者審查。沒有合併、沒有推送、沒有連測試機。

## 目的

user 的定義：「不改 code/kit 的情況下，改 aov 生成新的系統（消融測試）」。以去識別化的 UT 系統為基準，程式與 Kit 固定，每次只改 AoV 的一類東西，量產出的系統哪裡變、哪裡沒變、哪裡壞掉。

## 開發內容

全部在 `docs/verification/aov-ablation/`，沒有修改產品程式、`kits/`、契約或既有測試，沒有新增依賴。

| 檔案 | 內容 |
|---|---|
| `README.md` | 設計、基準、變體矩陣與級別、量測方式、預期與實際、發現、第二階段計畫、未涵蓋 |
| `variants.mjs` | 29 個變體：改什麼、對應 L0 至 L6、事前的預期與依據 |
| `composer.mjs` | 用 Vite 的載入器讀進 Composer 自己的程式（檢查、Kit 推導、系統設定檔、交付包），不另寫一份 |
| `run.mjs` | 產生變體 → 交付包 → 組裝 → 併入 → 與基準比對 → 寫結果 |
| `summary.mjs` | 系統包的 22 個檔案類別；把結果寫成表格 |
| `results/` | `results.json`、`summary.md`、`run-info.json` |

另外：`docs/decision-log.md` 補 D243。

提交順序（預期先於執行）：

1. `46085b5`：只有 `variants.mjs`（變體與預期）。這時還沒有任何變體執行過。
2. `c019c78`：`composer.mjs`、`run.mjs`、`summary.mjs`。
3. 第三個提交：README、結果、D243、這份 thread，以及 `summary.mjs` 多輸出一節「事前寫下的預期與依據」。`variants.mjs` 自第一個提交之後沒有改過。

## 設計上的選擇（都採最保守的做法，待 user 確認）

1. 基準選 `docs/verification/composer-package-end-to-end/output/` 的交付包：它是 repo 裡唯一由畫面產出、原樣安裝、收過去識別化 UT 檔的一份。走查那一份（含批號格式、產品規格、分頁順序）沒有原樣安裝過。
2. 基準的系統設定檔不直接取壓縮檔裡的，而是用目前的 Composer 由流程文件重新產生；與壓縮檔相比只有 `database.engine` 不同（`sqlite` 變 `postgresql`）。
3. 變體由程式直接改流程文件，再呼叫 Composer 的函式；沒有在畫面上操作。
4. 腳本放 `docs/verification/aov-ablation/`，與其他驗證紀錄的慣例相同；不會被 `npm test` 收進去。
5. 變體的流程文件、交付包與系統包不進 repo，只記校驗碼；可由腳本確定性地重做。
6. 本機不做前端打包、映像、簽章與部署。

## 測試方式與結果

```text
PREVIEW_PYTHON=<主資料夾>/services/preview/.test-venv/Scripts/python.exe node docs/verification/aov-ablation/run.mjs <repo 之外的空資料夾>
```

- 29 個變體加兩次基準，約 70 秒。同一份腳本共跑四次，`results.json` 逐位元相同。
- 做出系統包 27 個；沒有做出 2 個（v19 併入交付包被拒、v21 Composer 擋下），都在預期內。
- 與事前的預期完全相符 28 個；不符 1 個：v09 預期組裝檢查報告會變，實際沒變（基準的「選用的匯入」清單本來就是空的；預期寫錯，不是系統的問題）。
- 基準組裝兩次，354 個檔逐檔相同。
- `npm.cmd run typecheck`：通過（結束碼 0）。
- `npm.cmd test`：通過（結束碼 0）。Vitest 88 個檔 1237 個通過、1 個略過（既有的 `App.test.tsx`「未涵蓋：以 User 身分修改 MIS 項目」，與這次無關）；另兩組 Vitest 45 與 16 個通過；node 測試六組 14、22、19、23、53、29 個全數通過，沒有略過。這次新增的檔案都不在測試的收集範圍內。

## 主要發現（細節在 README 第 7 節）

1. 27 個做得出系統包的變體裡，12 個的系統包只有兩份原樣放入的副本不同。其中六個是使用者確實做了設定卻沒有進到系統：表單關聯、兩種動作參數、取消子功能、子功能選項、生產設定。
2. 真正會改變系統的只有三種修改：動作的集合（決定 Kit）、表單、分頁順序。
3. 在 Composer 改欄位顯示名稱，系統包裡比對上傳檔用的欄名也跟著變（v13）。
4. 拿掉 logs-ops-kit 會讓 `app/core/monitoring.py` 變回 platform-core-kit 的空實作，其他功能的操作紀錄也不再留存（v07）。
5. 文字欄位的最大長度：Composer 允許、交付包檢查通過，到發行端併入時才被拒（v19）。

## 第二階段的結果（2026-12-02 至 2026-12-03，分支 `test/aov-ablation-vm`）

已在測試機做完，結果在 `docs/verification/aov-ablation/results/vm-results.md`，事前的預期在 `vm-expectations.md`（提交 cdbdea9，先於任何安裝）。

- D 組九個表單變體：升級成功五個（v12、v13、v14、v20、v22）、被擋下並還原四個（v15 至 v18），都與預期相符；舊紀錄 648 筆每一輪都在。
- C 組五個 Kit 增減變體：都裝得起來；v11 少給 webhook 秘密值時失敗得夠早，但訊息沒有指出缺哪一個（唯一與預期不符的一項）。
- B 組四個（v23、v25、v26、v27）與 E 組 v29：與預期相符。v24、v28 沒有做。
- A 組：不含 analytical-four 的底 10 次都是 126 檔 628 筆；含 analytical-four 的基準 1 次，相同。
- 含 analytical-four 的基準那一輪第一次執行時開發機重新開機而中斷，2026-12-03 下午由協調者補跑（vm-results.md 第 8 節）；第 7 節的彙整也是協調者依已寫的內容補的，沒有新的量測。
- 測試機上還留著兩個無標籤映像與工作資料夾 `/mnt/docker-data/abl`，審查完再刪。
- 還沒有跑 Codex 審查。README 第 8 節仍是當初的計畫，沒有改寫。

以下是當初的計畫摘要（README 第 8 節）：

- D 組（表單修改後升級，九個變體）最值得做：先裝基準並上傳去識別化的 UT 檔，再用變體的系統包升級，看哪些自動發布、哪些被擋、舊紀錄是否還在、同一批檔的接受數是否改變。
- C 組（Kit 增減，五個變體）：全新安裝，看分頁與介面。
- B 組（系統沒變的變體，挑兩個）：確認設定真的沒有作用。
- 合計約 4 至 6 小時的測試機時間；含 analytical-four 的堆疊每次安裝約 21 至 22 分鐘，不含的約 4 分鐘。
- 開始前要先做兩件事：讓 `run.mjs` 能把兩個變體疊在一起（以不含 analytical-four 的組合當底，縮短安裝時間）；讀過 `services/package/e2e/upgrade` 能不能直接吃交付包做出的系統包。

## 沒有涵蓋

README 第 9 節。重點：裝起來之後的一切；L7；流程文件與使用者設定裡這次沒改的項目（工廠與生產邏輯的增刪、預估時間、資料流連線、可選值、刪欄位、刪關聯、客戶代稱、場域設定、節點細項與表單庫）；多類修改的組合；Composer 畫面上的操作；只有一個基準。

## 待 user 決定

README 第 10 節：基準是否改用走查那一份；六種「設了沒有作用」的設定怎麼處理；改欄位名稱時要不要自動記下原欄名；系統不支援的欄位規則要不要在 Composer 就擋下；第二階段做哪幾組。

## 給協調者

- 沒有跑 Codex 審查。
- 交件前 `git -c safe.directory=* log main..HEAD --format=%B | grep -icE "Co-Authored|Claude"` 為 0。
- 最後一次執行的工作目錄留在本機暫存資料夾的 `abl-work-run4`（repo 之外，約 114 MB），第二階段可直接拿每個變體的 `delivery/` 當 `PT_DELIVERY`；不需要時可刪，隨時能重做。

## Codex 審查後的修正（2026-12-03，協調者）

Codex 審查第二階段分支，回一項 P1、兩項 P2，都已修正：

1. P1，`vm/c-run.sh`：測試機上已經有 `~/pt-abl` 時，`deploy.sh up` 會拒絕，但腳本仍走到拆除，把不是這一輪建立的堆疊刪掉。現在開始前先檢查，已經存在（或連不上測試機）就直接結束，不安裝也不拆除；`RESUME=1` 不在此限。只做了語法檢查（`bash -n`），沒有在測試機上實際重現「已存在時不拆除」。
2. P2，`run.mjs`：`--on` 的變體設定裡有函式（v26 至 v29）時 `structuredClone` 丟例外。現在函式原樣帶過去；底與變體都有函式時先套底的、再套變體的。
3. P2，`run.mjs`：疊在底上時，變體寫下的分頁預期仍含底已拿掉的分頁（`--on v09 --only v29` 被誤判為不符）。現在預期會去掉底已拿掉的分頁。

驗證：`--on v09 --only v29`、`--on v26 --only v12`、`--on v26 --only v27` 三種都跑完且沒有不符。不加 `--on` 的完整一輪仍是 29 個變體中 28 個相符，`results.json` 與 `summary.md` 沒有變（`run-info.json` 只有日期與提交變了，沒有更新）。

已知限制：底本身改了分頁順序或導覽（例如 `--on v29`）時，其他變體對基準寫下的預期不一定適用，會被報成不符（`--on v29 --only v07` 就是）；這是報出來的不符，不是靜默通過。第二階段實際只用過 `--on v09`。
