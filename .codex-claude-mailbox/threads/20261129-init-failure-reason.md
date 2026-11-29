---
id: 20261129-init-failure-reason
title: 初始化因表單無法套用而失敗時，安裝引擎顯示原因（D232）
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-11-29
---

# 初始化因表單無法套用而失敗時，安裝引擎顯示原因（D232）

user 2026-11-29 同意照建議做，編號 D232（協調者分配）。分支 `feat/init-failure-reason`（自 `main` 23f67ed），worktree `composer-refactor-worktrees/init-reason`。D229 的後續項目 5。

## 目的

D229 之後，設定交付包的表單與現場衝突時初始化會失敗並列出表單與原因，但安裝引擎為了保護憑證丟棄子程序的輸出，現場只看到「外部命令失敗：docker」。首次安裝還能由工程師手動重跑；升級失敗會還原並移除新版，原因無從取得。

## 做法

- 初始化步驟只在「表單無法套用」（`Rejected`、`Busy`）時，多寫一行固定格式：`SYSTEM_INIT_REASON {"version": 1, "kind": "forms", "reason": "..."}`，然後照舊失敗。
- 安裝引擎在初始化失敗時只讀這一行，格式完全符合才把原因放進失敗訊息；其餘輸出照舊丟棄。
- 安裝（`migration`）與升級（`u-migrate`）都用同一個函式。

沒有新增依賴；沒有改契約或 schema；沒有改基線 Kit 原有的檔案（`system_init.py` 是本專案的樣板）。

## 檔案

- `services/package/templates/system_init.py`：`report_reason`，以及表單發布那一段的 `try`。
- `services/installer/engine/common.py`：`init_reason`、`run_init`。`install.py`、`upgrade.py` 各改一行呼叫。
- `services/installer/tests/test_engine.py`（5 項）、`test_upgrade.py`（2 項）、`init_reason_mutations.py`（12 項變異）。
- `services/dbtests/test_delivered_forms.py`（2 項）。
- `docs/decision-log.md` D232、`docs/installation-operations-manual.md` 第 6、7 節。

## 驗證（2026-11-29）

| 項目 | 結果 |
|---|---|
| 安裝引擎測試（測試機的 python:3.12.8 容器） | 166 項通過、19 項略過（略過的與 main 相同，都是原有的）。main 在同樣環境是 159 項 |
| 變異（`init_reason_mutations.py`） | 12 項都被測試擋下：任何 kind 都顯示、接受多餘的鍵、允許多行、標記可在行中、不限長度、取第一行、整段輸出當原因、成功時也顯示、安裝不讀、升級不讀、樣板改了標記、樣板寫成多行 |
| 資料庫測試全套（測試機，PostgreSQL 16.6，base 組合組裝的後端） | 180 通過、10 略過、0 失敗。新增 2 項：真正的 `system_init.initialize()` 遇到「現場改過、交付又變了」時只印一行，內容就是例外的訊息，且沒有寫入；不是表單的錯誤（訊息帶連線字串）不印這一行 |
| 資料庫測試的變異 | 把樣板裡呼叫 `report_reason` 的那一行拿掉，新增的第一項失敗 |
| 系統包測試（讀樣板的兩個檔） | `package.test.mjs`、`deployment.test.mjs` 19 項通過 |

測試機用完已清除：暫存資料夾、資料庫容器與網路都移除，只剩停止狀態的 s4-baseline。

## 沒有驗證的事

- 沒有在實機以安裝引擎製造一次表單衝突（安裝或升級）來看事件紀錄。`services/package/e2e/upgrade` 的實機流程需要重新佈置測試機（`~/upg`、免密碼 sudo、測試金鑰），這次沒有做。
- 資料庫測試這次用 base 組合，略過 10 項（需要其他 Kit 的測試）；D229 當時的 188 項是用較多 Kit 的組合。
- `npm.cmd test` 與 typecheck 沒有重跑：這次沒有改 TypeScript，也沒有改它們涵蓋的檔案。
- 精靈（wizard）畫面如何顯示這段訊息沒有看；它顯示的是同一份事件。

## 需要注意

- `reason` 會帶出改過表單的帳號名稱（`delivered.py` 的衝突訊息含 `created_by`）。這是現場自己的資料，但事件紀錄回報給發行端時會一併帶出。
