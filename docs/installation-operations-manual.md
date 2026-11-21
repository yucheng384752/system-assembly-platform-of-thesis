# 系統安裝與維運手冊

本手冊給現場工程師。內容只寫已在 Ubuntu 22.04 實機跑過的流程，沒有跑過的部分列在「已知限制」。所有範例的密碼、金鑰與路徑都是佔位，不是可用值。

## 1. 交付物與前提

交付給客戶現場的檔案：

| 檔案 | 說明 |
|---|---|
| `system-package.tar.gz` | 系統包（後端、前端、映像、設定、文件），已簽章 |
| `system-package.sig.json` | 系統包簽章信封 |
| `root.pem` | 根公鑰（驗簽用） |
| 安裝引擎（`services/installer/`，含 `install.sh`） | 另行交付，用來驗證並安裝系統包 |
| 子金鑰與憑證（`subkey.enc.pem`、`subkey.cert.json`） | 現場簽發授權用，放在 USB，由發行端交給工程師 |

主機需求：Ubuntu 22.04、Python 3.10 以上、OpenSSL、sudo、可連 Ubuntu 套件庫（缺 Docker 時引擎會以 apt 安裝）。磁碟與記憶體各至少 1 GiB 只是底線，不是容量保證；系統包解壓後約 340 MB 映像另需空間。

## 2. 先人工核對信任根

引擎只接受你確認過的根公鑰。核對步驟：

```sh
sha256sum install.sh
sha256sum root.pem
openssl pkey -pubin -in root.pem -outform DER | sha256sum | cut -c1-8
```

- 前兩行的雜湊要與發行端用**另一個管道**（電話、當面、另一封信）告知的值逐字相同。
- 第三行是公鑰的指紋前 8 碼，之後安裝指令的 `--confirm-key-prefix` 要填這 8 碼。引擎比對的是 SPKI DER 的 SHA-256，不是 `root.pem` 檔案雜湊，兩者不同。
- 任何一項不符就停止，不要執行安裝。

## 3. 安裝（命令列）

以一般使用者執行，不要整條加 `sudo`；需要提權時引擎會自己處理，先用 `sudo -v` 輸入一次密碼。`apply` 與 `issue-license` 的 `--input-file` 必須是你自己的普通檔案、權限正好 0600，讀完就會被刪除。

```sh
sudo -v
ENGINE="sh services/installer/install.sh"
PKG="--system-id <系統名稱> --archive system-package.tar.gz --signature system-package.sig.json --key root.pem --confirm-key-prefix <前8碼>"

$ENGINE detect --system-id <系統名稱>
$ENGINE verify $PKG
```

### 3.1 簽發授權

授權綁定這台機器的硬體，要在客戶現場用 USB 內的子金鑰簽發：

```sh
# issue.json 只放：{"passphrase":"子金鑰密碼","expiresAt":"<到期日，ISO 8601 UTC>"}，權限 0600
$ENGINE issue-license $PKG --subkey /media/usb/subkey.enc.pem --certificate /media/usb/subkey.cert.json --input-file issue.json --out license.lic
```

- 失敗訊息會指出階段（密碼、憑證有效期、輸出檔已存在等），不會回顯輸入。
- 授權檔已存在時不會覆寫。
- 到期日由發行端指定，不要自己延長。

### 3.2 預覽計畫並安裝

```sh
$ENGINE plan $PKG --license license.lic --plan plan.json
# 記下輸出的 planSha256
```

安裝輸入檔 `input.json`（權限 0600，內容為現場秘密，不要放進任何版本庫）：

```text
{
  "env": {
    "POSTGRES_USER": "<資料庫使用者>", "POSTGRES_DB": "<資料庫名稱>", "POSTGRES_PASSWORD": "<現場秘密>",
    "SECRET_KEY": "<至少 32 字元>", "ENTRY_PERMISSION_JWT_SECRET": "<至少 32 字元>",
    "DEFAULT_TENANT_ID": "<合法 UUID>", "PROXY_BIND": "<可省略，預設 127.0.0.1>", "HTTP_PORT": "<可省略，預設 8080>"
  },
  "admin": {"username": "<帳號>", "password": "<初始密碼，超過 8 字元>", "display_name": "<顯示名稱>"}
}
```

```sh
$ENGINE apply --system-id <系統名稱> --plan plan.json --plan-sha256 <planSha256> --license license.lic --input-file input.json
```

- 預設只監聽 `127.0.0.1:8080`；要讓區網其他電腦連線，需在 `env` 設 `PROXY_BIND`，並自行決定防火牆範圍。系統**沒有提供 TLS**。
- 代理與後端之間使用一個八個位址的內部網路，預設 `10.255.77.0/29`，代理固定在 `.6`；後端只採信這個位址轉來的用戶端位址（登入失敗依來源位址分開計數時使用）。這段位址在主機或廠內網路已被使用時，在 `env` 設 `EDGE_NETWORK_PREFIX` 為另一組私有位址的前三碼（例如 `192.168.250`）。在主機本機以 `127.0.0.1` 連線的用戶端，後端看到的是這個網路的閘道位址（`.1`），彼此共用一個計數。
  - 更換時機：只有在預設的這段位址已被主機或廠內網路使用時才需要更換；沒有衝突就留空，使用預設值。
  - 全新安裝：在安裝輸入的 `env` 設好再執行 `apply`。
  - 已在執行的系統：修改安裝目錄 `.env` 的 `EDGE_NETWORK_PREFIX` 後，必須先停止整個系統（Compose 的 `down`，不加 `-v`，資料卷保留）再啟動（`up -d`），內部網路才會以新的位址重建；只重新啟動容器（`restart`）不會重建網路。這個步驟已在安裝引擎安裝的系統上實測（先停止再啟動後，網路、代理的位址與後端採信的位址都改為新的前三碼，之後引擎的還原仍會移除這個網路）。停止與啟動的指令見「已知限制」的重新啟動一項。
- 含 MOD 訂閱 Kit 時，`env` 另需 `MOD_WEBHOOK_SECRET`。
<!-- MOD_RUNTIME -->
- 含訂閱串接時，`env` 可選填 `MOD_API_BASE_URL`（對外服務網址，限不含帳號密碼的 http 或 https 網址）；未填時同步維持不可用。`MOD_API_KEY` 為選填服務金鑰，只經受保護的安裝輸入送入秘密檔案，由 `MOD_API_KEY_FILE` 載入；不得寫入環境檔、指令列、日誌或安裝紀錄。未填時不建立秘密檔，也不加入 Compose 掛載。
<!-- END_MOD_RUNTIME -->
- 選填 `LICENSE_BLOCK_WINDOW`（例如 `mon-fri 09:00-15:00`）與 `LICENSE_TIMEZONE`，決定硬體不符且寬限結束後從何時開始停止服務。
- 選填十個以 `ENTRY_PERMISSION_` 開頭的設定，調整登入與變更密碼的失敗次數限制及帳號鎖定（名稱與可用的值見部署資料夾的 `.env.example`）。全部不填時行為不變：不限流，連續輸錯 5 次鎖定 15 分鐘。限流設為 `on` 時須一併提供時間與次數（登入限流另需兩個 `on` 或 `off` 的選擇），缺少或無法判讀時安裝前即拒絕。依來源位址計數用的是代理看到的用戶端位址（見上方內部網路一項）。
- 安裝共 11 步（Docker、信任庫與安裝目錄、載入映像、網路與卷、秘密檔、啟動資料庫、建表與管理員、安裝授權、啟動 guard、啟動後端與代理、健康檢查）。在 7 Kit 的實機約 52 秒。
- 進度可用 `$ENGINE status --system-id <系統名稱>` 查看；`cancel` 會在目前步驟完成後停止。

### 3.3 網頁精靈（替代方式）

`$ENGINE wizard --system-id <系統名稱>` 會在 `127.0.0.1` 開一個一次性權杖網址，依畫面完成偵測、驗證、簽發、安裝。精靈尚未對真實引擎完整跑過一次安裝，現場請以命令列為準，精靈僅在命令列不便時使用並由工程師全程在場。

## 4. 第一次使用

1. 瀏覽器開啟 `http://<主機位址>:<HTTP_PORT>/`。
2. 用安裝輸入的管理員帳號登入。第一次登入會要求先變更密碼（新密碼超過 8 字元、不可與目前密碼相同），完成前其他功能都不可用。
3. 登入失敗多次帳號會暫時鎖定；鎖定與錯誤密碼畫面相同，不會提示原因。
4. 畫面上的分頁依這次選用的 Kit 產生。分頁不依角色隱藏，沒有權限的操作由後端回 403。

## 5. 授權狀態與日常維運

- **授權狀態頁**：`http://<主機位址>:<HTTP_PORT>/license`，即使服務被封鎖也可開啟（`/healthz` 同樣可用，其餘回 503）。
- **硬體不符**：立即警告，寬限 24 小時，服務照常並在回應帶 `X-License-Warning`。寬限結束後，只在設定的封鎖時段內停止服務；非封鎖時段會順延到下一個時段開始。
- **重新綁定（更換主機板、網卡、硬碟等）**：
  1. 從授權狀態頁取得重新綁定申請檔（內容為來源名稱與雜湊，不含序號原文）。
  2. 交給發行端，由發行端簽出新授權。
  3. 上傳新授權。上傳的授權若綁的是別台硬體會被拒絕（400 `hardware-mismatch`）；正確的授權會解除封鎖。
- **緊急臨時授權**：這是發行端的作業規則，程式不強制。臨時授權有效 72 小時（以短到期日簽發），只在上班時間受理，**不接受夜間申請**。被擋的現場請在上班時間聯絡發行端，不要以修改狀態檔或授權檔案的方式繞過。
- **授權失敗種類**：缺檔（license-missing）、格式錯誤（malformed）、簽章不符（signature）、綁到別的 manifest（manifest-mismatch）都會讓服務回 503，授權狀態頁會顯示原因。
- **根金鑰輪替**：需工程師到場重置客機信任庫，沒有線上換鑰機制。

### 5.1 升級到下一個版本（D213）

前提：系統是以安裝引擎安裝的，而且安裝之後的版本都帶有資料庫結構版本（本功能之前安裝的系統不能升級）。新安裝包必須是「從目前這一版升上來」的那一包，其他版本會被拒絕並說明目前裝的是哪一版。每次升級都要重新簽發授權。

```sh
# 1. 核對新安裝包、簽發新授權（與安裝相同，見第 2、3.1 節）
# 2. 產生升級計畫；--plan 是安裝當時確認的 plan.json
sh install.sh upgrade-plan --system-id <系統名稱> --archive <新包> --signature <簽章> --key <根公鑰> --confirm-key-prefix <前 8 碼> \
   --license <新授權> --plan <安裝時的 plan.json> --upgrade-plan upgrade-plan.json
# 3. 讀過計畫後，以計畫的 planSha256 確認並執行
sh install.sh upgrade --system-id <系統名稱> --license <新授權> --plan <安裝時的 plan.json> \
   --upgrade-plan upgrade-plan.json --plan-sha256 <planSha256>
```

- 產生計畫不會改動任何東西。不能做的升級在這一步就被拒絕並說明原因。
- 執行時先載入映像、準備新目錄、核對資料庫的結構版本與磁碟空間，**全部通過才停止服務**。實測（測試機、七個功能模組、約八十筆資料）整個升級 31 至 58 秒，其中停止服務約 40 秒；資料量大時備份與遷移會更久，請排在可停機的時段。
- 新版放在新的安裝目錄（預設 `/opt/<系統名稱>-<新版本>`），資料卷、帳號、秘密檔與設定沿用；環境檔只有授權目錄與清單兩個路徑會改。
- **任何一步失敗都會自動回到升級前的版本**：還原資料庫備份、放回入口宣告、以舊目錄啟動，並移除新目錄。結束碼 12 或 13 表示已還原；14 表示還原本身失敗，現場保留，訊息會指出備份位置，需人工處理，處理前不能再次升級；處理步驟見 5.2 節。還原備份時先還原到另一個資料庫，整份成功才換掉原資料庫，所以備份讀不出來時原資料庫不會被刪除（D215）。
- 管理員在畫面上改過的端點權限檔（`endpoint_permissions.json`）升級時不動；它與新版預設內容不同時，升級過程會出現一則警告，請工程師比對。
- 升級前的資料庫備份在 `/var/lib/<系統名稱>/upgrade-backup/<舊版>-to-<新版>-<次數>/database.dump`（權限 0700，僅 root 可讀）。確認新版正常後，舊安裝目錄與備份可以移除；升級後資料庫容器已改用新目錄，移除舊目錄不影響服務（已實測）。
- 新版後端起不來或沒有通過健康檢查時，引擎在還原之前把新版後端最後 60 行輸出存到同一個備份目錄的 `backend-output.log`（權限 0600，僅 root 可讀），失敗訊息會寫出這個路徑。以 `sudo cat` 查看原因。這份輸出可能含有秘密值：引擎不讀取、不寫進事件紀錄也不顯示在畫面上，請不要貼到工單或對外傳送。新版後端沒有任何輸出時不會有這個檔案。

### 5.2 升級以結束碼 14 結束之後（D215）

結束碼 14 表示升級失敗，而且自動還原也沒有做完。引擎停在當下，不重試，也不啟動服務。這時的現場：

- 後端與代理沒有在執行，服務是停止的；資料庫容器通常還在執行。
- 舊安裝目錄沒有被改過；新安裝目錄留在原地。
- 升級前的資料庫備份在失敗訊息指出的目錄。
- 資料庫的內容要看失敗在哪裡。還原備份失敗時（備份讀不出來、資料卷空間不足），資料庫仍是失敗的升級留下的內容，引擎沒有刪除它；另外可能留有一個名為 `composer_upgrade_restore` 的資料庫，是沒有還原完的半成品。其他原因（例如舊版啟動不了）時，資料庫已經是備份的內容。
- 再次 `upgrade-plan` 會被拒絕（「上一次升級沒有完成也沒有還原，需先人工處理」）。

**不要因為資料表都在就啟動服務**：資料表齊全不代表資料完整。處理步驟：

1. 以 `sh install.sh status --system-id <系統名稱>` 看最後幾則事件，確認失敗在哪一步，並記下 `installId`（下面稱安裝代號）。
2. 還原資料庫。備份檔若已損壞，改用現場自己的定期備份。做法與引擎相同：先還原到另一個資料庫，整份成功才換掉原資料庫；中途失敗時原資料庫不受影響，可以換一份備份再做。

   ```sh
   P=$(sudo docker ps --format '{{.Names}}' | grep '<系統名稱>-.*postgres')
   sudo docker cp <完好的備份檔> "$P":/tmp/manual.dump
   sudo docker exec "$P" sh -c 'set -e
     psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS composer_upgrade_restore WITH (FORCE)" -c "CREATE DATABASE composer_upgrade_restore OWNER \"$POSTGRES_USER\""
     pg_restore -U "$POSTGRES_USER" -d composer_upgrade_restore --exit-on-error /tmp/manual.dump
     psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE \"$POSTGRES_DB\" WITH (FORCE)" -c "ALTER DATABASE composer_upgrade_restore RENAME TO \"$POSTGRES_DB\""
     rm -f /tmp/manual.dump'
   ```

3. 放回升級前的入口宣告（失敗的升級走到 `u-permissions` 之後才需要；檔案不存在時這一行不做任何事）：

   ```sh
   V=$(sudo docker volume ls --format '{{.Name}}' | grep '<系統名稱>-.*_permissions')
   sudo docker run --rm --network none -v "$V":/target --entrypoint sh "$(sudo docker inspect --format '{{.Image}}' "$P")" -c \
     'test ! -e /target/entry_points.json.before-upgrade || cp -p /target/entry_points.json.before-upgrade /target/entry_points.json'
   ```

4. 以已安裝版本的目錄啟動，每次一個服務：

   ```sh
   D=<已安裝版本的安裝目錄>          # 例如 /opt/<系統名稱>-<舊版本>
   for s in postgres guard backend proxy; do
     sudo docker compose -p <系統名稱>-<安裝代號> --project-directory $D/deployment --env-file $D/.env \
       -f $D/deployment/docker-compose.yml -f $D/compose.override.yml up -d --wait --no-build --pull never $s
   done
   ```

5. 登入系統，抽查資料是否完整（筆數、最近的紀錄）。**這一步只有人能做，引擎檢查不了。**
6. 告知引擎已處理完成：

   ```sh
   sh install.sh upgrade-resolve --system-id <系統名稱> --plan <安裝時的 plan.json>
   ```

   引擎會檢查：四個服務都以已安裝版本的映像執行、通過健康檢查、資料庫的結構版本是已安裝版本的、入口宣告是升級前的內容。任何一項不符就拒絕並說明是哪一項，不改動任何東西；修正後再執行一次。全部符合時，引擎移除失敗的升級留下的新安裝目錄與映像，之後可以再次 `upgrade-plan`。備份目錄保留。

## 6. 還原與失敗處理

- 安裝中任何一步失敗，引擎只還原失敗的步驟；能回到前一個完成點結束碼為 13，無法完全還原或有保留事項為 14。
- 還原會移除容器、網路、本次載入的映像與信任庫；**不會刪除可能有資料的卷、秘密檔、安裝目錄與 apt 套件**，並逐項警告。這些要由人確認資料或備份後手動處理。
- 手動還原：

  ```sh
  $ENGINE rollback --system-id <系統名稱> --plan plan.json --rollback-plan rollback.json
  # 檢查輸出後，帶回還原計畫的雜湊再執行一次
  $ENGINE rollback --system-id <系統名稱> --plan plan.json --rollback-plan rollback.json --plan-sha256 <還原計畫雜湊>
  ```

- 已完整還原且沒有保留項目的失敗安裝，可直接再次 `apply`（舊狀態會搬到 `<狀態目錄>/archive/`）。有保留項目時，要先人工處理保留的卷與檔案。
- 已有執行中安裝時再次 `apply` 會被拒絕（結束碼 10），不影響執行中的系統。
- 結束碼：0 成功、10 輸入或環境、11 驗包或授權、12 計畫或硬體漂移、13 失敗已還原、14 還原失敗或需人工處理、15 取消、16 鎖、17 授權簽發失敗。

### 現場自檢未通過

系統啟動時會自動檢查安裝包與環境（檔案是否與簽章的清單一致、各功能的契約與路由是否相符、資料庫與資料表是否齊全）。任何一項不符，系統不提供服務，`apply` 在「啟動」步驟失敗（結束碼 13），錯誤訊息會指出是哪個功能（Kit）與原因，例如：

```text
現場自檢未通過，系統不啟動：upload-validation-kit：入口「upload.read」宣告的 GET /api/upload/ghost 在系統中不存在
```

- 訊息指名功能時，把訊息原文回報給發行端，由開發人員修正後重新封裝；現場不可自行修改安裝目錄內的程式。
- 訊息寫「安裝包」或「檔案內容與簽章的清單不符」，表示安裝後的檔案被改動或損毀，請重新驗證並重新安裝。
- 訊息寫「資料庫」，先確認資料庫容器與磁碟空間；暫時性的問題恢復後，系統會在 30 秒內自行重新檢查並恢復服務。
- 正在服務中的系統若自檢轉為失敗，所有請求（`/healthz` 除外）回 503，`/healthz` 的內容列出同樣的原因；結果也寫在後端容器的 `/system/data/selfcheck.json`。
- 單元測試不在現場重跑：安裝包在產生前已通過每個功能與系統層的測試，結果記在簽章過的清單裡，安裝引擎驗包時會檢查；沒有這份證明的安裝包會被拒絕（結束碼 11）。

## 7. 已知限制

以下是已確認的限制，現場不得對客戶宣稱已具備：

- **沒有 TLS**；密碼與權杖以明文經區網傳送。需要加密時請在前端另加反向代理，不在本系統範圍。
- **沒有機器 API key 認證**；系統只能用登入帳號存取。
- **稽核紀錄只涵蓋編輯**：每一次資料編輯都記在資料庫的編輯稽核（含原因、修改前後的值）。系統層級的稽核事件表（`audit_events`）預設關閉，本系統沒有為一般 API 請求寫入；不要對客戶宣稱有完整的操作稽核。
- **檔案上傳頁的資料去向**：上傳頁把 CSV 匯入「通用表格」已定義欄位的表單（先預覽、確認才寫入）；欄位型別不符的列會被列為錯誤、不會匯入。資料查詢頁查的是同一份通用表格資料；沒有另一套舊版上傳資料。
- **升級只支援「只增不改」，而且要停止服務**（D213）：做法見 5.1 節。只換映像不是升級：入口宣告與資料庫結構都不會跟上，系統會整個停止服務並在 `/healthz` 指出原因。不要刪除卷來「升級」。不支援的情形：欄位改名、刪除、改型別；增減功能模組；跳過中間版本；更換資料庫版本；升級中更換內部網段。
- **升級成功後沒有一鍵退回**。舊安裝目錄與升級前的資料庫備份會保留，由工程師確認新版正常後移除；要退回只能以備份人工還原。
- **以安裝引擎的 `rollback` 移除整個系統時，不會移除升級建立的新安裝目錄與備份目錄**，需人工刪除。
- 升級指令不能中途取消；網頁精靈沒有升級畫面。
- **主機重新開機或 Docker 重新啟動後，系統會自己恢復服務，但由工程師停止的服務不會**（D212）：資料庫、guard、後端與代理都設定為由 Docker 重新啟動，不需要人工操作；啟動過程中的幾十秒內頁面可能回 502。代理比後端先啟動時會自行結束，由 Docker 再次啟動，直到後端就緒。以 Compose 的 `stop` 或 `down` 停止的服務，在重新開機後維持停止，要由工程師依序啟動資料庫、guard、後端、代理（`postgres`、`guard`、`backend`、`proxy`），每次一個服務。後端因設定錯誤而無法啟動時會被反覆重新啟動，請以 `docker logs` 查看原因。這項行為在以 Compose 直接啟動的系統上實測過；以安裝引擎安裝的系統尚未實測重新開機。

  ```sh
  # <安裝代號> 見 status 輸出的 installId；Compose 專案名稱是 <系統名稱>-<安裝代號>
  sudo docker compose -p <系統名稱>-<安裝代號> --project-directory <安裝目錄>/deployment --env-file <安裝目錄>/.env \n    -f <安裝目錄>/deployment/docker-compose.yml -f <安裝目錄>/compose.override.yml up -d --wait --no-build --pull never <服務>
  ```

  停止整個系統把最後一段換成 `down`（不加 `-v`，資料卷保留）。資料卷保留時，重新啟動後帳號、表單與紀錄都在。
- 還原後緊接著再次安裝，環境檢查可能回報「連接埠已占用」；等約一分鐘後重試。
- 還原時，本次載入的映像若與主機上其他容器使用的映像共用內容，引擎會保留它並列為需人工處理。
- **有 root 或 docker 群組權限的人可以讀到容器環境與秘密檔**。授權綁定只能提高複製門檻，不能保證無法複製。
- 硬體綁定在品牌機上的指紋穩定性、真實 USB 流程、guard 長時間失效、等滿 24 小時寬限，都**未在實機驗證**；封鎖時段關閉時不封鎖的行為只有單元測試。
- 網頁精靈沒有對真實引擎完整跑過安裝。
- 授權狀態頁的重新綁定申請檔與上傳，實機只以 API 呼叫驗證，沒有用瀏覽器操作過頁面按鈕。
- 前端上傳頁沿用基線程式，型別檢查有 10 個既有錯誤（建置不受影響，功能未因此判定有誤）。
- 依賴套件以版本固定、未加雜湊鎖定；基底映像以標籤指定，未固定 digest。

## 8. 版本與驗證紀錄

- 設計與決議：`docs/decision-log.md`（D124、D138、D143 至 D149）。
- 引擎契約：`docs/install-engine-contract.md`。
- 實機驗證：Ubuntu 22.04.5、Docker 29、Compose 2.40.3；包含乾淨安裝、授權失敗路徑、硬體寬限與封鎖、重複安裝、還原，以及前端登入、首次改密碼與已登入畫面（以瀏覽器確認）。
- 2026-11-18 再次實機驗證（同一環境，七個 Kit 的系統包，內部網路改用非預設的前三碼）：簽章、驗證、現場簽發授權、計畫、安裝 11 步（35 至 43 秒）、登入與首次改密碼、十個登入失敗設定生效、依來源位址分開計數、停止再啟動後資料仍在、更換內部網路前三碼、還原。這次沒有以瀏覽器操作。
