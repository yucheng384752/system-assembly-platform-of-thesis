---
id: 20261203-preview-smoke-form-contract
title: 預覽冒煙測試對齊表單契約（欄位型別名稱），匯入一項標為已知缺口
status: ready_for_review
owner: claude
reviewer: coordinator
updated: 2026-12-03
---

# 預覽冒煙測試對齊表單契約

來源：協調者派工。分支 `fix/preview-smoke-form-contract`（自 `main` ecd3a7e），worktree `composer-refactor-worktrees/account2`。沒有配決議編號。只改 `services/preview/smoke.mjs`，不改產品程式、不改 kits、不放寬斷言。

## 目的

`kits/backend-rescan` 分支驗證時，預覽完整冒煙 22/24，2 項失敗。要確認是不是 smoke 腳本落後表單契約（D209 / D214），並讓腳本如實反映預覽能驗證什麼。

## 修正前：main ecd3a7e 實測

流程：全新資料卷、`preview_seed` 建租戶、`node services/preview/smoke.mjs`。結果 22/24，2 項失敗，與 kits 分支上相同，所以不是 kits 分支造成：

- 設定欄位 `PUT /api/forms/{code}/schema`：422「型別不支援」。腳本送 `type: 'text'`，`form_data/definition.py` 的 `TYPES` 是 `string / integer / decimal / date / datetime / boolean`。
- 匯入預覽與提交資料列：preview 422、commit 422、list 200（total 0）。

## 改動

1. 第 47 行：欄位型別 `'text'` 改 `'string'`。欄位鍵（`fieldKey`）由伺服器指派（`_assign_keys`），請求不用送。
2. 「匯入預覽與提交資料列」用既有 `knownGap` 機制標為 GAP，說明：預覽沒有身分機制（D127），已發布表單的紀錄讀寫無法在預覽驗證；未發布的草稿不能走舊匯入路由。檢查本身與斷言沒有改。

## 為什麼匯入那項不能只改格式

- 舊路由 `/forms/{code}/import/preview`、`/import/commit`、`GET /forms/{code}/records` 需要 active schema。`PUT /schema` 存的是 draft、不是 active，所以回 422。
- 表單一發布，這三個舊路由都回 409（`_refuse_published`）。
- 新契約下的路徑是：publish，再 `POST /forms/{code}/upload`（`dry_run=true` 即預覽），再 `GET /api/form-records/{id}`。這條路徑需要 `app.state.form_access`（`form_data/access.py` 的 `request_access`），由 entry-permission-kit 提供；預覽依 D127 排除身分驗證，沒有這個解析器。

試過發布再上傳（實驗 patch 不在分支內）：publish 200，但 upload 與 form-records 都回 403「沒有可判斷資料範圍的登入功能，不能讀寫表單紀錄」。而且表單一發布，其他兩項也跟著 403（import-pipeline「建立匯入工作並查詢」讀回 403、analytics「上傳歷史與趨勢」trend 403），總分掉到 21/24，比只改型別差。所以沒有採用。

## 測試方式與結果

每次都用我自己的 Compose 專案 `acct2-preview`（埠 28000），全新資料卷，`preview_seed` 建租戶，跑完 `down -v --rmi local` 清掉。

| 版本 | 結果 |
| --- | --- |
| main ecd3a7e | 22/24，2 項 FAIL |
| 只改型別 | 23/24，1 項 FAIL（匯入） |
| 發布再上傳的實驗 | 21/24，3 項 FAIL |
| 最終（改型別 + GAP 標記） | 23 通過、1 GAP、0 FAIL；結束碼 0 |

結束碼：`process.exitCode = failed.length ? 1 : 0`，`failed` 不含已知缺口，所以有 GAP、沒有未預期失敗時結束碼是 0。

## 沒有驗證的部分

- 已發布表單的上傳、預覽（dry_run）與紀錄讀回，在預覽中完全沒有被驗證；這類行為由 `services/dbtests`（真實 PostgreSQL，190 項）與已部署系統的 e2e 涵蓋，不是預覽冒煙。
- 預覽是否要提供 `form_access` 替身，是產品程式的決定，未做，列給 user。
- 舊匯入路由對「有 active schema 的表單」仍可用，但這支 smoke 現在沒有建立這種表單的步驟；`station-data-link-kit` 與 `import-pipeline-kit` 的項目涵蓋其他匯入路徑。
- 沒有跑 package e2e（Docker Desktop 讀不到硬體序號，發不出授權）。
