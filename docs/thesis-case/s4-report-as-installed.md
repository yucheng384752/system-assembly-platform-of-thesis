# S4 行為等價比對結果

- 基準：來源系統 http://192.168.200.63:18200
- 比對對象：產出系統 http://127.0.0.1:18090
- 情境 57 個：原樣相同 12、事先定義的差異 3、未驗證 2、不同 35、比對對象沒有 0、基準沒有 0、執行錯誤 5
- 讀法：只有「原樣相同」是兩個系統的觀察結果相同。「事先定義的差異」是兩邊的值不同、而且正是比對前寫下的那兩個值；「未驗證」是比對對象的值事先無法得知，只確認了它是一個不是伺服器錯誤的回應碼，而且沒有把基準拒絕的操作變成成功。這兩種都是行為不同的地方，明細在最後一節。

## 排除清單（比對前定義）

| 情境 | 欄位 | 基準預期 | 比對對象預期 | 理由 |
|---|---|---|---|---|
| PERM-05-CSV建立匯入工作與查狀態 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-06-匯入與取消 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-07-PDF上傳轉檔與後續 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-08-查詢與追溯 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-09-修改紀錄與修改歷史 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-10-分析 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-16-系統日誌 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-17-讀取站點設定 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-18-修改站點設定 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-19-稽核事件查詢 | keyOnly | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-20-修改原因代碼 | keyOnly.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-21-外部讀取端點 | keyOnly.*.* | 401 | 403 | 只有金鑰被拒絕：來源回 401，產出系統的對應身分是已登入的帳號管理者，沒有入口授權時回 403（Q4，user 2026-11-12）。 |
| PERM-12-新增使用者 | keyOnly | 201 | 403 | 帳號管理者只開放使用者管理，產出系統不允許發出或接手能開啟自己開不了的入口的帳號（使用者管理範圍的修復），所以回 403；來源的只有金鑰可以。user 2026-11-17 決定不放寬，列為差異。 |
| PERM-13-修改使用者 | keyOnly | 200 | 403 | 帳號管理者只開放使用者管理，產出系統不允許發出或接手能開啟自己開不了的入口的帳號（使用者管理範圍的修復），所以回 403；來源的只有金鑰可以。user 2026-11-17 決定不放寬，列為差異。 |
| PERM-15-重設他人密碼 | keyOnly | 200 | 403 | 帳號管理者只開放使用者管理，產出系統不允許發出或接手能開啟自己開不了的入口的帳號（使用者管理範圍的修復），所以回 403；來源的只有金鑰可以。user 2026-11-17 決定不放寬，列為差異。 |
| M1-M5-使用者管理 | keyDemotesLastManager | 200 | 403 | 產出系統只有內建管理員可以變更 Manager 帳號，也沒有「最後一位 Manager」規則，一律回 403；來源允許。user 2026-11-17 決定列為差異，不改產品。 |
| M1-M5-使用者管理 | keyRestoresManager | 200 | 403 | 產出系統只有內建管理員可以變更 Manager 帳號，也沒有「最後一位 Manager」規則，一律回 403；來源允許。user 2026-11-17 決定列為差異，不改產品。 |
| M1-M5-使用者管理 | demoteLastManager | 409 | 403 | 產出系統只有內建管理員可以變更 Manager 帳號，也沒有「最後一位 Manager」規則，一律回 403；來源允許。user 2026-11-17 決定列為差異，不改產品。 |
| L7-管理者解鎖 | validKey | 200 | （無法事先得知） | 管理者解鎖的方式是刻意的差異（凍結清單 3.4 第 3 點）：來源用設定檔中的管理者金鑰，產出系統不重做這個機制，以系統管理者或帳號管理者登入後才顯示管理頁籤（Q4，user 2026-11-12）。產出系統沒有對應的端點，回應碼無法事先得知。 |
| L7-管理者解鎖 | invalidKey | 401 | （無法事先得知） | 管理者解鎖的方式是刻意的差異（凍結清單 3.4 第 3 點）：來源用設定檔中的管理者金鑰，產出系統不重做這個機制，以系統管理者或帳號管理者登入後才顯示管理頁籤（Q4，user 2026-11-12）。產出系統沒有對應的端點，回應碼無法事先得知。 |
| PERM-04-解鎖管理者頁籤 | *.validKey | 200 | （無法事先得知） | 管理者解鎖的方式是刻意的差異（凍結清單 3.4 第 3 點）：來源用設定檔中的管理者金鑰，產出系統不重做這個機制，以系統管理者或帳號管理者登入後才顯示管理頁籤（Q4，user 2026-11-12）。產出系統沒有對應的端點，回應碼無法事先得知。 |
| PERM-04-解鎖管理者頁籤 | *.invalidKey | 401 | （無法事先得知） | 管理者解鎖的方式是刻意的差異（凍結清單 3.4 第 3 點）：來源用設定檔中的管理者金鑰，產出系統不重做這個機制，以系統管理者或帳號管理者登入後才顯示管理頁籤（Q4，user 2026-11-12）。產出系統沒有對應的端點，回應碼無法事先得知。 |
| L-登入與權杖 | oldTokenAfterRelogin | 401 | 200 | 權杖的形式與期限是刻意的差異（凍結清單 3.4 第 2 點）：來源在同一帳號再次登入時讓舊權杖失效（L3），產出系統不實作，舊權杖仍然有效（Q4，user 2026-11-12）。 |

## 逐情境結果

| 情境 | 對應步驟 | 結果 | 不同的欄位數 |
|---|---|---|---|
| P0-未登入被拒 | P0 | 原樣相同 | 0 |
| L-登入與權杖 | L1、L3、L4、L6 | 事先定義的差異 | 0 |
| L5-自己改密碼 | L5、M9 | 不同 | 3 |
| L7-管理者解鎖 | L7 | 未驗證 | 0 |
| U-合法檔案的驗證與匯入 | U3、U5、U9、U10 | 不同 | 25 |
| U4-U17-內容重複與取消 | U4、U17 | 不同 | 9 |
| U6-U8-錯誤列與重新驗證 | U6、U8 | 不同 | 9 |
| U9-匯入失敗與被拒 | U9、U10 | 不同 | 19 |
| U12-PDF上傳檢查 | U12 | 原樣相同 | 0 |
| U13-U18-PDF轉檔成功 | U12、U13、U14、U15、U16、U18 | 執行錯誤 | 0 |
| U13-PDF轉檔服務回錯誤 | U13、U14、U18 | 執行錯誤 | 0 |
| U13-PDF轉檔服務逾時 | U13、U14 | 執行錯誤 | 0 |
| Q1-批號建議 | Q1 | 不同 | 1 |
| Q2-A6-產品追溯 | Q2、A6 | 不同 | 12 |
| Q3-批號查詢 | Q3 | 不同 | 4 |
| Q4-進階查詢 | Q4 | 不同 | 18 |
| Q5-收卷機追溯 | Q5 | 不同 | 4 |
| Q6-Q8-修改紀錄與原因代碼 | Q6、Q7、Q8、M9 | 執行錯誤 | 0 |
| A2-執行分析 | A2 | 不同 | 6 |
| A3-NG明細 | A3 | 不同 | 8 |
| A4-萃取分析分數 | A4 | 不同 | 8 |
| A5-分析產出 | A5 | 不同 | 10 |
| M1-M5-使用者管理 | M1、M2、M3、M4、M5 | 不同 | 10 |
| M6-系統日誌 | M6 | 不同 | 3 |
| M7-M8-站點設定 | M7、M8 | 不同 | 25 |
| M9-稽核事件 | M9 | 不同 | 2 |
| X-外部讀取端點 | X1、X2、X3 | 不同 | 3 |
| PERM-00-準備帳號 |  | 原樣相同 | 0 |
| PERM-01-登入 | L1 | 原樣相同 | 0 |
| PERM-02-查看目前身分 | L4 | 原樣相同 | 0 |
| PERM-03-自己改密碼 | L5 | 不同 | 4 |
| PERM-04-解鎖管理者頁籤 | L7 | 未驗證 | 0 |
| PERM-05-CSV建立匯入工作與查狀態 | U3、U4、U5、U6、U8 | 不同 | 9 |
| PERM-06-匯入與取消 | U9、U17 | 不同 | 6 |
| PERM-07-PDF上傳轉檔與後續 | U12、U13、U14、U15、U18 | 不同 | 9 |
| PERM-08-查詢與追溯 | Q1、Q2、Q3、Q4、Q5 | 不同 | 6 |
| PERM-09-修改紀錄與修改歷史 | Q6、Q7 | 執行錯誤 | 0 |
| PERM-10-分析 | A2、A3、A4、A5、A6 | 不同 | 9 |
| PERM-11-列出使用者 | M1 | 原樣相同 | 0 |
| PERM-12-新增使用者 | M2 | 事先定義的差異 | 0 |
| PERM-13-修改使用者 | M3 | 不同 | 2 |
| PERM-14-刪除使用者 | M4 | 不同 | 1 |
| PERM-15-重設他人密碼 | M5 | 事先定義的差異 | 0 |
| PERM-16-系統日誌 | M6 | 不同 | 9 |
| PERM-17-讀取站點設定 | M7 | 不同 | 21 |
| PERM-18-修改站點設定 | M8 | 不同 | 15 |
| PERM-19-稽核事件查詢 | M9 | 不同 | 3 |
| PERM-20-修改原因代碼 | Q8 | 不同 | 8 |
| PERM-21-外部讀取端點 | X1、X2、X3 | 不同 | 9 |
| T1-T2-登入連續失敗與過期 | L2、T1、T2 | 原樣相同 | 0 |
| T3-不存在的帳號也計數 | L2、T3 | 原樣相同 | 0 |
| T4-換來源位址另起計數 | L2、T4 | 原樣相同 | 0 |
| T5-登入成功後計數清空 | L2、T5 | 原樣相同 | 0 |
| T7-T8-改密碼連續失敗 | L5、T7、T8 | 原樣相同 | 0 |
| T9-T10-改密碼的其他拒絕 | L5、T9、T10 | 不同 | 1 |
| T6-重啟前-鎖住計數 | L2、T6 | 原樣相同 | 0 |
| T6-重啟後-計數是否清空 | L2、T6 | 不同 | 1 |

## 不相同的明細

### L5-自己改密碼（不同）

- `auditRecorded.recorded`：基準 true；比對對象 null
- `auditRecorded.status`：基準 200；比對對象 403
- `change`：基準 204；比對對象 200

### U-合法檔案的驗證與匯入（不同）

- `p1A.commit`：基準 {"requested":200,"state":"COMPLETED"}；比對對象 （沒有這個欄位）
- `p1A.create.status`：基準 201；比對對象 400
- `p1A.errors`：基準 []；比對對象 （沒有這個欄位）
- `p1A.validated`：基準 {"status":200,"state":"READY","totalRows":1,"errorCount":0}；比對對象 （沒有這個欄位）
- `p1B.commit`：基準 {"requested":200,"state":"COMPLETED"}；比對對象 （沒有這個欄位）
- `p1B.create.status`：基準 201；比對對象 400
- `p1B.errors`：基準 []；比對對象 （沒有這個欄位）
- `p1B.validated`：基準 {"status":200,"state":"READY","totalRows":1,"errorCount":0}；比對對象 （沒有這個欄位）
- `p2A.commit.state`：基準 "COMPLETED"；比對對象 "FAILED"
- `p2A.errors.0`：基準 （沒有這個欄位）；比對對象 {"rowIndex":1,"errors":[{"field":"lot_no","category":"other"},{"field":"winder_number","category":"other"}]}
- `p2A.errors.1`：基準 （沒有這個欄位）；比對對象 {"rowIndex":2,"errors":[{"field":"lot_no","category":"other"},{"field":"winder_number","category":"other"}]}
- `p2A.errors.2`：基準 （沒有這個欄位）；比對對象 {"rowIndex":3,"errors":[{"field":"lot_no","category":"other"},{"field":"winder_number","category":"other"}]}
- `p2A.errors.3`：基準 （沒有這個欄位）；比對對象 {"rowIndex":4,"errors":[{"field":"lot_no","category":"other"},{"field":"winder_number","category":"other"}]}
- `p2A.validated.errorCount`：基準 0；比對對象 4
- `p2B.commit.state`：基準 "COMPLETED"；比對對象 "FAILED"
- `p2B.errors.0`：基準 （沒有這個欄位）；比對對象 {"rowIndex":1,"errors":[{"field":"lot_no","category":"other"},{"field":"winder_number","category":"other"}]}
- `p2B.errors.1`：基準 （沒有這個欄位）；比對對象 {"rowIndex":2,"errors":[{"field":"lot_no","category":"other"},{"field":"winder_number","category":"other"}]}
- `p2B.validated.errorCount`：基準 0；比對對象 2
- `p2FilenameWinder.commit.state`：基準 "COMPLETED"；比對對象 "FAILED"
- `p2FilenameWinder.errors.0`：基準 （沒有這個欄位）；比對對象 {"rowIndex":1,"errors":[{"field":"lot_no","category":"other"},{"field":"winder_number","category":"other"}]}
- `p2FilenameWinder.validated.errorCount`：基準 0；比對對象 1
- `p3AB.commit`：基準 {"requested":200,"state":"COMPLETED"}；比對對象 （沒有這個欄位）
- `p3AB.create.status`：基準 201；比對對象 400
- `p3AB.errors`：基準 []；比對對象 （沒有這個欄位）
- `p3AB.validated`：基準 {"status":200,"state":"READY","totalRows":4,"errorCount":0}；比對對象 （沒有這個欄位）

### U4-U17-內容重複與取消（不同）

- `allowed.create.status`：基準 201；比對對象 400
- `allowed.errors`：基準 []；比對對象 （沒有這個欄位）
- `allowed.validated`：基準 {"status":200,"state":"READY","totalRows":1,"errorCount":0}；比對對象 （沒有這個欄位）
- `cancel.state`：基準 "CANCELLED"；比對對象 null
- `cancel.status`：基準 200；比對對象 422
- `cancelAgain.state`：基準 "CANCELLED"；比對對象 null
- `cancelAgain.status`：基準 200；比對對象 422
- `commitCancelled`：基準 400；比對對象 422
- `duplicate.errorCode`：基準 "DUPLICATE_FILE_CONTENT"；比對對象 null

### U6-U8-錯誤列與重新驗證（不同）

- `afterFix.create.status`：基準 201；比對對象 400
- `afterFix.errors`：基準 []；比對對象 （沒有這個欄位）
- `afterFix.validated`：基準 {"status":200,"state":"READY","totalRows":1,"errorCount":0}；比對對象 （沒有這個欄位）
- `commit.requested`：基準 200；比對對象 422
- `commit.state`：基準 "COMPLETED"；比對對象 null
- `imported.records.0`：基準 {"type":"P1","lot":"9903033_03","productionDate":"2099-01-01","winders":null,"productId":null,"machine":null,"mold":null,"rows":[{"LOT NO.":"9903033_03","Production Date":"2099-01-01","Material":"H2","Specification":"SYN-A 10","Machine NO":"E91","Line Speed(M/min)":"12.5","Extruder Speed(rpm)":"45","Actual Temp_C1(℃)":"201","Set Temp_C1(℃)":"200"}]}；比對對象 （沒有這個欄位）
- `withErrors.create.status`：基準 201；比對對象 400
- `withErrors.errors`：基準 [{"rowIndex":2,"errors":[{"field":"lot_no","category":"invalid-format"}]},{"rowIndex":3,"errors":[{"field":"lot_no","category":"missing"}]}]；比對對象 （沒有這個欄位）
- `withErrors.validated`：基準 {"status":200,"state":"READY","totalRows":3,"errorCount":2}；比對對象 （沒有這個欄位）

### U9-匯入失敗與被拒（不同）

- `commitCompleted.again`：基準 400；比對對象 422
- `commitCompleted.first.requested`：基準 200；比對對象 422
- `commitCompleted.first.state`：基準 "COMPLETED"；比對對象 null
- `missingLot.commit.requested`：基準 200；比對對象 422
- `missingLot.commit.state`：基準 "COMPLETED"；比對對象 null
- `missingLot.create.status`：基準 201；比對對象 400
- `missingLot.errors`：基準 [{"rowIndex":2,"errors":[{"field":"lot_no","category":"missing"}]}]；比對對象 （沒有這個欄位）
- `missingLot.validated`：基準 {"status":200,"state":"READY","totalRows":2,"errorCount":1}；比對對象 （沒有這個欄位）
- `missingLotImported.records.0`：基準 {"type":"P3","lot":"9904044_04","productionDate":"2099-01-03","winders":null,"productId":"20990103_P91_M-701_11","machine":"P91","mold":"M-701","rows":[{"LOT NO":"9904044_04","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"11","Source Winder":"7","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_11","E Value":"0.5","Burr":"0","Finish":"1"}]}；比對對象 （沒有這個欄位）
- `noDate.commit.requested`：基準 200；比對對象 422
- `noDate.commit.state`：基準 "FAILED"；比對對象 null
- `noDate.create.status`：基準 201；比對對象 400
- `noDate.errors`：基準 []；比對對象 （沒有這個欄位）
- `noDate.validated`：基準 {"status":200,"state":"READY","totalRows":1,"errorCount":0}；比對對象 （沒有這個欄位）
- `twoLots.commit.requested`：基準 200；比對對象 422
- `twoLots.commit.state`：基準 "FAILED"；比對對象 null
- `twoLots.create.status`：基準 201；比對對象 400
- `twoLots.errors`：基準 []；比對對象 （沒有這個欄位）
- `twoLots.validated`：基準 {"status":200,"state":"READY","totalRows":2,"errorCount":0}；比對對象 （沒有這個欄位）

### U13-U18-PDF轉檔成功（執行錯誤）

- 基準的錯誤：無
- 比對對象的錯誤：Error: 等待PDF 轉檔結束逾時（120000 毫秒），最後一次讀到：{"status":200,"body":{"status":"NOT_STARTED","job_id":null,"progress":0,"external_job_id":null,"output_path":null,"output_paths":null,"error_summary":null}}

### U13-PDF轉檔服務回錯誤（執行錯誤）

- 基準的錯誤：無
- 比對對象的錯誤：Error: 等待PDF 轉檔結束逾時（120000 毫秒），最後一次讀到：{"status":200,"body":{"status":"NOT_STARTED","job_id":null,"progress":0,"external_job_id":null,"output_path":null,"output_paths":null,"error_summary":null}}

### U13-PDF轉檔服務逾時（執行錯誤）

- 基準的錯誤：無
- 比對對象的錯誤：Error: 等待PDF 轉檔結束逾時（90000 毫秒），最後一次讀到：{"status":200,"body":{"status":"NOT_STARTED","job_id":null,"progress":0,"external_job_id":null,"output_path":null,"output_paths":null,"error_summary":null}}

### Q1-批號建議（不同）

- `match.lots.0`：基準 "9901011_01"；比對對象 （沒有這個欄位）

### Q2-A6-產品追溯（不同）

- `lotA.complete`：基準 true；比對對象 （沒有這個欄位）
- `lotA.missing`：基準 []；比對對象 （沒有這個欄位）
- `lotA.p1`：基準 {"lot":"9901011_01"}；比對對象 （沒有這個欄位）
- `lotA.p2`：基準 {"lot":"9901011_01","winder":3}；比對對象 （沒有這個欄位）
- `lotA.p3`：基準 {"lot":"9901011_01","productId":"20990103_P91_M-701_2","sourceWinder":3}；比對對象 （沒有這個欄位）
- `lotA.status`：基準 200；比對對象 404
- `lotB.complete`：基準 true；比對對象 （沒有這個欄位）
- `lotB.missing`：基準 []；比對對象 （沒有這個欄位）
- `lotB.p1`：基準 {"lot":"9902022_02"}；比對對象 （沒有這個欄位）
- `lotB.p2`：基準 {"lot":"9902022_02","winder":2}；比對對象 （沒有這個欄位）
- `lotB.p3`：基準 {"lot":"9902022_02","productId":"20990103_P91_M-701_4","sourceWinder":2}；比對對象 （沒有這個欄位）
- `lotB.status`：基準 200；比對對象 404

### Q3-批號查詢（不同）

- `P1.records.0`：基準 {"type":"P1","lot":"9901011_01","productionDate":"2099-01-01","winders":null,"productId":null,"machine":null,"mold":null,"rows":[{"LOT NO.":"9901011_01","Production Date":"2099-01-01","Material":"H2","Specification":"SYN-A 10","Machine NO":"E91","Line Speed(M/min)":"12.5","Extruder Speed(rpm)":"45","Actual Temp_C1(℃)":"201","Set Temp_C1(℃)":"200"}]}；比對對象 （沒有這個欄位）
- `P2.records.0`：基準 {"type":"P2","lot":"9901011_01","productionDate":"2099-01-02","winders":[1,2,3,4],"productId":null,"machine":null,"mold":null,"rows":[{"Semi-finished productsLOT NO":"9901011_01","Winder number":"1","Slitting date":"20990102","Striped Results":"1","format":"SYN-A 10","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31},{"Semi-finished productsLOT NO":"9901011_01","Winder number":"2","Slitting date":"20990102","Striped Results":"1","format":"SYN-A 10","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31},{"Semi-finished productsLOT NO":"9901011_01","Winder number":"3","Slitting date":"20990102","Striped Results":"0","format":"SYN-A 10","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31},{"Semi-finished productsLOT NO":"9901011_01","Winder number":"4","Slitting date":"20990102","Striped Results":"1","format":"SYN-A 10","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31}]}；比對對象 （沒有這個欄位）
- `P3.records.0`：基準 {"type":"P3","lot":"9901011_01","productionDate":"2099-01-03","winders":null,"productId":"20990103_P91_M-701_1","machine":"P91","mold":"M-701","rows":[{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"1","Source Winder":"1","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_1","E Value":"0.5","Burr":"0","Finish":"1"},{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"2","Source Winder":"3","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_2","E Value":"0.5","Burr":"0","Finish":"0"},{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"3","Source Winder":"3","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_3","E Value":"0.5","Burr":"0","Finish":"1"}]}；比對對象 （沒有這個欄位）
- `p2FilenameWinder.records.0`：基準 {"type":"P2","lot":"9904044_04","productionDate":"2099-01-02","winders":[7],"productId":null,"machine":null,"mold":null,"rows":[{"Semi-finished productsLOT NO":"9904044_04","Slitting date":"20990102","Striped Results":"1","format":"SYN-A 10","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31}]}；比對對象 （沒有這個欄位）

### Q4-進階查詢（不同）

- `byMachine.records.0`：基準 {"type":"P3","lot":"9901011_01","productionDate":"2099-01-03","winders":null,"productId":"20990103_P91_M-701_1","machine":"P91","mold":"M-701","rows":[{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"1","Source Winder":"1","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_1","E Value":"0.5","Burr":"0","Finish":"1"},{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"2","Source Winder":"3","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_2","E Value":"0.5","Burr":"0","Finish":"0"},{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"3","Source Winder":"3","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_3","E Value":"0.5","Burr":"0","Finish":"1"}]}；比對對象 （沒有這個欄位）
- `byMachine.records.1`：基準 {"type":"P3","lot":"9902022_02","productionDate":"2099-01-03","winders":null,"productId":"20990103_P91_M-701_4","machine":"P91","mold":"M-701","rows":[{"LOT NO":"9902022_02","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"4","Source Winder":"2","Specification":"SYN-Q 30","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_4","E Value":"0.5","Burr":"0","Finish":"1"}]}；比對對象 （沒有這個欄位）
- `byMachine.records.2`：基準 {"type":"P3","lot":"9904044_04","productionDate":"2099-01-03","winders":null,"productId":"20990103_P91_M-701_11","machine":"P91","mold":"M-701","rows":[{"LOT NO":"9904044_04","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"11","Source Winder":"7","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_11","E Value":"0.5","Burr":"0","Finish":"1"}]}；比對對象 （沒有這個欄位）
- `byMaterial.records.0`：基準 {"type":"P2","lot":"9902022_02","productionDate":"2099-01-02","winders":[1,2],"productId":null,"machine":null,"mold":null,"rows":[{"Semi-finished productsLOT NO":"9902022_02","Winder number":"1","Slitting date":"20990102","Striped Results":"1","format":"SYN-B 12","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31},{"Semi-finished productsLOT NO":"9902022_02","Winder number":"2","Slitting date":"20990102","Striped Results":"0","format":"SYN-B 12","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31}]}；比對對象 （沒有這個欄位）
- `byMold.records.0`：基準 {"type":"P3","lot":"9901011_01","productionDate":"2099-01-03","winders":null,"productId":"20990103_P91_M-701_1","machine":"P91","mold":"M-701","rows":[{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"1","Source Winder":"1","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_1","E Value":"0.5","Burr":"0","Finish":"1"},{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"2","Source Winder":"3","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_2","E Value":"0.5","Burr":"0","Finish":"0"},{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"3","Source Winder":"3","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_3","E Value":"0.5","Burr":"0","Finish":"1"}]}；比對對象 （沒有這個欄位）
- `byMold.records.1`：基準 {"type":"P3","lot":"9902022_02","productionDate":"2099-01-03","winders":null,"productId":"20990103_P91_M-701_4","machine":"P91","mold":"M-701","rows":[{"LOT NO":"9902022_02","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"4","Source Winder":"2","Specification":"SYN-Q 30","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_4","E Value":"0.5","Burr":"0","Finish":"1"}]}；比對對象 （沒有這個欄位）
- `byMold.records.2`：基準 {"type":"P3","lot":"9904044_04","productionDate":"2099-01-03","winders":null,"productId":"20990103_P91_M-701_11","machine":"P91","mold":"M-701","rows":[{"LOT NO":"9904044_04","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"11","Source Winder":"7","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_11","E Value":"0.5","Burr":"0","Finish":"1"}]}；比對對象 （沒有這個欄位）
- `bySpecification.records.0`：基準 {"type":"P2","lot":"9902022_02","productionDate":"2099-01-02","winders":[1,2],"productId":null,"machine":null,"mold":null,"rows":[{"Semi-finished productsLOT NO":"9902022_02","Winder number":"1","Slitting date":"20990102","Striped Results":"1","format":"SYN-B 12","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31},{"Semi-finished productsLOT NO":"9902022_02","Winder number":"2","Slitting date":"20990102","Striped Results":"0","format":"SYN-B 12","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31}]}；比對對象 （沒有這個欄位）
- `bySpecification.status`：基準 200；比對對象 500
- `options.machine_no.values.0`：基準 "P91"；比對對象 （沒有這個欄位）
- `options.material.values.0`：基準 "H2"；比對對象 （沒有這個欄位）
- `options.material.values.1`：基準 "H5"；比對對象 （沒有這個欄位）
- `options.material.values.2`：基準 "H8"；比對對象 （沒有這個欄位）
- `options.mold_no.values.0`：基準 "M-701"；比對對象 （沒有這個欄位）
- `options.specification.values.0`：基準 "SYN-A 10"；比對對象 （沒有這個欄位）
- `options.specification.values.1`：基準 "SYN-B 12"；比對對象 （沒有這個欄位）
- `options.specification.values.2`：基準 "SYN-P 20"；比對對象 （沒有這個欄位）
- `options.specification.values.3`：基準 "SYN-Q 30"；比對對象 （沒有這個欄位）

### Q5-收卷機追溯（不同）

- `winder3.p1`：基準 {"lot":"9901011_01"}；比對對象 （沒有這個欄位）
- `winder3.p2`：基準 {"lot":"9901011_01","winder":3}；比對對象 （沒有這個欄位）
- `winder3.p3ProductIds`：基準 ["20990103_P91_M-701_2","20990103_P91_M-701_3"]；比對對象 （沒有這個欄位）
- `winder3.status`：基準 200；比對對象 404

### Q6-Q8-修改紀錄與原因代碼（執行錯誤）

- 基準的錯誤：無
- 比對對象的錯誤：Error: 找不到 P1 批號 9902022_02 的紀錄（200）

### A2-執行分析（不同）

- `all.result`：基準 {"P2.Qaulity inspecrion":{"__MISSING__":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}},"P2.Qaulity control":{"__MISSING__":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}},"P2.Slitting machine":{"3":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}},"P2.Winder number":{"1":{"0":0,"1":1,"total_count":3,"count_0":0},"2":{"0":0.6666666666666666,"1":0.3333333333333333,"total_count":3,"count_0":2},"3":{"0":0.5,"1":0.5,"total_count":2,"count_0":1},"4":{"0":0,"1":1,"total_count":1,"count_0":0},"7":{"0":0,"1":1,"total_count":1,"count_0":0}},"P2.P2.Material":{"H2":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}},"P2.format":{"__MISSING__":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}},"P3.operator":{"__MISSING__":{"0":0.2,"1":0.8,"total_count":5,"count_0":1}},"P3.P3.Machine_No.":{"P91":{"0":0.2,"1":0.8,"total_count":5,"count_0":1}},"P3.BottomTape":{"BT-901":{"0":0.2,"1":0.8,"total_count":5,"count_0":1}},"P3.P3.Specification":{"SYN-P20":{"0":0.25,"1":0.75,"total_count":4,"count_0":1},"SYN-Q30":{"0":0,"1":1,"total_count":1,"count_0":0}},"P3.Mold No.":{"M-701":{"0":0.2,"1":0.8,"total_count":5,"count_0":1}}}；比對對象 null
- `all.status`：基準 200；比對對象 500
- `byProduct.result`：基準 {"operator":{"__MISSING__":{"1":1,"total_count":1,"count_0":0}},"P3.Machine_No.":{"P91":{"1":1,"total_count":1,"count_0":0}},"BottomTape":{"BT-901":{"1":1,"total_count":1,"count_0":0}},"P3.Specification":{"SYN-P20":{"1":1,"total_count":1,"count_0":0}},"Mold No.":{"M-701":{"1":1,"total_count":1,"count_0":0}}}；比對對象 null
- `byProduct.status`：基準 200；比對對象 500
- `p2.result`：基準 {"Qaulity inspecrion":{"__MISSING__":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}},"Qaulity control":{"__MISSING__":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}},"Slitting machine":{"3":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}},"Winder number":{"1":{"0":0,"1":1,"total_count":3,"count_0":0},"2":{"0":0.6666666666666666,"1":0.3333333333333333,"total_count":3,"count_0":2},"3":{"0":0.5,"1":0.5,"total_count":2,"count_0":1},"4":{"0":0,"1":1,"total_count":1,"count_0":0},"7":{"0":0,"1":1,"total_count":1,"count_0":0}},"P2.Material":{"H2":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}},"format":{"__MISSING__":{"0":0.3,"1":0.7,"total_count":10,"count_0":3}}}；比對對象 null
- `p2.status`：基準 200；比對對象 500

### A3-NG明細（不同）

- `p2.records.0`：基準 {"type":"P2","lot":"9901011_01","productionDate":"2099-01-02","winders":[3],"productId":null,"machine":null,"mold":null,"rows":[{"Semi-finished productsLOT NO":"9901011_01","Winder number":"3","Slitting date":"20990102","Striped Results":"0","format":"SYN-A 10","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31}]}；比對對象 （沒有這個欄位）
- `p2.records.1`：基準 {"type":"P2","lot":"9902022_02","productionDate":"2099-01-02","winders":[2],"productId":null,"machine":null,"mold":null,"rows":[{"Semi-finished productsLOT NO":"9902022_02","Winder number":"2","Slitting date":"20990102","Striped Results":"0","format":"SYN-B 12","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31}]}；比對對象 （沒有這個欄位）
- `p2.records.2`：基準 {"type":"P2","lot":"9905055_05","productionDate":"2099-01-02","winders":[2],"productId":null,"machine":null,"mold":null,"rows":[{"Semi-finished productsLOT NO":"9905055_05","Winder number":"2","Slitting date":"20990102","Striped Results":"0","format":"SYN-A 10","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31}]}；比對對象 （沒有這個欄位）
- `p2.status`：基準 200；比對對象 500
- `p2Winder3.records.0`：基準 {"type":"P2","lot":"9901011_01","productionDate":"2099-01-02","winders":[3],"productId":null,"machine":null,"mold":null,"rows":[{"Semi-finished productsLOT NO":"9901011_01","Winder number":"3","Slitting date":"20990102","Striped Results":"0","format":"SYN-A 10","Material":"H2","Slitting machine":"3","Sheet Width(mm)":"120.5","Thicknessss1(μm)":"31","Appearance":"1","sheet_width":120.5,"thickness1":0.31}]}；比對對象 （沒有這個欄位）
- `p2Winder3.status`：基準 200；比對對象 500
- `p3.records.0`：基準 {"type":"P3","lot":"9901011_01","productionDate":"2099-01-03","winders":null,"productId":"20990103_P91_M-701_1","machine":"P91","mold":"M-701","rows":[{"LOT NO":"9901011_01","year-month-day":"2099-01-03","Machine NO":"P91","Mold NO":"M-701","lot":"2","Source Winder":"3","Specification":"SYN-P 20","Bottom Tape":"BT-901","Product ID":"20990103_P91_M-701_2","E Value":"0.5","Burr":"0","Finish":"0"}]}；比對對象 （沒有這個欄位）
- `p3.status`：基準 200；比對對象 500

### A4-萃取分析分數（不同）

- `p2.boundary_count`：基準 {}；比對對象 （沒有這個欄位）
- `p2.features_used`：基準 ["Board Width(mm)","Appearance"]；比對對象 （沒有這個欄位）
- `p2.final_raw_score`：基準 {}；比對對象 （沒有這個欄位）
- `p2.sample_counts`：基準 {"total":10,"baseline":8,"analysis":2}；比對對象 （沒有這個欄位）
- `p2.spe_score`：基準 {}；比對對象 （沒有這個欄位）
- `p2.station`：基準 "P2"；比對對象 （沒有這個欄位）
- `p2.status`：基準 200；比對對象 500
- `p2.t2_score`：基準 {}；比對對象 （沒有這個欄位）

### A5-分析產出（不同）

- `complaint.mapping.20990103_P91_M-701_2.matched_stage`：基準 "trace_ok"；比對對象 "trace_error"
- `complaint.mapping.20990103_P91_M-701_2.missing_stages.0`：基準 （沒有這個欄位）；比對對象 "P3"
- `complaint.mapping.20990103_P91_M-701_2.missing_stages.1`：基準 （沒有這個欄位）；比對對象 "P2"
- `complaint.mapping.20990103_P91_M-701_2.missing_stages.2`：基準 （沒有這個欄位）；比對對象 "P1"
- `complaint.mapping.20990103_P91_M-701_2.trace_status.p1`：基準 true；比對對象 false
- `complaint.mapping.20990103_P91_M-701_2.trace_status.p2`：基準 true；比對對象 false
- `complaint.mapping.20990103_P91_M-701_2.trace_status.p3`：基準 true；比對對象 false
- `complaint.sourceScope.merged_rows`：基準 1；比對對象 0
- `complaint.sourceScope.resolved_count`：基準 1；比對對象 0
- `complaint.winderDistribution.0`：基準 {"name":"3","count":1}；比對對象 （沒有這個欄位）

### M1-M5-使用者管理（不同）

- `deleteLastManager`：基準 409；比對對象 403
- `list.users.0.role`：基準 "user"；比對對象 "account_admin"
- `list.users.0.username`：基準 "s4_login"；比對對象 "s4_acctadmin"
- `list.users.1.role`：基準 "manager"；比對對象 "user"
- `list.users.1.username`：基準 "s4_manager"；比對對象 "s4_login"
- `list.users.4.role`：基準 "user"；比對對象 "system_admin"
- `list.users.4.username`：基準 "s4_user"；比對對象 "s4_sysadmin"
- `list.users.5`：基準 （沒有這個欄位）；比對對象 {"username":"s4_user","role":"user","active":true}
- `promote`：基準 200；比對對象 403
- `resetSelf`：基準 400；比對對象 403

### M6-系統日誌（不同）

- `download`：基準 200；比對對象 404
- `search`：基準 200；比對對象 404
- `view`：基準 200；比對對象 404

### M7-M8-站點設定（不同）

- `read.codes.0`：基準 "P1"；比對對象 （沒有這個欄位）
- `read.codes.1`：基準 "P2"；比對對象 （沒有這個欄位）
- `read.codes.2`：基準 "P3"；比對對象 （沒有這個欄位）
- `read.fields`：基準 200；比對對象 403
- `read.links`：基準 200；比對對象 403
- `read.list`：基準 200；比對對象 403
- `read.mapping`：基準 200；比對對象 403
- `read.rules`：基準 200；比對對象 403
- `read.schema`：基準 200；比對對象 403
- `read.trace`：基準 200；比對對象 403
- `write.steps.createLink`：基準 201；比對對象 403
- `write.steps.createMapping`：基準 201；比對對象 403
- `write.steps.createRule`：基準 201；比對對象 403
- `write.steps.createSecondStation`：基準 201；比對對象 403
- `write.steps.createStation`：基準 201；比對對象 403
- `write.steps.deleteLink`：基準 204；比對對象 403
- `write.steps.deleteMapping`：基準 204；比對對象 403
- `write.steps.deleteRule`：基準 204；比對對象 403
- `write.steps.deleteSecondStation`：基準 204；比對對象 403
- `write.steps.deleteStation`：基準 204；比對對象 403
- `write.steps.updateLink`：基準 200；比對對象 403
- `write.steps.updateMapping`：基準 200；比對對象 403
- `write.steps.updateRule`：基準 200；比對對象 403
- `write.steps.updateStation`：基準 200；比對對象 403
- `write.steps.upsertSchema`：基準 200；比對對象 403

### M9-稽核事件（不同）

- `importCommit.recorded`：基準 true；比對對象 null
- `importCommit.status`：基準 200；比對對象 403

### X-外部讀取端點（不同）

- `X2.statuses.0`：基準 200；比對對象 403
- `X2.statuses.1`：基準 200；比對對象 403
- `X3.statuses.2`：基準 200；比對對象 404

### PERM-03-自己改密碼（不同）

- `keyAndAccount`：基準 204；比對對象 200
- `keyOnly`：基準 401；比對對象 200
- `manager`：基準 204；比對對象 200
- `user`：基準 204；比對對象 200

### PERM-05-CSV建立匯入工作與查狀態（不同）

- `keyAndAccount.create`：基準 201；比對對象 400
- `keyAndAccount.errors`：基準 200；比對對象 404
- `keyAndAccount.state`：基準 200；比對對象 404
- `manager.create`：基準 201；比對對象 400
- `manager.errors`：基準 200；比對對象 404
- `manager.state`：基準 200；比對對象 404
- `user.create`：基準 201；比對對象 400
- `user.errors`：基準 200；比對對象 404
- `user.state`：基準 200；比對對象 404

### PERM-06-匯入與取消（不同）

- `keyAndAccount.cancel`：基準 200；比對對象 404
- `keyAndAccount.commit`：基準 200；比對對象 404
- `manager.cancel`：基準 200；比對對象 404
- `manager.commit`：基準 200；比對對象 404
- `user.cancel`：基準 200；比對對象 404
- `user.commit`：基準 200；比對對象 404

### PERM-07-PDF上傳轉檔與後續（不同）

- `keyAndAccount.convert`：基準 200；比對對象 503
- `keyAndAccount.ingest`：基準 200；比對對象 404
- `keyAndAccount.outputs`：基準 200；比對對象 404
- `manager.convert`：基準 200；比對對象 503
- `manager.ingest`：基準 200；比對對象 404
- `manager.outputs`：基準 200；比對對象 404
- `user.convert`：基準 200；比對對象 503
- `user.ingest`：基準 200；比對對象 404
- `user.outputs`：基準 200；比對對象 404

### PERM-08-查詢與追溯（不同）

- `keyAndAccount.traceProduct`：基準 200；比對對象 404
- `keyAndAccount.traceWinder`：基準 200；比對對象 404
- `manager.traceProduct`：基準 200；比對對象 404
- `manager.traceWinder`：基準 200；比對對象 404
- `user.traceProduct`：基準 200；比對對象 404
- `user.traceWinder`：基準 200；比對對象 404

### PERM-09-修改紀錄與修改歷史（執行錯誤）

- 基準的錯誤：無
- 比對對象的錯誤：Error: 找不到 P1 批號 9901011_01 的紀錄（200）

### PERM-10-分析（不同）

- `keyAndAccount.analyze`：基準 200；比對對象 500
- `keyAndAccount.extraction`：基準 200；比對對象 500
- `keyAndAccount.ngDetail`：基準 200；比對對象 500
- `manager.analyze`：基準 200；比對對象 500
- `manager.extraction`：基準 200；比對對象 500
- `manager.ngDetail`：基準 200；比對對象 500
- `user.analyze`：基準 200；比對對象 500
- `user.extraction`：基準 200；比對對象 500
- `user.ngDetail`：基準 200；比對對象 500

### PERM-13-修改使用者（不同）

- `keyAndAccount`：基準 200；比對對象 403
- `manager`：基準 200；比對對象 403

### PERM-14-刪除使用者（不同）

- `keyOnly`：基準 200；比對對象 403

### PERM-16-系統日誌（不同）

- `keyAndAccount.cleanup`：基準 200；比對對象 403
- `keyAndAccount.download`：基準 200；比對對象 403
- `keyAndAccount.files`：基準 200；比對對象 403
- `keyAndAccount.search`：基準 200；比對對象 403
- `keyAndAccount.stats`：基準 200；比對對象 403
- `keyAndAccount.view`：基準 200；比對對象 403
- `manager.download`：基準 200；比對對象 404
- `manager.search`：基準 200；比對對象 404
- `manager.view`：基準 200；比對對象 404

### PERM-17-讀取站點設定（不同）

- `keyAndAccount.fields`：基準 200；比對對象 403
- `keyAndAccount.links`：基準 200；比對對象 403
- `keyAndAccount.list`：基準 200；比對對象 403
- `keyAndAccount.mapping`：基準 200；比對對象 403
- `keyAndAccount.rules`：基準 200；比對對象 403
- `keyAndAccount.schema`：基準 200；比對對象 403
- `keyAndAccount.trace`：基準 200；比對對象 403
- `manager.fields`：基準 200；比對對象 403
- `manager.links`：基準 200；比對對象 403
- `manager.list`：基準 200；比對對象 403
- `manager.mapping`：基準 200；比對對象 403
- `manager.rules`：基準 200；比對對象 403
- `manager.schema`：基準 200；比對對象 403
- `manager.trace`：基準 200；比對對象 403
- `user.fields`：基準 200；比對對象 403
- `user.links`：基準 200；比對對象 403
- `user.list`：基準 200；比對對象 403
- `user.mapping`：基準 200；比對對象 403
- `user.rules`：基準 200；比對對象 403
- `user.schema`：基準 200；比對對象 403
- `user.trace`：基準 200；比對對象 403

### PERM-18-修改站點設定（不同）

- `keyAndAccount.createLink`：基準 201；比對對象 403
- `keyAndAccount.createMapping`：基準 201；比對對象 403
- `keyAndAccount.createRule`：基準 201；比對對象 403
- `keyAndAccount.createSecondStation`：基準 201；比對對象 403
- `keyAndAccount.createStation`：基準 201；比對對象 403
- `keyAndAccount.deleteLink`：基準 204；比對對象 403
- `keyAndAccount.deleteMapping`：基準 204；比對對象 403
- `keyAndAccount.deleteRule`：基準 204；比對對象 403
- `keyAndAccount.deleteSecondStation`：基準 204；比對對象 403
- `keyAndAccount.deleteStation`：基準 204；比對對象 403
- `keyAndAccount.updateLink`：基準 200；比對對象 403
- `keyAndAccount.updateMapping`：基準 200；比對對象 403
- `keyAndAccount.updateRule`：基準 200；比對對象 403
- `keyAndAccount.updateStation`：基準 200；比對對象 403
- `keyAndAccount.upsertSchema`：基準 200；比對對象 403

### PERM-19-稽核事件查詢（不同）

- `keyAndAccount`：基準 200；比對對象 403
- `manager`：基準 200；比對對象 403
- `user`：基準 200；比對對象 403

### PERM-20-修改原因代碼（不同）

- `keyAndAccount.create`：基準 200；比對對象 403
- `keyAndAccount.init`：基準 200；比對對象 403
- `keyAndAccount.update`：基準 200；比對對象 403
- `manager.create`：基準 200；比對對象 201
- `manager.init`：基準 200；比對對象 403
- `user.create`：基準 200；比對對象 403
- `user.init`：基準 200；比對對象 403
- `user.update`：基準 200；比對對象 403

### PERM-21-外部讀取端點（不同）

- `keyAndAccount.X2.0`：基準 200；比對對象 403
- `keyAndAccount.X2.1`：基準 200；比對對象 403
- `keyAndAccount.X3.2`：基準 200；比對對象 404
- `manager.X2.0`：基準 200；比對對象 403
- `manager.X2.1`：基準 200；比對對象 403
- `manager.X3.2`：基準 200；比對對象 404
- `user.X2.0`：基準 200；比對對象 403
- `user.X2.1`：基準 200；比對對象 403
- `user.X3.2`：基準 200；比對對象 404

### T9-T10-改密碼的其他拒絕（不同）

- `stillAllowed`：基準 204；比對對象 200

### T6-重啟後-計數是否清空（不同）

- `afterRestart`：基準 401；比對對象 429


## 靠排除清單才沒有列為不同的欄位

| 情境 | 欄位 | 基準 | 比對對象 | 種類 |
|---|---|---|---|---|
| L-登入與權杖 | oldTokenAfterRelogin | 401 | 200 | 事先定義的差異 |
| L7-管理者解鎖 | validKey | 200 | 401 | 未驗證 |
| M1-M5-使用者管理 | demoteLastManager | 409 | 403 | 事先定義的差異 |
| M1-M5-使用者管理 | keyDemotesLastManager | 200 | 403 | 事先定義的差異 |
| M1-M5-使用者管理 | keyRestoresManager | 200 | 403 | 事先定義的差異 |
| PERM-04-解鎖管理者頁籤 | anonymous.validKey | 200 | 401 | 未驗證 |
| PERM-04-解鎖管理者頁籤 | keyAndAccount.validKey | 200 | 401 | 未驗證 |
| PERM-04-解鎖管理者頁籤 | keyOnly.validKey | 200 | 401 | 未驗證 |
| PERM-04-解鎖管理者頁籤 | manager.validKey | 200 | 401 | 未驗證 |
| PERM-04-解鎖管理者頁籤 | user.validKey | 200 | 401 | 未驗證 |
| PERM-05-CSV建立匯入工作與查狀態 | keyOnly.create | 401 | 403 | 事先定義的差異 |
| PERM-05-CSV建立匯入工作與查狀態 | keyOnly.errors | 401 | 403 | 事先定義的差異 |
| PERM-05-CSV建立匯入工作與查狀態 | keyOnly.state | 401 | 403 | 事先定義的差異 |
| PERM-06-匯入與取消 | keyOnly.cancel | 401 | 403 | 事先定義的差異 |
| PERM-06-匯入與取消 | keyOnly.commit | 401 | 403 | 事先定義的差異 |
| PERM-07-PDF上傳轉檔與後續 | keyOnly.convert | 401 | 403 | 事先定義的差異 |
| PERM-07-PDF上傳轉檔與後續 | keyOnly.ingest | 401 | 403 | 事先定義的差異 |
| PERM-07-PDF上傳轉檔與後續 | keyOnly.outputs | 401 | 403 | 事先定義的差異 |
| PERM-07-PDF上傳轉檔與後續 | keyOnly.status | 401 | 403 | 事先定義的差異 |
| PERM-07-PDF上傳轉檔與後續 | keyOnly.upload | 401 | 403 | 事先定義的差異 |
| PERM-08-查詢與追溯 | keyOnly.advanced | 401 | 403 | 事先定義的差異 |
| PERM-08-查詢與追溯 | keyOnly.options | 401 | 403 | 事先定義的差異 |
| PERM-08-查詢與追溯 | keyOnly.records | 401 | 403 | 事先定義的差異 |
| PERM-08-查詢與追溯 | keyOnly.suggest | 401 | 403 | 事先定義的差異 |
| PERM-08-查詢與追溯 | keyOnly.traceProduct | 401 | 403 | 事先定義的差異 |
| PERM-08-查詢與追溯 | keyOnly.traceWinder | 401 | 403 | 事先定義的差異 |
| PERM-10-分析 | keyOnly.analyze | 401 | 403 | 事先定義的差異 |
| PERM-10-分析 | keyOnly.artifacts | 401 | 403 | 事先定義的差異 |
| PERM-10-分析 | keyOnly.complaint | 401 | 403 | 事先定義的差異 |
| PERM-10-分析 | keyOnly.extraction | 401 | 403 | 事先定義的差異 |
| PERM-10-分析 | keyOnly.ngDetail | 401 | 403 | 事先定義的差異 |
| PERM-12-新增使用者 | keyOnly | 201 | 403 | 事先定義的差異 |
| PERM-13-修改使用者 | keyOnly | 200 | 403 | 事先定義的差異 |
| PERM-15-重設他人密碼 | keyOnly | 200 | 403 | 事先定義的差異 |
| PERM-16-系統日誌 | keyOnly.cleanup | 401 | 403 | 事先定義的差異 |
| PERM-16-系統日誌 | keyOnly.download | 401 | 403 | 事先定義的差異 |
| PERM-16-系統日誌 | keyOnly.files | 401 | 403 | 事先定義的差異 |
| PERM-16-系統日誌 | keyOnly.search | 401 | 403 | 事先定義的差異 |
| PERM-16-系統日誌 | keyOnly.stats | 401 | 403 | 事先定義的差異 |
| PERM-16-系統日誌 | keyOnly.view | 401 | 403 | 事先定義的差異 |
| PERM-17-讀取站點設定 | keyOnly.fields | 401 | 403 | 事先定義的差異 |
| PERM-17-讀取站點設定 | keyOnly.links | 401 | 403 | 事先定義的差異 |
| PERM-17-讀取站點設定 | keyOnly.list | 401 | 403 | 事先定義的差異 |
| PERM-17-讀取站點設定 | keyOnly.mapping | 401 | 403 | 事先定義的差異 |
| PERM-17-讀取站點設定 | keyOnly.rules | 401 | 403 | 事先定義的差異 |
| PERM-17-讀取站點設定 | keyOnly.schema | 401 | 403 | 事先定義的差異 |
| PERM-17-讀取站點設定 | keyOnly.trace | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.createLink | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.createMapping | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.createRule | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.createSecondStation | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.createStation | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.deleteLink | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.deleteMapping | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.deleteRule | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.deleteSecondStation | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.deleteStation | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.updateLink | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.updateMapping | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.updateRule | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.updateStation | 401 | 403 | 事先定義的差異 |
| PERM-18-修改站點設定 | keyOnly.upsertSchema | 401 | 403 | 事先定義的差異 |
| PERM-19-稽核事件查詢 | keyOnly | 401 | 403 | 事先定義的差異 |
| PERM-20-修改原因代碼 | keyOnly.create | 401 | 403 | 事先定義的差異 |
| PERM-20-修改原因代碼 | keyOnly.init | 401 | 403 | 事先定義的差異 |
| PERM-20-修改原因代碼 | keyOnly.update | 401 | 403 | 事先定義的差異 |
| PERM-21-外部讀取端點 | keyOnly.X1.0 | 401 | 403 | 事先定義的差異 |
| PERM-21-外部讀取端點 | keyOnly.X1.1 | 401 | 403 | 事先定義的差異 |
| PERM-21-外部讀取端點 | keyOnly.X1.2 | 401 | 403 | 事先定義的差異 |
| PERM-21-外部讀取端點 | keyOnly.X2.0 | 401 | 403 | 事先定義的差異 |
| PERM-21-外部讀取端點 | keyOnly.X2.1 | 401 | 403 | 事先定義的差異 |
| PERM-21-外部讀取端點 | keyOnly.X3.0 | 401 | 403 | 事先定義的差異 |
| PERM-21-外部讀取端點 | keyOnly.X3.1 | 401 | 403 | 事先定義的差異 |
| PERM-21-外部讀取端點 | keyOnly.X3.2 | 401 | 403 | 事先定義的差異 |
| PERM-21-外部讀取端點 | keyOnly.X3.3 | 401 | 403 | 事先定義的差異 |

