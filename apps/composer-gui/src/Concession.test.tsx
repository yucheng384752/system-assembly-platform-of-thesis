// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Recipe } from '../../../libs/ui-runtime/types';
import { schemas } from '../../../libs/ui-runtime/schema';
import { WorkflowCanvas } from './WorkflowCanvas';
import { WorkflowSimulation } from './WorkflowSimulation';
import { emptySimulation, staleAfter, type SimulationSession } from './simulation';
import { resolveLine } from './lines';
import { deleteCanvasNode, droppedConcessions, reconnectCanvasEdge, setConcession } from './canvasEditing';
import { exportAovGraph, importAovGraph, importWorkflow, integrityErrors, newGraphParts, type AovGraphDocument, type EdgeCondition, type Graph, type GraphNode } from './workflowGraph';

afterEach(cleanup);

// Fictional steps (M01). Three levels: 前段 holds 中段, which holds the inspection that branches; every level goes on after its holder.
const node = (id: string, name: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, kind: 'node', name, when: '', owner: '', actionId: null, params: {}, formIds: [], childGraphId: null, ...extra });
function graph(id: string, nodes: GraphNode[], pairs: [string, string, EdgeCondition?][]): Graph {
  const [start, end] = newGraphParts(id, id).graph.nodes;
  const at = (x: string) => x === 'start' ? start.id : x === 'end' ? end.id : x;
  return { id, name: id, nodes: [start, ...nodes, end], edges: pairs.map(([from, to, condition], i) => ({ id: `${id}-${i}`, from: at(from), to: at(to), ...(condition ? { condition } : {}) })) };
}
const flow = (allow = true): AovGraphDocument => ({
  format: 'composer-aov-list', version: 10, factories: [{ id: 'f', name: '示範工廠', logicGraphIds: ['root'] }], layout: {}, relations: [],
  forms: [{ id: 'form-check', name: '檢驗單', fields: [{ id: 'f1', name: '外觀', type: 'text', required: false, isKey: true }] }],
  graphs: [
    graph('root', [node('first', '收料'), node('front', '前段', { childGraphId: 'middle' }), node('ship', '出貨', { childGraphId: 'boxing' })],
      [['start', 'first'], ['first', 'front'], ['front', 'ship'], ['ship', 'end']]),
    graph('middle', [node('mid', '中段', { childGraphId: 'deep' }), node('tidy', '整理')], [['start', 'mid'], ['mid', 'tidy'], ['tidy', 'end']]),
    graph('deep', [node('check', '檢驗', { formIds: ['form-check'], ...(allow ? { allowConcession: true as const } : {}) }), node('pack', '包裝'), node('scrap', '報廢處理')],
      [['start', 'check'], ['check', 'pack', 'pass'], ['check', 'scrap', 'fail'], ['pack', 'end'], ['scrap', 'end']]),
    graph('boxing', [node('box', '裝箱')], [['start', 'box'], ['box', 'end']]),
  ],
});

let session: SimulationSession;
function Run({ doc }: { doc: AovGraphDocument }) {
  const [state, setState] = useState(emptySimulation); session = state;
  return <WorkflowSimulation graph={doc} recipe={{ clientName: '', enabledKits: [], uiOverrides: {} } as unknown as Recipe} session={state} onChange={setState} />;
}
const station = (name: string) => screen.getByRole('button', { name: new RegExp(`\\d+ ${name}`) });
const open = (name: string) => fireEvent.click(station(name));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const status = () => screen.getByRole('status').textContent;
const finishAt = (name: string, button = '完成此站') => { open(name); press(button); };
const everything = ['box', 'check', 'first', 'front', 'mid', 'pack', 'ship', 'tidy'];
const done = () => [...session.completed].sort();
const finishAll = () => {
  finishAt('收料'); finishAt('前段'); finishAt('中段'); finishAt('檢驗', '完成此站：通過'); finishAt('包裝'); finishAt('整理'); finishAt('出貨'); finishAt('裝箱');
  expect(done()).toEqual(everything);
};
// What comes after the inspection (包裝), after 中段 (整理) and after 前段 (出貨 and what is inside it) is gone; the holders and what came before stay.
const afterUndo = ['check', 'first', 'front', 'mid'];

describe('D263: 允許特採放行的開關決定模擬有沒有特採', () => {
  test('沒開啟時只有通過與不通過', () => {
    render(<Run doc={flow(false)} />);
    open('檢驗');
    expect(screen.queryByRole('button', { name: '完成此站：特採放行' })).toBeNull();
    expect(screen.getByRole('button', { name: '完成此站：通過' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '完成此站：不通過' })).toBeTruthy();
  });

  // Why it matters: an outcome that can no longer be chosen must not stay behind, and must not vanish without a word.
  test('關掉開關後，模擬裡原本的特採處置清除並說明是哪一站', () => {
    const view = render(<Run doc={flow()} />);
    finishAt('檢驗', '完成此站：特採放行');
    view.rerender(<Run doc={flow(false)} />);
    expect(session.outcomes).toEqual({});
    expect(session.completed).toEqual([]);
    expect(status()).toContain('「檢驗」已不允許特採放行，原本選的特採放行已清除');
  });
});

describe('D263: 通過與特採互換不作廢之後的站', () => {
  test('換成特採再換回通過：只改這一站的處置，各層已完成的站都留著', () => {
    render(<Run doc={flow()} />);
    finishAll();
    finishAt('檢驗', '完成此站：特採放行');
    expect(session.outcomes.check).toBe('concession');
    expect(done()).toEqual(everything);
    expect(status()).toContain('檢驗已改為特採');
    expect(station('檢驗').textContent).toContain('已完成（特採放行）');
    press('完成此站：通過');
    expect(session.outcomes.check).toBe('pass');
    expect(done()).toEqual(everything);
    expect(status()).toContain('檢驗已改回通過');
  });
});

describe('D263: 子流程裡的改動往上作廢母流程之後的站', () => {
  test('改處置：每一層持有者之後的站都作廢（含它們的子流程），持有者與之前的站不動', () => {
    render(<Run doc={flow()} />);
    finishAll();
    finishAt('檢驗', '完成此站：不通過');
    expect(done()).toEqual(afterUndo);
  });

  test('特採改成不通過同樣往上作廢', () => {
    render(<Run doc={flow()} />);
    finishAll();
    finishAt('檢驗', '完成此站：特採放行');
    press('完成此站：不通過');
    expect(done()).toEqual(afterUndo);
  });

  test('改填的值是同一條規則；改到的這一站也要重做', () => {
    render(<Run doc={flow()} />);
    finishAll();
    open('檢驗'); fireEvent.change(screen.getByLabelText(/外觀/), { target: { value: '刮傷' } });
    expect(done()).toEqual(['first', 'front', 'mid']);
    expect(session.outcomes).toEqual({});
  });

  test('第一次選處置也往上作廢：母流程之後的站可能在選之前就做完了', () => {
    render(<Run doc={flow()} />);
    finishAt('收料'); finishAt('前段'); finishAt('出貨');
    finishAt('檢驗', '完成此站：通過');
    expect(done()).toEqual(['check', 'first', 'front']);
  });

  // Why it matters: the tabs may be finished in any order, so the same action must treat its own level and the ones above alike.
  test('同層先完成與上層先完成的站作廢行為一致', () => {
    render(<Run doc={flow()} />);
    for (const name of ['收料', '前段', '中段', '整理', '出貨', '裝箱', '包裝']) finishAt(name);
    finishAt('檢驗', '完成此站：通過');
    expect(done()).toEqual(afterUndo);
  });

  // Why it matters: the practice run shows one line's flow, where the line's own sub-flow takes the place of the default one.
  test('產線專用子流程裡的改動，一樣往上作廢持有節點之後的站', () => {
    const doc = flow();
    doc.lines = [{ code: 'LINE-B', name: 'B 線' }];
    doc.graphs.push(graph('middle-b', [node('mid-b', 'B 中段')], [['start', 'mid-b'], ['mid-b', 'end']]));
    doc.graphs[0].nodes.find(n => n.id === 'front')!.childGraphByLine = { 'LINE-B': 'middle-b' };
    const shown = resolveLine(doc, 'LINE-B');
    const own = shown.graphs.find(g => g.id === 'middle-b')!;
    expect([...staleAfter(shown, own, 'mid-b')].filter(id => !/-(start|end)$/.test(id)).sort()).toEqual(['box', 'ship']);
  });
});

// A flat branch for the document and the screen.
const flat = (): AovGraphDocument => ({
  format: 'composer-aov-list', version: 10, factories: [{ id: 'f', name: '示範工廠', logicGraphIds: ['root'] }], layout: {}, forms: [], relations: [],
  graphs: [graph('root', [node('check', '檢驗', { allowConcession: true }), node('pack', '包裝'), node('scrap', '報廢處理')],
    [['start', 'check'], ['check', 'pack', 'pass'], ['check', 'scrap', 'fail'], ['pack', 'end'], ['scrap', 'end']])],
});
const check = (doc: AovGraphDocument) => doc.graphs[0].nodes.find(n => n.id === 'check')!;

describe('D263: 流程文件第 10 版', () => {
  test('開關經匯出匯入保留', () => {
    const text = exportAovGraph(flat());
    expect(JSON.parse(text).version).toBe(10);
    expect(schemas.aov(JSON.parse(text))).toBe(true);
    expect(importAovGraph(text).value).toEqual(flat());
  });

  test('第 9 版文件無損載入，每一站都不允許特採；再匯出是第 10 版且沒有這個欄位', () => {
    const ninth = JSON.parse(exportAovGraph(setConcession(flat(), 'check', false))); ninth.version = 9;
    expect(schemas.aov(ninth)).toBe(true);
    for (const load of [importAovGraph, importWorkflow]) {
      const { value, notices } = load(JSON.stringify(ninth));
      expect(notices).toEqual([]);
      expect(value).toEqual({ ...ninth, version: 10 });
      expect(exportAovGraph(value)).not.toContain('allowConcession');
    }
  });

  test('舊版本號卻帶特採設定會拒絕並說明；開關只能是開啟或不寫', () => {
    const ninth = JSON.parse(exportAovGraph(flat())); ninth.version = 9;
    expect(() => importAovGraph(JSON.stringify(ninth))).toThrow('第 10 版才有的特採放行設定');
    const off = JSON.parse(exportAovGraph(flat())); off.graphs[0].nodes[1].allowConcession = false;
    expect(schemas.aov(off)).toBe(false);
  });

  test('沒有分支的節點不可允許特採', () => {
    const doc = flat();
    for (const e of doc.graphs[0].edges) delete e.condition;
    expect(integrityErrors(doc)[0]).toContain('沒有分支條件');
  });

  test('刪掉一邊或改接走了分支，開關一併清掉，並列得出是哪一站', () => {
    const deleted = deleteCanvasNode(flat(), 'scrap').value;
    const moved = reconnectCanvasEdge(flat(), 'root', 'root-2', 'pack', 'scrap');
    for (const after of [deleted, moved]) {
      expect(integrityErrors(after)).toEqual([]);
      expect(check(after).allowConcession).toBeUndefined();
      expect(droppedConcessions(flat(), after)).toEqual(['檢驗']);
    }
    expect(droppedConcessions(flat(), deleteCanvasNode(flat(), 'check').value)).toEqual([]);
  });
});

let current: AovGraphDocument;
function Editor({ initial }: { initial: AovGraphDocument }) {
  const [doc, setDoc] = useState(initial); const [path, setPath] = useState(['root']); current = doc;
  return <WorkflowCanvas value={doc} onChange={setDoc} path={path} onPathChange={setPath} />;
}
const toggle = () => screen.queryByRole('switch', { name: '允許特採放行' }) as HTMLInputElement | null;
const branch = (value: string) => fireEvent.change(screen.getByLabelText('這一站之後怎麼走'), { target: { value } });

describe('D263: 分支條件區的開關', () => {
  // Why it matters: the switch is closed by an edit to another node, so without the message nobody would know.
  test('刪掉一邊讓分支消失時，畫面說明哪一站的開關一併關閉', () => {
    render(<Editor initial={flat()} />);
    press('報廢處理');
    press('刪除節點');
    press('確認刪除');
    expect(check(current).allowConcession).toBeUndefined();
    expect(screen.getByText(/「允許特採放行」一併關閉：檢驗。/)).toBeTruthy();
  });

  test('設了分支才有開關，預設關閉；換通過那一邊保留，拿掉條件一起關掉且不當成遺失', () => {
    const initial = setConcession(flat(), 'check', false);
    for (const e of initial.graphs[0].edges) delete e.condition;
    render(<Editor initial={initial} />);
    press('檢驗');
    expect(toggle()).toBeNull();
    branch('root-1');
    expect(toggle()!.checked).toBe(false);
    fireEvent.click(toggle()!);
    expect(check(current).allowConcession).toBe(true);
    branch('root-2');
    expect(check(current).allowConcession).toBe(true);
    fireEvent.click(toggle()!);
    expect(check(current)).not.toHaveProperty('allowConcession');
    fireEvent.click(toggle()!);
    branch('');
    expect(check(current)).not.toHaveProperty('allowConcession');
    expect(screen.queryByText(/一併關閉/)).toBeNull();
  });
});
