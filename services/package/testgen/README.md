# 整合測試產生器（testgen）

依所選 Kit 與使用者流程文件，產生整合測試計畫（`composer-test-plan` v1，schema 在 `schemas/composer-test-plan.schema.json`），再用靜態執行器對組裝出的系統樹執行。設計與核定紀錄見 `.codex-claude-mailbox/threads/20261210-generated-integration-tests.md`。

## 用法

```
node services/package/testgen/index.mjs generate --flow <workflow.aov.json> --recipe <system.recipe.json> --out <plan.json>
node services/package/testgen/index.mjs run-static --plan <plan.json> --system <assembleSystem 輸出的目錄>
```

`generate` 讀流程文件（版本 5 至 9）、Recipe、`kits/*/kit.contract.json`、`config/registry/`、`config/actions.json`、`config/kits/pages.json`，不呼叫組裝程式。同樣的輸入產生逐位元相同的計畫。

`run-static` 對系統樹跑計畫中 `layer` 為 `static` 的案例，列出失敗的案例與「沒有案例的可測項目」，結束碼 0 表示全部案例通過且可測項目覆蓋率 >= 95%，1 表示未通過，2 表示用法或輸入錯誤。

## 涵蓋什麼（第 1 段）

| 類別 | 項目 | 案例 |
|---|---|---|
| kit-set | Recipe 選入的每個 Kit、動作推導出的 Kit、整組集合 | 系統清單含該 Kit；集合與預期相同 |
| pages | 所選 Kit 的每個分頁、整組集合、Recipe 的 `frontendNavigation` 順序 | `frontend/src/App.tsx` 的分頁 |
| entry-auth | 所選 Kit 契約的每個入口 | `permissions/entry_points.json` 的入口、角色、路由與契約相同 |
| action-chain | 流程用到的動作需要的每個 capability | 動作 → capability → 實作 Kit → 入口路由 |

驗證的是組裝出的入口權限設定，不是 Composer 的授權：Composer 沒有身分機制。表單、關聯與 HTTP 案例在後續各段。

## 兩個 95% 門檻

1. 可測項目覆蓋率：計畫檔存可測項目清單；分母、分子、比例、沒有案例的項目、是否通過都由 `recompute`（`plan.mjs`）重算。先天測不到的列在 `uncovered`，每項有 `reasonCode` 與理由，不計入分母。
2. 產生器程式碼覆蓋率（行與分支）：`npm.cmd run test:testgen`，用 Node 內建覆蓋率與門檻參數。需要 Node 22.8 以上；`engines` 的 20.x 不支援這個參數。

## 已知邊界

- 沒有 `frontendNavigation` 時，分頁順序是組裝程式的預設順序，不從宣告資料推導，所以只驗證分頁集合；有 `frontendNavigation` 時驗證它列出的分頁排在最前面、順序相同。
- 流程文件第 9 版的產線、各產線子流程、通過條件與動作參數一律列入 `uncovered`。
