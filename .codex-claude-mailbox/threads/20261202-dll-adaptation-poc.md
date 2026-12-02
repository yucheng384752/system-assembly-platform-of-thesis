# DLL 方式適配已部署系統：設計與概念驗證（2026-12-02）

派工：協調者「aov composer 骨架文件」，經 leader（composer-refactor-a2）轉派給 account2。user 2026-12-02 決定要做。
分支：`feature/dll-adaptation-poc`（從 main 03a9ac4 開出）
工作樹：`C:\Users\gslab\Desktop\composer-refactor-worktrees\dll-poc`（根目錄 node_modules 是 junction）
決議編號：**D245**（協調者已配給本任務）。D241 至 D244 已配給其他進行中的分支，不要用；需要更多編號先問 leader。

## user 的定位（原話）

「DLL 主要應對系統更新（例如 aov 更新，或是部分 function 升級等場景）」「DLL 要做」。

意思是：重點不是在執行中、不停機地熱換模組，而是 AoV 更新或部分功能升級時，已部署的系統不必整包重新組裝、重新部署。

## 先讀

主資料夾的 `C:\Users\gslab\Desktop\composer-refactor\Claude outputs\dll-adaptation-feasibility-draft.md`（沒有進 git，worktree 裡讀不到，只讀不改）。

那份草案的內容：
- 把修改分成 L0 至 L7 八級。
- 建議混合方案：
  - 資料類修改：用「Recipe 差異包」在執行期套用。
  - 程式類修改：把 Kit 做成可以個別替換的模組，替換時只重啟後端。
- 提出 PoC-1、PoC-2、PoC-3 三個概念驗證。

## 工作項目

### 1. 設計文件 `docs/dll-adaptation.md`

把可行性草案整理成正式設計，內容包含：
- L0 至 L7 分級，以及每一級由哪個機制處理。
- 模組的載入契約：進入點、路由與入口宣告、結構版本範圍、依賴的 capability 與版本、平台 API 版本。
- 相容規則。
- 信任鏈：簽章、授權，以及現場自檢如何不被繞過。
- 回復方式。

逐條寫明與 D16、D130、D132、D182、D213、D229 的關係：
- 哪些沿用、哪些需要新決議來修改。
- 需要修改的列成「待 user 決定」，不要自己推翻既有決議。

在 `docs/decision-log.md` 補 D245，只記 user 已經決定的定位與 PoC 範圍。

### 2. PoC-2：Kit 模組化冷替換（對應「部分 function 升級」）

- 選一個依賴少的葉節點 Kit，建議 logs-ops-kit。
- 不改 `kits/` 內 Kit 的程式。要改的是組裝與啟動樣板（`services/package/` 的 `deployment.mjs`、`templates/main.py` 等），或另做一份 PoC 專用的組裝變體。
- 目標：後端啟動時依「已簽章的模組清單」載入這個 Kit，並做相容檢查。
- 要示範：
  - 只替換這個 Kit 的新版本，重啟 backend 就生效。
  - 版本不相容、簽章不符、缺依賴時拒絕載入，並說明原因。
- PoC 程式要和正式組裝路徑隔離（用開關或獨立目錄），不可改變現有系統包的行為。既有測試要全數通過。

### 3. PoC-1：Recipe 差異包（對應「aov 更新」）

- Composer 端：比對流程文件的兩個版本，產生差異包。沿用 `libs/kit-changelog` 的 NodeChange 與 D192 的節點差異描述。
- 產出系統端：套用差異包時呼叫既有的表單發布與分級（`form_data/publish.py`、`tiers.py`），遵守 D229 的衝突規則。
- 這一輪至少要做到：
  - 差異包的格式與 schema。
  - 產生程式與單元測試。
  - 套用端的設計，以及能在本機驗證的部分。
- 套用端如果必須改 `kits/` 的後端，先列出要改的地方回報 leader，不要直接改。

### 4. PoC-3：執行中熱掛的反面證據

- 做一個小型的獨立實驗腳本，不進產品路徑。
- 記錄失敗模式，例如：
  - 用 `importlib.reload` 重新載入含 ORM 模型的模組。
  - 執行中 `include_router` 之後，自檢與入口權限不一致。

### 5. 量測計畫

- 量測項目：停機時間、套用時間、是否需要重簽授權與重建映像、資料一致性、失敗注入是否被擋下、回復時間。
- 對照基線：D213 的完整升級，實測停機約 40 秒。
- 需要用測試 VM 的部分，先寫好指令與步驟。**使用 VM 之前先問 leader**（VM 之後還要排消融測試與 UT 分析測試）。

## 規則

- git 一律加 `-c safe.directory=*`。commit 用約定式提交、純文字、不加 Co-Authored-By 或任何 Claude 署名。交件前 `git -c safe.directory=* log main..HEAD --format=%B | grep -iE "Co-Authored|Claude"` 要是 0 筆。
- 不合併、不推送、不刪分支。
- 不新增依賴；需要時先回報。
- 不可動：
  - 基線版 `C:\Users\gslab\Documents\New project\form-system-kit-composer`（只能讀）。
  - `Desktop\侑特資料`。
  - `docs/spec-index.md` 不可刪。
- 只用 mock 或去識別化資料；秘密值不落地（簽章用的測試金鑰也不可提交；請在測試時產生，或放在 repo 外）。
- 回報與文件一律用繁體中文（台灣用語）。Fail loud：略過或沒做的部分要寫明。

## 回報節點

分階段用 SendMessage 回報 leader：
- 開工後：先估預計時間（用範圍，並說明主要的不確定因素）。
- 設計文件完成：回報一次。
- PoC-2、PoC-1、PoC-3 各自完成時：各回報一次。量測計畫可以和最後一個 PoC 一起回報。

## 做法

（account2 填寫）

## 結果

（account2 填寫）

## 未涵蓋的部分

（account2 填寫）
