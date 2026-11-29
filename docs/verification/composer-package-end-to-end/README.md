# Composer 畫面產出的交付包，原樣安裝並操作一次

日期：2026-11-29
分支：`feat/composer-package-e2e`（自 `main` 的 420a414 開出）
性質：驗證紀錄，另含部署腳本的一處修改。沒有取決議編號。

## 1. 目的

D229 讓流程文件的表單在安裝時自動發布，但當時測試機上用的交付包是腳本依格式組成的（`../system-forms-from-composer/make_delivery.py`），沒有經過 Composer 的畫面。這次補上這一段：在 Composer 畫面上做出交付包，一個位元組都不改，組裝、併入、安裝到測試機，再上傳去識別化的 UT 檔並在瀏覽器裡看產出的系統。

## 2. 結論

| 項目 | 結果 |
|---|---|
| Composer 畫面產出交付包 | 可以。`output/my-system-delivery-f01feae3fb26.zip`，流程文件 6 個生產邏輯、15 張表單；頁面沒有回報錯誤 |
| 交付包原樣組裝與併入 | 可以。10 個 Kit；15 張表單各轉出一份定義 |
| 交付包原樣部署 | 修改前不行，修改後可以。部署腳本原本只收系統名稱為 `pt-<組合>`、Kit 與 `configs.json` 既定組合相同的交付包；Composer 寫出的系統名稱固定是 `my-system`，Kit 由流程決定。見第 4 節 |
| 安裝 | 成功，1284 秒（含 analytical-four 的映像建置）。沒有執行任何建立表單的腳本 |
| 系統裡的表單 | 流程文件 15 張全部是使用中的版本，逐欄比對差異 0 |
| 上傳去識別化的 UT 檔 | P1 14/14（14 筆）、P2 13/14（260 筆）、P3 99/100（354 筆），合計 126 檔 628 筆，與 D229 用腳本組成的交付包相同；被拒的 2 檔原因也相同 |
| 在瀏覽器看產出的系統 | 7 個分頁；三張表單在「通用表格」頁顯示使用中版本 1，紀錄數 14、260、354，與上傳的回應一致；頁面沒有回報錯誤 |

畫面做出的三張目標表單（form-1、form-3、form-7），與 D229 當時腳本組出的定義逐欄相同（欄位識別碼、名稱、型別、必填、識別欄位、檔案中的欄名），差異 0。

## 3. 做法

### 3.1 在 Composer 畫面上做出交付包（`walk.mjs`）

以瀏覽器自動操作（Playwright 驅動本機的 Chrome），只做使用者做得到的事：點按鈕、選檔案、填欄位、勾選。Composer 是分支上的原始碼，以 dev server 執行。步驟與 `../composer-walkthrough-source-system/walkthrough.mjs` 到下載為止相同，差別兩處：

- 沒有另外手動加入「製造數據分析」的生產邏輯，也沒有設定批號格式、產品規格與分頁順序（這些與表單無關）。來源流程自己的「分析」生產邏輯仍讓 Composer 選入 analytical-four-kit。
- 三張目標表單照「樣本提醒」在畫面上修改：整數欄位全部改成小數（P1 29 欄、P2 12 欄、P3 13 欄）；P2 把卷號（Winder number）勾為第二個識別欄位。當時畫面上顯示的提醒文字記在 `walk.json`（從畫面讀出，不是手寫）。

其餘：匯入 `docs/thesis-case/form-analysis.aov.json`；15 個需要表單的節點各選一份去識別化後的 UT 檔；依畫面提示補 11 項必填設定（佔位值）；五個步驟逐一確認；客戶代稱填 `client-a`；按「下載設定交付包」。

### 3.2 安裝

```
PT_DELIVERY=<解開的交付包> PREVIEW_PYTHON=<有 jsonschema 的 Python> bash services/package/e2e/pages/deploy.sh up walk
```

`walk` 不是 `configs.json` 的組合，所以系統就是交付包自己的：設定檔原樣組裝，打包前端，併入交付包，送上測試機，簽一張測試用授權，建置並啟動。堆疊名稱 `pt-walk`。

### 3.3 檢查與上傳（`check.sh`）

- `../system-forms-from-composer/upload_only.py`：逐欄比對 15 張表單的使用中版本與流程文件，再把 P1、P2、P3 資料夾的檔案上傳到 form-1、form-3、form-7。不建立、不修改任何表單。結果在 `results/upload.json`。
- `look.mjs`：以合成的管理者帳號登入，記下分頁，在「通用表格」頁看三張表單的欄位定義與紀錄清單。結果在 `results/look.json`，截圖在 `shots/05` 至 `07`。

`check.sh` 以 `EXPECT` 核對上傳的檔數與筆數（預設是上表的數字），不符就失敗；這項核對與 `look.mjs` 對紀錄清單的嚴格檢查是 Codex 掃描後加的，加了之後沒有再對部署的系統執行一次，只以這次的結果檔離線檢查過。

帳號檔取到 repo 之外的暫存資料夾，結束時連同 ssh 轉埠一起移除；密碼沒有印出。

## 4. 這次看到的事

1. **部署腳本擋下 Composer 自己寫出的交付包。** `deploy.sh` 的 `PT_DELIVERY` 要求系統名稱是 `pt-<組合>` 而且 Kit 與該組合相同。Composer 的系統名稱固定是 `my-system`（畫面上沒有可改的地方），Kit 由流程推導，兩個條件都不會成立。已修改：名稱不是 `configs.json` 的組合時，交付包的設定檔原樣組裝，授權裡的系統名稱取自設定檔；既定組合的檢查不變。
2. **Composer 的系統名稱不能改。** 每一份交付包的系統名稱都是 `my-system`。同一台機器上裝兩套由 Composer 產出的系統時，兩套的系統識別碼相同；這次沒有驗證會發生什麼事。user 2026-11-29 決定：實際交付預設每台機器一套系統，名稱不改；同機裝兩套不在支援範圍內。
3. **設定檔寫的資料庫是 `sqlite`，產出的系統實際用 PostgreSQL。** 組裝程式不讀這個欄位，不影響安裝；但設定檔的內容與實際不符。user 2026-11-29 決定修改：Composer 起始的設定檔改寫 `postgresql`（分支 `fix/recipe-database-engine`）；匯入的設定檔保留它自己帶的值。`output/` 裡的交付包是修改前產出的，仍寫 `sqlite`。
4. **來源流程會帶入 analytical-four-kit，安裝因此要 21 分鐘。** 其中建置映像與啟動占 1265 秒。這個 Kit 組合（analytical-four 加上日誌）先前沒有部署過，這次啟動成功、四個容器健康。
5. 檢查腳本第一版讀到 form-7 的紀錄數是 0：頁面在畫出回應之前顯示「共 0 筆」，腳本讀得太早。改成等到頁面顯示伺服器回覆的筆數後再讀，三張表單為 14、260、354。這是檢查腳本的問題，不是系統的問題。

## 5. 沒有驗證的事

- 「現場改過表單再升級」與多個初始化同時執行，在部署上仍沒有重現（只在資料庫測試中驗證，D229）。
- 交付的表單在產出系統的畫面上修改後再上傳。
- 其餘 12 張表單只比對了定義，沒有上傳資料。
- 產出系統的其他分頁（製造數據分析、資料查詢、日誌等）只確認分頁存在，沒有操作；頁面操作測試（D219）沒有對這個組合執行，因為它不是 `configs.json` 的組合。
- 沒有讀回寫入的紀錄內容，只看了上傳的回應與畫面上的筆數。
- 安裝走的是測試用的部署腳本（與 D219 相同的步驟），不是安裝精靈。

## 6. 資料

只用去識別化後的 UT 檔（`tools/ut-deidentify`，輸出在 repo 之外）。進到這個資料夾的只有欄位名稱、去識別化後的檔名、被拒的兩個檔的錯誤訊息，以及截圖裡的去識別化後的值。原始資料與來源系統的資料夾都沒有使用。

## 7. 收尾

`deploy.sh down walk`：容器、資料卷、網路、映像與 `~/pt-walk` 都已移除，沒有新的無標籤映像。ssh 轉埠已關閉（18090 沒有程序在聽），帳號檔已刪除。測試機只剩停止狀態的 s4-baseline。

## 8. 重做方式

```
node tools/ut-deidentify/deidentify.mjs <UT 原始資料夾> <資料夾>
npm.cmd run dev -- --port 5199 --strictPort --host 127.0.0.1
node docs/verification/composer-package-end-to-end/walk.mjs <資料夾> http://127.0.0.1:5199/
# 把 output/*.zip 解到 repo 之外的 <交付包>
PT_DELIVERY=<交付包> PREVIEW_PYTHON=<python> bash services/package/e2e/pages/deploy.sh up walk
bash docs/verification/composer-package-end-to-end/check.sh walk <交付包>/aov/workflow.aov.json <資料夾>
bash services/package/e2e/pages/deploy.sh down walk
```

測試機上同時只能有一個 `pt-` 堆疊；資料庫測試與這個部署不要同時進行。
