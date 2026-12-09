// 消融測試的變體矩陣（D243）。每個變體只改一類東西；apply 直接改流程文件的副本（doc）或使用者設定（settings），
// 產生方式是確定性的：沒有亂數、時間或環境值。expect 是執行之前依規格、決議與程式寫下的預期，run.mjs 逐項與實際比對。
//
// expect 的欄位：
//   outcome  ok：做得出交付包並組裝、併入成功；composer-blocked：Composer 的檢查擋下；merge-failed：併入交付包時被拒
//   recipe   系統設定檔最上層有變的欄位（完整集合）
//   delivery 設定交付包裡內容有變、新增或消失的檔案（完整集合；package-manifest.json 不列，它記其他檔的校驗碼）
//   system   系統包裡有變的檔案類別（完整集合；類別定義在 run.mjs 的 groupOf）
//   kits     系統包的 Kit 增減
//   tabs     產出系統的分頁順序（不寫表示與基準相同）
//   forms    隨系統包帶出的表單定義增、減、改
//   details  需要看內容才能判斷的預期，回傳 [{claim, ok}]

/** 基準的分頁順序：組裝程式依 Kit 資料夾名稱排序（libs/ui-runtime/navigation.ts 的 assemblyOrder）。 */
export const BASE_TABS = ['analyticalFour', 'editReasons', 'forms', 'dataflows', 'logs', 'query', 'upload'];

// 只改流程文件時，一定跟著變的三處：流程規格本身、系統設定檔裡記的校驗碼（D29）、系統包裡這兩個檔的副本。
const DOC = { recipe: ['workflowRef'], delivery: ['aov/workflow.aov.json', 'config/system.recipe.json'], system: ['flow-document', 'recipe'] };
const SAME = { kits: { added: [], removed: [] }, forms: { added: [], removed: [], changed: [] } };
// Kit 組合改變時，交付包裡跟著變的檔案：功能流程總表、檢查報告（列出流程尚未審閱的功能名稱）、三份手冊（依 Kit 組成）。
const KIT_DELIVERY = ['aov/kit-workflows.json', 'aov/kit-workflows.md', 'config/system.recipe.json', 'docs/manual-developer.md', 'docs/manual-mis.md', 'docs/manual-user.md', 'validation/report.json'];
// Kit 組合改變時，系統包裡一定跟著變的類別：Kit 的後端程式、路由接線、入口目錄、Kit 的契約與流程描述，加上交付包帶進來的那幾個檔。
const KIT_SYSTEM = ['backend-main', 'backend-source', 'delivery-report', 'entry-points', 'kit-metadata', 'kit-workflow', 'kit-workflow-summary', 'manuals', 'recipe'];

/** @param {any} doc @param {string} id */
const graphOf = (doc, id) => doc.graphs.find(/** @param {any} g */ g => g.id === id);
/** @param {any} doc @param {string} id */
const nodeOf = (doc, id) => doc.graphs.flatMap(/** @param {any} g */ g => g.nodes).find(/** @param {any} n */ n => n.id === id);
/** @param {any} doc @param {string} id */
const formOf = (doc, id) => doc.forms.find(/** @param {any} f */ f => f.id === id);
/** @param {any} doc @param {string} formId @param {string} fieldId */
const fieldOf = (doc, formId, fieldId) => formOf(doc, formId).fields.find(/** @param {any} f */ f => f.id === fieldId);
/** @param {string} id @param {string} name @param {string | null} actionId @param {Record<string, unknown>} [params] */
const newNode = (id, name, actionId, params = {}) => ({ id, kind: 'node', name, when: '', owner: '', actionId, params, formId: null, childGraphId: null });
/** 系統包裡某張表單某個欄位的定義。@param {any} facts @param {string} form @param {string} key */
const delivered = (facts, form, key) => facts.forms[form]?.recordFields.find(/** @param {any} f */ f => f.fieldKey === key);
/** @param {string} claim @param {boolean} ok */
const claim = (claim, ok) => ({ claim, ok });

export const variants = [
  // ---- 節點與流程 ----
  {
    id: 'v01-node-rename', group: '節點', level: 'L0', title: '改節點顯示名稱',
    change: '上傳的 u3「建立匯入工作並驗證」改名為「建立匯入工作並檢查內容」',
    apply: doc => { nodeOf(doc, 'u3').name = '建立匯入工作並檢查內容'; },
    expect: { outcome: 'ok', ...DOC, ...SAME },
    basis: 'D16：節點名稱只當文件；組裝程式只讀已選功能與分頁順序（assemble-system.mjs），手冊與功能流程總表不含節點名稱（manual.ts、kitWorkflows.ts）。',
  },
  {
    id: 'v02-node-when-owner', group: '節點', level: 'L0', title: '改節點的時機與負責職務',
    change: '查詢的 q6「修改已匯入的紀錄」填入時機「發現紀錄有誤時」與負責職務「品管」',
    apply: doc => { Object.assign(nodeOf(doc, 'q6'), { when: '發現紀錄有誤時', owner: '品管' }); },
    expect: { outcome: 'ok', ...DOC, ...SAME },
    basis: 'D16：時機與負責職務只當文件；Composer 沒有身分機制，負責職務不轉成權限（CLAUDE.md 安全基準線「角色只是提示」）。',
  },
  {
    id: 'v03-edge-reorder', group: '流程先後', level: 'L5', title: '改流程先後（連線）',
    change: '管理的 m7「讀取站點設定」與 m8「修改站點設定」先後對調（三條連線改接）',
    apply: doc => {
      const edges = graphOf(doc, 'manage').edges;
      Object.assign(edges.find(/** @param {any} e */ e => e.id === 'manage-edge-5'), { from: 'm8', to: 'm7' });
      edges.find(/** @param {any} e */ e => e.id === 'manage-edge-start-3').to = 'm8';
      edges.find(/** @param {any} e */ e => e.id === 'manage-edge-end-6').from = 'm7';
    },
    expect: { outcome: 'ok', ...DOC, ...SAME },
    basis: 'D16、D18：先後連線只表示「在前」，通用系統執行期不讀；deriveKits 只看動作的集合，與順序無關（actions.ts 以 Set 去重）。',
  },
  {
    id: 'v04-node-delete', group: '節點', level: 'L5', title: '刪除一個節點（沒有動作與表單）',
    change: '刪除登入的 l6「登出」與它的兩條連線',
    apply: doc => {
      const graph = graphOf(doc, 'login');
      graph.nodes = graph.nodes.filter(/** @param {any} n */ n => n.id !== 'l6');
      graph.edges = graph.edges.filter(/** @param {any} e */ e => e.from !== 'l6' && e.to !== 'l6');
      delete doc.layout.login.l6;
    },
    expect: { outcome: 'ok', ...DOC, ...SAME },
    basis: '這個節點沒有動作，不參與 Kit 推導；登出按鈕寫在前端外框（frontend.mjs 的 appSource），與流程節點無關。',
  },
  {
    id: 'v05-node-add-existing-action', group: '節點', level: 'L5', title: '新增一個既有動作的節點',
    change: '查詢新增 q9「再以批號查詢一次」，動作是流程中已有的「以批號查詢紀錄」，接在 q3 之後',
    apply: doc => {
      const graph = graphOf(doc, 'query');
      graph.nodes.splice(graph.nodes.length - 1, 0, newNode('q9', '再以批號查詢一次', 'search-lot-records'));
      graph.edges.push({ id: 'query-edge-7', from: 'q3', to: 'q9' }, { id: 'query-edge-end-5', from: 'q9', to: 'query-end' });
      doc.layout.query.q9 = { x: 300, y: 240 };
    },
    expect: { outcome: 'ok', ...DOC, ...SAME },
    basis: 'deriveKits 以動作識別碼的集合推導（actions.ts 第 42 行 new Set），同一個動作出現幾次結果相同。',
  },
  {
    id: 'v06-subflow-add', group: '流程先後', level: 'L5', title: '新增子流程',
    change: '上傳的 u7「在表格中修正內容」加一層子流程，裡面一個沒有動作的節點',
    apply: doc => {
      nodeOf(doc, 'u7').childGraphId = 'u7-detail';
      const bare = { when: '', owner: '', actionId: null, params: {}, formId: null, childGraphId: null };
      doc.graphs.push({ id: 'u7-detail', name: '修正內容的步驟', nodes: [
        { ...bare, id: 'u7-detail-start', kind: 'start', name: '開始' }, newNode('u7-a', '逐列修正後存檔', null), { ...bare, id: 'u7-detail-end', kind: 'end', name: '結束' },
      ], edges: [{ id: 'u7-detail-edge-start', from: 'u7-detail-start', to: 'u7-a' }, { id: 'u7-detail-edge-end', from: 'u7-a', to: 'u7-detail-end' }] });
      doc.layout['u7-detail'] = { 'u7-detail-start': { x: 0, y: 0 }, 'u7-a': { x: 120, y: 0 }, 'u7-detail-end': { x: 240, y: 0 } };
    },
    expect: { outcome: 'ok', ...DOC, ...SAME },
    basis: 'D71、D79：子流程是文件結構；組裝程式不讀流程圖。',
  },
  // ---- 動作與 Kit 組合 ----
  {
    id: 'v07-action-change-removes-kit', group: '動作與 Kit', level: 'L6', title: '改節點的動作，推導出的 Kit 減少',
    change: '管理的 m6 動作由「管理系統日誌檔」改為「稽核事件檢視」；日誌是唯一需要 logs-ops-kit 的動作',
    apply: doc => { nodeOf(doc, 'm6').actionId = 'view-audit-events'; },
    expect: { outcome: 'ok', recipe: ['enabledKits', 'selectedSubfeatures', 'workflowRef'], delivery: [...KIT_DELIVERY, 'aov/workflow.aov.json'],
      system: [...KIT_SYSTEM, 'flow-document', 'frontend-app', 'frontend-source'],
      kits: { added: [], removed: ['logs-ops-kit'] }, tabs: BASE_TABS.filter(tab => tab !== 'logs'), forms: SAME.forms },
    basis: 'D62、D69：Kit 由動作推導；logs-ops-kit 有 2 支路由與一個分頁（config/kits/pages.json），沒有自己的依賴檔與結構版本，所以依賴、資料庫結構版本、部署檔預期不變。',
  },
  {
    id: 'v08-action-change-adds-kit', group: '動作與 Kit', level: 'L6', title: '改節點的動作，推導出的 Kit 增加',
    change: '管理的 m9 動作由「稽核事件檢視」改為「上傳歷史查詢」；後者需要 analytics-kit',
    apply: doc => { nodeOf(doc, 'm9').actionId = 'view-upload-history'; },
    expect: { outcome: 'ok', recipe: ['enabledKits', 'selectedSubfeatures', 'workflowRef'], delivery: [...KIT_DELIVERY, 'aov/workflow.aov.json'],
      system: [...KIT_SYSTEM, 'flow-document', 'frontend-app', 'frontend-source'],
      kits: { added: ['analytics-kit'], removed: [] }, tabs: ['analyticalFour', 'analysis', 'editReasons', 'forms', 'dataflows', 'logs', 'query', 'upload'], forms: SAME.forms },
    basis: 'D62、D69；audit-edit-kit 仍被「修正紀錄」需要所以留著。analytics-kit 有 1 支路由與「分析」分頁，沒有自己的依賴檔與結構版本；它的相依（station-data-link、upload-validation）基準已有。',
  },
  {
    id: 'v09-actions-drop-analytical-four', group: '動作與 Kit', level: 'L6', title: '拿掉四個分析動作，推導出的 Kit 減少（analytical-four）',
    change: '分析的 a2、a4、a5 與外部讀取的 x1 改為沒有動作；這四個是需要 analytical-four-kit 的全部動作',
    apply: doc => { for (const id of ['a2', 'a4', 'a5', 'x1']) nodeOf(doc, id).actionId = null; },
    expect: { outcome: 'ok', recipe: ['enabledKits', 'selectedSubfeatures', 'workflowRef'], delivery: [...KIT_DELIVERY, 'aov/workflow.aov.json'],
      system: [...KIT_SYSTEM, 'flow-document', 'frontend-app', 'frontend-source', 'requirements', 'validation-report'],
      kits: { added: [], removed: ['analytical-four-kit'] }, tabs: BASE_TABS.filter(tab => tab !== 'analyticalFour'), forms: SAME.forms },
    basis: 'analytical-four-kit 自帶依賴檔（torch 等，services/package/README.md「依賴檔選項」），所以依賴會變；它有多處以 try 包住的匯入，預期組裝檢查報告的 optionalImports 會少幾項（這一項把握較低）。query-traceability-kit 仍被批號查詢等動作需要。',
  },
  {
    id: 'v10-node-add-new-kit', group: '動作與 Kit', level: 'L6', title: '新增一個節點，動作是流程原本沒有的（Kit 增加，無分頁）',
    change: '管理新增 m10「查詢生產計畫」，動作「查詢生產計畫」需要 factory-core-kit',
    apply: doc => {
      const graph = graphOf(doc, 'manage');
      graph.nodes.splice(graph.nodes.length - 1, 0, newNode('m10', '查詢生產計畫', 'browse-production-plans'));
      graph.edges.push({ id: 'manage-edge-start-5', from: 'manage-start', to: 'm10' }, { id: 'manage-edge-end-8', from: 'm10', to: 'manage-end' });
      doc.layout.manage.m10 = { x: 100, y: 480 };
    },
    expect: { outcome: 'ok', recipe: ['enabledKits', 'selectedSubfeatures', 'workflowRef'], delivery: [...KIT_DELIVERY, 'aov/workflow.aov.json'],
      system: [...KIT_SYSTEM, 'flow-document', 'backend-entry', 'deployment', 'evaluator', 'requirements'],
      kits: { added: ['factory-core-kit'], removed: [] }, forms: SAME.forms },
    basis: 'factory-core-kit 沒有前端頁面（pages.json 沒有它），分頁不變；組裝時多帶求值器（assemble-system.mjs 第 182 行）、Dockerfile 多一段、system_init.py 多一段建表（deployment.mjs 的 factoryInit、evaluatorStage），並自帶依賴檔。它的結構版本檔不在 schema_migrations 目錄下，預期 plan.json 不變。',
  },
  {
    id: 'v11-manual-optional-kit', group: '選配', level: 'L6', title: '改選配：手動加選一個功能（流程不變）',
    change: '流程頁手動勾選 mod-subscription-kit（訂閱同步）；流程文件不動',
    apply: (_doc, settings) => { settings.manual = ['mod-subscription-kit']; },
    expect: { outcome: 'ok', recipe: ['enabledKits', 'selectedSubfeatures'], delivery: KIT_DELIVERY,
      system: [...KIT_SYSTEM, 'backend-entry', 'deployment', 'migration-plan', 'operations-manual'],
      kits: { added: ['mod-subscription-kit'], removed: [] }, forms: SAME.forms },
    basis: 'D217：選配功能與流程推導的 Kit 合併（catalog.ts 的 selectKits）。mod-subscription-kit 沒有分頁；有 webhook 秘密值，所以 Compose、.env 範例、部署說明、secret_files.py 與維運手冊的 MOD 段落會變（deployment.mjs、assemble-system.mjs 第 195 行）；它帶一個結構版本檔（D213），plan.json 會多一項。',
  },
  // ---- 表單 ----
  {
    id: 'v12-form-rename', group: '表單', level: 'L0', title: '改表單名稱',
    change: 'form-1「P1 擠出紀錄」改名為「P1 押出紀錄」',
    apply: doc => { formOf(doc, 'form-1').name = 'P1 押出紀錄'; },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-forms'], kits: SAME.kits, forms: { added: [], removed: [], changed: ['form-1'] },
      details: facts => [claim('form-1 的定義只有名稱改變', facts.forms['form-1']?.name === 'P1 押出紀錄')] },
    basis: 'D229：流程文件的表單隨系統包帶出，一張一個定義檔（delivered-forms.mjs），名稱取自表單名稱；表單代碼是表單識別碼，不受改名影響。',
  },
  {
    id: 'v13-field-rename', group: '表單', level: 'L0（畫面上是改名；系統包裡連檔案欄名一起變）', title: '改欄位顯示名稱',
    change: 'form-7 的 field-24「operator」改名為「作業員」',
    apply: doc => { fieldOf(doc, 'form-7', 'field-24').name = '作業員'; },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-forms'], kits: SAME.kits, forms: { added: [], removed: [], changed: ['form-7'] },
      details: facts => [
        claim('欄位鍵不變（field_24）', !!delivered(facts, 'form-7', 'field_24')),
        claim('顯示名稱變為「作業員」', delivered(facts, 'form-7', 'field_24')?.label === '作業員'),
        claim('比對上傳檔的欄名（sourceName）也變為「作業員」，舊檔的 operator 欄不再對得上', delivered(facts, 'form-7', 'field_24')?.sourceName === '作業員'),
      ] },
    basis: 'delivered-forms.mjs：欄位沒有另記「檔案中的欄名」時，sourceName 取欄位名稱（D228 只在樣本欄名前後有空白時才自動記入）。所以改名會連同上傳比對用的欄名一起改。',
  },
  {
    id: 'v14-field-add-optional', group: '表單', level: 'L2', title: '改表單欄位：加一個選填欄位',
    change: 'form-7 加 field-25「備註」（文字、選填）',
    apply: doc => { formOf(doc, 'form-7').fields.push({ id: 'field-25', name: '備註', type: 'text', required: false, isKey: false }); },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-forms'], kits: SAME.kits, forms: { added: [], removed: [], changed: ['form-7'] },
      details: facts => [claim('form-7 由 24 欄變 25 欄，新欄位選填', facts.forms['form-7']?.recordFields.length === 25 && delivered(facts, 'form-7', 'field_25')?.required === false)] },
    basis: 'D229、D214：新增選填欄位屬第一級，升級時自動發布。',
  },
  {
    id: 'v15-field-required', group: '表單', level: 'L1', title: '改表單欄位：選填改必填',
    change: 'form-7 的 field-12「lot no」改為必填',
    apply: doc => { fieldOf(doc, 'form-7', 'field-12').required = true; },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-forms'], kits: SAME.kits, forms: { added: [], removed: [], changed: ['form-7'] },
      details: facts => [claim('field_12 的 required 為 true', delivered(facts, 'form-7', 'field_12')?.required === true)] },
    basis: 'delivered-forms.mjs：required 原樣帶出。',
  },
  {
    id: 'v16-field-type', group: '表單', level: 'L3', title: '改表單欄位：改型別',
    change: 'form-7 的 field-23「Finish」由小數改為文字',
    apply: doc => { fieldOf(doc, 'form-7', 'field-23').type = 'text'; },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-forms'], kits: SAME.kits, forms: { added: [], removed: [], changed: ['form-7'] },
      details: facts => [claim('field_23 的型別為 string', delivered(facts, 'form-7', 'field_23')?.type === 'string')] },
    basis: 'delivered-forms.mjs 的 TYPES 對照（text 對 string）。組裝與併入不比對舊版定義，所以預期做得出系統包；改型別在已安裝的系統上能否升級是第二階段的事（D214：改型別需工程師）。',
  },
  {
    id: 'v17-field-key', group: '表單', level: 'L3', title: '改表單欄位：改識別欄位',
    change: 'form-7 的 field-12「lot no」勾為識別欄位（基準的 form-7 沒有識別欄位）',
    apply: doc => { fieldOf(doc, 'form-7', 'field-12').isKey = true; },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-forms'], kits: SAME.kits, forms: { added: [], removed: [], changed: ['form-7'] },
      details: facts => [claim('uniqueKeyFields 為 [field_12]', JSON.stringify(facts.forms['form-7']?.uniqueKeyFields) === '["field_12"]')] },
    basis: 'delivered-forms.mjs：isKey 的欄位鍵列入 uniqueKeyFields。',
  },
  {
    id: 'v18-field-range', group: '表單', level: 'L1', title: '改表單欄位：加上下限',
    change: 'form-7 的 field-15「Burr」加下限 0、上限 5',
    apply: doc => { fieldOf(doc, 'form-7', 'field-15').validation = { minimum: 0, maximum: 5 }; },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-forms'], kits: SAME.kits, forms: { added: [], removed: [], changed: ['form-7'] },
      details: facts => [claim('field_15 帶 min "0"、max "5"', delivered(facts, 'form-7', 'field_15')?.min === '0' && delivered(facts, 'form-7', 'field_15')?.max === '5')] },
    basis: 'delivered-forms.mjs：數字欄位的上下限以十進位文字帶出（契約 13.2）。',
  },
  {
    id: 'v19-field-maxlength', group: '表單', level: 'L1', title: '改表單欄位：加最大長度',
    change: 'form-7 的 field-24「operator」加最大長度 20',
    apply: doc => { fieldOf(doc, 'form-7', 'field-24').validation = { maxLength: 20 }; },
    expect: { outcome: 'merge-failed', message: '最大長度' },
    basis: 'Composer 允許文字欄位設最大長度（workflowGraph.ts 的 rulesFor），但系統的欄位定義沒有這種規則；D229 決定拒絕而不是默默丟掉（delivered-forms.mjs 的 UNSUPPORTED_RULES = refuse）。預期交付包做得出來、組裝成功，併入時被拒。',
  },
  {
    id: 'v20-form-add', group: '表單', level: 'L2', title: '新增表單',
    change: '新增 form-16「批號查詢紀錄」（2 欄），指派給查詢的 q3',
    apply: doc => {
      doc.forms.push({ id: 'form-16', name: '批號查詢紀錄', fields: [
        { id: 'field-1', name: 'lot no', type: 'text', required: false, isKey: true }, { id: 'field-2', name: '查詢時間', type: 'text', required: false, isKey: false }] });
      nodeOf(doc, 'q3').formId = 'form-16';
    },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-forms'], kits: SAME.kits, forms: { added: ['form-16'], removed: [], changed: [] } },
    basis: 'D229：每張表單一個定義檔。節點的動作不需要表單時仍可擁有表單（workflowGraph.ts 的 nodeErrors 只檢查「需要而沒有」）。',
  },
  {
    id: 'v21-form-delete-only', group: '表單', level: 'L3（刪除整張表單；分級表沒有明列）', title: '刪除表單（節點留著）',
    change: '刪除 form-13，上傳的 u17「取消匯入工作」不再有表單',
    apply: doc => { doc.forms = doc.forms.filter(/** @param {any} f */ f => f.id !== 'form-13'); nodeOf(doc, 'u17').formId = null; },
    expect: { outcome: 'composer-blocked', message: '需要一張已建立欄位的標準表單' },
    basis: 'u17 的動作「取消匯入」需要表單（config/actions.json 的 needs: form）；workflowGraph.ts 的 nodeErrors 會擋下，交付包不產生。',
  },
  {
    id: 'v22-node-delete-with-form', group: '表單', level: 'L5 加 L3（節點與它的表單一起刪）', title: '刪除一個節點連同它的表單',
    change: '刪除上傳的 u17「取消匯入工作」、它的連線與 form-13',
    apply: doc => {
      const graph = graphOf(doc, 'upload');
      graph.nodes = graph.nodes.filter(/** @param {any} n */ n => n.id !== 'u17');
      graph.edges = graph.edges.filter(/** @param {any} e */ e => e.from !== 'u17' && e.to !== 'u17');
      delete doc.layout.upload.u17;
      doc.forms = doc.forms.filter(/** @param {any} f */ f => f.id !== 'form-13');
    },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-forms'], kits: SAME.kits, forms: { added: [], removed: ['form-13'], changed: [] } },
    basis: '「取消匯入」是 u17 獨有的動作，但它要的能力由 import-pipeline-kit 提供，該 Kit 仍被「匯入工作追蹤」需要，所以 Kit 不變；系統包少一個定義檔。已安裝系統上那張表單會怎樣是第二階段的事。',
  },
  {
    id: 'v23-relation-add', group: '表單關聯', level: '分級表沒有明列（D256 起會進系統）', title: '改表單關聯：新增一條已確認的關聯',
    change: 'form-1 的「LOT NO.」連到 form-3 的「Semi-finished productsLOT NO」（都是文字）',
    apply: doc => { doc.relations.push({ id: 'relation-1', kind: 'shared-key', from: { formId: 'form-1', fieldId: 'field-1' }, to: { formId: 'form-3', fieldId: 'field-3' }, origin: 'user', confirmed: true }); },
    expect: { outcome: 'ok', ...DOC, system: [...DOC.system, 'delivered-form-links'], ...SAME },
    basis: 'D256：已確認的關聯隨系統包帶出，整組一個檔（delivered-forms.mjs 的 deliveredLinks，backend/app/form_links_delivered/form-links.json），安裝時寫成系統的表單關聯。基準已選 station-data-link-kit、沒有關聯，系統包的關聯檔是空清單；所以預期這一個檔的內容改變（多一條關聯），其餘與基準相同。D256 之前的預期是「只留在流程規格裡，系統包與基準相同」（2026-12-02 的結果檔記的是那時的行為）。',
  },
  // ---- 參數與設定 ----
  {
    id: 'v24-param-number', group: '動作參數', level: 'L4', title: '改動作參數（數字）',
    change: '查詢的 q5「依收卷機編號追溯」的收卷機編號由 1 改為 2',
    apply: doc => { nodeOf(doc, 'q5').params.winderNumber = 2; },
    expect: { outcome: 'ok', ...DOC, ...SAME },
    basis: '動作參數只存在流程規格；組裝程式不讀（Claude outputs 的收斂草案 A2 第 24 點）。',
  },
  {
    id: 'v25-param-boolean', group: '動作參數', level: 'L4', title: '改動作參數（開關）',
    change: '上傳的 u3「建立匯入工作並驗證」的「允許重複檔案」設為是',
    apply: doc => { nodeOf(doc, 'u3').params.allowDuplicate = true; },
    expect: { outcome: 'ok', ...DOC, ...SAME },
    basis: '同上；產出系統是否允許重複由上傳當下的請求決定，不讀流程規格。',
  },
  {
    id: 'v26-subfeature-deselect', group: '選配', level: 'L4（設定值；語意上是減功能）', title: '改子功能：取消勾選一個子功能',
    change: 'logs-ops-kit 取消「清理與下載」（cleanup-and-download）',
    apply: (_doc, settings) => {
      settings.patch = /** @param {any} recipe */ recipe => ({ ...recipe, selectedSubfeatures: { ...recipe.selectedSubfeatures,
        'logs-ops-kit': recipe.selectedSubfeatures['logs-ops-kit'].filter(/** @param {string} id */ id => id !== 'cleanup-and-download') } });
    },
    expect: { outcome: 'ok', recipe: ['selectedSubfeatures'], delivery: ['config/system.recipe.json'], system: ['recipe'], ...SAME },
    basis: '組裝程式不讀 selectedSubfeatures（assemble-system.mjs 只用 enabledKits、frontendNavigation、name、recipeVersion）。logs-ops-kit 的流程描述只有 log-list 掛子功能，所以功能流程總表不變；手冊只列已選子功能的設定項目，而這個 Kit 沒有設定項目，所以手冊不變。',
  },
  {
    id: 'v27-subfeature-option', group: '選配', level: 'L4', title: '改子功能選項',
    change: 'query-traceability-kit 的批號查詢，把結果表「lot」欄的顯示名稱改為「批次號碼」',
    apply: (_doc, settings) => {
      settings.patch = /** @param {any} recipe @param {any} context */ (recipe, { catalog }) => {
        const key = 'query-traceability-kit::lot-query';
        const kit = catalog.kits.find(/** @param {any} k */ k => k.id === 'query-traceability-kit');
        // 與畫面寫入的形狀相同（KitPreview.tsx）：值加上當時的 Kit 與 UI 定義版本。
        return { ...recipe, selectedSubfeatureOptions: { ...recipe.selectedSubfeatureOptions, [key]: { 'lot-label': '批次號碼' } },
          uiOverrides: { ...recipe.uiOverrides, [key]: { kitVersion: kit.version, schema_version: catalog.definitions['query-traceability-kit'].schema_version } } };
      };
    },
    expect: { outcome: 'ok', recipe: ['selectedSubfeatureOptions', 'uiOverrides'], delivery: ['config/system.recipe.json'], system: ['recipe'], ...SAME },
    basis: '子功能選項只有 Composer 的預覽讀；組裝程式不讀，產出系統的查詢頁是 Kit 自己的前端原始碼。手冊刻意不讀覆寫值（manual.ts 的註解）。',
  },
  {
    id: 'v28-production-settings', group: '選配', level: 'L4', title: '改生產設定（批號格式與產品規格）',
    change: '加一個批號格式「{日期}_{流水號}」與一個產品規格（檢驗欄位 form-3 的厚度上限、250 至 400 μm）',
    apply: (_doc, settings) => {
      settings.patch = /** @param {any} recipe */ recipe => ({ ...recipe, productionSettings: { version: 1,
        formats: [{ id: 'fmt-1', name: '半成品批號', pattern: '{日期}_{流水號}' }], defaultFormatId: 'fmt-1',
        products: [{ id: 'PR04', name: 'PR04 產品', formatId: 'fmt-1', formId: 'form-3', fieldId: 'field-15', lower: 250, upper: 400, unit: 'μm' }] } });
    },
    expect: { outcome: 'ok', recipe: ['productionSettings'], delivery: ['config/system.recipe.json'], system: ['recipe'], ...SAME },
    basis: 'UT 實跑紀錄第 1 節與走查文件第 5 節第 6 項已記：批號格式與產品規格沒有帶進產出系統；組裝程式不讀 productionSettings。',
  },
  {
    id: 'v29-tab-order', group: '分頁順序', level: 'L0', title: '改分頁順序',
    change: '把「檔案上傳」分頁移到第一個',
    apply: (_doc, settings) => {
      settings.patch = /** @param {any} recipe @param {any} context */ (recipe, { navigation, pages }) => {
        const entries = navigation.orderPages(pages, navigation.assemblyOrder(recipe.enabledKits));
        const upload = entries.find(/** @param {any} entry */ entry => entry.page.id === 'upload');
        return { ...recipe, frontendNavigation: navigation.navigationOf([upload, ...entries.filter(/** @param {any} entry */ entry => entry !== upload)]) };
      };
    },
    expect: { outcome: 'ok', recipe: ['frontendNavigation'], delivery: ['config/system.recipe.json'], system: ['frontend-app', 'recipe'],
      kits: SAME.kits, tabs: ['upload', ...BASE_TABS.filter(tab => tab !== 'upload')], forms: SAME.forms },
    basis: 'D224、D225：分頁順序寫在系統設定檔的 frontendNavigation，組裝時決定前端的 App.tsx（frontend.mjs 的 selectedPages 與 appSource）；其他檔案不受影響。',
  },
];
