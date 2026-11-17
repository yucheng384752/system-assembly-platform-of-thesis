# station-data-link-kit 變更紀錄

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

## #2　2026-11-17　new-feature

- 修改原因分類：新增功能：Kit 多了能力，流程跟著補節點
- 修改原因：已發布表單之間的關聯（D209 垂直切片檢查點三）：關聯的設定與依關聯取資料集中到本功能。規則是紀錄欄位相等的配對清單，循環會被拒絕；依關聯取紀錄時兩端都限制在登入者的資料範圍內。舊的站點串聯維持不動。
- Kit 版本：c4b2b7b-ui.1　作者：yucheng384752　來源：manual

### 被修改的節點

| 節點名稱（node_name） | node_id | 動作 | 變化 |
| --- | --- | --- | --- |
| 建立表單關聯 | create-form-link | 新增 | 能力：form-links.create |
| 刪除表單關聯 | delete-form-link | 新增 | 能力：form-links.delete |
| 依關聯取相連的紀錄 | linked-records | 新增 | 能力：form-links.records |
| 查詢表單關聯 | list-form-links | 新增 | 能力：form-links.list |

### 連線變更

- 新增連線：「建立表單關聯」→「刪除表單關聯」
- 新增連線：「建立表單關聯」→「依關聯取相連的紀錄」

### 畫布：修改前

```mermaid
flowchart LR
  n_list_forms["查詢表單清單"]
  n_records_trend["統計紀錄趨勢"]
  n_resolve_table["解析資料表"]
  n_search_records["搜尋站點紀錄"]
  classDef add fill:#d6f5dc,stroke:#2e7d32
  classDef remove fill:#fbd9d9,stroke:#c62828
  classDef edit fill:#fff3c4,stroke:#b58900
  classDef link fill:#dbe9ff,stroke:#1f5fbf
```

### 畫布：修改後

```mermaid
flowchart LR
  n_create_form_link["建立表單關聯"]:::add
  n_delete_form_link["刪除表單關聯"]:::add
  n_linked_records["依關聯取相連的紀錄"]:::add
  n_list_form_links["查詢表單關聯"]:::add
  n_list_forms["查詢表單清單"]
  n_records_trend["統計紀錄趨勢"]
  n_resolve_table["解析資料表"]
  n_search_records["搜尋站點紀錄"]
  n_create_form_link --> n_delete_form_link
  n_create_form_link --> n_linked_records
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
  "date": "2026-11-17",
  "author": "yucheng384752",
  "source": "manual",
  "cause": "new-feature",
  "reason": "已發布表單之間的關聯（D209 垂直切片檢查點三）：關聯的設定與依關聯取資料集中到本功能。規則是紀錄欄位相等的配對清單，循環會被拒絕；依關聯取紀錄時兩端都限制在登入者的資料範圍內。舊的站點串聯維持不動。",
  "nodes": [
    {
      "op": "add",
      "nodeId": "create-form-link",
      "nodeName": "建立表單關聯",
      "after": {
        "id": "create-form-link",
        "name": "建立表單關聯",
        "capabilityIds": [
          "form-links.create"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "delete-form-link",
      "nodeName": "刪除表單關聯",
      "after": {
        "id": "delete-form-link",
        "name": "刪除表單關聯",
        "capabilityIds": [
          "form-links.delete"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "linked-records",
      "nodeName": "依關聯取相連的紀錄",
      "after": {
        "id": "linked-records",
        "name": "依關聯取相連的紀錄",
        "capabilityIds": [
          "form-links.records"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "list-form-links",
      "nodeName": "查詢表單關聯",
      "after": {
        "id": "list-form-links",
        "name": "查詢表單關聯",
        "capabilityIds": [
          "form-links.list"
        ]
      }
    }
  ],
  "edges": [
    {
      "op": "add",
      "from": "create-form-link",
      "to": "delete-form-link"
    },
    {
      "op": "add",
      "from": "create-form-link",
      "to": "linked-records"
    }
  ],
  "beforeSha": "8d0ee29e38b3bdf27fe7d8a6c7deddc01b8984256240269724972081b9ef6312",
  "afterSha": "267fa5d4e2c43382d8d4f56c84499527bb69d9c19ba507e714e458e7f9d22087"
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
| 查詢表單清單 | list-forms | 新增 | 能力：db.forms.list |
| 統計紀錄趨勢 | records-trend | 新增 | 能力：db.records.trend |
| 解析資料表 | resolve-table | 新增 | 能力：db.tables.resolve |
| 搜尋站點紀錄 | search-records | 新增 | 能力：db.records.search |

### 畫布：修改前

（尚無流程）

### 畫布：修改後

```mermaid
flowchart LR
  n_list_forms["查詢表單清單"]:::add
  n_records_trend["統計紀錄趨勢"]:::add
  n_resolve_table["解析資料表"]:::add
  n_search_records["搜尋站點紀錄"]:::add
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
      "nodeId": "list-forms",
      "nodeName": "查詢表單清單",
      "after": {
        "id": "list-forms",
        "name": "查詢表單清單",
        "capabilityIds": [
          "db.forms.list"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "records-trend",
      "nodeName": "統計紀錄趨勢",
      "after": {
        "id": "records-trend",
        "name": "統計紀錄趨勢",
        "capabilityIds": [
          "db.records.trend"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "resolve-table",
      "nodeName": "解析資料表",
      "after": {
        "id": "resolve-table",
        "name": "解析資料表",
        "capabilityIds": [
          "db.tables.resolve"
        ]
      }
    },
    {
      "op": "add",
      "nodeId": "search-records",
      "nodeName": "搜尋站點紀錄",
      "after": {
        "id": "search-records",
        "name": "搜尋站點紀錄",
        "capabilityIds": [
          "db.records.search"
        ]
      }
    }
  ],
  "edges": [],
  "beforeSha": "a461bf77bc4e4d732f7afc121c70e7f70ed8bf225a082a4e01951d1eb6b5c278",
  "afterSha": "8d0ee29e38b3bdf27fe7d8a6c7deddc01b8984256240269724972081b9ef6312"
}
```

</details>
