import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import flow from '../../../docs/thesis-case/form-analysis-source.json';
import exclusions from '../../../docs/thesis-case/form-analysis-exclusions.json';
import recipe from '../../../docs/thesis-case/form-analysis-compare/delivery-system.recipe.json';
import { deriveKits } from '../../../libs/ui-runtime/actions';
import { flows, selectKits } from './catalog';
import { importAny } from './importAny';
import { catalog } from './previewCatalog';
import { registry } from './registryData';
import { exportCase, inventoryEntries, renderFormAnalysisComparison, sourceToBefore, withoutLogic, type CompareInput, type Tab } from './thesisFormAnalysisCompare';
import { actionCatalog } from './workflow';
import { exportAovGraphDraft, graphActionIds, importAovGraph, type AovGraphDocument } from './workflowGraph';

const repo = path.resolve(__dirname, '../../..');
const read = (file: string) => readFileSync(path.join(repo, file), 'utf8').replace(/\r\n/g, '\n');
// 交付包原樣解出的流程（校驗碼與交付包內 package-manifest.json 記載的相同，見 README）。
const delivery = importAovGraph(read('docs/thesis-case/form-analysis-compare/delivery-workflow.aov.json')).value;
const A4_LOGIC = 'graph-1';
const after = withoutLogic(delivery, A4_LOGIC);
const before = sourceToBefore(flow);
const entries = inventoryEntries(read('docs/thesis-source-inventory.md'));

// 來源系統的分頁：凍結清單第 3.3 節。
const SOURCE_TABS: Tab[] = ['登入', '檔案上傳', '資料查詢', '資料分析', '場域管理', '管理者', 'Developer Logs'].map(label => ({ id: label, label }));
// 產出系統分頁的畫面名稱（各 Kit 前端的文字），只列這份交付包用到的。
const TAB_LABELS: Record<string, string> = {
  upload: '檔案上傳', query: '資料查詢', analyticalFour: '製造數據分析', editReasons: '編輯原因管理', forms: '通用表格', dataflows: '資料流管理', logs: '日誌',
};

function input(): CompareInput {
  const derivedIds = deriveKits(graphActionIds(after), actionCatalog, registry).kits.map(k => k.kitId);
  const enabled = selectKits(catalog.kits, [], [], flows, derivedIds).enabledKits;
  return {
    flow, entries, after, catalog: actionCatalog, registry,
    kitNames: Object.fromEntries(catalog.kits.map(k => [k.id, k.displayName])),
    recipeKits: enabled, sourceTabs: SOURCE_TABS,
    afterTabs: recipe.frontendNavigation.filter(t => enabled.includes(t.kit)).map(t => {
      if (!TAB_LABELS[t.tab]) throw new Error(`分頁 ${t.tab} 沒有畫面名稱。`);
      return { id: t.tab, label: TAB_LABELS[t.tab], kit: t.kit };
    }),
    exclusions,
  };
}

describe('使用前：來源系統照實轉成的 AoV', () => {
  it('有凍結清單的 52 步，而且沒有任何 Kit 動作、表單或設定', () => {
    const working = before.graphs.flatMap(g => g.nodes.filter(n => n.kind === 'node'));
    expect(working).toHaveLength(52);
    expect(working.every(n => n.actionId === null && n.formIds.length === 0 && Object.keys(n.params).length === 0)).toBe(true);
    expect(before.forms).toEqual([]);
    expect(before.relations).toEqual([]);
    expect(importAny(exportAovGraphDraft(before))).toEqual({ value: before, notices: [] });
  });
});

describe('使用後：Composer 上以 AoV 加 Kit 建出的流程', () => {
  it('只移除 analytical-four 的生產邏輯，其餘六個邏輯、15 張表單與 1 條關聯原樣保留', () => {
    expect(delivery.graphs.find(g => g.id === A4_LOGIC)?.name).toBe('製造數據分析');
    expect(after.factories[0].logicGraphIds).toEqual(['login', 'upload', 'query', 'analysis', 'manage', 'external']);
    expect(after.graphs.map(g => g.id)).toEqual(['login', 'upload', 'query', 'analysis', 'manage', 'external']);
    for (const graph of after.graphs) expect(graph).toEqual(delivery.graphs.find(g => g.id === graph.id));
    expect(after.forms).toEqual(delivery.forms);
    expect(after.relations).toEqual(delivery.relations);
    expect(Object.keys(after.layout)).toEqual(Object.keys(delivery.layout).filter(id => id !== A4_LOGIC));
    expect(importAny(exportAovGraphDraft(after))).toEqual({ value: after, notices: [] });
  });

  it('移除一個邏輯時，只被它用到的表單與關聯一起移除，找不到邏輯時失敗', () => {
    const small: AovGraphDocument = { ...delivery, factories: [{ id: 'f', name: 'f', logicGraphIds: ['a', 'b'] }],
      graphs: [
        { id: 'a', name: 'A', nodes: [{ ...delivery.graphs[1].nodes[3], id: 'a1', formIds: ['fa'], childGraphId: null }], edges: [] },
        { id: 'b', name: 'B', nodes: [{ ...delivery.graphs[1].nodes[3], id: 'b1', formIds: ['fb'], childGraphId: 'c' }], edges: [] },
        { id: 'c', name: 'C', nodes: [{ ...delivery.graphs[1].nodes[3], id: 'c1', formIds: [], childGraphId: null }], edges: [] },
      ],
      layout: { a: { a1: { x: 0, y: 0 } }, b: { b1: { x: 0, y: 0 } }, c: { c1: { x: 0, y: 0 } } },
      forms: [{ ...delivery.forms[0], id: 'fa' }, { ...delivery.forms[0], id: 'fb' }],
      relations: [{ ...delivery.relations[0], from: { formId: 'fa', fieldId: 'field-1' }, to: { formId: 'fb', fieldId: 'field-1' } }] };
    const left = withoutLogic(small, 'b');
    expect(left.graphs.map(g => g.id)).toEqual(['a']);
    expect(left.forms.map(f => f.id)).toEqual(['fa']);
    expect(left.relations).toEqual([]);
    expect(Object.keys(left.layout)).toEqual(['a']);
    expect(() => withoutLogic(small, 'x')).toThrow('沒有生產邏輯 x');
  });
});

// 這兩個檔是交付包原樣解出的，不是產生檔，所以「產生檔過期」的檢查管不到它們；使用後的流程、分頁順序與比較文件都從它們算出。
// 檔案被改動（即使只改一個字）時，比較就不再是「Composer 走查實際交付的那一份」，所以以位元組的 sha256 釘住，
// 並要求 README 記載的值相同：README 是讀者核對交付包 package-manifest.json 的依據。
describe('交付包原樣解出的兩個檔', () => {
  const ORIGINALS: [string, string][] = [
    ['delivery-workflow.aov.json', 'fc5c228aee49a331b8de76434f5b37876ca0910dadca874c67fc1f2a0e627b29'],
    ['delivery-system.recipe.json', '97780d195662d9823605ff501b50515256f69359d8f23b180ec985586068d8cd'],
  ];
  it.each(ORIGINALS)('%s 的 sha256 與 README 記載、與解出時相同', (name, expected) => {
    const bytes = readFileSync(path.join(repo, 'docs/thesis-case/form-analysis-compare', name));
    expect(createHash('sha256').update(bytes).digest('hex'), `${name} 的內容與交付包解出時不同`).toBe(expected);
    const readme = read('docs/thesis-case/form-analysis-compare/README.md');
    expect(readme.split('\n').find(line => line.startsWith(`| \`${name}\``)), `README 沒有記載 ${name} 的 sha256`).toContain(expected);
  });
});

describe('比較', () => {
  it('兩份的步驟、名稱、動作與連線相同；任何一邊被改都會失敗而不是照算', () => {
    expect(() => renderFormAnalysisComparison(input())).not.toThrow();
    const renamed = structuredClone(after); renamed.graphs[0].nodes[2].name = '改過的名稱';
    expect(() => renderFormAnalysisComparison({ ...input(), after: renamed })).toThrow('名稱不同');
    const rewired = structuredClone(after); rewired.graphs[0].edges = rewired.graphs[0].edges.filter(e => !(e.from === 'l1' && e.to === 'l2'));
    expect(() => renderFormAnalysisComparison({ ...input(), after: rewired })).toThrow('使用後少了連線 l1>l2');
    const missing = { ...entries }; delete missing.U3;
    expect(() => renderFormAnalysisComparison({ ...input(), entries: missing })).toThrow('沒有步驟 U3 的入口');
  });

  it('凍結清單 52 步都讀得到入口，X 列記為沒有畫面', () => {
    // P1 列在清單第 2.1 節，但依第 2.7 節不比，所以不在 52 步裡。
    expect(Object.keys(entries).sort()).toEqual([...flow.logics.flatMap(l => l.nodes.map(n => n.step)), 'P1'].sort());
    expect(entries.L1).toBe('「登入」頁籤');
    expect(entries.X2).toBe('沒有畫面（供外部程式呼叫）');
    // 「同上」「同 U3」「同 M7」展開成所指的入口，表格裡不留省略的寫法。
    expect(entries.L2).toBe('「登入」頁籤');
    expect(entries.U16).toBe(entries.U3);
    expect(entries.M8).toBe(entries.M7);
    expect(Object.values(entries).some(v => v.startsWith('同'))).toBe(false);
    expect(() => inventoryEntries('\n## 2.\n| L1 | a | 同上 | b | c |\n\n## 3.\n')).toThrow('找不到所指的步驟');
  });

  it('對應程度的步驟數與走查文件記載的一致（39 步有動作、13 步沒有）', () => {
    const text = renderFormAnalysisComparison(input());
    expect(text).toContain('使用後 39 步綁到 Kit 的動作');
    expect(text).toContain('其餘 13 步沒有對應動作');
  });

  it('沒有對應動作的 7 步照實測核對結果分三類，不寫成 7 步都沒有該功能', () => {
    // 論文若把這 7 步都當成功能缺口會高估差距：P0、L2 在產出系統裡有，L7 是事先決定不做的。
    const text = renderFormAnalysisComparison(input());
    expect(text).toContain('| 產出系統有這個行為，只是沒有動作可綁 | 2 | P0 未登入時拒絕業務操作、L2 登入連續失敗時暫時擋下 |');
    expect(text).toContain('| 事先決定不重做 | 1 | L7 以管理者金鑰解鎖管理者頁籤 |');
    expect(text).toContain('| 產出系統確實沒有 | 4 | Q7 查看紀錄的修改歷史、M7 讀取站點設定、M8 修改站點設定、X2 提供攤平的檢測資料 |');
    expect(text).not.toContain('產出系統沒有對應動作的 7 步');
  });

  it('產生檔與重新計算的結果相同（THESIS_CASE_UPDATE=1 更新）', () => {
    const files: [string, string][] = [
      ['docs/thesis-case/form-analysis-compare/form-analysis-before.aov.json', exportCase(before)],
      ['docs/thesis-case/form-analysis-compare/form-analysis-after.aov.json', exportCase(after)],
      ['docs/thesis-case/form-analysis-compare/comparison.md', renderFormAnalysisComparison(input())],
    ];
    for (const [file, expected] of files) {
      if (process.env.THESIS_CASE_UPDATE === '1') writeFileSync(path.join(repo, file), expected, 'utf8');
      expect(read(file), `${file} 過期；請以 THESIS_CASE_UPDATE=1 更新`).toBe(expected);
    }
  });
});
