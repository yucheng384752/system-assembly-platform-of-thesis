import { describe, expect, test } from 'vitest';
import { schemas } from '../../../libs/ui-runtime/schema';
import { asVersion8 } from './oldVersion.fixture';
import { hasLineSubflows, lineCodesOf, lineFlowNodes, resolveLine } from './lines';
import { explainMissedCandidates, inferCandidates } from './relations';
import { clearedConditions, connectCanvasNodes, deleteCanvasNode, reconnectCanvasEdge } from './canvasEditing';
import {
  exportAovGraph, graphErrors, importAovGraph, importWorkflow, integrityErrors, newGraphParts, orderedNodes,
  type AovGraphDocument, type Graph, type GraphNode,
} from './workflowGraph';

// Fictional lines and steps throughout (M01).
const node = (id: string, name: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, kind: 'node', name, when: '', owner: '', actionId: null, params: {}, formIds: [], childGraphId: null, ...extra });
function graph(id: string, name: string, nodes: GraphNode[], between: [string, string][] = []): Graph {
  const [start, end] = newGraphParts(id, name).graph.nodes;
  const heads = nodes.filter(n => !between.some(([, to]) => to === n.id)); const tails = nodes.filter(n => !between.some(([from]) => from === n.id));
  const pairs: [string, string][] = [...heads.map(n => [start.id, n.id] as [string, string]), ...between, ...tails.map(n => [n.id, end.id] as [string, string])];
  return { id, name, nodes: [start, ...nodes, end], edges: pairs.map(([from, to], i) => ({ id: `${id}-edge-${i + 1}`, from, to })) };
}
const field = (id: string, name: string, isKey = false) => ({ id, name, type: 'text' as const, required: true, isKey });
const at = (doc: AovGraphDocument, id: string) => doc.graphs.flatMap(g => g.nodes).find(n => n.id === id)!;
const edge = (doc: AovGraphDocument, id: string) => doc.graphs.flatMap(g => g.edges).find(e => e.id === id)!;

// One main flow shared by two lines. The inspection node has a default sub-flow (two checks); line B swaps it for another sub-flow (three checks).
function twoLines(): AovGraphDocument {
  return {
    format: 'composer-aov-list', version: 10, factories: [{ id: 'factory-1', name: 'A 廠', logicGraphIds: ['graph-root'] }],
    lines: [{ code: 'LINE-A', name: 'A 線' }, { code: 'LINE-B', name: 'B 線' }],
    graphs: [
      graph('graph-root', '主流程', [
        node('n-receive', '收料', { formIds: ['form-receive'] }),
        node('n-inspect', '檢驗', { childGraphId: 'graph-default', childGraphByLine: { 'LINE-B': 'graph-b' } }),
        node('n-pack', '包裝', { formIds: ['form-pack'] }),
      ], [['n-receive', 'n-inspect'], ['n-inspect', 'n-pack']]),
      graph('graph-default', '檢驗（預設）', [node('c-1', '外觀', { formIds: ['form-look'] }), node('c-2', '尺寸')], [['c-1', 'c-2']]),
      graph('graph-b', '檢驗（B 線）', [node('b-1', '外觀 B', { formIds: ['form-look-b'] }), node('b-2', '尺寸 B'), node('b-3', '電測')], [['b-1', 'b-2'], ['b-2', 'b-3']]),
    ],
    layout: {},
    forms: [
      { id: 'form-receive', name: '收料單', fields: [field('f1', '批號', true)] },
      { id: 'form-pack', name: '包裝單', fields: [field('f1', '批號', true)] },
      { id: 'form-look', name: '外觀單', fields: [field('f1', '批號', true)] },
      { id: 'form-look-b', name: 'B 線外觀單', fields: [field('f1', '批號', true)] },
    ],
    relations: [
      { id: 'rel-1', kind: 'shared-key', from: { formId: 'form-receive', fieldId: 'f1' }, to: { formId: 'form-look', fieldId: 'f1' }, origin: 'user', confirmed: true },
      { id: 'rel-2', kind: 'shared-key', from: { formId: 'form-receive', fieldId: 'f1' }, to: { formId: 'form-look-b', fieldId: 'f1' }, origin: 'user', confirmed: true },
    ],
  };
}
const names = (doc: AovGraphDocument) => orderedNodes(doc).filter(o => o.node.kind === 'node').map(o => o.node.id);

describe('D259: 產線與各產線的子流程（文件第 9 版）', () => {
  test('文件通過結構檢查；只有某條產線用的子流程不會被當成「到不了的流程」', () => {
    expect(integrityErrors(twoLines())).toEqual([]);
  });

  // Why it matters: the main nodes are shared, so a change to the receiving step is made once; only the part that differs is different.
  test('兩條產線的主節點相同、子流程不同：各自展開後的順序不同，主節點共用', () => {
    const doc = twoLines();
    const a = resolveLine(doc, 'LINE-A'); const b = resolveLine(doc, 'LINE-B');
    expect(names(a)).toEqual(['n-receive', 'n-inspect', 'c-1', 'c-2', 'n-pack']);
    expect(names(b)).toEqual(['n-receive', 'n-inspect', 'b-1', 'b-2', 'b-3', 'n-pack']);
    expect(at(b, 'n-receive')).toEqual(at(a, 'n-receive'));
  });

  test('展開後是一份普通的單線文件：沒有 lines 與各產線子流程，也留不下別的產線的圖、表單與關聯，照樣通過全部檢查', () => {
    const doc = twoLines();
    for (const code of ['LINE-A', 'LINE-B']) {
      const one = resolveLine(doc, code);
      expect('lines' in one).toBe(false);
      expect(one.graphs.flatMap(g => g.nodes).some(n => 'childGraphByLine' in n)).toBe(false);
      expect(integrityErrors(one), code).toEqual([]);
      expect(graphErrors(one), code).toEqual([]);
    }
    const a = resolveLine(doc, 'LINE-A');
    expect(a.graphs.map(g => g.id)).toEqual(['graph-root', 'graph-default']);
    expect(a.forms.map(f => f.id)).not.toContain('form-look-b');
    expect(a.relations.map(r => r.id)).toEqual(['rel-1']);
    expect(resolveLine(doc, 'LINE-B').relations.map(r => r.id)).toEqual(['rel-2']);
  });

  test('沒有指定的產線用預設子流程；沒有宣告的產線代碼被拒，不猜', () => {
    const doc = twoLines();
    delete at(doc, 'n-inspect').childGraphByLine;
    expect(names(resolveLine(doc, 'LINE-B'))).toEqual(names(resolveLine(doc, 'LINE-A')));
    expect(() => resolveLine(twoLines(), 'LINE-Z')).toThrow('LINE-Z');
    expect(lineCodesOf(twoLines())).toEqual(['LINE-A', 'LINE-B']);
  });

  test('舊文件（沒有 lines）與單線文件不變：沒有產線、沒有各產線子流程', () => {
    const doc = twoLines();
    delete doc.lines; delete at(doc, 'n-inspect').childGraphByLine;
    doc.graphs = doc.graphs.filter(g => g.id !== 'graph-b'); doc.forms = doc.forms.filter(f => f.id !== 'form-look-b'); doc.relations.pop();
    expect(lineCodesOf(doc)).toEqual([]);
    expect(hasLineSubflows(doc)).toBe(false);
    expect(hasLineSubflows(twoLines())).toBe(true);
    expect(integrityErrors(doc)).toEqual([]);
    expect('lines' in JSON.parse(exportAovGraph(doc))).toBe(false);
  });

  // A line code is the author's own word; constructor and toString are on every object's prototype.
  test('產線代碼叫 constructor 或 toString 也照樣用預設子流程，不讀到物件本身的東西', () => {
    for (const code of ['constructor', 'toString']) {
      const doc = twoLines();
      doc.lines!.push({ code, name: code });
      expect(integrityErrors(doc)).toEqual([]);
      expect(names(resolveLine(doc, code)), code).toEqual(names(resolveLine(doc, 'LINE-A')));
    }
  });

  test('展開時別條產線專用節點的表單，也從資料流連線上拿掉，其他表單留著', () => {
    const doc = twoLines();
    doc.graphs.find(g => g.id === 'graph-default')!.edges.push({ id: 'flow-1', from: 'c-1', to: 'c-2', kind: 'dataflow', formIds: ['form-look', 'form-look-b'] });
    expect(resolveLine(doc, 'LINE-A').graphs.flatMap(g => g.edges).find(e => e.id === 'flow-1')!.formIds).toEqual(['form-look']);
  });

  test('沒有內容的 lines 與 childGraphByLine 不寫出去', () => {
    const doc = resolveLine(twoLines(), 'LINE-A');
    doc.lines = []; at(doc, 'n-inspect').childGraphByLine = {};
    expect(exportAovGraph(doc)).not.toMatch(/"lines"|childGraphByLine/);
  });

  test('舊版本號卻帶第 9 版的東西：訊息說得出是哪一回事', () => {
    const json = JSON.parse(exportAovGraph(twoLines())); json.version = 8;
    expect(() => importAovGraph(JSON.stringify(json))).toThrow('第 9 版才有的產線或分支條件');
    expect(() => importAovGraph('{"version":8}')).toThrow('格式不正確');
  });

  describe('結構檢查', () => {
    const cases: [string, (d: AovGraphDocument) => void, string][] = [
      ['指定了沒有宣告的產線', d => { at(d, 'n-inspect').childGraphByLine = { 'LINE-Z': 'graph-b' }; }, '沒有宣告的產線「LINE-Z」'],
      ['指定的子流程不存在', d => { at(d, 'n-inspect').childGraphByLine = { 'LINE-B': 'graph-nowhere' }; }, '引用的子流程不存在'],
      ['兩條產線共用同一張子流程', d => { at(d, 'n-inspect').childGraphByLine = { 'LINE-A': 'graph-b', 'LINE-B': 'graph-b' }; d.graphs = d.graphs.filter(g => g.id !== 'graph-default'); at(d, 'n-inspect').childGraphId = null; d.forms = d.forms.filter(f => f.id !== 'form-look'); d.relations.shift(); }, '被多個節點或產線引用'],
      ['產線的子流程與預設子流程是同一張', d => { at(d, 'n-inspect').childGraphByLine = { 'LINE-B': 'graph-default' }; d.graphs = d.graphs.filter(g => g.id !== 'graph-b'); d.forms = d.forms.filter(f => f.id !== 'form-look-b'); d.relations.pop(); }, '被多個節點或產線引用'],
      ['別的節點也引用某條產線的子流程', d => { at(d, 'n-pack').childGraphId = 'graph-b'; }, '被多個節點或產線引用'],
      ['產線代碼重複', d => { d.lines = [{ code: 'LINE-A', name: 'A' }, { code: 'LINE-A', name: 'A2' }]; at(d, 'n-inspect').childGraphByLine = {}; d.graphs = d.graphs.filter(g => g.id !== 'graph-b'); d.forms = d.forms.filter(f => f.id !== 'form-look-b'); d.relations.pop(); }, '產線的識別碼重複'],
      ['產線代碼只差大小寫', d => { d.lines!.push({ code: 'line-a', name: '另一條' }); }, '產線的識別碼重複'],
      ['產線名稱只有空白', d => { d.lines![0].name = '  '; d.lines![1].name = ' '; }, '尚未命名'],
      ['兩條產線同名', d => { d.lines![1].name = 'A 線'; }, '同樣叫「A 線」'],
      ['B 線專用子流程裡又指定 A 線的子流程', d => { d.graphs.push(graph('graph-deep', '更深', [node('d-1', '更深一步')])); at(d, 'b-1').childGraphByLine = { 'LINE-A': 'graph-deep' }; }, '那條產線走不到這裡'],
      ['開始節點不可有各產線的子流程', d => { d.graphs[0].nodes[0].childGraphByLine = { 'LINE-A': 'graph-b' }; }, '不可設定'],
    ];
    test.each(cases)('%s', (_name, mutate, message) => {
      const doc = twoLines(); mutate(doc);
      expect(integrityErrors(doc)[0]).toContain(message);
    });

    test('各產線的子流程也算進層數上限：第 3 層的節點不能再有任何子流程', () => {
      const doc = twoLines();
      doc.graphs.push(graph('graph-deep', '更深', [node('d-1', '更深一步')]));
      at(doc, 'c-1').childGraphByLine = { 'LINE-A': 'graph-deep' };
      doc.graphs.push(graph('graph-4', '第四層', [node('d-2', '第四步')]));
      at(doc, 'd-1').childGraphByLine = { 'LINE-A': 'graph-4' };
      expect(integrityErrors(doc)[0]).toContain('最多 3 層');
    });
  });

  describe('文件第 8 版到第 9 版', () => {
    // Why it matters: version 9 only adds things; a document saved before it must open unchanged and write back as version 10, with none of the new keys.
    test('第 8 版文件無損載入為第 10 版：沒有 lines、各產線子流程與條件，再匯出就是第 10 版', () => {
      const doc = twoLines();
      delete doc.lines; delete at(doc, 'n-inspect').childGraphByLine;
      doc.graphs = doc.graphs.filter(g => g.id !== 'graph-b'); doc.forms = doc.forms.filter(f => f.id !== 'form-look-b'); doc.relations.pop();
      const v8 = asVersion8(JSON.parse(exportAovGraph(doc)));
      expect(v8.version).toBe(8);
      expect(schemas.aov(v8)).toBe(true);
      for (const load of [importAovGraph, importWorkflow]) {
        const { value, notices } = load(JSON.stringify(v8));
        expect(value).toEqual(doc);
        expect(notices).toEqual([]);
        const back = JSON.parse(exportAovGraph(value));
        expect(back.version).toBe(10);
        expect('lines' in back).toBe(false);
        expect(JSON.stringify(back)).not.toMatch(/childGraphByLine|condition/);
      }
    });

    test('第 9 版的產線與各產線子流程經匯出匯入原樣保留', () => {
      const doc = twoLines();
      const back = importAovGraph(exportAovGraph(doc)).value;
      expect(back.lines).toEqual(doc.lines);
      expect(at(back, 'n-inspect').childGraphByLine).toEqual({ 'LINE-B': 'graph-b' });
      expect(back).toEqual(doc);
    });

    test('第 8 版的文件不能帶 lines、各產線子流程或條件；產線代碼要是英數與連字號', () => {
      const base = () => JSON.parse(exportAovGraph(twoLines()));
      expect(schemas.aov(base())).toBe(true);
      const eighth = base(); eighth.version = 8;
      expect(schemas.aov(eighth), 'lines 與 childGraphByLine').toBe(false);
      const plain = JSON.parse(exportAovGraph(twoLines()));
      plain.graphs[0].edges[1].condition = 'pass'; plain.version = 8; // a condition on a version 8 file
       delete plain.lines; plain.graphs.forEach((g: Graph) => g.nodes.forEach(n => delete n.childGraphByLine));
      expect(schemas.aov(plain), '條件').toBe(false);
      for (const code of ['', 'a b', '線一', '-A', 'A-', 'A--B']) {
        const doc = base(); doc.lines[0].code = code; expect(schemas.aov(doc), JSON.stringify(code)).toBe(false);
      }
    });
  });
});

describe('D249: 先後連線的條件（通過、不通過）', () => {

  // The main flow has a check node that leads to packing when it passes and to a scrap node when it does not.
  function branching(): AovGraphDocument {
    const doc: AovGraphDocument = {
      format: 'composer-aov-list', version: 10, factories: [{ id: 'factory-1', name: 'A 廠', logicGraphIds: ['graph-root'] }],
      graphs: [graph('graph-root', '主流程', [node('n-check', '檢測'), node('n-pack', '包裝'), node('n-scrap', '報廢處理')], [['n-check', 'n-pack'], ['n-check', 'n-scrap']])],
      layout: {}, forms: [], relations: [],
    };
    edge(doc, 'graph-root-edge-2').condition = 'pass';
    edge(doc, 'graph-root-edge-3').condition = 'fail';
    return doc;
  }
  const edgeIds = (doc: AovGraphDocument, from: string, to: string) => doc.graphs[0].edges.find(e => e.from === from && e.to === to)!.id;

  test('一條通過加一條不通過合法，匯出匯入保留；條件不改變排序（兩條出線都算「在後」）', () => {
    const doc = branching();
    expect(integrityErrors(doc)).toEqual([]);
    expect(importAovGraph(exportAovGraph(doc)).value).toEqual(doc);
    const plain = branching(); plain.graphs[0].edges.forEach(e => { delete e.condition; });
    expect(names(doc)).toEqual(names(plain));
  });

  const bad: [string, (d: AovGraphDocument) => void][] = [
    ['只有通過、沒有不通過', d => { delete edge(d, 'graph-root-edge-3').condition; }],
    ['兩條都是通過', d => { edge(d, 'graph-root-edge-3').condition = 'pass'; }],
    ['有條件的出線與沒有條件的出線並用', d => { d.graphs[0].nodes.push(node('n-extra', '另一站')); d.graphs[0].edges.push({ id: 'graph-root-edge-9', from: 'n-check', to: 'n-extra' }, { id: 'graph-root-edge-10', from: 'n-extra', to: 'graph-root-end' }); }],
    ['三條出線', d => { d.graphs[0].nodes.push(node('n-extra', '另一站')); d.graphs[0].edges.push({ id: 'graph-root-edge-9', from: 'n-check', to: 'n-extra', condition: 'pass' }, { id: 'graph-root-edge-10', from: 'n-extra', to: 'graph-root-end' }); }],
    ['條件放在開始節點的出線', d => { d.graphs[0].nodes.push(node('n-more', '再一站')); d.graphs[0].edges.push({ id: 'graph-root-edge-9', from: 'graph-root-start', to: 'n-more', condition: 'fail' }, { id: 'graph-root-edge-10', from: 'n-more', to: 'graph-root-end' }); edge(d, 'graph-root-edge-1').condition = 'pass'; }],
  ];
  test.each(bad)('不合法：%s', (_name, mutate) => {
    const doc = branching(); mutate(doc);
    expect(integrityErrors(doc)[0] ?? '').toMatch(/條件|通過|開始/);
    expect(integrityErrors(doc).length).toBeGreaterThan(0);
  });

  test('資料流連線不可帶條件（條件只屬於先後連線）', () => {
    const doc = twoLines();
    doc.graphs.find(g => g.id === 'graph-default')!.edges.push({ id: 'flow-1', from: 'c-1', to: 'c-2', kind: 'dataflow', formIds: [], condition: 'pass' });
    expect(integrityErrors(doc)[0]).toContain('資料流連線不可設定條件');
    const json = JSON.parse(exportAovGraph(twoLines()));
    json.graphs[1].edges.push({ id: 'flow-1', from: 'c-1', to: 'c-2', kind: 'dataflow', formIds: [], condition: 'pass' });
    expect(schemas.aov(json)).toBe(false);
  });

  // Why it matters: deleting one branch must not leave the other with a lone condition that makes the whole file unreadable.
  test('刪掉分支的一條線、或刪掉分支的終點節點，剩下那條的條件一併解除，文件仍然合法', () => {
    const removed = connectCanvasNodes(branching(), 'graph-root', 'n-check', 'n-scrap', false);
    expect(integrityErrors(removed)).toEqual([]);
    expect(edge(removed, edgeIds(removed, 'n-check', 'n-pack')).condition).toBeUndefined();
    const deleted = deleteCanvasNode(branching(), 'n-scrap').value;
    expect(integrityErrors(deleted)).toEqual([]);
    expect(edge(deleted, edgeIds(deleted, 'n-check', 'n-pack')).condition).toBeUndefined();
    const moved = reconnectCanvasEdge(branching(), 'graph-root', 'graph-root-edge-3', 'n-pack', 'n-scrap');
    expect(moved.graphs[0].edges.some(e => e.from === 'n-check' && e.condition !== undefined)).toBe(false);
  });

  // Why it matters: the screen does not draw conditions, so a condition that disappears without a word is simply lost on the next export.
  test('解除了條件的連線會被列出來（節點名稱）；沒有解除任何條件時是空的', () => {
    const before = branching();
    expect(clearedConditions(before, connectCanvasNodes(before, 'graph-root', 'n-check', 'n-scrap', false))).toEqual(['檢測→包裝']);
    expect(clearedConditions(before, deleteCanvasNode(before, 'n-scrap').value)).toEqual(['檢測→包裝']);
    expect(clearedConditions(before, deleteCanvasNode(before, 'n-check').value)).toEqual([]);
  });

  test('刪掉有各產線子流程的節點，連各產線的子流程與其表單一起刪', () => {
    const result = deleteCanvasNode(twoLines(), 'n-inspect');
    expect(result.value.graphs.map(g => g.id)).toEqual(['graph-root']);
    expect(result.value.forms.map(f => f.id)).toEqual(['form-receive', 'form-pack']);
    expect(integrityErrors(result.value)).toEqual([]);
    const nested = twoLines();
    nested.graphs.push(graph('graph-deep', '更深', [node('d-1', '更深一步')]));
    at(nested, 'b-1').childGraphByLine = { 'LINE-B': 'graph-deep' };
    expect(integrityErrors(nested), '前提：文件本身合法').toEqual([]);
    expect(deleteCanvasNode(nested, 'n-inspect').value.graphs.map(g => g.id), '下面再下面的各產線子流程也一起刪').toEqual(['graph-root']);
  });
});

describe('D259: 候選關聯依產線各自推算', () => {
  const pairs = (doc: AovGraphDocument) => inferCandidates(doc).map(c => `${c.from.formId}>${c.to.formId}`).sort();

  // Why it matters: a form of line B read in document order lands before the receiving form, so the suggested direction is backwards;
  // and two forms that are never filled in on the same line must not be suggested as one record chain.
  test('方向照該產線的先後；不同產線的表單不互相建議', () => {
    const doc = twoLines(); doc.relations = [];
    const found = pairs(doc);
    expect(found).toContain('form-receive>form-look-b');
    expect(found).toContain('form-look-b>form-pack');
    expect(found).toContain('form-receive>form-look');
    expect(found.some(p => p.startsWith('form-look-b>form-receive') || p.startsWith('form-pack>'))).toBe(false);
    expect(found).not.toContain('form-look>form-look-b');
    expect(found).not.toContain('form-look-b>form-look');
  });

  // A cycle may run through a form of another line; the document refuses it as a whole, so it must not be suggested on this line.
  test('經過別條產線表單才形成的迴圈，也不建議', () => {
    const doc = twoLines();
    doc.relations = [
      { id: 'rel-1', kind: 'shared-key', from: { formId: 'form-pack', fieldId: 'f1' }, to: { formId: 'form-look-b', fieldId: 'f1' }, origin: 'user', confirmed: true },
      { id: 'rel-2', kind: 'shared-key', from: { formId: 'form-look-b', fieldId: 'f1' }, to: { formId: 'form-receive', fieldId: 'f1' }, origin: 'user', confirmed: true },
    ];
    expect(pairs(doc)).not.toContain('form-receive>form-pack');
  });

  // Why it matters: a hint to rename two forms that never meet sends the person to change them, and still nothing is suggested.
  test('不同產線的表單不給改名或改型別的提示；同一條產線上的照給', () => {
    const doc = twoLines(); doc.relations = [];
    const named = (id: string) => doc.forms.find(f => f.id === id)!;
    named('form-look').fields.push({ id: 'f2', name: '爐號編號', type: 'text', required: true, isKey: true });
    named('form-look-b').fields.push({ id: 'f2', name: '爐號', type: 'text', required: true, isKey: true });
    expect(explainMissedCandidates(doc).filter(r => r.includes('爐號'))).toEqual([]);
    named('form-pack').fields[0].name = '箱號'; // a pair that already has a candidate gets no hint, so the packing form must have none
    named('form-pack').fields.push({ id: 'f2', name: '爐號', type: 'integer', required: true, isKey: false });
    const hints = explainMissedCandidates(doc).filter(r => r.includes('爐號'));
    expect(hints.some(r => r.includes('「B 線外觀單」') && r.includes('「包裝單」'))).toBe(true);
    expect(hints.some(r => r.includes('「外觀單」') && r.includes('「B 線外觀單」'))).toBe(false);
  });

  test('已有關聯的組合不再建議；沒有各產線子流程的文件照舊', () => {
    expect(pairs(twoLines())).not.toContain('form-receive>form-look');
    expect(pairs(twoLines())).not.toContain('form-receive>form-look-b');
    expect(pairs(resolveLine({ ...twoLines(), relations: [] }, 'LINE-A'))).toEqual(['form-look>form-pack', 'form-receive>form-look', 'form-receive>form-pack']);
  });
});

// D265. Why: the gap list is made from these nodes, so a line must get its own sub-flow's nodes (not another line's), and no start or end, which hold no setting.
describe('lineFlowNodes：一條產線的工作節點', () => {
  test('A、B 兩條產線各拿到自己的子流程節點，不含開始與結束', () => {
    const doc = twoLines();

    const ids = (code: string) => new Set(lineFlowNodes(doc, code).map(n => n.id));
    expect(ids('LINE-A')).toEqual(new Set(['n-receive', 'n-inspect', 'n-pack', 'c-1', 'c-2']));
    expect(ids('LINE-B')).toEqual(new Set(['n-receive', 'n-inspect', 'n-pack', 'b-1', 'b-2', 'b-3']));
    expect(lineFlowNodes(doc, 'LINE-A').every(n => typeof n.name === 'string' && n.actionId === null)).toBe(true);
  });
  test('產線代碼文件沒宣告就丟錯；沒有產線的文件用 null 讀整份', () => {
    expect(() => lineFlowNodes(twoLines(), 'LINE-Z')).toThrow(/沒有宣告產線/);
    const single = { ...twoLines(), lines: undefined, graphs: [graph('graph-root', '主流程', [node('only', '單一')])] } as AovGraphDocument;
    expect(lineFlowNodes(single, null).map(n => n.id)).toEqual(['only']);
  });
});
