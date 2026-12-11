// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App } from './App';
import { WorkflowCanvas } from './WorkflowCanvas';
import { WorkflowSimulation } from './WorkflowSimulation';
import { flowElements } from './CanvasViewElements';
import { emptySimulation } from './simulation';
import { resolveLine } from './lines';
import { exportAovGraph, integrityErrors, newGraphParts, type AovGraphDocument, type Graph, type GraphNode } from './workflowGraph';

afterEach(cleanup);

// Fictional steps and lines (M01). The inspection station has a default sub-flow; line B uses its own.
const node = (id: string, name: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, kind: 'node', name, when: '', owner: '', actionId: null, params: {}, formIds: [], childGraphId: null, ...extra });
function graph(id: string, name: string, nodes: GraphNode[], pairs: [string, string][]): Graph {
  const [start, end] = newGraphParts(id, name).graph.nodes;
  const at = (x: string) => x === 'start' ? start.id : x === 'end' ? end.id : x;
  return { id, name, nodes: [start, ...nodes, end], edges: pairs.map(([from, to], i) => ({ id: `${id}-edge-${i}`, from: at(from), to: at(to) })) };
}
function sample(lines = true): AovGraphDocument {
  return {
    format: 'composer-aov-list', version: 9, factories: [{ id: 'f', name: '示範工廠', logicGraphIds: ['root'] }],
    ...(lines ? { lines: [{ code: 'LINE-B', name: 'B 線' }] } : {}),
    graphs: [
      graph('root', '主流程', [node('check', '檢驗', { childGraphId: 'sub', ...(lines ? { childGraphByLine: { 'LINE-B': 'subb' } } : {}) }), node('pack', '包裝'), node('scrap', '報廢處理')],
        [['start', 'check'], ['check', 'pack'], ['check', 'scrap'], ['pack', 'end'], ['scrap', 'end']]),
      graph('sub', '檢驗步驟', [node('look', '外觀')], [['start', 'look'], ['look', 'end']]),
      ...(lines ? [graph('subb', 'B 線檢驗步驟', [node('power', '電測')], [['start', 'power'], ['power', 'end']])] : []),
    ],
    layout: {}, forms: [], relations: [],
  };
}
let current: AovGraphDocument;
let at: string[];
function Editor({ initial = sample(), start = ['root'] }: { initial?: AovGraphDocument; start?: string[] }) {
  const [doc, setDoc] = useState(initial); const [path, setPath] = useState(start); current = doc; at = path;
  return <WorkflowCanvas value={doc} onChange={setDoc} path={path} onPathChange={setPath} />;
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const branchSelect = () => screen.getByLabelText('這一站之後怎麼走') as HTMLSelectElement;
const lineSelect = () => screen.getByRole('combobox', { name: '檢視產線' });
const conditions = () => current.graphs[0].edges.flatMap(e => e.condition ? [`${e.from}>${e.to}:${e.condition}`] : []);

describe('D249: 在節點細項設定分支條件', () => {
  test('一個選擇同時設好兩條線；改成不設條件時兩條一起拿掉，不當成遺失來警告', () => {
    render(<Editor initial={sample(false)} />);
    click('檢驗');
    fireEvent.change(branchSelect(), { target: { value: 'root-edge-1' } });
    expect(conditions()).toEqual(['check>pack:pass', 'check>scrap:fail']);
    fireEvent.change(branchSelect(), { target: { value: 'root-edge-2' } });
    expect(conditions()).toEqual(['check>pack:fail', 'check>scrap:pass']);
    expect(integrityErrors(current)).toEqual([]);
    fireEvent.change(branchSelect(), { target: { value: '' } });
    expect(conditions()).toEqual([]);
    expect(screen.queryByText(/已解除這些連線/)).toBeNull();
  });

  test('只有一條出線的節點沒有分支條件可設', () => {
    render(<Editor initial={sample(false)} />);
    click('包裝');
    expect(screen.queryByLabelText('這一站之後怎麼走')).toBeNull();
  });

  test('畫布連線上標出通過與不通過；沒有條件的線不標', () => {
    const doc = sample(false);
    doc.graphs[0].edges[1].condition = 'pass'; doc.graphs[0].edges[2].condition = 'fail';
    const view = { nodes: [], frames: [], issues: [], edges: doc.graphs[0].edges.map(e => ({ ...e, graphId: 'root' })) };
    expect(flowElements(view, '').edges.map(e => e.label)).toEqual([undefined, '通過', '不通過', undefined, undefined]);
  });
});

describe('D259: 檢視某條產線的流程', () => {
  test('沒有宣告產線的流程沒有切換選單，畫面照舊', () => {
    render(<Editor initial={sample(false)} />);
    expect(screen.queryByRole('combobox', { name: '檢視產線' })).toBeNull();
  });

  // Why it matters: an edit made while looking at one line would silently change the steps every line shares.
  test('選了產線後看到那條產線的子流程，不能修改；切回預設流程才能改', () => {
    render(<Editor />);
    click('檢驗');
    expect(screen.getByText('其他產線另有子流程：B 線。')).toBeTruthy();
    fireEvent.change(lineSelect(), { target: { value: 'LINE-B' } });
    expect(screen.getAllByText(/正在檢視產線「B 線」的流程，不能修改/).length).toBeGreaterThan(0);
    const before = current;
    click('檢驗');
    expect((screen.getByLabelText('名稱').closest('fieldset.read-only-scope') as HTMLFieldSetElement).disabled).toBe(true);
    expect(branchSelect().closest('fieldset:disabled')).not.toBeNull();
    expect(screen.queryByRole('button', { name: '刪除節點' })).toBeNull();
    expect((screen.getByRole('button', { name: '加入到畫布：業務節點', hidden: true }) as HTMLButtonElement).disabled).toBe(true);
    click('進入子流程');
    expect(at).toEqual(['root', 'subb']);
    expect(screen.getByRole('button', { name: '電測' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '外觀' })).toBeNull();
    expect(current).toBe(before);
    // The line's own sub-flow does not exist in the default flow, so switching back stays on the level above it.
    fireEvent.change(lineSelect(), { target: { value: '' } });
    expect(at).toEqual(['root']);
    click('檢驗');
    expect(screen.getByRole('button', { name: '刪除節點' })).toBeTruthy();
    expect(screen.queryByText(/不能修改/)).toBeNull();
  });

  test('正在預設子流程裡時切到換掉它的產線，退回上一層', () => {
    render(<Editor start={['root', 'sub']} />);
    fireEvent.change(lineSelect(), { target: { value: 'LINE-B' } });
    expect(at).toEqual(['root']);
  });

  // The selection lives with the application, since the canvas and the simulation are different steps.
  test('在畫布選了產線，功能選配步驟的逐站模擬走同一條', async () => {
    render(<App />);
    click('流程'); click('匯入流程規格');
    fireEvent.change(screen.getByLabelText('流程 JSON'), { target: { value: exportAovGraph(sample()) } });
    click('匯入流程 JSON'); click('關閉匯入');
    click('開啟：主流程');
    fireEvent.change(lineSelect(), { target: { value: 'LINE-B' } });
    click('確認並繼續'); click('確認並繼續');
    click('逐站模擬');
    expect(screen.getByText('模擬的是產線「B 線」的流程（在流程畫布切換）。')).toBeTruthy();
    expect(screen.getByRole('button', { name: /電測/ })).toBeTruthy();
  });

  test('逐站模擬走所看的那條產線，並寫明是哪一條', () => {
    const doc = sample();
    render(<WorkflowSimulation graph={resolveLine(doc, 'LINE-B')} lineName="B 線" recipe={{ clientName: '', enabledKits: [], uiOverrides: {} } as never} session={emptySimulation} onChange={() => {}} />);
    expect(screen.getByText('模擬的是產線「B 線」的流程（在流程畫布切換）。')).toBeTruthy();
    expect(screen.getByRole('button', { name: /電測/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /外觀/ })).toBeNull();
  });
});
