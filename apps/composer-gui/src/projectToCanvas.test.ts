import { expect, test } from 'vitest';
import { projectFixture } from './roundTrip.fixture';
import { projectToCanvas } from './projectToCanvas';
import { importAny } from './importAny';
import { kitWorkflowToCanvas } from './kitExamples';
import { kits } from './catalog';
import type { KitWorkflow } from './kitWorkflows';
import { compile, type ProjectFile } from '../../../libs/aov-core';

test('反推領料、填單與三種方向；不虛構功能，保留表單與連線', () => {
  const project = projectFixture();
  const r = projectToCanvas(project);
  expect(r.details.nodes).toEqual({
    n0: { kind: 'pick', material: 'tin', location: 'raw' },
    n1: { kind: 'fill', material: 'tin', form: 'slip', requires: {} },
    n2: { kind: 'sink', material: 'tin', direction: 'stock-in', location: 'stock' },
    n3: { kind: 'sink', material: 'tin', direction: 'ship-customer', location: 'customer' },
    n4: { kind: 'sink', material: 'tin', direction: 'ship-external', location: 'external' },
    n5: { kind: 'pick', material: 'tin', location: 'raw' },
    n6: { kind: 'pick', material: 'tin', location: 'raw' },
  });
  expect(r.forms.forms).toEqual(project.forms);
  expect(r.notices).toContain('專案檔不含觸發時機、負責人、功能與參數，這些已留空');
  const graph = r.value.graphs[0];
  expect(graph.nodes.filter(n => n.kind === 'node').map(n => [n.id, n.name, n.when, n.owner, n.actionId, n.params])).toEqual(project.nodes.map(n => [n.id, n.name, '', '', null, {}]));
  expect(graph.edges.slice(0, 4)).toEqual(project.flows.map(f => ({ id: f.id, from: f.from.node, to: f.to.node })));
  expect(graph.edges.filter(e => e.from === graph.nodes[0].id).map(e => e.to)).toEqual(['n0', 'n5', 'n6']);
  expect(graph.edges.filter(e => e.to === graph.nodes.at(-1)!.id).map(e => e.from)).toEqual(['n2', 'n3', 'n4']);
});

test.each<[string, (p: ProjectFile) => void, string]>([
  ['未知類別', p => { p.nodes[0].category = 'transform'; }, '領料'],
  ['缺邊界', p => { delete p.nodes[0].boundary; }, '領料'],
  ['出庫缺邊界', p => { delete p.nodes[2].boundary; }, '入庫'],
  ['不支援領料邊界', p => { p.nodes[0].boundary!.kind = 'external'; }, '領料'],
  ['不支援出庫邊界', p => { p.nodes[2].boundary!.kind = 'unknown' as never; }, '入庫'],
  ['缺表單', p => { delete p.nodes[1].form; }, '填單'],
  ['表單不存在', p => { p.nodes[1].form = 'missing'; }, '填單'],
  ['物料缺漏', p => { p.artifactTypes = []; }, '領料'],
  ['物料名稱格式', p => { p.artifactTypes[0].id = 'wrong'; }, '領料'],
  ['不支援量綱', p => { p.artifactTypes[0].quantity!.dimension = 'time'; }, '領料'],
  ['缺輸入清單', p => { delete (p.nodes[1] as Partial<typeof p.nodes[1]>).inputs; }, '填單'],
  ['連到不存在節點', p => { p.flows[0].to.node = 'missing'; }, '領料'],
])('%s 被拒並指名節點', (_label, mutate, name) => {
  const p = projectFixture(); mutate(p);
  expect(() => projectToCanvas(p)).toThrow(name);
  expect(() => importAny(JSON.stringify(p))).toThrow('原流程已保留。');
});

test('缺專案欄位被拒', () => {
  expect(() => importAny(JSON.stringify({ formatVersion: 1, nodes: [], flows: [] }))).toThrow('專案檔缺少');
});

test('核心允許但畫布不能反推的類別也拒絕，不猜成填單', () => {
  const p = projectFixture(); p.nodes[1].category = 'transform';
  expect(compile(p).ok).toBe(true);
  expect(() => projectToCanvas(p)).toThrow('填單');
});

test('專案與 Kit 的同形狀流程使用相同分層版面', () => {
  const p = projectFixture();
  const workflow: KitWorkflow = { format: 'composer-kit-workflow', version: 1, kitId: kits[0].id, kitVersion: kits[0].version, status: 'draft', scope: '測試', nodes: p.nodes.map(n => ({ id: n.id, name: n.name, capabilityIds: [] })), edges: p.flows.map(f => ({ from: f.from.node, to: f.to.node })) };
  const kit = kitWorkflowToCanvas(workflow, kits[0]).value;
  const restored = projectToCanvas(p).value;
  expect(Object.values(restored.layout![restored.graphs[0].id])).toEqual(Object.values(kit.layout![kit.graphs[0].id]));
});

test('回鍋入庫、報廢與加工：畫布轉成專案檔再還原，每個選項都回到原來的設定（D249）', async () => {
  const { convertCanvas } = await import('../../../libs/aov-integration/canvasToProject');
  const { emptyProjectDetails } = await import('../../../libs/aov-integration/projectDetails');
  const { emptyGraph } = await import('./workflowGraph');
  const node = (id: string, name: string, kind: 'node' | 'start' | 'end' = 'node') => ({ id, kind, name, when: '', owner: '', actionId: null, params: {}, formIds: [], childGraphId: null });
  const doc = { ...emptyGraph, factories: [{ id: 'f1', name: '工廠', logicGraphIds: ['g1'] }], graphs: [{ id: 'g1', name: '生產', nodes: [node('s', '開始', 'start'), node('p', '領料'), node('c', '澆鑄'), node('r', '回鍋倉'), node('q', '領另一批'), node('x', '報廢'), node('e', '結束', 'end')],
    edges: [{ id: 's-p', from: 's', to: 'p' }, { id: 'p-c', from: 'p', to: 'c' }, { id: 'c-r', from: 'c', to: 'r' }, { id: 's-q', from: 's', to: 'q' }, { id: 'q-x', from: 'q', to: 'x' }, { id: 'r-e', from: 'r', to: 'e' }, { id: 'x-e', from: 'x', to: 'e' }] }] };
  const details = { ...emptyProjectDetails, materials: [{ key: 'bar', name: '錫棒', dimension: 'mass' as const, baseUnit: 'kg' }],
    operations: [{ key: 'cast', name: '澆鑄' }], rework: [{ material: 'bar', operation: 'cast', reworkable: true }],
    nodes: {
      p: { kind: 'pick' as const, location: 'wh.raw', material: 'bar' }, q: { kind: 'pick' as const, location: 'wh.raw', material: 'bar' }, c: { kind: 'process' as const, material: 'bar', operation: 'cast' },
      r: { kind: 'sink' as const, direction: 'rework' as const, location: 'wh.rework', material: 'bar' }, x: { kind: 'sink' as const, direction: 'scrap' as const, location: 'wh.scrap', material: 'bar' },
    } };
  const converted = convertCanvas({ doc, factoryId: 'f1', graphId: 'g1', details, meta: { id: 'bar', name: '錫棒', version: 1, status: 'draft' } });
  expect(converted.ok, converted.ok ? '' : converted.issues.map(i => i.message).join('；')).toBe(true);
  if (!converted.ok) return;
  const project = JSON.parse(JSON.stringify(converted.project));
  const rework = project.nodes.find((n: { id: string }) => n.id === 'r');
  expect(rework.boundary.kind, '回鍋入庫是一般的倉庫邊界，靠節點說明標記').toBe('warehouse');
  expect(rework.description).toBe('回鍋入庫');
  const back = importAny(JSON.stringify(project)); // the screen's import path, not only projectToCanvas
  expect(back.details?.nodes).toEqual(details.nodes);
  expect(back.details?.operations).toEqual([{ key: 'cast', name: 'cast' }]);
  expect(back.details?.rework, '對照表不在專案檔裡').toEqual([]);
  expect(back.notices.join('')).toContain('可重工對照表');
});

// Why: a rework stock-in has no boundary kind of its own, so it is marked in the node's note. A project from elsewhere has no such note
// and must read back as what it is: an 'exception' end must not become rework (and be put through the rework check), and a warehouse end
// without the note stays an ordinary stock-in.
test('外部專案檔不會被讀成回鍋入庫：exception 終點不被辨識為回鍋，沒有標記的倉庫終點是一般入庫；標記被拿掉時讀回一般入庫', () => {
  const mk = (boundary: { kind: string; location: string }, description?: string) => ({ formatVersion: 1, meta: { id: 'x', name: 'x', version: 1, status: 'draft' },
    artifactTypes: [{ id: 'lot.bar', name: '錫棒', extends: 'material', quantity: { dimension: 'mass', baseUnit: 'kg' } }],
    nodes: [
      { id: 'p', name: '領料', category: 'source', inputs: [], outputs: [{ id: 'out', type: 'lot.bar', role: 'main' }], boundary: { kind: 'warehouse', location: 'wh.raw' } },
      { id: 'r', name: '終點', category: 'sink', inputs: [{ id: 'in', type: 'lot.bar' }], outputs: [], boundary, ...(description ? { description } : {}) },
    ], flows: [{ id: 'p-r', from: { node: 'p', port: 'out' }, to: { node: 'r', port: 'in' } }] });
  const read = (text: string) => importAny(JSON.stringify(mk({ kind: 'warehouse', location: 'wh.x' }, text || undefined)));
  expect(() => importAny(JSON.stringify(mk({ kind: 'exception', location: 'wh.exception' }))), '異常倉終點不是回鍋，也不是別的已支援方向').toThrow();
  expect(() => importAny(JSON.stringify(mk({ kind: 'exception', location: 'wh.exception' }, '回鍋入庫')))).toThrow(); // the note does not turn an exception end into rework
  expect(read('回鍋入庫').details?.nodes.r).toMatchObject({ kind: 'sink', direction: 'rework' });
  expect(read('').details?.nodes.r, '沒有標記的倉庫終點是一般入庫').toMatchObject({ kind: 'sink', direction: 'stock-in' });
  expect(read('回鍋入庫（舊）').details?.nodes.r, '只有完全相同的說明才算標記').toMatchObject({ direction: 'stock-in' });
});
