# D255 交付含明細的表單：審查紀錄與未驗證項（feature/delivered-item-forms）

## 審查（composer-refactor-28，2026-12-10）發現與處理

- P1-1 表單關聯指向明細欄位時，Composer 與交付器都不擋，安裝端才拒絕，而那時表單已發布。已修：`relationErrors`、`inferCandidates`、手動新增關聯的欄位選單、欄位改明細前檢查、`deliveredLinks` 都擋，各有測試（測試在拿掉修正後會失敗，已逐項確認）。
- P2-1 `delivered-forms.test.mjs` 與 `merge-delivery.test.mjs` 不在 `npm test` 鏈內。已接入 `package.json` 的 test script。
- P2-2 匯入第 7、8 版流程檔誤報「舊版流程已轉換為畫布」（D248 留下，我掃版本字面值時漏了）。已改成「版本 5 以上不是舊版」，測試涵蓋 5、6、7、8。
- P2-3 文件：decision-log 的 D255 列確認在分支上；設計文件狀態、4.4、第 8 節第 3 項、第 11 節改成與核定及實作一致；消融 README 更正說法：升版後每個變體的 workflowSha256、recipeSha256、packageSha256、deliveryFile 都有變，只有表單定義檔與關聯檔逐位元不變。

## P3，未處理，記在此

- `schemas/aov-bundle.schema.json:26` 說明文字仍寫 v5 或 v6（D248 也沒改）。
- schema 層的拒絕：交付器是 Ajv 英文訊息，Composer 匯入是「流程規格格式不正確」，沒有指出哪一欄。
- dll-poc：含明細的表單走差異包熱套用，未驗證。
- 含明細的表單之後再升版加欄的路徑，未驗證。
- 樣本建議沿用「各識別欄位各自在樣本中重複」的近似判斷，不是識別欄位組合的精確判斷。
- 「層」那一列使欄位表增高 61px 是以列高推算，沒有量過沒有這一列的版本（DESIGN.md D255 一節已註明）。
