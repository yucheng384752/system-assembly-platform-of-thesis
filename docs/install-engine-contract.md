---
title: 客機安裝引擎與精靈的介面契約
date: 2026-10-20
status: D126 為正式決議；2026-10-25 依 D129 至 D133、D136、D137 修訂，修訂部分待 user 審閱；實作中，未實機驗證
---

# 客機安裝引擎與精靈的介面契約

對應 `TODO.md` 第 8 項。目的：讓命令列與精靈共用同一個引擎，兩者行為一致，且契約可獨立測試。

## 1. 已確認的前提

- 客機為 Ubuntu 22.04 LTS，預設為品牌實體機，不一定有 TPM；安裝時可連網；現場由 MIS 與工程師操作（2026-10-20）。
- 以壓縮安裝包交付，放在工程師的 USB；引擎本體為 Python，入口與前置檢查為 POSIX sh（2026-10-20，D131）。
- 部署為 Docker Compose：後端、PostgreSQL 16、反向代理、guard 以容器執行；Docker 使用 Ubuntu 套件庫的 `docker.io` 與 `docker-compose-v2`，客機不加第三方 apt 來源（D126、D133）。
- 工程師啟動前必須手動以客機的 `sha256sum` 核對 `install.sh` 與根公鑰，與操作手冊比對，一致才執行（D131）。這兩個值是檔案位元組的 sha256（`sha256sum install.sh root-public.pem` 的輸出），不是公鑰的 SPKI 指紋；精靈另要求輸入 SPKI DER sha256 的前 8 碼確認（D140）。引擎不代做這一步。
- 啟動方式：在終端機執行一次啟動指令（例如 `bash install.sh --wizard`），之後的操作都在網頁。
- 精靈不能做命令列做不到的事；精靈是引擎之上的一層，以子程序呼叫引擎，不 import 引擎。
- 精靈的網頁伺服器以一般使用者執行，只開在 127.0.0.1；需要權限時才索取 sudo 密碼。
- 安裝開始後，關閉瀏覽器或斷線不中斷安裝；重新開啟精靈可接回進度。
- 使用者可以還原安裝進度（見第 5 節）。

## 2. 子命令

| 子命令 | 權限 | 作用 | 輸出 |
|---|---|---|---|
| `detect` | 一般使用者 | 環境偵測、連網檢查，並計算硬體指紋與各來源的有效性（D129），唯讀 | 事件流，結果檔 `detect.json` |
| `verify` | 一般使用者 | 驗證安裝包：根公鑰指紋、`tar.gz` 簽章與 sha256、manifest 各檔 sha256；已有授權時一併驗授權鏈與 manifest 雜湊（D130、D132），唯讀 | 事件流 |
| `issue-license` | 一般使用者 | 以 USB 的加密子金鑰與憑證，在記憶體中簽出綁定該機器指紋與已驗證 manifest 雜湊的授權（D130）；用完即清 | 事件流，授權檔 |
| `plan` | 一般使用者 | 產生 `plan.json` 並算出 `planSha256` | `plan.json` |
| `apply` | 特權步驟用 sudo | 依計畫執行 | 事件流，更新 `state.json` |
| `status` | 一般使用者 | 讀取目前狀態與事件 | JSON |
| `cancel` | 一般使用者 | 要求在目前步驟結束後停止（不在步驟中途強制中斷） | JSON |
| `rollback` | 特權步驟用 sudo | 還原到指定完成點或全部 | 事件流 |
| `upgrade-plan` | 一般使用者 | 驗證新安裝包與新授權，對照安裝狀態產生升級計畫並算出 `planSha256`；不能做的升級在此拒絕（D213），唯讀 | `upgrade-plan.json` |
| `upgrade` | 特權步驟用 sudo | 依確認過的升級計畫執行；失敗時自動回到升級前的版本 | 事件流，更新 `state.json` |

共通規則：
- 所有命令加 `--json` 時，標準輸出每行一個 JSON（JSON Lines）；不加時輸出人類可讀文字，內容相同。
- 同一時間只允許一個會改變系統的命令（`apply`、`rollback`），以鎖檔保證；第二個直接拒絕並指出誰持有。
- 秘密值（資料庫密碼、初始管理員密碼、sudo 密碼、子金鑰密碼）不放在參數、事件、log 或 `plan.json`。計畫只記 `secretRef` 名稱；實際值由輸入通道提供（第 4 節）。
- 流程順序為 `detect`、`verify`（安裝包）、`issue-license`、`verify`（含授權）、`plan`、確認、`apply`。授權在現場簽發，所以不能先有授權再驗證。

## 3. 計畫檔 `plan.json`

```json
{
  "format": "composer-install-plan",
  "version": 1,
  "package": { "manifestSha256": "…", "systemVersion": "2.0.0" },
  "target": { "os": "ubuntu-22.04", "installDir": "/opt/<system-id>-2.0.0" },
  "steps": [
    {
      "id": "docker-ensure",
      "title": "安裝缺少的 Docker 元件",
      "privileged": true,
      "reversible": "partial",
      "params": { "packages": [
        { "name": "docker.io", "version": "（實際解析出的版本）" },
        { "name": "docker-compose-v2", "version": "（實際解析出的版本）" }
      ] },
      "undo": "只在本次安裝了 Docker 且主機上沒有其他容器、映像、卷時才移除；否則保留並列出"
    }
  ],
  "migration": { "planSha256": "（docs/migration-example.md 的計畫書）" },
  "planSha256": "（以上內容去除本欄位後的正規化 JSON 的 SHA-256）"
}
```

`steps` 的標準順序（`id`）：`docker-ensure`、`trust-store`（首次安裝寫入根公鑰到 `/etc/<system-id>/trust/`）、`images-load`、`network-volumes`、`env-secrets`、`db-init`、`migration`、`license-install`、`guard-up`、`compose-up`、`health-check`。各步驟的內容見 `TODO.md` 第 8 項的引擎步驟。

- `reversible`：`yes`（可完整還原）、`partial`（部分還原，說明限制）、`no`（不可逆，必須在計畫畫面明確標示，並要求額外確認）。
- 確認動作綁定 `planSha256`。`apply --plan plan.json --plan-sha256 <值>` 在檔案內容與雜湊不符時拒絕執行。

## 4. 輸入通道

計畫之外的輸入（連線帳密、初始管理員帳號、連接埠、子金鑰密碼、授權到期日等）以 JSON 經標準輸入傳入，或由權限 0600 的暫存檔提供，用完立即刪除。不得出現在指令列。sudo 密碼不經過精靈與瀏覽器：精靈啟動前由工程師在終端機執行 `sudo -v`，精靈只以 `sudo -n true` 檢查是否已取得，未取得就提示重試（D141）。命令列模式直接使用 sudo 的密碼提示。

子金鑰檔與憑證檔從工程師插在客機的 USB 讀入，路徑不是秘密，以 `--subkey`、`--certificate` 傳入命令列（D140）；密碼由工程師在精靈輸入，只經標準輸入傳給 `issue-license`，不寫磁碟、事件或日誌。資料庫與後端的秘密值由引擎寫成安裝目錄 `secrets/` 下的獨立檔案（目錄 0700、檔案 0400，不進命令列、事件、log、`plan.json`），以 Compose file secrets 掛入容器 `/run/secrets`，後端由範本 `main.py` 的 `<NAME>_FILE` 載入器讀入程序環境，所以 `docker inspect` 只看得到路徑（D138、D142，WP3e 第一段已實作並在 Ubuntu 22.04 的 Docker 驗證）。`.env` 只放非秘密設定與授權目錄、根公鑰、manifest 的宿主路徑。root 與 docker 群組仍可讀宿主上的檔案。

## 5. 事件、狀態與還原

事件（`events.jsonl`，一行一筆）：

```json
{ "seq": 12, "ts": "（執行時間）", "step": "images-load", "status": "progress",
  "message": "正在載入映像", "undoable": true }
```

`status`：`started`、`progress`、`ok`、`warn`、`failed`、`cancelled`、`rolled-back`。事件寫入前先遮蔽秘密值。

狀態（`state.json`）記錄每一步的狀態、開始與結束、`undo` 所需的資訊（例如本次建立了哪些容器、網路、具名卷與映像、備份檔位置）。精靈重新連線時讀取 `state.json` 與 `events.jsonl` 即可還原畫面。狀態目錄預設為 `/var/lib/<system-id>/install/`，不含秘密值，使用者可讀。

本次安裝建立的容器、網路、具名卷帶標籤 `com.composer.install-id=<id>`（由引擎產生的 Compose 覆寫檔加入，並使用以 install-id 命名的 Compose 專案），還原與升級只處理帶此標籤的物件。映像不加標籤（label 是不可變映像設定的一部分，加了會改變映像身分，與簽章 manifest 記錄的 image ID 不符）；映像所有權改由 `state.json` 記錄：載入前是否已存在、載入後的 image ID。還原只刪除本次新增、且沒有其他容器使用的映像。

還原語意：
1. 還原到某個完成點，或全部還原。還原前先產生「還原計畫」，確認動作同樣綁定其雜湊。
2. 若 `apply` 正在執行，先 `cancel`（跑完目前步驟才停），再還原。
3. 每個步驟的還原行為：

| 步驟 | 還原 |
|---|---|
| `docker-ensure`（apt 安裝 Docker 元件） | 只在本次安裝了 Docker 且主機上沒有其他容器、映像、卷時移除；否則保留並列出 |
| `trust-store` | 移除本次寫入的根公鑰；原本已存在的不動 |
| `images-load` | 只移除 `state.json` 記錄為本次新增（載入前不存在）、且沒有其他容器使用的映像 |
| `network-volumes`、`compose-up`、`guard-up` | 移除帶本次標籤的容器與網路；具名卷中，資料庫卷若已有依新版寫入的資料，不刪除，列為需人工處理並提示改用備份 |
| `env-secrets`、安裝目錄、設定檔 | 移除，且只移除本次新增的 |
| `db-init` | 只在由安裝程式建立且仍為空時刪除；否則保留並列出 |
| `migration` | 用安裝前備份還原；若已有依新版寫入的資料，拒絕腳本式還原並提示改用備份（見 `docs/migration-example.md` 第 6 節） |
| `license-install` | 移除本次寫入的授權檔；升級時改回備份的舊授權（D132） |

4. 不可逆的部分不假裝還原；還原報告逐項列出已還原、保留與需人工處理的項目。
5. 還原本身失敗時，保留現場並回報需人工處理的項目，不再自動重試。

### 5.1 升級（D213，第一階段）

升級沿用同一個安裝代號，所以 Compose 專案、標籤、網路與資料卷不變；新版放在新的安裝目錄，舊目錄不被改動。計畫格式 `composer-upgrade-plan`，記錄起訖版本與清單雜湊、起訖的資料庫結構版本、新目錄、備份目錄、映像與授權。`upgrade` 會重新驗證安裝包與授權、以當下的安裝狀態重算計畫，與確認過的計畫不完全相同就拒絕。

產生計畫時拒絕：安裝狀態不是完成；上一次升級沒有完成也沒有還原；新包沒有 `upgradeFrom`；`upgradeFrom.manifestSha256` 不是已安裝的清單；已安裝目錄的清單與紀錄不符；新目錄已存在；服務、網路、資料卷的名稱或網路設定不同；資料庫映像不同；沒有新授權。

| 步驟 | 動作 | 這一步失敗時（都會做完整還原） |
|---|---|---|
| `u-images-load` | 載入尚未存在的映像並核對 ID | 移除本次載入的映像 |
| `u-stage` | 複製新包到新目錄；覆寫檔沿用舊檔、只換映像 ID；秘密檔連同擁有者與權限複製；環境檔只改授權目錄與清單路徑。引擎不讀取秘密值 | 移除新目錄 |
| `u-precheck` | 以新映像讀出資料庫的結構版本，須等於 `upgradeFrom.schemaVersions`，映像內的最新版本須等於清單；可用空間須足以備份，資料庫資料卷的可用空間須足以在原資料庫旁再還原一份（D215） | 同上。到此為止服務沒有中斷 |
| `u-stop` | 停止並移除後端與代理；資料庫與 guard 不停 | 以舊目錄啟動 |
| `u-backup` | `pg_dump` 自訂格式到備份目錄（0700），每次升級各一個目錄 | 同上 |
| `u-permissions` | 把新映像的 `entry_points.json` 放進權限資料卷，原檔留在卷內；`endpoint_permissions.json` 不動，與新版預設不同時發出警告 | 放回原檔 |
| `u-migrate` | 以新映像執行 `python -m app.system_init upgrade`：逐版執行結構版本、重新發布內附表單 | 把備份還原到另一個資料庫，整份成功後才刪除原資料庫並改名取代（D215） |
| `u-license` | 重新驗證授權（須與計畫相同），寫入新目錄；舊授權留在舊目錄 | 同上 |
| `u-start` | 依序啟動資料庫（強制以新目錄重建容器）、guard、後端、代理 | 停掉新容器後做完整還原 |
| `u-health` | 與安裝相同的健康檢查 | 同上 |

`u-start` 與 `u-health` 失敗時，還原之前先以 `docker compose logs --tail 60 backend` 取新版後端的輸出，經特權檔案操作寫到備份目錄的 `backend-output.log`（0600），並在失敗事件的訊息附上路徑；輸出內容不進 `events.jsonl`、`state.json` 或標準輸出（容器輸出可能含秘密值）。取不到、沒有輸出或寫入失敗時略過，不影響還原。

完整還原的順序：停新容器、還原資料庫、放回入口宣告、以舊目錄依序啟動並做健康檢查、移除新目錄與本次載入的映像。還原成功時狀態為 `restored`，結束碼 13（原因是授權或計畫不符時 12）；還原失敗時狀態為 `restore-failed`，結束碼 14，不再自動重試，之後的升級計畫一律拒絕直到人工處理。

還原資料庫的做法（D215）：備份先還原到名為 `composer_upgrade_restore` 的另一個資料庫，`pg_restore --exit-on-error` 整份成功後，才刪除原資料庫並把它改名為原資料庫。備份讀不出來或空間不足時，原資料庫不被刪除，以結束碼 14 保留現場；沒有還原完的 `composer_upgrade_restore` 留在原地，下一次還原開始時先刪除。不以 `pg_restore --list` 判斷備份是否可用：實測被截斷的備份仍列得出全部項目。

`upgrade-resolve`（D215）：結束碼 14 之後由工程師人工修復，再以這個指令告知引擎。輸入 `--plan`（安裝時確認的計畫檔）。只有 `upgrade.status` 為 `restore-failed` 時可用。引擎檢查四件事，任何一件不符就拒絕（結束碼 10）且不改動任何東西：資料庫、guard、後端、代理都以已安裝版本的映像執行；通過與安裝相同的健康檢查；資料庫的結構版本等於已安裝版本映像內的最新版本；失敗的升級若已更新入口宣告，`entry_points.json` 須與卷內留下的升級前版本相同。全部符合時移除這次升級建立的新目錄與載入的映像（與自動還原最後做的相同），狀態改為 `restored-by-hand` 並記下 `resolvedAt`，之後可以再產生升級計畫。**資料是否完整，引擎無法檢查，由工程師確認。**成功時 `state.json` 的 `current` 記下新版本、新目錄與映像，`upgrades` 加一筆，下一次升級以它為起點。

`state.json` 新增欄位：`current`、`upgrades`、`upgrade`（最近一次的步驟與狀態；狀態為 `running`、`ok`、`restored`、`restore-failed`、`restored-by-hand` 之一）、`upgradeAttempts`。既有的 `rollback` 不認得升級建立的目錄，不會移除它們。

## 6. 退出碼

| 碼 | 意義 |
|---|---|
| 0 | 成功 |
| 10 | 環境檢查未通過（版本、權限、磁碟、連網、universe 未啟用） |
| 11 | 驗證失敗（簽章、sha256、授權鏈、manifest 雜湊） |
| 12 | 計畫雜湊不符 |
| 13 | 步驟失敗，已還原到上一個完成點 |
| 14 | 步驟失敗，且還原也失敗，需人工處理 |
| 15 | 已被使用者取消 |
| 16 | 另一個命令正在執行（鎖檔） |
| 17 | 授權簽發失敗（子金鑰密碼錯誤、憑證過期或客戶識別碼不符、可用指紋來源少於 3 項） |

## 7. 精靈

- 啟動時在終端機印出網址與一次性權杖；網址含權杖，請求檢查 `Host` 標頭與權杖，防止其他網站透過 DNS rebinding 操作本機精靈。
- 每個畫面操作對應一個子命令，不另有專屬邏輯。畫面順序：環境偵測（含指紋來源有效性）→ 驗證安裝包（提示已完成手冊核對，並輸入公鑰指紋前 8 碼）→ 輸入子金鑰與憑證的 USB 檔案路徑並輸入密碼、簽發授權（不經瀏覽器上傳，D141） → 輸入設定 → 檢視計畫（標示不可逆項目）→ 確認 → 安裝進度 → 驗證報告；任何時候可看到還原入口。
- 文字以純文字呈現，不用 `innerHTML`（安全基準線）。
- 實作於 `services/installer/engine/wizard.py` 與 `wizard_static/`（Python 標準庫）：以子程序呼叫 CLI、秘密值只走標準輸入、`apply` 與 `rollback` 的確認雜湊必須等於精靈剛顯示者、同時只允許一個 `apply`、`apply` 以獨立 session 啟動。啟動：`install.sh wizard --system-id <id>`。

## 8. 待決與未驗證

- 引擎是否以 `systemd-run` 或自行 daemonize 的方式脫離終端機；兩者都要在 22.04 實測 SSH 斷線後仍會繼續。D126 說不用 systemd 執行服務，但引擎本身的脫離方式是另一件事。
- `state.json` 與 `events.jsonl` 的存放位置與權限，要在實機驗證非 root 使用者可讀、秘密值不外洩。
- 「原本就存在」的記錄邊界：Docker 元件、映像與具名卷，如何可靠地區分本次建立與原有。
- 映像 ID（D144）：manifest `images[].id` 是目標 Docker 載入後回報的 ID。傳統映像儲存為設定檔 sha256；containerd 儲存（Docker 29 新安裝的預設）為封存檔 `index.json` 唯一項目的 digest，引擎要求 `blobs/sha256/<digest>` 的內容雜湊等於該 digest，否則拒絕。封存檔由 `services/package/bundle-images.mjs` 產生。實測 7 Kit 系統包：後端映像 114 MB、PostgreSQL 159 MB、nginx 76 MB，tar.gz 約 338 MB。
- 映像來源：已決定打進安裝包（`docker save`，digest 記錄於 system-manifest 並隨簽章驗證），不線上拉取（user 於 2026-10-25 同意，D139）。實測預覽用後端映像壓縮後約 157 MB、PostgreSQL 16.6 約 152 MB，兩者共用基底層一起存約 281 MB；反向代理與 guard 未量。若某映像 digest 未變，升級時略過載入的優化留待之後。
- Docker 最低可用版本、universe 未啟用時的處理（目前為停止並說明，不自動改 apt 來源）。
- 不把工程師帳號加入 `docker` 群組（等同 root 權限），特權步驟用 sudo；客戶日常操作指令以 sudo 執行，需寫入操作手冊與威脅模型（user 於 2026-10-25 核准，D138）。
- 資料庫與後端連線的秘密值已改為 0400 檔案（D138、D142）；實作不需修改 `kits/` 的設定載入，由範本入口在匯入設定前讀入。`kits/` 實際只改 `platform-core-kit` 的 `license.py`（與其測試）。
- 本契約的事件與計畫格式需有 JSON Schema（比照 `schemas/` 的做法），並以假引擎測試精靈。
- 依賴檢查：精靈只可使用 Python 標準庫，若要新增套件須先經 user 核准。
- 實機驗證：在全新客機以 sudo 實際執行 `apt install docker.io docker-compose-v2`、品牌機的指紋來源穩定性、USB 掛載。

## 9. 安裝後的執行期元件（D136、D137、D143）

這些元件不屬於安裝引擎，但安裝引擎負責部署，`plan.json` 有對應步驟（`license-install`、`guard-up`）。第一段（授權閘門與狀態頁）與第二段（guard 與硬體綁定）都已實作，並在 Ubuntu 22.04 以真實 Docker 與真實硬體驗證。

- **guard 容器（D136、D143）：**沿用後端映像，命令 `python -m app.guard`；root、`cap_drop ALL`、`no-new-privileges`、唯讀根檔案系統、`network_mode: none`、不發布連接埠，唯讀掛載宿主 `/sys` 到 `/host/sys`。每 5 分鐘重算指紋（規則與引擎 `detect.py` 完全一致，由對照測試保證），先寫暫存檔再改名，寫到只有 guard 可寫的 `guard` 卷。結果檔只含時間與 `[{source, sha256}]`，不含原值，也不讀授權。後端以唯讀方式掛載該卷，所以被入侵的後端改不了 guard 的結果，root 容器也不解析後端可寫的授權檔。
- **比對與處分（後端，D143 修訂 D136 的「guard 與授權比對」）：**後端取不同雜湊值的集合交集，至少 2 項符合才算相符。不符時：立即警告（回應標頭 `X-License-Warning`、狀態 API、狀態頁）；寬限 24 小時；寬限結束後只在封鎖生效時段（預設平日 09:00 至 15:00，時區預設 Asia/Taipei，經 `LICENSE_BLOCK_WINDOW`、`LICENSE_TIMEZONE`，安裝輸入可填）開啟時才開始停止服務，若寬限結束時不在時段內，順延到下一個時段開始。一旦開始停止服務，直到硬體再次相符或上傳符合的新授權才解除，guard 暫停也不會解除。guard 超過 24 小時沒回報（或回報檔過期、格式不符、時間在未來）視同不符；尚未回報的前 24 小時為「等待中」，不警告。不符起算時間與停止服務時間存在後端資料卷的 `license-state.json`，重啟不重置；後端被入侵時可被重置，這和 D44「只擋搬移與複製」的取捨一致。
- **授權狀態頁與重新綁定：**被擋或警告時仍可開啟 `/license`（`/healthz` 也保持可用，其餘回 503）。頁面顯示授權狀態、符合來源數、寬限與預計停止時間，提供 `/api/license/rebind-request` 下載申請檔（系統代號、客戶、manifest 雜湊、guard 回報的 `[{source, sha256}]`，格式可直接作為發行端 `issue-license` 的 `--fingerprints` 輸入），並可上傳新授權。上傳不需登入，但只會安裝通過簽章鏈、manifest 雜湊與**目前硬體**核對的授權，且需要 guard 24 小時內的回報。
- **緊急臨時授權：**72 小時，只在上班時間受理，不接受夜間申請。這是發行端的作業規則（以短到期日簽發），程式不強制，需寫入操作手冊。
- **健康檢查：**安裝的最後一步要求執行中的後端回報授權有效且硬體為「相符」，確認從宿主簽發到容器內判斷整條路徑可用。
- **仍須誠實說明：**只能防止搬移與複製，不保證所有情況；實體品牌機的指紋穩定性（BIOS 更新、換網卡）、guard 長時間失效的實際行為、封鎖時段與時區在現場的設定、真實引擎對 Docker 的完整 apply 尚待實機驗證。

## 10. 修訂紀錄

- 2026-10-22（D126）：改為 Docker Compose 部署；契約升為正式決議；實作分為 WP3b（引擎與命令列）與 WP3c（網頁精靈），見 `.codex-claude-mailbox/threads/20261021-p2-executable-assembly.md`。
- 2026-10-28（D143）：WP3e 第二段：guard 容器、硬體比對在後端、警告與 24 小時寬限、封鎖時段、重新綁定申請檔、`guard-up` 步驟（共 11 步）；第 9 節重寫。
- 2026-10-28（D141）：WP3c 精靈實作；sudo 改為先 `sudo -v` 再由精靈檢查，不接收密碼；子金鑰以路徑輸入。
- 2026-10-28（D140）：更正手冊核對值為檔案位元組 sha256、精靈確認碼為 SPKI 前 8 碼；子金鑰與憑證檔路徑可用命令列傳入，密碼與到期日不可。
- 2026-10-25（D129 至 D133、D136、D137）：原第 9 節的修正整併入各節。新增 `issue-license` 與授權簽發流程、信任起點的手動核對、`trust-store` 與 `license-install` 步驟、退出碼 17、第 9 節的 guard 與狀態頁；apt 套件與 systemd 的還原列改為 Docker 物件。D133 撤銷 PostgreSQL 14 鎖定，改用容器內 PostgreSQL 16。
