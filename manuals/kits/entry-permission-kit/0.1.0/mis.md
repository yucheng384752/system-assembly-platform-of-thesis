---
kitId: entry-permission-kit
kitVersion: 0.1.0
role: mis
status: draft
sources:
  - kits/entry-permission-kit/src/backend/app/entry_permission/middleware.py
  - kits/entry-permission-kit/src/backend/app/entry_permission/lockout.py
  - kits/entry-permission-kit/src/backend/app/entry_permission/attempts.py
  - kits/entry-permission-kit/src/backend/app/entry_permission/passwords.py
  - kits/entry-permission-kit/src/backend/app/entry_permission/create_admin.py
---

## 用途

提供帳號登入、角色與權限檢查，取代已廢除的舊入口權限功能。實測已能登入、依角色放行或拒絕，不再只是設定。

## 前置條件

相依系統基本功能。安裝輸入檔需提供 ENTRY_PERMISSION_JWT_SECRET（登入憑證的簽章金鑰）與預設租戶代號，以及第一個管理員的帳號與密碼。

## 可設定項目

預設四個內建角色：admin、manager、operator、audit。各功能開放給哪些角色，由各功能的入口宣告決定，並在權限設定中調整。密碼規則為超過 8 個字元；連續輸錯 5 次鎖定 15 分鐘（依程式設定）。

登入與變更密碼的失敗次數限制可由下列設定調整。全部不設定時，行為與沒有這些設定之前相同（不限流、帳號鎖定啟用）。設定值無法判讀時系統不啟動，並指出是哪一項。

| 設定 | 可用的值 | 不設定時 | 作用 |
|---|---|---|---|
| ENTRY_PERMISSION_LOGIN_THROTTLE | on、off | off | 登入失敗次數限制。啟用後，同一個計數對象在時間內失敗達上限，下一次登入在核對密碼之前就回 429，密碼正確也一樣 |
| ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS | 1 至 86400 | 啟用時必填 | 登入失敗計入的秒數；較早的失敗逐筆失效 |
| ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES | 1 至 1000 | 啟用時必填 | 時間內允許的登入失敗次數 |
| ENTRY_PERMISSION_LOGIN_THROTTLE_BY_ADDRESS | on、off | 啟用時必填 | on：不同來源位址分開計數；off：只依帳號名稱計數 |
| ENTRY_PERMISSION_LOGIN_THROTTLE_UNKNOWN_ACCOUNTS | on、off | 啟用時必填 | on：不存在的帳號名稱也計數。設為 off 時，存在的帳號會到上限回 429、不存在的永遠回 401，旁人可以藉此分辨某個名稱是不是帳號；除非有特別理由，請設為 on |
| ENTRY_PERMISSION_PASSWORD_THROTTLE | on、off | off | 變更密碼時目前密碼輸錯的次數限制，達上限後回 429 |
| ENTRY_PERMISSION_PASSWORD_THROTTLE_WINDOW_SECONDS | 1 至 86400 | 啟用時必填 | 變更密碼失敗計入的秒數 |
| ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES | 1 至 1000 | 啟用時必填 | 時間內允許的變更密碼失敗次數 |
| ENTRY_PERMISSION_WRONG_CURRENT_PASSWORD_STATUS | 400、401 | 400 | 變更密碼時目前密碼輸錯的回應碼。新密碼與目前密碼相同一律回 400，且不計入失敗 |
| ENTRY_PERMISSION_ACCOUNT_LOCKOUT | on、off | on | 連續輸錯 5 次鎖定 15 分鐘。關閉後不再鎖定，先前留下的鎖定也不再生效。只有在登入限流為 on 時才能關閉，否則系統不啟動，安裝時也會拒絕 |

失敗紀錄存在資料庫（資料表 ep_failed_attempts，只存雜湊後的計數對象與時間，不存帳號名稱或位址），所以重新啟動後端不會清空計數，多個工作行程共用同一份計數。登入成功或變更密碼成功後，該對象的失敗紀錄清除。管理者為使用者重設密碼時，該使用者從任何來源位址累積的登入失敗與變更密碼失敗一併清除，使用者可以立刻登入並完成被要求的變更密碼。

帳號鎖定期間的登入嘗試同樣計入登入限流，所以存在與不存在的帳號會在同一次嘗試到達 429，無法以回應分辨帳號是否存在。

有提供的設定值不論限流是否啟用都會檢查：例如限流為 off 時填了不合規的秒數，系統同樣不啟動。

來源位址取自連線的對端位址。系統若放在反向代理之後，後端看到的是代理的位址，此時「不同來源位址分開計數」實際上等同只依帳號名稱計數；要分辨真正的來源位址，須先讓後端信任代理轉送的位址，這一項目前尚未提供。

## 操作步驟

1. 安裝完成後以安裝時設定的管理員登入，系統會要求先變更密碼。
2. 目前沒有管理使用者的畫面，管理員以介面呼叫建立使用者與指派角色：建立使用者（POST /api/users）、列出角色（GET /api/roles）。新建帳號首次登入同樣須變更密碼。
3. 驗收時至少確認三件事：沒有憑證存取會得到 401；操作員建立表單會得到 403；管理員可正常操作。

## 輸入輸出

登入為 POST /api/auth/login，成功回傳存取憑證；變更密碼為 POST /api/auth/change-password。

### 進階
權限判斷分兩層：入口權限中介層與各端點自己的檢查，實際生效的是兩者的交集。因此入口宣告放行但端點限制更嚴時，仍會被拒絕。已知例子曾是稽核事件查詢：入口宣告原本開放管理員、經理、稽核，端點只允許系統管理員。現已統一為只有管理員，實測稽核角色得到 403、管理員可讀。

## 常見錯誤與復原

- 登入失敗訊息不區分密碼錯誤與帳號鎖定。實測連續輸錯 5 次後帳號鎖定約 15 分鐘，鎖定期間連正確密碼也會被拒，不影響其他帳號；到期後以正確密碼可登入，失敗計數歸零。
- 忘記密碼或被鎖定時，管理員可對該帳號執行重設密碼（POST /api/users/{user_id}/reset-password）：新密碼生效、鎖定與失敗計數一併清除，使用者下次登入須先變更密碼。操作員執行會得到 403。停用帳號（PATCH /api/users/{user_id}，is_active 為 false）後該帳號無法登入，重新啟用後恢復。
- 角色被拒絕時，通用表格、資料流、日誌、資料分析、資料查詢與檔案上傳頁會顯示「您的角色沒有這項操作的權限，請洽管理者。」之類的提示；仍無法操作時請管理員從角色與入口宣告兩處檢查。
