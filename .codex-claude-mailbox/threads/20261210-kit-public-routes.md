# 公開路徑由 Kit 契約宣告（D261）

- 協調者：composer-refactor-28；決議編號 D261
- 分支：feature/kit-public-routes（worktree `C:\Users\gslab\Desktop\composer-refactor-worktrees\kit-public-routes`），從 main 449df36
- 起因：D260 第 3 段要測「登入是公開路徑」，但公開清單寫死在 `services/package/deployment.mjs:16`，沒有宣告來源，預期值無法獨立。user 2026-12-10 選 A（契約加欄位）。

## user 核准（2026-12-10，原話「1 到 3 核准，開始實作」）

kits/ 只允許以下三處改動，只新增欄位，不改既有欄位與 Python：

1. `kits/entry-permission-kit/kit.contract.json` 加 `"publicRoutes": [{ "capability": "auth.login", "method": "POST", "path": "/api/auth/login" }]`
2. `kits/platform-core-kit/kit.contract.json` 加 `"publicRoutes": [{ "capability": "platform.health", "method": "GET", "path": "/healthz" }]`
3. `kits/mod-subscription-kit/kit.contract.json` 加 `"publicRoutes": [{ "capability": "subscriptions.webhook", "method": "POST", "path": "/api/mod/subscriptions/webhook" }]`

## kits/ 以外（隨同實作）

4. `schemas/kit-contract.schema.json`：選填 `publicRoutes`。
5. `deployment.mjs`：publicPaths 由所選 Kit 的 publicRoutes 彙整；D128 程式內固定的公開例外集合（與 `entry_permission/directory.py` 的 PUBLIC 一致）作為上限，宣告超出即拒絕組裝；輸出順序維持固定集合的順序。
6. testgen：從契約的 publicRoutes 推出預期，產生「公開路徑」HTTP 項目與案例（第 3 段執行）。
7. 消融：新增「公開路徑寫錯」變體。

## 未確認事項

今天 login 與 healthz 恆為公開；改後只在其 Kit 被選入時公開。實作時要比對所有 Kit 組合的入口目錄位元組，有任何組合改變就停下回報，不得自行決定。

## 實作結果（2026-12-10，Claude 子代理）

提交（feature/kit-public-routes，未 merge、未 push）：9530d7e 契約與 schema、1a0d73c deployment、4009a84 testgen、2bd01cf 消融預期（先提交）、其後一筆消融結果與文件。

- **位元組比對**：暫時腳本列舉所有通過組裝選取檢查的組合（必選 entry-permission-kit、依賴齊全；去掉 station-admin-kit、tenant-auth-kit 後 13 個 Kit），共 248 組；在改契約與 deployment 之前先存下 main 449df36 的 `entryDirectory` 輸出，改完再比。248 組逐位元組相同，0 組不同，0 組丟錯。合法組合全部含 platform-core-kit 與 entry-permission-kit，所以「未確認事項」說的 login、healthz 只在其 Kit 選入時公開，在現行規則下不會發生。package.test.mjs 與 kit-matrix 的組合都在這 248 組內。
- **deployment**：`PUBLIC_LIMIT` 與 directory.py 的 PUBLIC 一致；宣告超出（路徑或方法）丟出「<kit> 宣告的公開路徑不在固定的公開例外內：<方法> <路徑>」；deployment.test.mjs 加兩個拒絕案例（多宣告 GET /api/auth/me、login 改成 GET）。
- **testgen**：每條 publicRoute 一個靜態項目（`public:<capability>`，入口目錄 publicPaths 含該路徑）與一個 HTTP 項目（`public:<capability>:no-token`，不回 401/403）；每個有公開路由的 Kit 一個 HTTP 對照項目（`token-required:<kit>`，同 Kit 入口中一條非公開路由，GET 優先、無路徑參數優先，回 401）。原本沒有任何「不帶 token」案例，所以沒有重複。基準 437 → 443 項（靜態 121 → 123、HTTP 316 → 320）。副作用：每個真實計畫都有 HTTP 項目，第 3 段之前 run-static 一律結束碼 3（測試已改，exit 0 改用去掉 HTTP 項目的計畫測）。
- **消融**：`expect-d261.json` 新檔、先提交；變體 `d261-public-path-wrong` 把基準系統 publicPaths 的 login 改成 /api/auth/me，模式 A 只有 `entry-auth:public:auth.login` 失敗，與預期相符。原 29 個變體重跑，模式 A、B 判定與 80f462f 相同，只有項目數變。結果另列在 `results.json` 的 `addedAfterD261`，不計入 fc507fd 的指標。
- **驗證**：`npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0（vitest 1383 通過、1 略過；test:testgen 36 項，行 100%、分支 96.45%、函式 99.28%）；deployment、entry-points、package 三個測試檔另跑 22 項通過；entry-permission-kit 的 test_logic.py 33 項通過（其他 Kit Python 測試需 fastapi 環境，未跑）。

待協調者決定：
1. 宣告的 publicRoute 是否必須同時出現在該 Kit 的 `provides.api` 或 registry？目前沒有這條規則。現況：healthz、login 在契約 `provides.api`；webhook 只在 registry（`config/registry/mod-subscription-kit.json`），不在 mod-subscription-kit 契約的 `provides.api`。
2. 靜態案例只查宣告的路徑在不在 publicPaths，不查多出的路徑（沒有 publicPaths 的集合案例）。不加的原因：v11 加 mod-subscription-kit 會讓集合案例失敗，落在 fc507fd 的允許清單外，會改變既有判定。
3. project-spec.md 沒有公開例外的段落，沒有同步。
