# logs-ops-kit 變更紀錄

本檔記錄這個 Kit 的作業流程（`workflow.aov.json`）每次修改了哪些節點、為什麼改、改前改後的畫布長什麼樣。
它由 `node scripts/kit-changelog.mjs` 產生，請不要手改；改了流程描述後執行 `add` 補一筆（見 `docs/kit-authoring.md`）。
測試會檢查：紀錄從空白依序重播後必須等於目前的流程描述，且本檔文字與機器可讀資料一致。

| 修改原因分類 | 意義 |
| --- | --- |
| initial | 初版：Kit 第一次建立流程描述 |
| new-feature | 新增功能：Kit 多了能力，流程跟著補節點 |
| align-runtime | 對齊實際行為：流程描述與實際程式行為不符，已修正 |
| wording | 用語調整：節點名稱改成更精確或更貼近業務的說法 |
| dependency | 前置關係：調整哪一步必須先完成哪一步 |
| granularity | 粒度調整：節點拆分、合併或移除重複 |
| verification-finding | 實測發現：在測試機實際操作後發現需要修改 |
| other | 其他：須在修改原因寫清楚 |

## #2　2026-11-12　new-feature

- 修改原因分類：新增功能：Kit 多了能力，流程跟著補節點
- 修改原因：論文主案例要復現來源系統的系統日誌操作：來源以日誌檔提供清單、檢視、統計、搜尋、下載與清理，本功能原先只有資料庫中的日誌清單；另把既有但流程未描述的日誌摘要補成節點，讓每個入口都能對回流程
- Kit 版本：c4b2b7b-ui.1　作者：yucheng384752　來源：manual

### 被修改的節點

| 節點名稱（node_name） | node_id | 動作 | 變化 |
| --- | --- | --- | --- |
| 檢視、搜尋、下載與清理系統日誌檔 | manage-log-files | 新增 | 能力：logs.files.cleanup、logs.files.download、logs.files.list、logs.files.search、logs.files.stats、logs.files.view |
| 查看日誌摘要 | summarize-logs | 新增 | 能力：logs.summary |

### 畫布：修改前

```mermaid
flowchart LR
  n_list_logs["查詢與篩選日誌"]
  classDef add fill:#d6f5dc,stroke:#2e7d32
  classDef remove fill:#fbd9d9,stroke:#c62828
  classDef edit fill:#fff3c4,stroke:#b58900
  classDef link fill:#dbe9ff,stroke:#1f5fbf
```

### 畫布：修改後

```mermaid
flowchart LR
  n_list_logs["查詢與篩選日誌"]
  n_manage_log_files["檢視、搜尋、下載與清理系統日誌檔"]:::add
  n_summarize_logs["查看日誌摘要"]:::add
  classDef add fill:#d6f5dc,stroke:#2e7d32
  classDef remove fill:#fbd9d9,stroke:#c62828
  classDef edit fill:#fff3c4,stroke:#b58900
  classDef link fill:#dbe9ff,stroke:#1f5fbf
```

<details><summary>機器可讀資料</summary>

<!-- kit-changelog-entry -->
```json
{
  "seq": 2,
  "kitVersion": "c4b2b7b-ui.1",
  "date": "2026-11-12",
  "author": "yucheng384752",
  "source": "manual",
  "cause": "new-feature",
  "reason": "論文主案例要復現來源系統的系統日誌操作：來源以日誌檔提供清單、檢視、統計、搜尋、下載與清理，本功能原先只有資料庫中的日誌清單；另把既有但流程未描述的日誌摘要補成節點，讓每個入口都能對回流程",
  "nodes": [
    {
      "op": "add",
      "nodeId": "manage-log-files",
      "nodeName": "檢視、搜尋、下載與清理系統日誌檔",
      "after": {
        "id": "manage-log-files",
        "name": "檢視、搜尋、下載與清理系統日誌檔",
        "capabilityIds": [
          "logs.files.cleanup",
          "logs.files.download",
          "logs.files.list",
          "logs.files.search",
          "logs.files.stats",
          "logs.files.view"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "summarize-logs",
      "nodeName": "查看日誌摘要",
      "after": {
        "id": "summarize-logs",
        "name": "查看日誌摘要",
        "capabilityIds": [
          "logs.summary"
        ]
      }
    }
  ],
  "edges": [],
  "beforeSha": "5553f0955fb4facee5216cbb92d00024964d3c2f0e924638abe21d759c596de2",
  "afterSha": "517382a0375f1d7be9d804be2b4ca3b51316fdcf2180d01c15b7da17d66daa6e"
}
```

</details>

## #1　2026-10-18　initial

- 修改原因分類：初版：Kit 第一次建立流程描述
- 修改原因：初版建立（提交：feat(kits): add draft workflow descriptions for nine kits (D100)）
- Kit 版本：c4b2b7b-ui.1　作者：yucheng384752　來源：git:54e4c1b

### 被修改的節點

| 節點名稱（node_name） | node_id | 動作 | 變化 |
| --- | --- | --- | --- |
| 查詢與篩選日誌 | list-logs | 新增 | 能力：logs.list |

### 畫布：修改前

（尚無流程）

### 畫布：修改後

```mermaid
flowchart LR
  n_list_logs["查詢與篩選日誌"]:::add
  classDef add fill:#d6f5dc,stroke:#2e7d32
  classDef remove fill:#fbd9d9,stroke:#c62828
  classDef edit fill:#fff3c4,stroke:#b58900
  classDef link fill:#dbe9ff,stroke:#1f5fbf
```

<details><summary>機器可讀資料</summary>

<!-- kit-changelog-entry -->
```json
{
  "seq": 1,
  "kitVersion": "c4b2b7b-ui.1",
  "date": "2026-10-18",
  "author": "yucheng384752",
  "source": "git:54e4c1b",
  "cause": "initial",
  "reason": "初版建立（提交：feat(kits): add draft workflow descriptions for nine kits (D100)）",
  "nodes": [
    {
      "op": "add",
      "nodeId": "list-logs",
      "nodeName": "查詢與篩選日誌",
      "after": {
        "id": "list-logs",
        "name": "查詢與篩選日誌",
        "subfeatureId": "log-list",
        "capabilityIds": [
          "logs.list"
        ]
      }
    }
  ],
  "edges": [],
  "beforeSha": "a461bf77bc4e4d732f7afc121c70e7f70ed8bf225a082a4e01951d1eb6b5c278",
  "afterSha": "5553f0955fb4facee5216cbb92d00024964d3c2f0e924638abe21d759c596de2"
}
```

</details>
