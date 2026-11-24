# 自來源系統搬入的程式

依論文主案例（`docs/handoff-product-and-thesis.md` 第 4 節、決定 Q2「全部要補」、Q3「有來源搬來源」）自來源系統搬入。來源：`Form-analysis-server-specify-kit`，commit `362cc7cdd6253b01886e75f9ad3ab273950ad7a7`，路徑相對於 `form-analysis-server/backend/app/`。只搬程式碼。

| 本功能的檔案 | 來源檔 | 改動 |
|---|---|---|
| `src/backend/app/api/routes_constants.py` | `api/constants.py` | 內容不變，只在開頭加兩行來源註記並統一換行。檔名加上 `routes_` 前綴，組裝才會掛載 |
| `src/backend/app/config/constants.py`（既有檔，新增兩個函式） | `config/constants.py` 的 `get_slitting_machine_display_name`、`get_slitting_machines_with_display_names` | 行為相同（查不到名稱回「未知」）。來源把材料、分條機與顯示名稱寫死在程式裡；本功能原本就改成由設定提供材料（`VALID_MATERIALS_CSV`）與分條機（`VALID_SLITTING_MACHINES_CSV`），顯示名稱比照辦理，新增設定 `SLITTING_MACHINE_DISPLAY_NAMES_CSV`（`編號=名稱`，以逗號分隔），沒有搬入來源寫死的清單 |

要讓產出系統回傳與來源相同的內容，部署時要提供三個設定；來源程式中的值是材料 `H2,H5,H8`、分條機 `1,2`、顯示名稱 `1=分條1,2=分條2`。這些設定怎麼進產出系統尚未決定（mailbox thread 的 Q12）。

尚未驗證：還沒有在部署後的系統上執行過。
