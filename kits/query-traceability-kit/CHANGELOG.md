# query-traceability-kit 變更紀錄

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
- 修改原因：論文主案例要復現來源系統的查詢流程：來源的批號建議、三道製程紀錄查詢、多條件查詢、產品追溯與收卷機追溯在本功能原先沒有對應，依來源系統補上後流程跟著補節點
- Kit 版本：c4b2b7b-ui.1　作者：yucheng384752　來源：manual

### 被修改的節點

| 節點名稱（node_name） | node_id | 動作 | 變化 |
| --- | --- | --- | --- |
| 以多個條件查詢紀錄 | search-by-conditions | 新增 | 能力：query.options.list、query.records.dynamic |
| 以批號查詢三道製程的紀錄 | search-records | 新增 | 能力：query.records.search |
| 輸入關鍵字取得批號建議 | suggest-lots | 新增 | 能力：query.lots.suggest |
| 以產品編號追溯三道製程 | trace-product | 新增 | 能力：trace.product.get |
| 依收卷機編號追溯 | trace-winder | 新增 | 能力：trace.winder.get |

### 連線變更

- 新增連線：「以批號查詢三道製程的紀錄」→「依收卷機編號追溯」
- 新增連線：「輸入關鍵字取得批號建議」→「以批號查詢三道製程的紀錄」
- 新增連線：「輸入關鍵字取得批號建議」→「以產品編號追溯三道製程」

### 畫布：修改前

```mermaid
flowchart LR
  n_search_lot["查詢批號紀錄"]
  n_trace_lot["追溯批號關聯"]
  classDef add fill:#d6f5dc,stroke:#2e7d32
  classDef remove fill:#fbd9d9,stroke:#c62828
  classDef edit fill:#fff3c4,stroke:#b58900
  classDef link fill:#dbe9ff,stroke:#1f5fbf
```

### 畫布：修改後

```mermaid
flowchart LR
  n_search_by_conditions["以多個條件查詢紀錄"]:::add
  n_search_lot["查詢批號紀錄"]
  n_search_records["以批號查詢三道製程的紀錄"]:::add
  n_suggest_lots["輸入關鍵字取得批號建議"]:::add
  n_trace_lot["追溯批號關聯"]
  n_trace_product["以產品編號追溯三道製程"]:::add
  n_trace_winder["依收卷機編號追溯"]:::add
  n_search_records --> n_trace_winder
  n_suggest_lots --> n_search_records
  n_suggest_lots --> n_trace_product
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
  "reason": "論文主案例要復現來源系統的查詢流程：來源的批號建議、三道製程紀錄查詢、多條件查詢、產品追溯與收卷機追溯在本功能原先沒有對應，依來源系統補上後流程跟著補節點",
  "nodes": [
    {
      "op": "add",
      "nodeId": "search-by-conditions",
      "nodeName": "以多個條件查詢紀錄",
      "after": {
        "id": "search-by-conditions",
        "name": "以多個條件查詢紀錄",
        "capabilityIds": [
          "query.options.list",
          "query.records.dynamic"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "search-records",
      "nodeName": "以批號查詢三道製程的紀錄",
      "after": {
        "id": "search-records",
        "name": "以批號查詢三道製程的紀錄",
        "capabilityIds": [
          "query.records.search"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "suggest-lots",
      "nodeName": "輸入關鍵字取得批號建議",
      "after": {
        "id": "suggest-lots",
        "name": "輸入關鍵字取得批號建議",
        "capabilityIds": [
          "query.lots.suggest"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "trace-product",
      "nodeName": "以產品編號追溯三道製程",
      "after": {
        "id": "trace-product",
        "name": "以產品編號追溯三道製程",
        "capabilityIds": [
          "trace.product.get"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "trace-winder",
      "nodeName": "依收卷機編號追溯",
      "after": {
        "id": "trace-winder",
        "name": "依收卷機編號追溯",
        "capabilityIds": [
          "trace.winder.get"
        ]
      }
    }
  ],
  "edges": [
    {
      "op": "add",
      "from": "search-records",
      "to": "trace-winder"
    },
    {
      "op": "add",
      "from": "suggest-lots",
      "to": "search-records"
    },
    {
      "op": "add",
      "from": "suggest-lots",
      "to": "trace-product"
    }
  ],
  "beforeSha": "071e34d596dabcee9eed226c5a5644b0450c98b15f2a533a3a1a952992198f2c",
  "afterSha": "c5bdfa8d5510b040c57d0e37be28dccf53a7fdacf1771ab27d86219893576dff"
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
| 查詢批號紀錄 | search-lot | 新增 | 能力：query.lot.search |
| 追溯批號關聯 | trace-lot | 新增 | 能力：query.trace.lot |

### 畫布：修改前

（尚無流程）

### 畫布：修改後

```mermaid
flowchart LR
  n_search_lot["查詢批號紀錄"]:::add
  n_trace_lot["追溯批號關聯"]:::add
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
      "nodeId": "search-lot",
      "nodeName": "查詢批號紀錄",
      "after": {
        "id": "search-lot",
        "name": "查詢批號紀錄",
        "subfeatureId": "lot-query",
        "capabilityIds": [
          "query.lot.search"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "trace-lot",
      "nodeName": "追溯批號關聯",
      "after": {
        "id": "trace-lot",
        "name": "追溯批號關聯",
        "subfeatureId": "traceability-detail",
        "capabilityIds": [
          "query.trace.lot"
        ]
      }
    }
  ],
  "edges": [],
  "beforeSha": "a461bf77bc4e4d732f7afc121c70e7f70ed8bf225a082a4e01951d1eb6b5c278",
  "afterSha": "071e34d596dabcee9eed226c5a5644b0450c98b15f2a533a3a1a952992198f2c"
}
```

</details>
