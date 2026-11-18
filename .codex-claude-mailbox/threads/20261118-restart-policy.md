# 產出系統的重啟策略（D212）

狀態：ready_for_user（範本、測試、手冊與決議完成；VM 實測通過；未推送、未併入）
owner：claude（協調者工作階段「專案下一步方向與任務分派」）
分支：`feature/restart-policy`，工作目錄 `C:\Users\gslab\Desktop\composer-refactor-restart-wt`，從 `feature/thesis-form-analysis-reproduction` 的 12b72b2 分出（相關的範本與手冊內容不在 main）
決議編號：D212（取號時比對過本機所有分支，最大為 D211）。D213 預留給升級功能。

## 目的

2026-11-18 真實安裝時發現：部署範本只有 guard 有重啟策略。主機重新開機後資料庫、後端與代理都不會回來；代理比後端先啟動時解析不到後端而結束，之後沒有人再啟動它。user 於 2026-11-18 決定另開工作項，並同意下列做法與在測試 VM 上以 sudo 重新開機一次。

## Claude Notes

### 設計

- `postgres`、`backend`、`proxy` 加上 `restart: unless-stopped`，與既有的 `guard` 相同；一次性的 `init` 維持 `"no"`。
- 不改 nginx 設定。代理先起來而結束時由 Docker 再次啟動，直到後端有名稱。
- 安裝引擎的步驟順序與還原不變。
- 沒有採用：nginx 於請求時才解析後端名稱（多一段設定與一種 502 行為）；`on-failure`（重試有上限，Docker 重新啟動後是否帶起未確認）。

### 開發內容

- `services/package/templates/docker-compose.yml`：三個服務各加一行，檔首加兩行說明。
- `services/package/tests/package.test.mjs`：從範本讀出每個服務的重啟設定，要求四個長時間執行的服務都是 `unless-stopped`、`init` 是 `"no"`。
- `docs/installation-operations-manual.md` 第 7 節：原本的限制「不會自己恢復服務」改寫為現行行為與剩下的限制。
- `docs/decision-log.md`：D212。

### 測試方式與結果

本機：

- `services/package/tests` 十一個測試檔逐一執行，共 77 項通過。
- 變異檢查 4 處（手動，改範本後執行 `package.test.mjs`）：拿掉 postgres、backend、proxy 任一個的重啟設定，或把 `init` 改成會重啟，該測試都失敗；還原後通過。
- 安裝引擎測試 104 項，失敗 2 項（`test_apply_and_no_secret_copies`、`test_fingerprint_and_detect`）；在未修改的 12b72b2 上執行，失敗的是同樣兩項。

VM（192.168.200.63，Ubuntu 22.04，Docker 29，`slice4` 堆疊，七個 Kit）：把相同的三行加進 `~/slice4/pkg/deployment/docker-compose.yml`，以 Compose 重新建立四個容器。

| 檢查 | 結果 |
|---|---|
| 四個容器的重啟策略 | 都是 `unless-stopped` |
| 後端停止時單獨啟動代理 | 代理結束（`host not found in upstream "backend"`），Docker 反覆重新啟動它（18 秒內 8 次）；後端啟動後 10 秒內 `/healthz` 回 200，沒有人工啟動代理 |
| 對整個專案下 Compose 的 `restart` | 四個容器都回來，`/healthz` 200。這一次代理沒有結束，所以這一項分不出新舊 |
| 主機真實重新開機（`sudo systemctl reboot`） | 開機後第一次查看時四個容器都已啟動（代理回 502），下一次查看 `/healthz` 回 200；全程沒有下任何啟動指令。四個容器的重新啟動次數都是 0 |
| 重新開機前後 | 本機位址與區網位址的 `/healthz` 都是 200；授權有效、硬體相符；`form_tables`、`form_links`、`row_edits` 筆數 8、7、8，前後相同 |
| 後端一啟動就結束時，`up -d --wait --wait-timeout 180` 多久回報 | 最小的 Compose 專案（服務一啟動就丟出例外）：沒有重啟策略時 1 秒、結束碼 1（`exited (1)`）；`unless-stopped` 時同樣 1 秒、結束碼 1（`is unhealthy`）。使用者目錄的 Compose 5.6.0 與系統的 2.40.3 結果相同。原先擔心要等滿 180 秒，沒有發生 |

對照：改動之前的行為記在 `20261112-thesis-form-analysis-reproduction.md` 的「2026-11-18 安裝引擎建立的代理網路沒有網段」一節（開工時 VM 剛開機，只有 guard 在執行）。這次沒有在未修改的堆疊上再重開機一次。

### 如實列出

- **VM 上驗證的不是由這個提交組裝的系統包**，是在既有 `slice4` 的 Compose 檔加上相同的三行。原檔留在 VM 的 `~/slice4/docker-compose.before-restart-policy.yml`。之後依切片 README 更新 `slice4` 時，Compose 檔會被 account2 分支的版本覆蓋，重啟策略隨之消失，直到這個分支併入。
- **未驗證**：以安裝引擎安裝的系統（有覆寫檔與標籤）在重新開機後的行為；引擎的 `compose-up` 步驟遇到反覆重新啟動的後端時的訊息與還原；Docker 服務單獨重新啟動（只做了整台重開機）；關機超過 24 小時後 guard 的舊回報檔對授權判斷的影響；啟動較慢才結束的後端（只量了一啟動就結束的情形）。
- VM 開機後時鐘向前跳了約 3 小時 53 分（開機時 12:24，隨後變成 16:17），容器因此顯示「Up 4 hours」。這次授權判斷沒有受影響；時鐘跳動對 guard 回報時間的影響沒有另外查。
- `services/package/tests/mutations.mjs` 在這個分支的基底上就無法執行（第一個變異就因找不到 `tests/evaluator/build.mjs` 而中止），所以沒有把新的變異加進去，改以手動方式檢查。這個腳本沒有修。
- `node --test services/package/tests`（給資料夾）在開發機上會失敗，要逐檔執行。
- 新工作樹執行了 `npm.cmd ci`（依鎖定檔安裝，沒有新增依賴）。
- VM 上新增 `~/slice4/probe.sh`（唯讀的檢查腳本）。量測等待時間用的資料夾與容器已刪除。`s4-baseline-*` 沒有動。

## Codex Notes

（無；本功能未交給 Codex）
