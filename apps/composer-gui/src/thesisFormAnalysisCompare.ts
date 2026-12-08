import { deriveKits } from '../../../libs/ui-runtime/actions';
import type { ActionCatalog, KitRegistry } from '../../../libs/ui-runtime/registry';
import { logicsToCanvas } from './thesisAovCase';
import type { SourceFlow, StepCoverage } from './thesisFormAnalysisCase';
import { exportAovGraphDraft, graphActionIds, type AovGraphDocument, type GraphNode } from './workflowGraph';

// 論文主案例的使用前後比較：同一個來源系統（Form-analysis），使用前是把原系統的步驟照實畫成 AoV（不帶任何 Kit 動作），
// 使用後是在 Composer 上以 AoV 加 Kit 建出、隨交付包輸出的流程。analytical-four 的生產邏輯不在比較範圍內，先移除。

/** 使用前：凍結清單的 52 步、同樣的生產邏輯與連線，但每個節點都是業務節點，沒有動作、表單與設定。 */
export function sourceToBefore(flow: SourceFlow): AovGraphDocument {
  return logicsToCanvas(flow.factory, flow.logics.map(logic => ({ ...logic, nodes: logic.nodes.map(node => ({ id: node.id, name: node.name, actionId: null })) })));
}

/** 從交付包的流程移除一個生產邏輯（含其子流程、版面、只被它的節點使用的表單與相關關聯）。找不到時大聲失敗。 */
export function withoutLogic(doc: AovGraphDocument, graphId: string): AovGraphDocument {
  if (!doc.factories.some(f => f.logicGraphIds.includes(graphId))) throw new Error(`流程沒有生產邏輯 ${graphId}。`);
  const removed = new Set<string>();
  const pending = [graphId];
  while (pending.length) {
    const id = pending.pop()!;
    if (removed.has(id)) continue;
    removed.add(id);
    const graph = doc.graphs.find(g => g.id === id);
    if (!graph) throw new Error(`流程缺少圖 ${id}。`);
    pending.push(...graph.nodes.flatMap(n => n.childGraphId ? [n.childGraphId] : []));
  }
  const graphs = doc.graphs.filter(g => !removed.has(g.id));
  const gone = new Set([...removed, ...doc.graphs.filter(g => removed.has(g.id)).flatMap(g => g.nodes.map(n => n.id))]);
  const usedForms = new Set(graphs.flatMap(g => g.nodes.flatMap(n => n.formIds)));
  const forms = doc.forms.filter(f => usedForms.has(f.id));
  const formIds = new Set(forms.map(f => f.id));
  const layout = Object.fromEntries(Object.entries(doc.layout).filter(([id]) => !gone.has(id)));
  return {
    ...doc,
    factories: doc.factories.map(f => ({ ...f, logicGraphIds: f.logicGraphIds.filter(id => id !== graphId) })),
    graphs, layout, forms,
    relations: doc.relations.filter(r => formIds.has(r.from.formId) && formIds.has(r.to.formId)),
  };
}

/** 凍結清單第 2 節各步驟的「入口」欄。X 列（供外部程式讀取）沒有入口欄，記為沒有畫面。 */
export function inventoryEntries(markdown: string): Record<string, string> {
  const start = markdown.indexOf('\n## 2.'), end = markdown.indexOf('\n## 3.');
  if (start < 0 || end < start) throw new Error('凍結清單找不到第 2 節。');
  const entries: Record<string, string> = {};
  let previous = '';
  for (const line of markdown.slice(start, end).split(/\r?\n/)) {
    const cells = line.split('|').slice(1, -1).map(c => c.trim());
    if (!/^[PLUQAMX]\d+$/.test(cells[0] ?? '')) continue;
    if (cells[0] in entries) throw new Error(`凍結清單的步驟 ${cells[0]} 出現兩次。`);
    // 清單以「同上」「同 U3」省略重複的入口，這裡展開成實際的入口。
    const cell = cells[0].startsWith('X') ? '沒有畫面（供外部程式呼叫）' : cells[2];
    const same = /^同\s*([PLUQAMX]\d+)$/.exec(cell);
    const value = cell === '同上' ? previous : same ? entries[same[1]] : cell;
    if (!value) throw new Error(`凍結清單步驟 ${cells[0]} 的入口「${cell}」找不到所指的步驟。`);
    entries[cells[0]] = previous = value;
  }
  return entries;
}

export interface Tab { id: string; label: string; kit?: string }
export interface CompareInput {
  flow: SourceFlow & { source: Record<string, string> };
  /** 凍結清單第 2 節每一步的「入口」，以步驟代號為鍵。 */
  entries: Record<string, string>;
  after: AovGraphDocument;
  catalog: ActionCatalog;
  registry: KitRegistry[];
  kitNames: Record<string, string>;
  /** 交付包的系統設定檔中、移除 analytical-four 後剩下的功能。 */
  recipeKits: string[];
  sourceTabs: Tab[];
  afterTabs: Tab[];
  exclusions: { scenario: string; path: string; baseline: number; candidate?: number; anyCandidate?: boolean; reason: string }[];
}

const COVERAGE: Record<StepCoverage, string> = {
  action: '有對應動作', partial: '部分對應', none: '沒有對應動作', browser: '只在瀏覽器內',
};

export function compareFormAnalysis(input: CompareInput) {
  const { flow, after, catalog, registry } = input;
  const afterNodes = new Map(after.graphs.flatMap(g => g.nodes.filter(n => n.kind === 'node').map(n => [n.id, { node: n, logic: g.name }] as const)));
  const steps = flow.logics.flatMap(logic => logic.nodes.map(node => ({ logic: logic.name, ...node })));
  const problems: string[] = [];
  for (const step of steps) {
    const found = afterNodes.get(step.id);
    if (!found) { problems.push(`使用後沒有步驟 ${step.step} 的節點。`); continue; }
    if (found.node.name !== step.name) problems.push(`步驟 ${step.step} 的名稱不同：${step.name} 與 ${found.node.name}。`);
    if (found.node.actionId !== step.actionId) problems.push(`步驟 ${step.step} 的動作不同：${step.actionId} 與 ${found.node.actionId}。`);
    if (!input.entries[step.step]) problems.push(`凍結清單沒有步驟 ${step.step} 的入口。`);
  }
  for (const id of afterNodes.keys()) if (!steps.some(s => s.id === id)) problems.push(`使用後多了節點 ${id}，不在凍結清單內。`);
  // 兩邊的先後連線必須一樣：使用 AoV 加 Kit 不改變步驟順序，只替步驟綁上功能。
  const edgeKey = (from: string, to: string) => `${from}>${to}`;
  const beforeEdges = new Set(flow.logics.flatMap(l => l.edges.map(e => edgeKey(e.from, e.to))));
  const afterEdges = new Set(after.graphs.flatMap(g => g.edges.filter(e => afterNodes.has(e.from) && afterNodes.has(e.to)).map(e => edgeKey(e.from, e.to))));
  for (const key of beforeEdges) if (!afterEdges.has(key)) problems.push(`使用後少了連線 ${key}。`);
  for (const key of afterEdges) if (!beforeEdges.has(key)) problems.push(`使用後多了連線 ${key}。`);
  if (problems.length) throw new Error(problems.join(' '));

  const actionName = (id: string) => catalog.actions.find(a => a.id === id)?.name ?? id;
  const formName = (id: string) => after.forms.find(f => f.id === id)?.name ?? id;
  const fieldName = (at: { formId: string; fieldId: string }) => after.forms.find(f => f.id === at.formId)?.fields.find(x => x.id === at.fieldId)?.name ?? at.fieldId;
  const derived = deriveKits(graphActionIds(after), catalog, registry);
  const kitName = (id: string) => input.kitNames[id] ?? id;
  const kitsOfAction = (actionId: string) => derived.kits.filter(k => k.reasons.some(x => x.kind !== 'dependency' && x.actionId === actionId)).map(k => k.kitId);
  const rows = steps.map(step => {
    const node = afterNodes.get(step.id)!.node as GraphNode;
    return {
      step: step.step, logic: step.logic, name: step.name, entry: input.entries[step.step],
      coverage: step.coverage as StepCoverage, actionId: node.actionId,
      action: node.actionId ? actionName(node.actionId) : '',
      kits: node.actionId ? kitsOfAction(node.actionId).map(kitName) : [],
      form: node.formIds.map(formName).join('、'),
      params: Object.keys(node.params),
    };
  });
  const derivedIds = derived.kits.map(k => k.kitId);
  return {
    logics: flow.logics.map(logic => {
      const graph = after.graphs.find(g => g.id === logic.id);
      const working = graph?.nodes.filter(n => n.kind === 'node') ?? [];
      return { name: logic.name, nodes: logic.nodes.length, edges: logic.edges.length,
        actions: working.filter(n => n.actionId).length, forms: working.reduce((sum, n) => sum + n.formIds.length, 0), params: working.reduce((sum, n) => sum + Object.keys(n.params).length, 0) };
    }),
    rows,
    coverage: (Object.keys(COVERAGE) as StepCoverage[]).map(kind => ({ kind, label: COVERAGE[kind], steps: rows.filter(r => r.coverage === kind).map(r => r.step) })),
    actions: [...new Set(rows.flatMap(r => r.action ? [r.action] : []))],
    derived: derived.kits.map(k => ({ id: k.kitId, name: kitName(k.kitId),
      steps: rows.filter(row => k.reasons.some(x => x.kind !== 'dependency' && x.actionId === row.actionId)).map(row => row.step),
      viaKits: [...new Set(k.reasons.flatMap(x => x.kind === 'dependency' ? [kitName(x.fromKit)] : []))] })),
    recipeOnly: input.recipeKits.filter(id => !derivedIds.includes(id)).map(kitName),
    gaps: derived.gaps.map(g => g.message),
    forms: after.forms.map(f => ({ name: f.name, fields: f.fields.length,
      nodes: after.graphs.flatMap(g => g.nodes.filter(n => n.formIds.includes(f.id)).map(n => `${n.id.toUpperCase()} ${n.name}`)) })),
    relations: after.relations.map(r => `${formName(r.from.formId)}的「${fieldName(r.from)}」對${formName(r.to.formId)}的「${fieldName(r.to)}」（${r.origin === 'user' ? '手動建立' : '系統提出'}）`),
    exclusions: [...new Map(input.exclusions.map(e => [e.reason, e.reason])).keys()].map(reason => ({
      reason, scenarios: [...new Set(input.exclusions.filter(e => e.reason === reason).map(e => e.scenario))],
      codes: [...new Set(input.exclusions.filter(e => e.reason === reason).map(e => `${e.baseline} 對 ${e.anyCandidate ? '不定' : e.candidate}`))] })),
  };
}

// 「沒有對應動作」各步在產出系統裡到底有沒有這個行為。2026-12-06 依 S4 三次執行與讀程式核對，
// 依據在 docs/thesis-case/form-analysis-compare/seven-steps-recheck.md；不是程式算得出來的，所以寫在這裡。
type RecheckKind = 'present' | 'deliberate' | 'absent';
const RECHECK_KINDS: RecheckKind[] = ['present', 'deliberate', 'absent'];
const RECHECK_LABEL: Record<RecheckKind, string> = {
  present: '產出系統有這個行為，只是沒有動作可綁', deliberate: '事先決定不重做', absent: '產出系統確實沒有',
};
const RECHECK: Record<string, RecheckKind> = {
  P0: 'present', L2: 'present', L7: 'deliberate', Q7: 'absent', M7: 'absent', M8: 'absent', X2: 'absent',
};

export function renderFormAnalysisComparison(input: CompareInput): string {
  const r = compareFormAnalysis(input);
  const cell = (value: string | number) => String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
  const table = (headers: string[], rows: (string | number)[][]) => [headers, headers.map(() => '---'), ...rows]
    .map(row => `| ${row.map(cell).join(' | ')} |`).join('\n');
  const total = (key: 'nodes' | 'edges' | 'actions' | 'forms' | 'params') => r.logics.reduce((sum, l) => sum + l[key], 0);
  const tabs = (list: Tab[]) => list.map(t => t.label).join('、');
  const count = (...kinds: StepCoverage[]) => r.coverage.filter(c => kinds.includes(c.kind)).reduce((sum, c) => sum + c.steps.length, 0);
  const noneRows = r.rows.filter(row => row.coverage === 'none');
  const unchecked = noneRows.filter(row => !(row.step in RECHECK)).map(row => row.step);
  if (unchecked.length) throw new Error(`沒有對應動作的步驟缺少核對結果：${unchecked.join('、')}`);
  const recheck = (kind: RecheckKind) => noneRows.filter(row => RECHECK[row.step] === kind);
  const list = (...kinds: StepCoverage[]) => r.rows.filter(row => kinds.includes(row.coverage)).map(row => `${row.step} ${row.name}`).join('、');
  return [
    '# Form-analysis 使用 AoV 加 Kit 前後比較',
    [
      '比較對象是同一個來源系統 Form-analysis-server-specify-kit（以下稱來源系統）的兩份 AoV：',
      '',
      '- **使用前**（`form-analysis-before.aov.json`）：把來源系統原本的流程照實轉成 AoV。節點與先後連線只取自已凍結的 `docs/thesis-source-inventory.md` 第 2 節（52 步），每個節點都是業務節點，沒有綁定任何 Kit 動作、表單或設定。',
      '- **使用後**（`form-analysis-after.aov.json`）：在 Composer 上以 AoV 加 Kit 建出、隨設定交付包輸出的流程（`docs/verification/composer-walkthrough-source-system` 的交付包），移除 analytical-four 的生產邏輯「製造數據分析」與它的節點。',
      '',
      '兩份的節點與先後連線相同（產生時逐一核對，不同就失敗），差異在於使用後替步驟綁上功能、表單與設定。本文件的表格都由程式從兩份檔案與凍結清單算出；第 8 節的行為差異取自 `form-analysis-exclusions.json`，是先前對組裝並部署的產出系統做比對時記下的，本次沒有重新執行。',
    ].join('\n'),
    '## 1. 結構',
    '節點數只計工作節點，不含開始與結束；連線只計工作節點之間的先後連線。使用前每一欄的動作、表單、設定都是 0。',
    table(['生產邏輯', '節點', '連線', '使用後有動作的節點', '使用後有表單的節點', '使用後填入的設定'],
      [...r.logics.map(l => [l.name, l.nodes, l.edges, l.actions, l.forms, l.params]), ['合計', total('nodes'), total('edges'), total('actions'), total('forms'), total('params')]]),
    '## 2. 對應程度',
    '「對應程度」是凍結時讀程式碼的判斷（`form-analysis-source.json` 的 coverage），不是實測結果。',
    table(['對應程度', '步驟數', '步驟'], r.coverage.map(c => [c.label, c.steps.length, c.steps.join('、') || '無'])),
    [
      '2026-12-06 以三次行為等價執行（S4）的結果重新核對過這張表（`seven-steps-recheck.md`）。步驟數不變，但要連同下面兩點一起讀：',
      '',
      `- 「${COVERAGE.none}」不等於產出系統沒有這個行為。這 ${count('none')} 步核對後分成三類，見下表。`,
      `- 「${COVERAGE.partial}」的 ${count('partial')} 步中，Q6 修改紀錄在實測中沒有成功過（一般使用者得到 403，管理者得到 404），M9 查詢稽核事件三種身分都得到 403（路由存在，是安裝後的授權讓這些身分用不到）；M3、M4 的支持偏弱。程式存在，所以不等於系統沒有，但這四步的「部分對應」沒有被實測證實。`,
      '- Q6 得到 404 的原因（2026-12-07 以內建管理者實測）：修改入口依表單代碼找表單，P1、P3 在產出系統沒有這個代碼的表單，回 404「找不到表單」；P2 是安裝時發布的表單，回 409，要求改走已發布表單的修改入口。三道製程的紀錄都不能經來源對應的這個入口修改，換成內建管理者也一樣。',
    ].join('\n'),
    table(['核對結果', '步驟數', '步驟'], RECHECK_KINDS.map(kind => [RECHECK_LABEL[kind], recheck(kind).length, recheck(kind).map(row => `${row.step} ${row.name}`).join('、') || '無'])),
    'S4 用的身分都不是內建管理者，路徑不在入口目錄時一律得到 403，所以 S4 的 403 不能證明路由不存在。2026-12-07 把同一份交付包原樣安裝後，以內建管理者身分照來源的路徑各送一次：Q7 的修改歷史、M7 的 7 個讀取路徑、M8 的 6 個寫入路徑、X2 的 2 個路徑都回 404，與不存在的路徑相同；對照用的原因代碼、稽核事件、X1 的路徑回 200。「產出系統確實沒有」的四步因此有實測支持。限制：M8 的 13 個寫入路徑只送了 6 個。',
    `使用後共用到 ${r.actions.length} 個不同的動作：${r.actions.join('、')}。`,
    '## 3. 逐步對照',
    '「來源入口」是來源系統中使用者做這一步的地方（凍結清單第 2 節的「入口」欄）；「使用後」三欄是 Composer 流程中這一步綁定的動作、提供它的功能（Kit）與表單。',
    table(['步驟', '生產邏輯', '名稱', '來源入口', '對應程度', '使用後的動作', '提供的功能', '使用後的表單', '使用後的設定'],
      r.rows.map(row => [row.step, row.logic, row.name, row.entry, COVERAGE[row.coverage], row.action || '（業務節點）', row.kits.join('、') || '—', row.form || '—', row.params.join('、') || '—'])),
    '## 4. 功能的組成',
    '來源系統是一套前後端一體的程式，所有步驟都在同一份程式碼裡，沒有「功能」的劃分。使用後由 Composer 依流程節點的動作推導出需要的功能（與畫面「流程所需功能」相同的推導），每項列出是哪幾步需要它。',
    table(['功能', '直接需要它的步驟', '因其他功能而帶入'], r.derived.map(k => [k.name, k.steps.join('、') || '—', k.viaKits.join('、') || '—'])),
    `交付包的系統設定檔中，不是由流程推導、而是 Composer 必帶的功能：${r.recipeOnly.join('、') || '無'}。`,
    r.gaps.length ? `推導時的缺口（尚無完整驗證資料）：\n\n${r.gaps.map(g => `- ${g}`).join('\n')}` : '推導沒有缺口。',
    '## 5. 表單',
    '來源系統的 P1、P2、P3 三種表單寫在程式裡，上傳時依檔名判定種類（U2）。使用後每個需要表單的節點各有一張表單，由去識別化後的樣本推測欄位；同一種版面因此出現多張。',
    table(['使用後的表單', '欄位數', '使用的節點'], r.forms.map(f => [f.name, f.fields, f.nodes.join('、')])),
    `表單之間的關聯：${r.relations.join('；') || '無'}。來源系統以程式比對批號（P1 對 P2、P2 加卷號對 P3），使用後只表達了 P1 對 P2 這一條；P2 與 P3 之間要「批號加卷號」兩欄才對得起來，一欄對一欄的關聯表達不了。`,
    '## 6. 執行時才有值的設定',
    '使用後有些動作在流程中就要求填寫參數（工作編號、紀錄編號、關鍵字、產品編號等）。這些值在來源系統是使用者操作當下才產生的，在 Composer 只能填佔位文字（「執行時取得」或 1）才能通過步驟 01。各步驟填入的設定見第 3 節最後一欄。',
    '## 7. 分頁',
    table(['', '分頁'], [
      ['來源系統', tabs(input.sourceTabs)],
      ['使用後', tabs(input.afterTabs)],
    ]),
    '使用後的分頁取交付包設定的順序，只列由第 4 節的功能帶入的分頁。來源系統的場域管理、管理者兩個分頁在使用後沒有對應的頁面：使用者管理由「入口與使用權限」提供但沒有分頁，站點設定（M7、M8）沒有動作。使用後多了編輯原因管理、通用表格與資料流管理，是動作所需的功能一併帶入的頁面。',
    ...(r.derived.some(k => k.id === 'analytical-four-kit') ? [`移除生產邏輯「製造數據分析」之後，功能「${input.kitNames['analytical-four-kit'] ?? 'analytical-four-kit'}」與它的分頁仍在：來源系統自己的分析步驟（${r.derived.find(k => k.id === 'analytical-four-kit')!.steps.join('、')}）綁到的動作由它提供。來源的「資料分析」分頁在使用後由這個分頁承接，畫面與來源不同。`] : []),
    '## 8. 行為差異（產出系統比對時已列入排除清單）',
    '以下是先前把使用後組裝出的系統與來源系統逐項比對時，事先寫定並經 user 決定的差異；比對時兩邊的回應碼不同但不算失敗。',
    table(['差異', '來源對產出系統的回應碼', '涉及的比對情境'], r.exclusions.map(e => [e.reason, e.codes.join('、'), e.scenarios.join('、')])),
    '## 9. 判讀與限制',
    [
      `- 使用 AoV 加 Kit 沒有改變步驟與順序：${total('nodes')} 步與 ${total('edges')} 條連線兩邊相同。差異集中在「每一步由誰提供」：使用前全部由同一份程式處理，使用後 ${count('action', 'partial')} 步綁到 Kit 的動作（其中 ${count('partial')} 步只部分對應），其餘 ${count('none', 'browser')} 步沒有對應動作，只能作為說明用的業務節點。`,
      `- 沒有對應動作的步驟分兩類。只發生在瀏覽器內、來源也沒有後端請求的 ${count('browser')} 步：${list('browser')}。沒有動作可綁的 ${count('none')} 步並不都是功能缺口（第 2 節的核對）：${RECHECK_KINDS.map(kind => `${RECHECK_LABEL[kind]}的 ${recheck(kind).length} 步是 ${recheck(kind).map(row => `${row.step} ${row.name}`).join('、')}`).join('；')}。第一類是套在整個系統上的規則，不是可以綁到節點的操作。`,
      '- 使用後多出的內容（表單、關聯、設定、功能清單、分頁順序）是交付時要用的資料；來源系統把這些寫在程式裡，所以使用前的 AoV 無從表達。',
      '- 「綁到某個動作」只表示 Composer 把節點對應到 Kit 的功能，不表示行為與來源相同；行為的比對是第 8 節與 S1 至 S6 的範圍。',
      '- 使用前的 AoV 是依凍結清單轉成的，不是執行來源系統錄下的；清單本身是讀程式碼的結果。',
    ].join('\n'),
    '## 10. 來源',
    table(['項目', '內容'], Object.entries(input.flow.source)),
    '本文件與 `form-analysis-before.aov.json`、`form-analysis-after.aov.json` 由 `apps/composer-gui/src/thesisFormAnalysisCompare.test.ts` 產生。更新：在專案根目錄以 THESIS_CASE_UPDATE=1 執行 `npx vitest run --configLoader native thesisFormAnalysisCompare.test.ts`；一般 `npm test` 會檢查三個產生檔是否過期。',
  ].join('\n\n') + '\n';
}

export const exportCase = (doc: AovGraphDocument) => exportAovGraphDraft(doc) + '\n';
