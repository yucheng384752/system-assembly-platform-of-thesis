Issue：
1. 子節點要紀錄主AoV對應的kit功能
2. 資料表格在新系統產生時的向下兼容問題
    > SQL -> NoSQL -> SQL
3. 新增產線透過補丁的方式?
4. 設定檔抽取最大化
5. AoV產生甘特圖的功能加入
6. AoV對應主要生產流程，功能選配選擇side function
7. AoV定義
    > 一個node對應一個動作
    > 具備以下內容： input、output、function、slack、latency
    > 目標為少量多樣的工廠場域使用
    > AoV的最上層節點，定義為業務邏輯，次一層(每個node的子AoV、孫AoV等)為系統執行的邏輯描述，不強制綁定業務邏輯
    > 設計一個按鈕，可以一鍵展開子AoV
    > 子AoV的連線，可多一個'dataflow'專用虛線
8. 安裝在客機的 assembly engine(協調引擎) 討論與實做
9. 表格設定的位置討論(放在node還是功能選配設定)
10. AoV 設定主要的workflow，功能選配根據AoV的node推薦對應kit
11. 關連鎖、阻擋填寫功能的kit 實做討論
12. 前端樣式在composer輸出成安裝包前，用畫布的方式修改元件位置功能討論
13. 表單分級修改（待開發，D214 預留）：安裝後由 client 依風險分級修改表單，可停機項目只在夜間自動執行；詳見 .codex-claude-mailbox/threads/20261120-form-tiered-edit.md。已知缺口一併處理：舊版本紀錄的編輯視窗會列出後來才加的欄位（紀錄 API 一律帶出目前所有欄位鍵、未有的值為 null），要以紀錄的 schema_version_id 對應該版本的欄位定義才能解（同 thread 第 7 節）。另有三項畫面問題一併處理（同 thread 第 9 節，2026-11-22 記錄、未修）：上傳被拒的訊息顯示欄位鍵與英文型別（例如「欄位 field_2 的值不符合型別 integer」），應改為欄位的顯示名稱與業務語言的型別；紀錄清單的欄位標題是英文欄位名、每次順序不固定；表單清單沒有搜尋
14. 表單上傳隨表內筆數變慢、逾時後伺服器仍寫完（已修，D216，分支 fix/form-upload-batch 的 5cccec9，已併入 feature/thesis-form-analysis-reproduction）：原因是每列寫完立刻讀回，讀回查詢在統計值過期時掃過整個範圍；改為整批寫入。原因與證據見 .codex-claude-mailbox/threads/20261120-form-tiered-edit.md 第 8 節，修法與測試見 threads/20261122-form-upload-batch.md。工作式匯入 import_v2.py 仍逐列寫入，見下方「產出系統上傳的已知限制」第 4 項
15. 有未發布草稿時，表單畫面的上傳頁欄位對應、紀錄清單表頭與編輯視窗顯示的是草稿的欄位，伺服器卻照已發布版本檢查（已修，D218，2026-11-23，待協調者驗收；D209 起就有，D214 未改）：表單清單的 fields 是最新版本含草稿；建議另外回傳已發布版本的欄位給這三處用。見 .codex-claude-mailbox/threads/20261120-form-tiered-edit.md 第 12 節「驗收完成與待辦」
16.

Result：
(2026-10-20 整理。「現況」出自 docs/decision-log.md；「建議」尚未成為決議，核定後才寫入決議紀錄。)

1. 子節點對應主 AoV 的 kit 功能
   現況：Kit 由所有圖的 actionId 聯集推導，不存進文件（D70、spec 4.2）；推導原因帶工廠與生產邏輯名稱（D81）。
   建議：子圖恰好被一個父節點引用（D71），父子關係可反查，不新增欄位；推導原因擴為完整路徑「工廠 > 生產邏輯 > 子流程 > 節點」。
   待確認：「對應」是指子節點繼承父節點的 Action，或子節點標明所屬 capability。

2. 系統更新時的資料庫處理（繼承舊資料庫，或遷移腳本）
   問題界定：新版系統上線時，既有資料表是原樣繼承，還是由遷移腳本轉換。
   建議：以遷移腳本為主，不直接繼承。
   - 表單欄位定義（型別、驗證）是與儲存無關的唯一來源，遷移腳本由新舊欄位定義的差異產生。
   - 只新增表或欄位（additive）可自動產生；刪除、改型別、改名屬破壞性，必須人工確認，並在 migration plan 列出風險（spec 7）。
   - 升級前備份，腳本需含回滾（down）；每筆紀錄或每張表記錄 schemaVersion，供回溯。
   - 純新增的變更在效果上等同繼承舊資料庫，不需要另一套機制。
   - 客機離線（D46），遷移腳本須隨設定交付包一起簽章與驗證（D37 至 D40），不可在現場臨時產生。
   未決：migration 格式（Alembic 或 up/down.sql，spec 7）。基線後端為 Python，客機為 Ubuntu、資料庫為 PostgreSQL（D45），建議 Alembic。
   範例與逐步產生方式：docs/migration-example.md。基線版資料以 JSONB 儲存、欄位定義有版本（station_schemas），增減欄位不需改資料表結構，舊紀錄預設即繼承舊版本；腳本只在新增 Kit 資料表或欄位語意改變（如改名）時需要。
   SQL -> NoSQL -> SQL 的往返：目前沒有任何 NoSQL 決議，不納入本期；只要欄位定義維持唯一來源，之後新增儲存類型不需改 AoV。

3. 新增產線以補丁方式
   現況：新增產線在模型上是加法（工廠下新增生產邏輯，D78、D79），但 Recipe 匯入是整份替換。
   建議：補丁文件記錄基準版本 sha256（沿用 workflowRef 的做法），只允許新增圖與表單；修改既有欄位型別一律走第 2 項的遷移流程。
   限制：實際套用到客機屬執行期（D16 排除），設定期只產出補丁文件。

4. 設定檔抽取最大化
   現況：config/actions.json、flows.json、registry/、產業範本 JSON 已抽出。
   建議：先盤點程式內剩餘的硬編碼並列清單，再逐項決定是否抽出（尚未盤點）。

5. AoV 甘特圖
   現況：連線只表示先後順序，多條出線視為平行（D70），排程路徑可由圖計算；缺的是各節點時長。
   建議：甘特圖只作推導視圖，標示「估算，非實際執行」，不存進文件；子 AoV 的時長以其關鍵路徑長度向上聚合。時長來自第 7 項的 latency。

6. 主流程與 side function
   現況：Kit 由流程推導，必帶功能鎖定，手動選配保留給 Registry 未涵蓋者（D62、D69、D77）。尚無主流程與 side function 的區分。
   建議：config/actions.json 在 category（D85）之外新增 role: main | side；side 不出現在畫布，由使用者在功能選配勾選。

7. AoV 定義（已決定：一個節點強制一個 Action）
   決定：每個節點必須恰有一個 Action。節點名稱是一般人看得懂的業務描述，背後對應的實際功能就是 Action。
   與既有決議的衝突，需一併處理：
   - D70 允許 actionId 為空的純業務節點，須修改；工具箱「一般」類別（D85）隨之移除。
   - Action 目錄建議加一句白話說明，讓使用者選了 Action 就看得懂它做什麼。
   - 開始、結束節點（D80）本來就不能有 Action，建議明訂為系統節點、不受此限。
   - 現有 68 個產業範本（D113）建立的是「節點加表單」，若依此改為強制 Action，須指定它們對應的 Action；D88 已決定不新增「填寫表單」動作，故需另行決定填表節點對應哪個 Action。
   - 既有 version 5 文件含空 actionId 的節點，需升版與遷移規則，並逐項提示（比照 D75、D82），不得靜默。
   欄位：
   - input：節點的表單，加上上游節點的 output。
   - output：節點產生的表單（對應 spec 4 的 output_ref）。
   - function：該節點的 Action（對應 function_id）。
   - latency：輸入欄位（預估時長）。
   - slack：不輸入，由關鍵路徑法推導，與第 5 項共用同一套計算。
   建議：欄位放在節點的選填欄位，缺 latency 時甘特圖標示「未提供」，不填預設值。

8. 客機 assembly engine 與安裝機制
   已決定（2026-10-20）：
   - 客機為 Ubuntu 22.04 LTS，預設沒有 pip、venv、PostgreSQL、反向代理等套件；安裝時可連網，先排除離線安裝。授權驗證本身仍離線（D42）。
   - 現場由 MIS 與我司工程師執行安裝。
   - 程式碼以壓縮安裝包（.tar.gz）交付，自含 Kit 後端、預先建置的前端、設定交付包、固定版本與 hash 的 Python 依賴清單、安裝程式；客機不需要 Node。安裝包是獨立產物，與設定交付包分開（D21、D32 的限制只管設定交付包），P2 完成後兩者再合併為單一下載（spec 12、D86）。
   - 精靈與引擎的溝通（2026-10-20）：引擎為有 JSON 契約的命令列程式（detect、verify、plan、apply、status、cancel、rollback），精靈以子程序呼叫，事件為 JSON Lines；確認綁定計畫雜湊。精靈由終端機啟動一次，之後在網頁操作，不能做命令列做不到的事；網頁伺服器以一般使用者執行，需要時才索取 sudo 密碼。安裝開始後關閉瀏覽器不中斷，重新開啟可接回進度；可還原安裝進度（先 cancel，再依還原計畫逐步還原）。契約草稿：docs/install-engine-contract.md。
   - PostgreSQL 鎖定主版本 14（Ubuntu 22.04 的 apt 預設），客機不加第三方 apt 來源（2026-10-20）：小版本由 Ubuntu 安全更新推進，驗證報告記錄實際小版本；計畫寫明目標主版本，偵測到其他主版本時不自動升降級，列為需人工處理；大版本升級另當獨立遷移；資料庫在他機時只檢查遠端主版本是否在支援清單內。
     驗證結果（2026-10-21）：以 postgres:14.15（Docker 映像）取代 16.6 重跑預覽，smoke.mjs 20/20 通過、smoke-gating.mjs 13/13 通過（含 JSONB 讀寫、通用表單匯入、三種匯入分支、上傳驗證、日誌時間過濾）；後端在 14 上建表與啟動正常。
     實機驗證（2026-10-21，192.168.200.63，Ubuntu 22.04.5，Docker 的 ubuntu:22.04 容器，套件庫與客機相同）：以 apt 安裝 PostgreSQL 14.24（Ubuntu 14.24-0ubuntu0.22.04.1）、python3-venv、python3-pip，Python 3.10.12 虛擬環境用 services/preview/requirements.txt 的固定版本安裝成功，無需編譯器；smoke.mjs 21/21、smoke-gating.mjs 13/13 通過。gen_random_uuid() 可用；Alembic 1.20.0 執行 docs/migration-example.md 的第一層腳本，upgrade 建表（含唯一約束）、downgrade 移除，皆成功；第二層的 JSONB 改名 SQL 在 PG 14 上結果正確。
     仍未涵蓋：(1) 在客機本體（非容器）以 sudo 實際執行 apt 安裝與 systemd 服務；(2) 預覽以 create_all 建表，Alembic 只驗證了範例腳本，沒有對正式 Kit 的資料表產生遷移；(3) Alembic 不在專案依賴內，納入引擎前須先經核准；(4) 索引效能沒有測；(5) 此次測試的程式碼為 HEAD 18ce61d，比前一次 Docker 的 16.6/14.15 測試新（多了 T4、T11），兩次的通過數不可直接比較。
   - 安裝精靈列入第一版。安裝邏輯全放在引擎，命令列與精靈（網頁，只開在客機 127.0.0.1，無桌面時以 ssh -L 轉埠）都是引擎上的一層，共用同一組「計畫、確認、執行」步驟。
   - 前置檢查與安裝入口用 POSIX sh；引擎本體用 Python（基線後端與 Alembic 皆為 Python，license.py 的簽章驗證可重用）。
   - 需要權限時沿用基線版精靈做法：非 root 才索取使用者的 sudo 密碼（不是 root 密碼），僅經 stdin 傳給 sudo -S，不寫入 log 或磁碟，讀取後立即清除；使用者須在 sudoers 內。命令列模式直接使用 sudo 自己的密碼提示。
   - 新增依賴須先經使用者核准（CLAUDE.md）；引擎以 Python 標準函式庫加後端已在用的套件為目標，新增項目先列清單。
   與基線版的差異：基線版精靈只自動安裝 PostgreSQL、nginx（apt-get），Python 與 Node 缺少時 deploy.sh 只報錯，Docker 未處理；自動判斷並安裝缺少的套件是新增功能。
   建議：必要套件為 Python（含 venv、pip）、PostgreSQL、反向代理；Docker 僅預覽用，列為選用。

   Python 3.10 相容性查證（22.04 的 python3 為 3.10）：
   - 以 services/preview/requirements.txt（為 Python 3.12 固定）做 pip 解析，指定 3.10 與 manylinux 平台、只用預編譯套件，全部可解析，包含 numpy 2.1.3、pandas 2.2.3、asyncpg 0.29.0、cryptography 43.0.3、pydantic-core 2.23.4、psycopg2-binary 2.9.10，皆有 cp310 的預編譯套件，客機不需要編譯器。
   - 在 kits/ 與 services/preview/app 共 72 個 .py 中，以 grep 檢查 3.11 以後才有的語法與標準函式庫（tomllib、except*、ExceptionGroup、Self、StrEnum、datetime.UTC、asyncio.TaskGroup、type 別名等），未發現。
   - 尚未做：在實際 Ubuntu 22.04 上安裝並啟動後端；解析結果是預覽用的依賴集合，不等於正式組裝的依賴集合（kits/ 內沒有 requirements.txt）；grep 不能取代執行測試。

   客機 engine 要做的事（依序）：
   1. 環境偵測：確認 Ubuntu 22.04 LTS、CPU 架構、磁碟空間、記憶體、目前使用者權限（是否 root、是否在 sudoers）、已安裝套件與版本、連接埠占用；不符合時明確拒絕並說明原因。
   2. 連網檢查：確認 apt 可連（需要時安裝 docker.io 與 docker-compose-v2）；映像已在安裝包內，不需映像倉庫；PyPI 不再需要（依賴已在映像內）。不通即停止並報錯，不降級成離線。
   3. 驗證安裝包（前置：工程師手動以 sha256sum 核對 install.sh 與根公鑰，見「公鑰信任起點」）：啟動器以 openssl 驗根公鑰指紋（引擎內輸入前 8 碼確認），再驗 tar.gz 的 RSA-PSS 簽章與 sha256；通過後才解壓，解壓後核對 system-manifest.json 各檔 sha256，並確認簽章檔記錄的 systemManifestSha256 相符。驗證通過前不解壓、不執行安裝包內的腳本。通過後公鑰寫入信任庫（首次安裝）；升級時改對信任庫驗證。
   4. 簽發並驗證授權（2026-10-24 改寫，原寫法是驗證既有授權）：(a) detect 產生多硬體特徵指紋（見「授權綁定與簽章發放」，取代 D38 的 /etc/machine-id）；(b) 工程師在精靈上傳 USB 的加密子金鑰檔與憑證並輸入密碼，引擎在記憶體中簽出授權，綁定該指紋與已驗證的 systemManifestSha256，用完即清；(c) 驗授權鏈（根公鑰 -> 子金鑰憑證的客戶識別碼與期限 -> 授權簽章）、到期日、指紋、manifest 雜湊相符；任一失敗拒絕安裝。升級重新簽發授權；回復舊版時保留舊授權。
   （步驟 5 至 7 已於 2026-10-25 依 D126、D133 改寫為 Docker 流程，見下方；新增 guard 步驟 13 後原步驟 13 至 16 順延為 14 至 17。）

   裁決與驗證（2026-10-24，已寫入 D133）：使用者同意以 D126 為準（Docker Compose，容器內 PostgreSQL 16），上方 PostgreSQL 14 鎖定與 apt 資料庫驗證結果作廢，僅保留作歷史紀錄。使用者要求先驗證 Ubuntu 22.04 自帶的 docker.io 是否滿足需求，不滿足才放寬「不加第三方 apt 來源」。
   - 套件庫事實（ubuntu:22.04 容器，預設 sources，jammy-updates/universe）：docker.io 29.1.3-0ubuntu3~22.04.2、docker-compose-v2 2.40.3+ds1-0ubuntu1~22.04.1、containerd 2.2.1、runc 1.3.4（後兩者在 main）。測試 VM 的 Docker 引擎本來就是此套件版本，/etc/apt/sources.list.d 沒有 Docker 官方來源。
   - 功能驗證（192.168.200.63）：以 Ubuntu 套件取出的 Compose 2.40.3 單獨執行，對 services/preview/docker-compose.yml 通過 config、up --build --wait（含 service_healthy 與 internal 網路）、app.preview_seed；smoke.mjs 24/24、smoke-gating.mjs 13/13，資料庫容器無對外路由（getent 解析失敗）。測試後已 down -v 並刪除建置映像與暫存檔。
   - 結論：自帶 docker.io 與 docker-compose-v2 滿足預覽堆疊的需求，不需放寬限制。
   - 未涵蓋：在全新客機以 sudo 實際 apt install docker.io docker-compose-v2（VM 為既有安裝，Compose 是從容器內抽取，未走 apt 安裝）；universe 套件的安全更新由社群維護，Ubuntu Pro 才提供保證，需決定是否接受；docker 群組等同 root 權限，須寫入威脅模型；PostgreSQL 映像如何取得（Docker Hub 拉取或 docker save 打進安裝包並記錄 digest）；容器內硬體指紋讀取（見上方實測）；全量映像（非預覽精簡版）與 Docker 重啟後自動啟動；Ubuntu 22.04 標準支援約到 2027-04（未再查證）。
   5. 元件計畫（2026-10-25 依 D126、D133 改寫為 Docker）：檢查 docker 與 docker compose；缺少時計畫列出以 apt 安裝 docker.io 與 docker-compose-v2（Ubuntu 套件庫，不加第三方來源），標明實際解析出的版本，使用者確認後才安裝。universe 未啟用時停止並說明原因，不自動修改 apt 來源。不把工程師帳號加入 docker 群組（等同 root 權限）；引擎的特權步驟以 sudo 呼叫 docker。最低可用版本待實測決定。
   6. 建立執行環境：安裝目錄（版本化目錄加 current 連結）；載入映像（核對 system-manifest 記錄的 digest；映像打進安裝包，不線上拉取，D139）；建立 internal 資料網路與對外網路、具名卷；寫入 .env（0600）。本次建立的容器、網路、具名卷加標籤 `com.composer.install-id=<id>`；映像不加標籤（會改變映像身分與簽章 digest），改由 state.json 記錄載入前是否存在與 image ID，作為還原與升級的依據。不建立虛擬環境、systemd 服務與服務帳號（容器內使用非 root 使用者）。
   7. 資料庫：PostgreSQL 16 容器，只在 internal 網路、不發布宿主埠（D45）；主機驗證 scram-sha-256（映像預設是否如此待實測）。密碼由引擎寫入 0600 的 .env 供 Compose 讀取，不寫入 log、不進命令列；WP3e 完成前容器內仍以環境變數接收（docker inspect 對 root 與 docker 群組可見，已知限制），WP3e 起改為 0600 檔案（例如 POSTGRES_PASSWORD_FILE 與後端讀檔）。
   8. 套用設定：解析 Recipe 與 Site（含鎖定值與來源追溯，含封鎖生效時段 D137）、驗證流程文件與 workflowRef、產生最終設定檔。
   9. 完整性檢查：Kit 相依與 capability 完整性（D05）；缺口逐項列出，不靜默略過。
   10. 產生 migration plan（第 2 項）：新舊欄位差異分類為自動、需確認、阻擋；需確認項目由人員核定；全新安裝則只建立初始結構。
   11. 計畫總覽與確認：把以上所有將執行的動作列成一份計畫，人工確認後才執行；支援 --plan（只看不做）。組裝期不默默執行正式 migration（spec 12.2）。
   12. 備份與執行：既有安裝先備份資料庫（pg_dump 並驗證可讀）與舊版本設定；migration 在單一交易內套用；以 compose 啟動資料庫、後端與反向代理（前端靜態檔隨反向代理映像或卷提供），容器設為自動重啟，Docker 服務開機啟動。
   13. 啟動 guard（D136）：guard 容器以 root、cap_drop ALL、no-new-privileges、唯讀根檔案系統、不發布連接埠、唯讀掛載宿主 /sys 執行；首次計算指紋並與授權比對，結果寫入共用卷；後端讀取並在不符時依 D136、D137 處理。guard 或授權狀態頁尚未提供時，manifest 的 notProvided 必須列出，且啟動時僅檢查授權簽章、到期日與 manifest 雜湊，不宣稱已防複製。
   14. 啟動與驗證：健康檢查、授權檢查、migration 後驗證查詢（筆數、schema_version_id、新必填規則的例外筆數）。
   15. 失敗處理：每一步記錄完成狀態，可重複執行；失敗時還原到上一個完成點並保留備份；不因單步警告繼續假裝成功。
   16. 輸出驗證報告：靜態檢查、安裝過程結果、現場待驗證項目分列（spec 12）；套用的實際套件與映像版本（含 digest）、migration 紀錄（計畫書 sha256、受影響筆數）、指紋來源有效性。
   17. 升級與移除：偵測既有安裝後走升級流程（同一個引擎，備份加 migration；升級重新簽發授權）；回復與移除須保留資料並明確確認。

   授權綁定與簽章發放（2026-10-22 已與使用者討論，已寫入 decision-log（D129 至 D132），尚未實作）：
   - 前提：客機預設為品牌實體機，不一定有 TPM 2.0；逐台全新安裝；要防的是把系統複製到第二台機器。
   - vTPM（swtpm）：不恢復。軟體模擬的狀態是磁碟檔案，隨系統複製，防複製效果不比 machine-id 好，且多三個套件與常駐服務。D37 維持。有 /dev/tpmrm0 時才可選用 TPM 綁定（後續再議），不安裝 swtpm。
   - machine-id（D38）擋不住複製，改為多硬體特徵指紋：系統 UUID、主機板序號、磁碟序號、網卡 MAC，符合 2 項以上通過。取值權限、品牌機是否都有值、門檻是否合適，皆未實機驗證。需新決議修訂 D38，授權 payload 的 fingerprintSource 與指紋組成要隨之改。
   - 換硬體：容許範圍內（仍符合 2 項）自動處理並更新本機記錄；整機更換無法客戶自助，由客戶端產生重新綁定申請檔，交回我們換發。自助重新綁定與防複製互斥，操作手冊要明講。逐步更換零件可搬走授權，屬 D44 已承認的限制。
   - 發放方式：兩層金鑰。根金鑰留在原保管處離線，只簽安裝包 manifest 與子金鑰憑證（D37 至 D40 沿用）。子金鑰憑證只能限制客戶識別碼與有效期；簽發數量上限離線無法執行，不宣稱。
   - 現場流程：工程師攜帶 USB（加密的子金鑰檔加憑證）。引擎 detect 產生指紋，精靈讀入 USB 的子金鑰，工程師在網頁輸入密碼，引擎在記憶體中簽出綁定該機器的授權，用完即清；密碼經標準輸入傳入，不寫磁碟、事件或日誌。使用者已接受子金鑰短暫出現在客機記憶體。不做筆電端工具，不做金鑰 GUI，Composer 不碰金鑰。
   - 子金鑰有效期：預計安裝約半小時，建議預設 24 小時，簽發時可調。
   - 配套腳本（我方執行，命令列，放在 scripts/security/ 旁）：簽發子金鑰；現場簽發授權由引擎內建。
   - 驗證鏈：信任庫根公鑰 → 子金鑰憑證（客戶、期限）→ 授權簽章。授權需帶 issuerCertificate，修訂 D37 至 D40（含 D39）。
   - 操作手冊要涵蓋：工程師取得與使用 USB 與密碼、授權上傳與啟用步驟；客戶更換各零件的影響與整機更換的申請流程。
   - 已知限制：子金鑰遺失只能靠短有效期降低風險（離線客機收不到撤銷名單）；客機有 root 者可在簽發當下截取子金鑰；有 root 且懂程式者可改驗證程式，屬 D44。
   - 未驗證：精靈能否讀取 USB（客機 Ubuntu 不一定自動掛載，掛載可能需 sudo）；openssl 解密 PKCS#8 加 RSA-PSS 簽署的完整流程（驗證端參數已確認，簽發端未實測）；授權在子金鑰憑證過期後的後續驗證如何判定（授權簽發時間由簽發者填，離線無法證明未被回填）。

   公鑰信任起點（2026-10-24 已與使用者討論，已寫入 decision-log（D129 至 D132），尚未實作）：
   - 安裝包放在工程師的 USB。USB 被調包不列入威脅模型（使用者決定），要寫入 D44 的範圍說明。
   - 公鑰與啟動器的雜湊不放在 USB，由操作手冊（或派工單）提供，作為獨立於 USB 的外部管道；同一支 USB 上的指紋檔不構成獨立管道，僅用來偵測損毀或不一致。
   - 手冊印兩個值：啟動器（install.sh）的 sha256、根公鑰檔案（root-public.pem）的 sha256，兩者都是檔案位元組的 sha256，與 `sha256sum` 的輸出一致。根公鑰的 SPKI DER sha256 是另一個值（keyId），不印在這兩行；它只用於下一行的前 8 碼確認。
   - 工程師必須手動核對（使用者同意）：啟動前在客機終端機用系統內建的 sha256sum 對 install.sh 與根公鑰，與手冊逐行比對，一致才執行。引擎不代做，因為做驗證的程式本身在 USB 上。
   - 啟動器保持很小，只驗公鑰與安裝包簽章，驗證通過才解壓與執行其餘內容；手冊只在啟動器或公鑰變動時更新。
   - 引擎內仍要求輸入根公鑰 SPKI DER sha256（keyId）的前 8 碼作為第二道確認，這個前 8 碼印在 release-fingerprints.txt 的註解行，與上面兩個檔案雜湊不同；通過後公鑰寫入客機信任庫 /etc/<system-id>/trust/，之後的升級包對信任庫驗證，不再核對手冊。
   - 工程師略過核對則信任鏈中斷，程式擋不住，只能靠流程；手冊本身的管理不在系統範圍。
   - 握手（challenge-response）不採用：它不解決公鑰真偽，且離線簽發流程中沒有可握手的對象。
   - 未驗證：22.04 預裝 openssl 計算 SPKI 指紋的指令；/etc/<system-id>/trust/ 的權限與升級時的原子更新。

   安裝包 manifest 與授權綁定（2026-10-24 已與使用者討論，已寫入 decision-log（D129 至 D132），尚未實作）：
   - 合併後只留一份 system-manifest.json，收納 package-manifest.json 的欄位（path、role、sha256、bytes、notProvided），另加：引擎版本與契約版本、依賴鎖定檔 sha256、最低 runtime（Ubuntu 22.04、PostgreSQL 14、Python 3.10）、migration 起訖版本。P2 之前維持現狀；格式帶 format 與版本欄位，驗證端可辨認新舊兩種。合併會修訂 D32、D21（D32 寫「不含 Kit 原始碼與安裝腳本」）。
   - 簽章簽 tar.gz 本身：system-package.sig.json 記錄 tar.gz 的 sha256 與 systemManifestSha256，啟動器用 openssl 在解壓前驗證；解壓後再核對 manifest 內各檔 sha256。tar 固定順序、時間戳與擁有者，相同輸入產生相同位元組。
   - 授權綁確切 manifest 雜湊（packageManifestSha256 對應新 manifest）：每次升級重新簽發，使用者接受（升級由工程師帶 USB 到場，與現場簽發同一條路）。回復舊版時，備份要一併保留舊授權。
   - 啟動時核對已安裝的 system-manifest.json 雜湊與授權相符（使用者同意加入）。需修改 kits/platform-core-kit 的 license.py（基線副本）。另提供 verify 子命令隨時全檔核對，不在每次啟動做。
   - 限制：有本機管理員權限者可連同驗證碼一起改，屬 D44；manifest 綁定只能偵測無意損壞與非 root 的竄改。
   - 引擎順序調整：驗安裝包 -> detect 產生指紋 -> 簽發授權（綁已驗證的 manifest 雜湊）-> 驗授權。步驟 4 要據此改寫（目前仍寫成驗證既有授權）。
   - 未驗證：合併時既有 verify-package 與 schemas/ 欄位的相容性；license.py 改動的測試。

   已知限制（使用者決定，2026-10-24）：根金鑰輪替需工程師到場重置客機信任庫；換鑰聲明機制（由舊根金鑰簽新公鑰）第一版不做。根金鑰外洩的緊急輪替同樣只能到場處理。

   手冊雜湊維護（Claude 建議，待使用者確認）：
   - 維護者為持有根金鑰、執行離線簽章的發行負責人，因為這兩個值（install.sh 與根公鑰的 sha256）都是發行時才產生。
   - 簽章工具在簽發時自動輸出 sha256sum 格式的 release-fingerprints.txt，手冊直接貼入，工程師可逐行比對，避免人工抄寫出錯。
   - 只在啟動器或根公鑰變動時更新手冊；手冊版本與啟動器版本對應，並存放在 USB 以外的管道（紙本手冊或派工單）。
   - 發行負責人至少兩人（一人簽、一人核對手冊內容），避免單點。

   實測（2026-10-24，192.168.200.63，VirtualBox VM，Ubuntu 22.04，Docker 預設設定；這是 VM，不代表品牌實體機）：
   - 宿主一般使用者：/sys/class/dmi/id/product_uuid、board_serial 等為 root 唯讀（權限 0400），讀取被拒；sys_vendor 可讀。磁碟序號（lsblk）與網卡 MAC 一般使用者可讀。
   - 容器內 root：可讀 product_uuid；容器內非 root（--user 1000）：被拒。
   - 容器網路：預設橋接只看到虛擬 eth0，看不到宿主 MAC；--network host 才看得到 enp0s3 的真實 MAC。
   - 容器內磁碟：/sys/block 可見 sda，但 serial 檔不存在，序號在 /sys/block/sda/device/vpd_pg80（root 讀取成功）。
   - 此 VM 的 board_serial 為 "0"，印證白牌或虛擬環境的序號不可靠，品牌機仍須實機驗證。
   - 含意：授權啟動檢查若在容器內重算指紋，後端須以 root 或額外能力讀取，並使用宿主網路或掛載宿主資訊；若由引擎在宿主端寫入指紋檔再唯讀掛載，該檔案可隨系統複製，失去防複製效果。設計取捨待決（見下）。

   執行中指紋檢查（2026-10-25，已寫入 D136，尚未實作）：
   - 更正：先前建議的「只在安裝與升級檢查指紋」擋不住已安裝系統被複製，使用者要防的正是這點；改用獨立 guard 容器。
   - guard：root、cap_drop ALL、no-new-privileges、唯讀根檔案系統、不發布連接埠、唯讀掛載宿主 /sys；定期重算指紋，結果寫入共用卷，後端（非 root）讀到不符即拒絕服務。
   - VM 實測（192.168.200.63）：以上限制下讀得到 product_uuid、各網卡 MAC（含 docker0、veth、lo 等虛擬網卡，需過濾）、磁碟序號（vpd_pg80）。root 擁有的 0400 檔案不需額外能力。測試映像已刪除。
   - 分流：guard 失聯容忍 24 小時；不符先橫幅、寬限 24 小時再拒絕服務。被擋時保留最小授權狀態頁與命令列 status。緊急臨時授權 72 小時，只在上班時間受理。
   - 使用者需求：產線最多被擋半天；緊急臨時授權不接受夜間申請。
   - 建議待確認（未寫入決議）：封鎖生效時段。若封鎖在夜間或假日開始，我們無法在半天內換證，所以由 Site 設定「封鎖生效時段」（預設平日 09:00 至 15:00，留 3 小時給我們處理），寬限到期若不在時段內就順延到下一個時段開始。代價：複製系統多執行最多約 2 至 3 天（含週末），屬 D44 的取捨。
   - P2 或 P5：mailbox thread 20261021-p2-executable-assembly 的 WP3 已把「安裝腳本、安裝前驗證（簽章、授權、checksum）、遷移與健康檢查」排在 P2，D126 也把引擎列為 WP3b、精靈列為 WP3c，所以自動安裝實際已在 P2，不是 P5。尚待確認：子金鑰簽發、guard、授權狀態頁是否也在 P2，建議另開工作包。WP5 的「Windows Docker 乾淨安裝」與 Ubuntu 22.04 目標不一致，需修正。
   - 未驗證：實體品牌機的指紋穩定性與 guard 失效行為、網卡實體裝置過濾規則、狀態頁與後端整合、guard 與共用卷的細節。

   工作包建議（2026-10-25，Claude 建議，使用者已於 2026-10-25 核准（D138），尚未寫入 mailbox thread，因該 thread 正由另一個工作階段修改）：
   - WP3b（引擎與命令列）：沿用原定義，補入 detect 的指紋計算、verify 的信任庫與授權鏈、issue-license、trust-store 與 license-install 步驟、Docker 還原語意；契約見 docs/install-engine-contract.md（2026-10-25 修訂）。
   - WP3d（新增，簽發工具，離線，命令列）：scripts/security/ 旁新增「簽發子金鑰」腳本與授權鏈驗證（沿用 Node 內建 crypto）；輸出 release-fingerprints.txt（D137）；授權 schema 加 issuerCertificate。屬發行端，不進客機。
   - WP3e（新增，執行期元件；2026-10-28 依 D142 分兩段）：e1（已完成並在 Ubuntu 22.04 Docker 驗證）＝後端授權 3.0 驗證（`kits/platform-core-kit` 的 `license.py`）、授權閘門與狀態頁、授權上傳、秘密值改讀 0400 檔案、`license-install` 提前到服務啟動前；e2（2026-10-28 已完成，D143）＝guard 容器、指紋不符警告、24 小時寬限、封鎖時段、重新綁定申請檔，並在真實 Docker 與真實硬體驗證；仍須實機驗證品牌機指紋穩定性、guard 長時間失效與完整引擎 apply，文件只能說「防搬移與複製」，不得說能擋所有情況。
   - WP3a 離線映像（2026-10-28 完成，D144）：`services/package/bundle-images.mjs` 在組裝目錄上建置與 `docker save`，寫入 `images`；引擎改為接受 containerd 儲存的映像 ID。已用真實 Docker 29 建置、save、load，並以引擎 `verify` 驗證簽章與 338 MB 的真實包；完整 apply（需 sudo）與基底映像 digest 固定尚未做。
   - WP2b／WP4（2026-10-29，D149、D150）：前端納入系統包（登入、首次改密碼、所選 Kit 的頁面）、發行端合併設定交付包（`merge-delivery.mjs`）、繁體中文安裝與維運手冊、spec 第 12 節與 D21／D32 更新、輸出頁文字更新。實機以瀏覽器驗證登入與已登入畫面；11 Kit 全量已用真實設定交付包經引擎 apply（57 秒）、瀏覽器 7 個分頁載入與還原驗證，未驗證實際上傳與資料流；Kit 使用手冊沿用 D52 的片段完整度，未補寫。
   - WP5 Ubuntu 實機驗證（2026-10-29，D145）：引擎完整 apply、授權失敗路徑、硬體綁定、重複安裝與還原已在 Ubuntu 22.04 實機跑過，發現並修正 `compose run --no-build` 問題；原待決的兩項已於 D146 修正（無保留項目的已還原狀態可封存後重跑；`issue-license` 失敗改為分類原因）。未驗證：精靈對真實引擎、真實等滿 24 小時、品牌機指紋穩定性、真實 USB。WP4（手冊）尚未做。
   - 順序建議：WP3a（進行中）→ WP3b → WP3d → WP3c → WP3e。WP3e 若未趕上 P2 完成，系統包仍可交付，但 manifest 的 notProvided 必須列出 guard 與狀態頁，且文件不得宣稱已防複製（引擎步驟 13）。
   - WP5 的「Windows Docker 乾淨安裝」需改為 Ubuntu 22.04 實機，並加入授權失敗路徑、指紋不符的橫幅與封鎖時段、subkey 過期的案例。

   待決：
   - 封鎖生效時段與手冊雜湊維護者已確認（2026-10-25，D137）。目前沒有其他待決的授權設計項；實作排程見上方 P2 說明，待使用者決定是否另開工作包。
   - 自動安裝排程：依 D124、D126 與 mailbox thread 的 WP3，已在 P2；子金鑰簽發、guard、授權狀態頁是否同在 P2，待使用者決定。

9. 表格設定位置（建議放 node）
   - 欄位、驗證、關聯等業務語意放 node：表單恰屬一個節點（D23），追溯需要步驟脈絡（D17）。
   - 儲存相關（表名、保留期限）與互鎖等技術行為放功能選配或 Site。
   - 與第 11 項一致：互鎖的表格選擇放功能選配。

10. 依 node 推薦 kit
   與第 6 項重疊，已實作推導（D62、D69、D77），差距見第 6 項。推薦為確定性推導，不做機率排序（D65）；一個 capability 有多個實作者時不自動選，交由使用者（D69）。Registry 涵蓋的 Kit 有限（D68、D89），其餘手動。

11. 互鎖與阻擋填寫（已決定：放在功能選配）
   決定：互鎖是一個可選的功能；選擇後，在其設定內選擇哪些表格互鎖。
   這樣不需要突破 D18（AoV 不含條件與迴圈）：條件寫在 Kit 設定，不寫在 AoV。
   建議設計：
   - 互鎖設定為資料：{ 被擋表格, 前置表格, 條件 }，條件首期只做「前置表格已完成」，欄位值判定（例如檢驗超規）列為後續。
   - 預設的「前置」可由 AoV 連線帶出候選，但一律由使用者在設定內確認，未確認不生效（比照 D19）。
   - 設定期可驗證：表格存在、不成環（比照 D22）、前置與被擋表格同一工廠（D81）。
   - 逐站模擬（D112）可直接演練互鎖設定。
   - 實際阻擋需要每個批號在各站的完成狀態，屬執行期（D16 排除），且 Registry 尚無此 Kit 的原始碼來源，上架前須先決定實作來源，不得以模擬冒充。

需要記錄為決議的項目（核定後寫入 decision-log）：第 7 項強制 Action、第 11 項互鎖放功能選配、第 2 項遷移腳本方向。

產出系統上傳的已知限制（2026-11-22 量測，細節與次數見 .codex-claude-mailbox/threads/20261112-thesis-form-analysis-reproduction.md；每項對應 docs/installation-operations-manual.md 第 7 節「上傳的容量與時間」的一條）：
1. 檔案上限 10MB（對應「上傳檔案上限 10MB」）：大檔分割上傳，或調整代理與匯入工作的上限並說明影響。
2. 上傳頁只等 60 秒（對應「上傳頁是一次等到底的請求，代理只等 60 秒」）：大量上傳改走背景工作，或延長代理的等待時間。
3. 剛寫入大量資料後再上傳變慢（對應「剛寫入大量資料的表，緊接著再上傳有時明顯變慢」）：先用查詢計畫確認原因，再決定是否在寫入後主動更新統計。
4. 匯入工作逐列寫入（對應「匯入工作逐列寫入，大量資料要等」）：kits/import-pipeline-kit 的 import_v2.py 改為批次寫入，與上傳頁相同。
未驗證：
5. 上傳超過 60 秒時，畫面顯示什麼、資料最後有沒有寫入。
6. 檔案超過 10MB 被代理拒絕（413）時，畫面實際顯示的文字。
