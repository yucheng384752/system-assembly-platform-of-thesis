# 主案例改了多少 Kit 程式碼，以及每一步的行為從哪裡來

日期：2026-12-06。基準：`main` 的 `69226ae`。只讀 git 與 repo 內的檔案，沒有執行任何系統，也沒有讀來源專案或任何資料檔。

這份文件回答兩件事：

1. 為了復現主案例（Form-analysis 來源系統，凍結的 52 步，`docs/thesis-source-inventory.md`），`kits/` 底下改了多少程式碼。
2. 52 步裡每一步在產出系統上的行為，是由流程文件與系統設定檔（Recipe）的宣告決定的，還是只要選了 Kit 就有的既有程式，還是為這個案例新寫或搬進來的程式。

文中「量到的」指有執行結果的檔案可查；「讀程式」「讀文件」指只看了程式或文件，沒有執行。

## 1. 結論摘要

- 複製基線之後，`kits/` 淨增 57,949 行、淨減 643 行（408 個檔）。其中主案例選用的 10 個 Kit 佔 53,261 行。
- 明確為主案例而做的提交有 17 個，在 `kits/` 內新增 13,259 行、刪除 130 行：
  - 從來源系統搬進來的產品程式 12 個檔、10,540 行（佔新增的 79%）。
  - 新寫或修改的產品程式 10 個檔，新增 262 行、刪除 26 行。
  - 測試 1,182 行、契約與設定 520 行、其他（來源說明、流程描述的變更紀錄等）755 行。
- 也就是說，為了讓 52 步對得上，Kit 這一側的工作量絕大部分是「把來源系統的程式搬進 Kit」，不是「用既有 Kit 組出來」。
- 52 步的行為來源：
  - 12 步：流程文件的動作決定提供它的 Kit 有沒有被選入（以 Kit 為單位），而該 Kit 裡做這件事的程式是為主案例從來源系統搬入的。
  - 15 步：由一定會帶入的 Kit 提供，流程怎麼畫都有；其中 13 步的程式為主案例改過或搬入，2 步只補了登記。
  - 12 步：由一定會帶入的 Kit 的既有程式提供，沒有為主案例改過。
  - 7 步：比較文件記為沒有對應動作（其中 L2 有為主案例寫的程式，見第 5 節）。
  - 6 步：只在瀏覽器內。
- 沒有任何一步的「怎麼做」是由流程文件決定的。流程文件能決定的只有「這個 Kit 在不在」。節點上的動作參數不會進到系統（消融 v24、v25 量到）。

## 2. Kit 程式碼變更量

### 2.1 範圍與取得方式

- 範圍：`518ef5d`（2026-09-30，複製基線 Kit 的提交，`kits/BASELINE.md`）之後到 `main`（`69226ae`）之間，動到 `kits/` 的提交。
- 共 171 個：合併提交 18 個、一般提交 153 個。合併提交在 `git log --numstat` 不列檔案，以下數字只算一般提交，所以不會重複計算。
- 153 個一般提交裡，2026-11-11（user 決定主案例的日期）之前 65 個，當天與之後 88 個。之前的不可能是為了主案例。

```text
git -c safe.directory=* log --merges   --format=%h 518ef5d..main -- kits | wc -l      # 18
git -c safe.directory=* log --no-merges --format=%h 518ef5d..main -- kits | wc -l      # 153
git -c safe.directory=* log --no-merges --numstat --format='@%h|%ad|%s' --date=short 518ef5d..main -- kits
git -c safe.directory=* diff --numstat 518ef5d main -- kits
```

逐類加總用附錄的腳本（只讀 git，不寫任何檔）。

### 2.2 檔案種類怎麼分

| 種類 | 規則 |
| --- | --- |
| 測試 | 路徑含 `/tests/`，或檔名以 `test_` 開頭、含 `.test.`、是 `conftest.py` |
| 產品程式 | 不是測試，路徑含 `/src/`，副檔名是 `.py`、`.ts`、`.tsx` |
| 契約與設定 | 不是測試，副檔名是 `.json` |
| 其他 | 其餘（說明文件、變更紀錄、樣式、腳本、範本資料等） |

二進位檔在 `--numstat` 沒有行數，以 0 行計、仍算一個檔。歷史上有 40 筆 `.pyc` 的異動（都在 analytical-four-kit，已不在 `main` 上），落在「其他」或「測試」的檔數裡，不影響行數。

### 2.3 類別怎麼分

分類以「提交加檔案」為單位，因為有些提交同時動到主案例用的 Kit 與沒用到的 Kit。

| 類別 | 規則 | 依據 |
| --- | --- | --- |
| 原樣複製自基線 | 提交 `2acec1b`、`ad70a91`、`7422ec3`、`8a7b4a0` 的所有檔 | `kits/BASELINE.md` 的「補齊的後端原始碼」（D90）、「共用後端基底補齊」（D104）、「身分資料表與 station-data-link 來源補齊」（D125）。這份文件沒有重新與基線逐檔比對 |
| (a) 為主案例 | 下表 17 個提交的所有檔 | 復現 thread（`.codex-claude-mailbox/threads/20261112-thesis-form-analysis-reproduction.md`）的工作包 WP-A、B、D、F、G、H、I，以及 D211、D247 |
| (a) 之中「搬自來源系統」 | 四個搬入提交裡、各 Kit `SOURCE.md` 列出的 12 個檔 | `kits/{logs-ops,platform-core,query-traceability,station-data-link,analytical-four}-kit/SOURCE.md` |
| (b) 主案例也用到、起因是別的 | 其餘提交中，檔案屬於主案例選用的 10 個 Kit，或在 `kits/` 根目錄 | 選用的 Kit 取自 `delivery-system.recipe.json` 的 `enabledKits` |
| (c) 與主案例無關 | 其餘提交中，檔案屬於沒被選用的 Kit（analytics、factory-core、mod-subscription、station-admin、tenant-auth） | 同上 |

主案例選用的 10 個 Kit：platform-core、entry-permission、station-data-link、audit-edit、generic-forms、upload-validation、query-traceability、analytical-four、import-pipeline、logs-ops。S4 實跑部署的也是這 10 個（thread 第 1636 行起）。

(a) 類的 17 個提交：

| 提交 | 日期 | 工作包 | 內容 | 對應步驟 |
| --- | --- | --- | --- | --- |
| `0331479` | 11-12 | WP-A | 匯入時，列在 `LEGACY_TABLE_CODES_CSV` 的表單寫進自己的紀錄表 | U3 至 U10 |
| `636fa82` | 11-12 | WP-B | 搬入紀錄查詢與追溯的路由、產品編號解析 | Q1 至 Q5、A3、A6 |
| `22e9972` | 11-12 | WP-D | 搬入檔案式系統日誌的六條路由 | M6 |
| `aec21fa` | 11-12 | WP-F | 搬入常數路由；分條機顯示名稱改由設定提供 | X3 |
| `f6d591e` | 11-12 | WP-I | PDF 保存與由轉檔結果建立匯入工作：只補契約、流程描述與登記，沒有改後端程式 | U12、U18 |
| `d7cd1c0` | 11-12 | WP-G | 搬入「分析已匯入的紀錄」的路由、四個服務、兩個設定檔 | A2、A4、A5、X1 |
| `b390dea` | 11-16 | WP-G | 把搬入後跑不起來的測試檔拆開 | 同上 |
| `be81c6b` | 11-16 | WP-H（D211） | 登入與改密碼的失敗次數限流，可設定；帳號鎖定可關閉 | L2、L5、T1 至 T8 |
| `2a9cbf8` | 11-16 | WP-H | 以主案例的設定與兩個自訂角色做端到端檢查 | 同上 |
| `a56534d`、`09031d7`、`242e306`、`9b997c3`、`f4c24c5`、`91984ee` | 11-17 | WP-H | 審查後的修正與測試 | 同上 |
| `7cc2283` | 11-17 | WP-H | 依代理看到的用戶端位址計數 | T4 |
| `c45f562` | 12-04 | D247 | 三張紀錄表的 `extras` 改 `jsonb`，依規格查詢不再回 500 | Q4、A3 |

需要說明的三個判斷：

- **D247 算 (a)**。它是 S4 系統間比對在主案例上量到的缺陷，壞掉的是為主案例搬入的查詢路由。若改算 (b)，(a) 少 1 個提交、7 行。
- **D209（一種表單一張表）及其後的 D213、D214、D216、D218、D220 至 D222、D226、D229 都算 (b)**。它們是在復現分支上做的，但起因是 user 2026-11-13 提出的資料模型方向（`docs/data-model-inventory.md` 開頭、決議紀錄 D209），不是為了讓 52 步對上。而且 D209 的內附 P2 表單反而讓主案例的 P2 匯入在原樣安裝時被拒（thread 第 1729 行起，S4 量到）。
- **analytical-four-kit 算主案例選用的 Kit**。分析那幾步（A2、A4、A5、X1）依 user 2026-11-12 的決定（Q6）放進這個 Kit，交付設定也選了它。所以它在 11-11 之前的提交落在 (b)，不是 (c)。這與「analytical-four-kit 與主案例無關」的直覺不同，見第 5 節。

### 2.4 各類別的數字

每格是「檔數／新增行／刪除行」。提交數欄的 (b) 與 (c) 有 11 個提交重疊（同一個提交同時動到兩邊的 Kit）。

| 類別 | 提交 | 檔 | 新增 | 刪除 | 產品程式 | 測試 | 契約與設定 | 其他 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 原樣複製自基線 | 4 | 45 | 11,070 | 0 | 44／11,047／0 | 0 | 0 | 1／23／0 |
| (a) 搬自來源系統 | 4 | 12 | 10,540 | 0 | 12／10,540／0 | 0 | 0 | 0 |
| (a) 新寫或修改 | 17 | 46 | 2,719 | 130 | 10／262／26 | 15／1,182／70 | 11／520／33 | 10／755／1 |
| (b) 2026-11-11 之前 | 55 | 215 | 21,829 | 1,207 | 86／10,720／775 | 33／4,219／235 | 29／2,249／191 | 67／4,641／6 |
| (b) 2026-11-11 之後 | 70 | 122 | 8,627 | 735 | 69／5,938／670 | 30／2,105／42 | 17／257／22 | 6／327／1 |
| (c) 2026-11-11 之前 | 13 | 45 | 4,359 | 68 | 22／2,244／63 | 4／928／0 | 8／596／4 | 11／591／1 |
| (c) 2026-11-11 之後 | 5 | 11 | 356 | 54 | 4／238／49 | 2／118／0 | 5／0／5 | 0 |
| 無法判定 | 0 | | | | | | | |

(a) 的兩列合計：17 個提交、58 個檔、新增 13,259 行、刪除 130 行。四個搬入提交也在 17 個之內。

讀這張表要注意：

- 各列是逐提交的異動量加總，同一行改了又改會重複計算，所以加起來比 2.6 節的淨差異大。
- (b) 2026-11-11 之前的 21,829 行裡，analytical-four-kit 佔 15,667 行，其中 `analytical_four/engine/` 的 4,177 行是從 Analytical-Four 專案複製的（該 Kit 的 `SOURCE.md`「複製的檔案」），也不是新寫的。entry-permission-kit 的 3,486 行（(b) 兩個時期合計）是本專案新寫的 Kit（D127），不是基線原有。
- 沒有提交被列為無法判定。最接近的是 `84429bf`（讓 analytical-four-kit 的一個測試不依賴 Python 版本，10 行），我歸 (b)，理由是它修的是測試本身的可攜性。

(a) 依工作包：

| 工作包 | 提交 | 檔 | 新增 | 刪除 | 產品程式 | 測試 | 契約與設定 | 其他 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WP-A 匯入前提 | 1 | 2 | 56 | 1 | 1／16／1 | 1／40／0 | 0 | 0 |
| WP-B 查詢與追溯 | 1 | 9 | 4,021 | 6 | 3／3,688／0 | 1／90／0 | 2／62／6 | 3／181／0 |
| WP-D 系統日誌 | 1 | 7 | 694 | 3 | 1／399／0 | 2／87／0 | 2／109／3 | 2／99／0 |
| WP-F 常數 | 1 | 7 | 401 | 11 | 2／150／0 | 1／58／0 | 2／93／11 | 2／100／0 |
| WP-G 分析已匯入的紀錄 | 2 | 14 | 6,912 | 30 | 7／6,325／0 | 3／146／28 | 2／190／1 | 2／251／1 |
| WP-H 登入限流（D211） | 9 | 14 | 990 | 62 | 6／217／19 | 7／761／42 | 1／12／1 | 0 |
| WP-I PDF 登記 | 1 | 3 | 178 | 11 | 0 | 0 | 2／54／11 | 1／124／0 |
| D247 | 1 | 2 | 7 | 6 | 2／7／6 | 0 | 0 | 0 |

產品程式欄裡，WP-B 的 3,688 行、WP-D 的 399 行、WP-G 的 6,325 行全部是搬入的；WP-F 的 150 行裡 128 行是搬入的，其餘 22 行是在既有的 `config/constants.py` 加的兩個函式（`SOURCE.md` 記為行為相同的改寫）。所以「新寫或修改的產品程式」262 行是：WP-H 217、WP-F 22、WP-A 16、D247 7。

搬入的 12 個檔（行數是搬入當下新增的行數；到 `main` 為止只有 `routes_traceability.py` 之後被改過，現在 977 行）：

| 檔案（相對於該 Kit 的 `src/backend/app/`） | Kit | 行數 |
| --- | --- | --- |
| `api/routes_query_records.py` | query-traceability | 2,391 |
| `api/routes_traceability.py` | query-traceability | 971 |
| `services/product_id_generator.py` | station-data-link | 326 |
| `api/routes_log_files.py` | logs-ops | 399 |
| `api/routes_constants.py` | platform-core | 128 |
| `api/routes_analytics_records.py` | analytical-four | 1,438 |
| `services/analytics_external.py` | analytical-four | 2,068 |
| `services/analytical_four_adapter.py` | analytical-four | 1,071 |
| `services/analytics_data_fetcher.py` | analytical-four | 1,018 |
| `services/traceability_flattener.py` | analytical-four | 414 |
| `config/analytics_field_mapping.py` | analytical-four | 225 |
| `config/analytics_config.py` | analytical-four | 91 |

### 2.5 這些數字沒有算到的

- **`kits/` 以外為主案例做的事**。17 個 (a) 提交在 `kits/` 內共異動 13,389 行，在 `kits/` 外另有 2,737 行（動作目錄 `config/actions.json`、能力登錄 `config/registry/`、組裝的前綴表、部署範本、既有測試的更新、thread）。只改 `kits/` 以外的主案例提交（例如畫布與轉接層）完全不在這份統計裡。
- **決定要補、但沒有做的工作包**。WP-C（把 `audit-edit-kit` 的修改紀錄、原因代碼、稽核事件改成來源的請求形狀，對應 Q6 至 Q8、M9）與 WP-E（站點設定 20 條路由，對應 M7、M8）到現在沒有做（thread 第 1636 行起的調查結論）。X2 也沒有搬。所以上面的數字是「目前做到的部分」，不是「做完 52 步需要的量」。thread 在 2026-11-12 的估計是全部約 60 條以上的新路由、兩張新資料表、七個以上的服務模組。
- **(b) 類裡有多少是主案例實際會走到的程式**，沒有分。把 2026-11-11 之後的 (b) 全部算給主案例是上限：17 加 70 個提交，新增 21,886 行、刪除 865 行。

### 2.6 不靠分類的總數

`git diff --numstat 518ef5d main -- kits`：408 個檔，新增 57,949 行、刪除 643 行。`518ef5d` 當時 `kits/` 有 156 個檔，現在 440 個。

| 範圍 | 檔 | 新增 | 刪除 | 產品程式 | 測試 | 契約與設定 | 其他 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 全部 | 408 | 57,949 | 643 | 213／40,007／601 | 62／8,205／0 | 49／3,409／42 | 84／6,328／0 |
| 主案例選用的 10 個 Kit | 354 | 53,261 | 585 | 188／37,585／549 | 57／7,159／0 | 37／2,816／36 | 72／5,701／0 |
| 沒被選用的 5 個 Kit | 53 | 4,651 | 58 | 25／2,422／52 | 5／1,046／0 | 12／593／6 | 11／590／0 |
| `kits/` 根目錄（`BASELINE.md`） | 1 | 37 | 0 | 0 | 0 | 0 | 1／37／0 |

各 Kit 的淨差異（新增／刪除）：analytical-four 22,071／0（整個 Kit 是本專案新增的）、platform-core 6,095／330、upload-validation 4,951／10、entry-permission 4,348／0（本專案新增）、query-traceability 4,239／11、import-pipeline 3,922／2、station-data-link 3,764／3、factory-core 3,645／0（本專案新增）、generic-forms 2,252／192、logs-ops 888／29、audit-edit 731／8、analytics 573／50、mod-subscription 433／6、station-admin 0／1、tenant-auth 0／1。

淨差異的產品程式 40,007 行裡，可以指出不是新寫的有三塊：基線補齊 11,047 行、來源系統搬入 10,540 行、Analytical-Four 引擎複製 4,177 行，合計 25,764 行（以搬入當下的行數計，之後的修改沒有扣）。

## 3. 52 步的行為來源

### 3.1 怎麼判斷

流程文件與系統設定檔能改變產出系統的，只有三種（消融測試量到的，`docs/verification/aov-ablation/README.md` 第 7 節第 2 項）：

- 動作的集合：決定選入哪些 Kit。以 Kit 為單位，與動作出現幾次、順序無關（`libs/ui-runtime/actions.ts` 第 42 至 55 行，讀程式）。
- 表單：每張表單變成一份表單定義，安裝時發布（D229）。
- 分頁順序。

節點名稱、時機、職務、先後連線、子流程、動作參數、子功能勾選、生產設定都不會讓系統包有任何檔案不同（同節第 1 項，量到的；基準是 UT 的交付包，不是主案例這一份，但 10 個 Kit 相同）。

據此，每一步的行為來源分成：

- **宣告**：這一步綁的動作，決定了提供它的 Kit 有沒有被選入。只對「不是一定會帶入」的 Kit 成立。
- **既有 Kit 程式**：提供它的 Kit 一定會被帶入，流程怎麼畫都有。
- **為主案例搬入或修改的 Kit 程式**：對到第 2 節 (a) 類的提交。
- **產出系統沒有**、**只在瀏覽器內**：沿用 `comparison.md` 的對應程度。

「一定會帶入」的 Kit 指 platform-core、entry-permission、station-data-link、upload-validation、import-pipeline、generic-forms、audit-edit 七個。依據是 D219 所稱的七個必要 Kit（`services/package/e2e/vertical-slice/recipe.json`）與設定一致性檢查的說明（`apps/composer-gui/src/configConsistency.known.ts` 第 72 至 78 行：必要 Kit 都相依 entry-permission、沒有 import-pipeline 組不出系統）。這原本是讀文件得到的；2026-12-07 已實跑確認（見第 4 節）。

主案例另外三個 Kit 由動作帶入：

- query-traceability：由查詢與追溯的五個動作帶入。analytical-four-kit 也相依它（thread 第 1558 行），所以只要分析的動作還在，拿掉查詢的動作它仍會被帶入（讀文件）。
- analytical-four：由分析的四個動作帶入。消融 v09 拿掉這四個動作後 Kit 消失（量到）。
- logs-ops：由「管理系統日誌檔」帶入。消融 v07 換掉這個動作後 Kit 消失，連帶其他功能的操作紀錄不再留存（量到）。

程式位置是 `main`（`69226ae`）上路由宣告所在的行；多行宣告取路徑字串那一行。路徑相對於該 Kit 的 `src/backend/app/`。位置是用腳本比對能力登錄（`config/registry/`）的方法與路徑找到的，沒有執行。

### 3.2 對照表

對應程度沿用 `comparison.md`（凍結時讀程式的判斷，不是實測）。Kit 名稱省略「-kit」。

| 步驟 | 名稱 | 對應程度 | 綁定的動作 | 提供的 Kit | 行為來源 | 程式位置與提交 |
| --- | --- | --- | --- | --- | --- | --- |
| P0 | 未登入時拒絕業務操作 | 沒有對應動作 | 無 | — | 比較文件記為沒有。這裡沒有重新核對 | — |
| L1 | 輸入帳號密碼登入 | 有對應動作 | 登入系統 | entry-permission | 既有 Kit 程式；為主案例修改（登入前先檢查限流，預設不啟用） | `api/routes_ep_auth.py:27`；`75b349c`（D127）、`be81c6b`（WP-H） |
| L2 | 登入連續失敗時暫時擋下 | 沒有對應動作 | 無 | entry-permission | 為主案例新寫的 Kit 程式，由安裝時的設定開啟；流程文件沒有對應的宣告。見第 5 節 | `be81c6b` 等九個 WP-H 提交；設定範例 `docs/thesis-case/form-analysis-install-settings.example.json` |
| L3 | 取得登入憑證，舊憑證失效 | 部分對應 | 登入系統 | entry-permission | 同 L1。舊憑證失效依 user 的決定不做（Q4） | 同 L1 |
| L4 | 查看目前身分 | 有對應動作 | 管理自己的帳號 | entry-permission | 既有 Kit 程式 | `api/routes_ep_auth.py:74`；`75b349c` |
| L5 | 自己改密碼 | 部分對應 | 管理自己的帳號 | entry-permission | 既有 Kit 程式；為主案例修改（改密碼限流、舊密碼錯誤的回應可設定） | `api/routes_ep_auth.py:86`；`75b349c`、`be81c6b` |
| L6 | 登出 | 只在瀏覽器內 | 無 | — | 只在瀏覽器內 | — |
| L7 | 以管理者金鑰解鎖管理者頁籤 | 沒有對應動作 | 無 | — | 產出系統沒有（Q4：不重做這個機制） | — |
| U1 | 選擇檔案並檢查種類與大小 | 只在瀏覽器內 | 無 | — | 只在瀏覽器內 | — |
| U2 | 依檔名判定表單種類 | 只在瀏覽器內 | 無 | — | 只在瀏覽器內 | — |
| U3 | 建立匯入工作並驗證 | 有對應動作 | 匯入工作追蹤 | import-pipeline | 既有 Kit 程式（基線補齊）；為主案例修改（WP-A：寫進三道製程自己的紀錄表） | `api/routes_import_v2.py:371`；`2acec1b`；`services/import_v2.py`，`0331479` |
| U4 | 內容重複時詢問是否仍要匯入 | 有對應動作 | 匯入工作追蹤 | import-pipeline | 同 U3。節點上「允許重複檔案」的參數不進系統（消融 v25，量到） | 同 U3 |
| U5 | 等待解析與驗證結束 | 有對應動作 | 匯入工作追蹤 | import-pipeline | 同 U3 | `api/routes_import_v2.py:767` |
| U6 | 顯示錯誤列 | 有對應動作 | 匯入工作追蹤 | import-pipeline | 同 U3 | `api/routes_import_v2.py:801` |
| U7 | 在表格中修正內容 | 只在瀏覽器內 | 無 | — | 只在瀏覽器內 | — |
| U8 | 以修正後的內容重新驗證 | 有對應動作 | 匯入工作追蹤 | import-pipeline | 同 U3 | `api/routes_import_v2.py:371` |
| U9 | 匯入通過驗證的資料 | 有對應動作 | 匯入工作追蹤 | import-pipeline | 同 U3 | `api/routes_import_v2.py:842` |
| U10 | 確認匯入完成或失敗 | 有對應動作 | 匯入工作追蹤 | import-pipeline | 同 U3 | `api/routes_import_v2.py:767` |
| U11 | 移除清單中的檔案 | 只在瀏覽器內 | 無 | — | 只在瀏覽器內 | — |
| U12 | 保存 PDF 檔 | 有對應動作 | 保存 PDF 檔 | upload-validation | 既有 Kit 程式（基線補齊）。為主案例只補了登記（WP-I），沒有改後端 | `api/routes_upload.py:1004`；`2acec1b`；登記 `f6d591e` |
| U13 | 啟動 PDF 轉檔 | 有對應動作 | PDF 轉檔 | upload-validation | 既有 Kit 程式（基線補齊） | `api/routes_upload.py:1162`；`2acec1b` |
| U14 | 等待轉檔結束 | 有對應動作 | PDF 轉檔 | upload-validation | 既有 Kit 程式（基線補齊） | `api/routes_upload.py:1275` |
| U15 | 取回轉出的表格 | 有對應動作 | PDF 轉檔 | upload-validation | 既有 Kit 程式（基線補齊） | `api/routes_upload.py:1550` |
| U16 | 檢視修正轉出的表格後送驗證 | 有對應動作 | 匯入工作追蹤 | import-pipeline | 同 U3 | `api/routes_import_v2.py:371` |
| U17 | 取消匯入工作 | 有對應動作 | 取消匯入 | import-pipeline | 既有 Kit 程式（基線補齊） | `api/routes_import_v2.py:953`；`2acec1b` |
| U18 | 由轉檔結果直接建立匯入工作 | 有對應動作 | 由轉檔結果建立匯入工作 | upload-validation | 既有 Kit 程式（基線補齊）。為主案例只補了登記（WP-I） | `api/routes_upload.py:1332`；登記 `f6d591e` |
| Q1 | 輸入關鍵字取得批號建議 | 有對應動作 | 批號建議 | query-traceability | 宣告（動作帶入 Kit）；程式為主案例搬入 | `api/routes_query_records.py:582`；`636fa82` |
| Q2 | 以產品編號追溯三道製程 | 有對應動作 | 產品追溯 | query-traceability | 宣告；程式為主案例搬入 | `api/routes_traceability.py:69`；`636fa82` |
| Q3 | 以批號查詢紀錄 | 有對應動作 | 以批號查詢紀錄 | query-traceability | 宣告；程式為主案例搬入 | `api/routes_query_records.py:831`；`636fa82` |
| Q4 | 以機台、模具、規格、材料進階查詢 | 有對應動作 | 進階查詢紀錄 | query-traceability | 宣告；程式為主案例搬入，並為主案例修正（D247） | `api/routes_query_records.py:636`、`:1430`；`636fa82`、`c45f562` |
| Q5 | 依收卷機編號追溯 | 有對應動作 | 收卷機追溯 | query-traceability | 宣告；程式為主案例搬入。節點上收卷機編號的參數不進系統（消融 v24，量到） | `api/routes_traceability.py:401`；`636fa82` |
| Q6 | 修改已匯入的紀錄 | 部分對應 | 修正紀錄 | audit-edit | 既有 Kit 程式（基線）。要改成來源請求形狀的 WP-C 沒有做 | `api/routes_edit.py:135`；`518ef5d` |
| Q7 | 查看紀錄的修改歷史 | 沒有對應動作 | 無 | — | 產出系統沒有對應的入口（S4 轉接層的調查）。這裡沒有重新核對 | — |
| Q8 | 管理修改原因代碼 | 部分對應 | 修正原因管理 | audit-edit | 既有 Kit 程式（基線）。WP-C 沒有做 | `api/routes_edit.py:287`、`:304`、`:328`；`518ef5d` |
| A1 | 選擇日期範圍與站別或輸入產品編號 | 只在瀏覽器內 | 無 | — | 只在瀏覽器內 | — |
| A2 | 執行分析 | 有對應動作 | 分析已匯入的紀錄 | analytical-four | 宣告；路由與服務為主案例搬入，計算用 Kit 既有的引擎 | `api/routes_analytics_records.py:638`；`d7cd1c0` |
| A3 | 列出不良紀錄明細 | 有對應動作 | 進階查詢紀錄 | query-traceability | 同 Q4 | 同 Q4 |
| A4 | 取得萃取分析分數 | 有對應動作 | 取得萃取分析分數 | analytical-four | 宣告；程式為主案例搬入 | `api/routes_analytics_records.py:1339`；`d7cd1c0` |
| A5 | 檢視分析產出 | 有對應動作 | 檢視分析產出 | analytical-four | 宣告；程式為主案例搬入 | `api/routes_analytics_records.py:707`、`:733`、`:766`、`:807`、`:1117`、`:1160`、`:1399`；`d7cd1c0` |
| A6 | 從分析結果查產品追溯 | 有對應動作 | 產品追溯 | query-traceability | 同 Q2 | 同 Q2 |
| M1 | 列出使用者 | 部分對應 | 管理使用者 | entry-permission | 既有 Kit 程式 | `api/routes_ep_users.py:69`；`75b349c` |
| M2 | 新增使用者 | 部分對應 | 管理使用者 | entry-permission | 既有 Kit 程式 | `api/routes_ep_users.py:77` |
| M3 | 修改使用者的名稱、角色與啟用狀態 | 部分對應 | 管理使用者 | entry-permission | 既有 Kit 程式 | `api/routes_ep_users.py:89` |
| M4 | 停用使用者 | 部分對應 | 管理使用者 | entry-permission | 既有 Kit 程式 | `api/routes_ep_users.py:89` |
| M5 | 重設他人密碼 | 部分對應 | 重設使用者密碼 | entry-permission | 既有 Kit 程式；為主案例修改（重設時歸還失敗次數） | `api/routes_ep_users.py:113`；`75b349c`、`a56534d` |
| M6 | 檢視、搜尋、下載與清理系統日誌 | 有對應動作 | 管理系統日誌檔 | logs-ops | 宣告；程式為主案例搬入 | `api/routes_log_files.py:118`、`:143`、`:230`、`:282`、`:335`、`:378`；`22e9972` |
| M7 | 讀取站點設定 | 沒有對應動作 | 無 | — | 產出系統沒有（station-admin-kit 沒有後端，WP-E 沒有做）。這裡沒有重新核對 | — |
| M8 | 修改站點設定 | 沒有對應動作 | 無 | — | 同 M7 | — |
| M9 | 查詢稽核事件 | 部分對應 | 稽核事件檢視 | audit-edit | 既有 Kit 程式（基線）。WP-C 沒有做 | `api/routes_audit_events.py:61`；`518ef5d` |
| X1 | 提供攤平的分析資料 | 有對應動作 | 提供攤平的分析資料 | analytical-four | 宣告；程式為主案例搬入 | `api/routes_analytics_records.py:97`、`:195`、`:271`；`d7cd1c0` |
| X2 | 提供攤平的檢測資料 | 沒有對應動作 | 無 | — | 產出系統沒有（沒有搬入）。這裡沒有重新核對 | — |
| X3 | 提供材料與分條機台常數 | 有對應動作 | 查看材料與分條機清單 | platform-core | 程式為主案例搬入，放在一定會帶入的 Kit，所以流程怎麼畫都有；回傳內容取自環境設定，不是流程文件 | `api/routes_constants.py:23`、`:44`、`:70`、`:105`；`aec21fa` |

關於表單：使用後的流程有 15 張表單，綁在 U3 至 U18 與 Q6 的 15 個節點上。它們會隨系統包發布成 15 張可上傳的表單（D229；消融 v12 至 v22 量到表單宣告會改變系統包）。但主案例的匯入步驟送的是 P1、P2、P3 三種檔，走的是匯入工作與三道製程自己的紀錄表，不經過這 15 張表單（它們的代碼是 Composer 的表單識別碼）。所以我沒有把表單列為任何一步的行為來源。這是讀文件與程式的判斷，沒有實測。

### 3.3 小計

每一步只歸一類：

| 類別 | 步數 | 步驟 |
| --- | --- | --- |
| 宣告決定 Kit 在不在，而且做這件事的程式為主案例搬入 | 12 | Q1、Q2、Q3、Q4、Q5、A2、A3、A4、A5、A6、M6、X1 |
| 一定會帶入的 Kit；程式為主案例修改或搬入 | 13 | L1、L3、L5、M5、U3、U4、U5、U6、U8、U9、U10、U16、X3 |
| 一定會帶入的 Kit；為主案例只補登記 | 2 | U12、U18 |
| 一定會帶入的 Kit；既有程式，沒有為主案例改過 | 12 | L4、U13、U14、U15、U17、Q6、Q8、M1、M2、M3、M4、M9 |
| 比較文件記為沒有對應動作 | 7 | P0、L2、L7、Q7、M7、M8、X2 |
| 只在瀏覽器內 | 6 | L6、U1、U2、U7、U11、A1 |
| 合計 | 52 | |

換個切法：

| 問題 | 步數 |
| --- | --- |
| 流程文件的宣告會改變這一步有沒有（以 Kit 為單位） | 12 |
| 流程文件的宣告會改變這一步怎麼做 | 0 |
| 這一步跑的後端程式，有為主案例搬入或修改的部分 | 25（上表前兩列），加上 L2 是 26 |
| 這一步跑的後端程式，完全是案例開始前就有的 | 14（上表第三、四列） |

第四列的 14 步裡，基線原有或基線補齊的是 9 步（U12、U13、U14、U15、U17、U18、Q6、Q8、M9）；另外 5 步（L4、M1 至 M4）在 entry-permission-kit，是本專案在案例開始前新寫的 Kit。

### 3.4 這張表對「依宣告組裝」支持到什麼程度

支持的部分：

- 39 個綁了動作的步驟，產出系統都有對應的後端入口（能力登錄都標為已驗證，並在 Kit 的路由檔找得到宣告；讀文件與程式）。這套系統是由交付包原樣組裝、安裝出來的，沒有手改產出物（thread 第 1636 行起）。有入口不等於行為與來源相同，後者是 S4 的範圍。
- 動作的集合決定 Kit 的集合：12 步所在的三個 Kit 是因為流程裡有對應的動作才被帶入，消融量到拿掉動作 Kit 就消失。

不支持的部分：

- 宣告的作用只到「Kit 在不在」。39 步裡有 27 步在一定會帶入的 Kit，流程文件對它們沒有任何影響；其餘 12 步也只是 Kit 層級的有無，拿掉其中一步的動作，只要同一個 Kit 還有別的動作，這一步的功能仍在。
- 沒有任何一步的行為內容是宣告出來的。每一步怎麼做，全部寫在 Kit 的程式裡。
- 39 步裡有 25 步跑的程式，是為了這個案例才搬入或修改的（搬入 10,540 行）。「用既有的 Kit 組裝出來」只對 14 步成立。也就是說，這個案例裡 Kit 化的成本主要是把來源系統的程式搬進 Kit，這張表量不到「省了多少人工」。
- 節點上設得下去的動作參數（9 個節點有參數）與綁在 15 個節點上的 15 張表單，都不影響這 52 步的行為（參數是量到的，表單是讀文件的判斷，見 3.2 節末）。
- 還有兩個工作包沒做（WP-C、WP-E），所以 10 步的「部分對應」與 M7、M8 的缺口是目前的狀態，不是做法的極限，也不是已經證明做得到。

## 4. 不確定的地方

- 「一定會帶入的七個 Kit」已於 2026-12-07 實跑確認（main `19670bc`，用 `docs/verification/aov-ablation/composer.mjs` 載入 Composer 自己的程式）：把主案例流程（`delivery-workflow.aov.json`）52 個節點的動作全部拿掉，推導出的 Kit 是 0 個，系統設定檔選入的正好是這七個；完整流程是 10 個。再一次只留一個動作（36 種動作各跑一次）：13 種不增加 Kit，5 種查詢與追溯的動作帶入 query-traceability，17 種分析的動作帶入 analytical-four 與 query-traceability（前者相依後者），1 種帶入 logs-ops。第 3 節的歸類不需要改。
- query-traceability-kit 在消融測試裡沒有被單獨拿掉過（v07 拿掉 logs-ops、v09 拿掉 analytical-four）。它「由動作帶入」是由同一條推導規則類推的。上一項的實跑已直接確認：沒有動作時它不在，留一個查詢動作時它被帶入。
- 消融的基準是 UT 的交付包，不是主案例這一份。兩者 Kit 相同、節點數相同，但我沒有拿主案例的流程重跑消融。
- 四個基線補齊的提交是否真的逐檔等於基線，依 `kits/BASELINE.md` 的記載，這裡沒有重新比對。
- 程式位置是以能力登錄的路徑比對路由宣告找到的。2026-12-07 以腳本逐一打開 52 步對照表引用的 54 處位置（main `19670bc`）：都落在路由宣告或它的路徑字串上，引用的 12 個提交都存在。函式內容仍沒有逐一讀過；行號隨 `main` 變動。
- 七個「沒有對應動作」的步驟，除了 L2 之外我都沒有重新核對產出系統到底有沒有這個功能，那是另一份文件（`seven-steps-recheck.md`）的範圍。
- (b) 與 (c) 的界線用「Kit 有沒有被主案例選用」這條機械規則，沒有判斷每個提交的程式是否真的在 52 步的路徑上。

## 5. 與既有文件不一致的地方

1. **L2 被記為「沒有對應動作」，但產出系統有為它寫的程式。** `comparison.md` 第 32、45 行與 `form-analysis-source.json` 把 L2（登入連續失敗時暫時擋下）列為沒有對應動作。實際上 WP-H（D211，`be81c6b` 起九個提交）就是為了 L2 與 T1 至 T8 寫的登入限流，由安裝時的十個設定開啟；S4「帶設定」的那次執行併入了這些設定（thread 第 1636 行起）。它沒有對應動作，是因為這個功能掛在登入路由裡、由安裝設定控制，動作目錄沒有一個動作代表它。所以「7 步系統沒有該功能」這個說法至少對 L2 不成立：正確的說法是「7 步沒有對應動作」。其餘六步由另一份文件重新核對。
2. **analytical-four-kit 與主案例的關係。** 第一性原理分析與派工說明把 analytical-four-kit 當成與主案例無關的工作。但主案例的交付設定選了它，分析四步（A2、A4、A5、X1）的 6,325 行程式就是為主案例搬進這個 Kit 的（Q6 的決定），S4 部署的也包含它。兩件事要分開：這個 Kit 在 11-11 之前的內容（製造數據分析的上傳與執行流程）確實不在 52 步之內；為主案例搬入的那一批則在。
3. **`kits/BASELINE.md` 沒有記到主案例對基線副本的修改。** 「已修改的副本檔案」一節沒有列 `import-pipeline-kit` 的 `services/import_v2.py`（`0331479`）、`platform-core-kit` 的 `config/constants.py`（`aec21fa`）、`station-data-link-kit` 的 `models/base_record.py` 與結構版本檔（`c45f562`，D247），也沒有提各 Kit 的 `SOURCE.md` 與搬入的 12 個檔。拿基線做對照時會漏掉這些。
4. **S3「不靠手改」與這份統計量的不是同一件事。** thread 的計畫把 S3 定為產出物不靠手改；這一點成立。但若論文要主張省人工，這份統計顯示 Kit 一側為這個案例新增了 13,259 行，另有兩個工作包未做，不能用 S3 的結果代替。

## 附錄：加總用的腳本

在 repo 根目錄執行，只讀 git。分類的提交清單與規則就是第 2.3 節的內容。

```python
import collections
import os
import re
import subprocess

BASE = '518ef5d'
HEAD = 'main'
CASE_START = '2026-11-11'

ENABLED = {'platform-core-kit', 'entry-permission-kit', 'station-data-link-kit', 'audit-edit-kit',
           'generic-forms-kit', 'upload-validation-kit', 'query-traceability-kit', 'analytical-four-kit',
           'import-pipeline-kit', 'logs-ops-kit'}

A = {
    '0331479': 'WP-A', '636fa82': 'WP-B', '22e9972': 'WP-D', 'aec21fa': 'WP-F', 'f6d591e': 'WP-I',
    'd7cd1c0': 'WP-G', 'b390dea': 'WP-G', 'be81c6b': 'WP-H', '2a9cbf8': 'WP-H', 'a56534d': 'WP-H',
    '09031d7': 'WP-H', '242e306': 'WP-H', '9b997c3': 'WP-H', 'f4c24c5': 'WP-H', '91984ee': 'WP-H',
    '7cc2283': 'WP-H', 'c45f562': 'D247',
}
PORT_COMMITS = {'636fa82', '22e9972', 'aec21fa', 'd7cd1c0'}
PORTED = {
    'kits/logs-ops-kit/src/backend/app/api/routes_log_files.py',
    'kits/platform-core-kit/src/backend/app/api/routes_constants.py',
    'kits/query-traceability-kit/src/backend/app/api/routes_query_records.py',
    'kits/query-traceability-kit/src/backend/app/api/routes_traceability.py',
    'kits/station-data-link-kit/src/backend/app/services/product_id_generator.py',
    'kits/analytical-four-kit/src/backend/app/api/routes_analytics_records.py',
    'kits/analytical-four-kit/src/backend/app/services/analytical_four_adapter.py',
    'kits/analytical-four-kit/src/backend/app/services/analytics_external.py',
    'kits/analytical-four-kit/src/backend/app/services/analytics_data_fetcher.py',
    'kits/analytical-four-kit/src/backend/app/services/traceability_flattener.py',
    'kits/analytical-four-kit/src/backend/app/config/analytics_config.py',
    'kits/analytical-four-kit/src/backend/app/config/analytics_field_mapping.py',
}
BASELINE_COPY = {'2acec1b', 'ad70a91', '7422ec3', '8a7b4a0'}


def git(*args):
    return subprocess.run(['git', '-c', 'safe.directory=*', *args], capture_output=True, text=True,
                          encoding='utf-8').stdout


def newpath(p):
    m = re.match(r'(.*)\{(.*) => (.*)\}(.*)', p)
    if m:
        return (m.group(1) + m.group(3) + m.group(4)).replace('//', '/')
    if ' => ' in p:
        return p.split(' => ')[1]
    return p


def kind(p):
    name = os.path.basename(p)
    ext = os.path.splitext(name)[1]
    if '/tests/' in p or name.startswith('test_') or '.test.' in name or name == 'conftest.py':
        return 'test'
    if '/src/' in p and ext in ('.py', '.ts', '.tsx'):
        return 'product'
    if ext == '.json':
        return 'contract'
    return 'other'


def kit(p):
    parts = p.split('/')
    return parts[1] if len(parts) > 2 else '(root)'


def rows_of_log():
    out = git('log', '--no-merges', '--numstat', '--format=@%h|%ad|%s', '--date=short',
              f'{BASE}..{HEAD}', '--', 'kits')
    cur = None
    for line in out.split('\n'):
        if line.startswith('@'):
            h, d, s = line[1:].split('|', 2)
            cur = (h, d, s)
        elif line.strip():
            a, d, p = line.split('\t')
            yield cur, (0 if a == '-' else int(a)), (0 if d == '-' else int(d)), newpath(p)


def cls(commit, path):
    h = commit[0]
    if h in BASELINE_COPY:
        return 'baseline-copy'
    if h in A:
        return 'a-ported' if (h in PORT_COMMITS and path in PORTED) else 'a-written'
    return 'b' if kit(path) in ENABLED or kit(path) == '(root)' else 'c'


def table(rows, keyf, title):
    agg = collections.defaultdict(lambda: {'commits': set(), 'files': set(),
                                           'k': collections.defaultdict(lambda: [set(), 0, 0])})
    for commit, a, d, p in rows:
        g = agg[keyf(commit, p)]
        g['commits'].add(commit[0])
        g['files'].add(p)
        k = g['k'][kind(p)]
        k[0].add(p)
        k[1] += a
        k[2] += d
    print('\n##', title)
    print('key | commits | files | +lines | -lines | product(files,+,-) | test | contract | other')
    for key in sorted(agg):
        g = agg[key]
        tot_a = sum(v[1] for v in g['k'].values())
        tot_d = sum(v[2] for v in g['k'].values())
        cells = ' | '.join(f"{len(g['k'][t][0])},{g['k'][t][1]},{g['k'][t][2]}"
                           for t in ('product', 'test', 'contract', 'other'))
        print(f"{key} | {len(g['commits'])} | {len(g['files'])} | {tot_a} | {tot_d} | {cells}")


rows = list(rows_of_log())
commits = {r[0] for r in rows}
print('non-merge commits touching kits:', len(commits))
print('before case start:', len({c for c in commits if c[1] < CASE_START}),
      ' on or after:', len({c for c in commits if c[1] >= CASE_START}))
table(rows, cls, 'by class (file level)')
table(rows, lambda c, p: ('pre ' if c[1] < CASE_START else 'post ') + cls(c, p), 'by class and period')
table([r for r in rows if r[0][0] in A], lambda c, p: A[c[0]], '(a) by work package')
table([r for r in rows if cls(r[0], r[3]) == 'b'], lambda c, p: kit(p), '(b) by kit')

net = []
for line in git('diff', '--numstat', BASE, HEAD, '--', 'kits').split('\n'):
    if line.strip():
        a, d, p = line.split('\t')
        net.append((('net', '', ''), 0 if a == '-' else int(a), 0 if d == '-' else int(d), newpath(p)))
table(net, lambda c, p: 'all', 'net diff')
table(net, lambda c, p: kit(p), 'net diff by kit')
table(net, lambda c, p: 'enabled' if kit(p) in ENABLED else ('root' if kit(p) == '(root)' else 'not-enabled'),
      'net diff by enabled')

inside = outside = 0
for h in A:
    for line in git('show', '--numstat', '--format=', h).split('\n'):
        if line.strip():
            a, d, p = line.split('\t')
            n = (0 if a == '-' else int(a)) + (0 if d == '-' else int(d))
            if newpath(p).startswith('kits/'):
                inside += n
            else:
                outside += n
print('\n(a) commits, changed lines inside kits/:', inside, ' outside kits/:', outside)
```

分析引擎複製的行數另外取：

```text
git -c safe.directory=* log --no-merges --numstat --format='@%h' 518ef5d..main -- kits/analytical-four-kit/src/backend/app/analytical_four/engine
```
