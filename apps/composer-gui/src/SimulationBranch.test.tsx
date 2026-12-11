// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Recipe } from '../../../libs/ui-runtime/types';
import { WorkflowSimulation } from './WorkflowSimulation';
import { emptySimulation, walkedStations, type SimulationSession } from './simulation';
import { newGraphParts, type AovGraphDocument, type EdgeCondition, type Graph, type GraphNode } from './workflowGraph';

afterEach(cleanup);

// Fictional steps (M01): inspect leads to packing when it passes and to scrap handling when it does not; both then reach the end.
const node = (id: string, name: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, kind: 'node', name, when: '', owner: '', actionId: null, params: {}, formIds: [], childGraphId: null, ...extra });
function graph(id: string, nodes: GraphNode[], pairs: [string, string, EdgeCondition?][]): Graph {
  const [start, end] = newGraphParts(id, id).graph.nodes;
  const at = (x: string) => x === 'start' ? start.id : x === 'end' ? end.id : x;
  return { id, name: id, nodes: [start, ...nodes, end], edges: pairs.map(([from, to, condition], i) => ({ id: `${id}-${i}`, from: at(from), to: at(to), ...(condition ? { condition } : {}) })) };
}
const flow = (): AovGraphDocument => ({
  format: 'composer-aov-list', version: 9, factories: [{ id: 'f', name: '示範工廠', logicGraphIds: ['root'] }], layout: {}, relations: [],
  forms: [{ id: 'form-check', name: '檢驗單', fields: [{ id: 'f1', name: '外觀', type: 'text', required: true, isKey: true }] }],
  graphs: [
    graph('root', [node('check', '檢驗', { formIds: ['form-check'] }), node('pack', '包裝', { childGraphId: 'inner' }), node('scrap', '報廢處理'), node('ship', '出貨')],
      [['start', 'check'], ['check', 'pack', 'pass'], ['check', 'scrap', 'fail'], ['pack', 'ship'], ['scrap', 'end'], ['ship', 'end']]),
    graph('inner', [node('box', '裝箱')], [['start', 'box'], ['box', 'end']]),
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
const fill = (value: string) => fireEvent.change(screen.getByLabelText(/外觀/), { target: { value } });
const status = () => screen.getByRole('status').textContent;

describe('D249: 逐站模擬走到分支', () => {
  test('分支站要說出處置；表單沒填完不能選，按 Enter 不會替人選', () => {
    render(<Run doc={flow()} />);
    expect(screen.queryByRole('button', { name: '完成此站' })).toBeNull();
    press('完成此站：通過');
    expect(status()).toContain('外觀為必填');
    expect(session.completed).toEqual([]);
    fill('良好');
    fireEvent.submit(screen.getByLabelText(/外觀/).closest('form')!);
    expect(status()).toContain('請按下面的按鈕');
    expect(session.completed).toEqual([]);
    expect(session.outcomes).toEqual({});
  });

  // Why it matters: the practice run must walk only the side that was chosen, including what is inside it.
  test('通過走包裝與它的子流程，報廢那邊標為未走到、不能完成', () => {
    render(<Run doc={flow()} />);
    fill('良好'); press('完成此站：通過');
    expect(status()).toBe('檢驗已完成，處置：通過，接下來走「包裝」。');
    expect(station('檢驗').textContent).toContain('已完成（通過）');
    expect(station('報廢處理').textContent).toContain('未走到');
    expect(station('裝箱').textContent).not.toContain('未走到');
    open('報廢處理'); press('完成此站');
    expect(status()).toContain('這一站走不到');
    open('包裝'); press('完成此站');
    open('出貨'); press('完成此站');
    expect(session.completed).toEqual(['check', 'pack', 'ship']);
  });

  test('特採放行走通過那一邊，並記下是特採', () => {
    render(<Run doc={flow()} />);
    fill('刮傷'); press('完成此站：特採放行');
    expect(session.outcomes).toEqual({ check: 'concession' });
    expect(station('檢驗').textContent).toContain('已完成（特採放行）');
    expect(station('報廢處理').textContent).toContain('未走到');
    expect(station('包裝').textContent).not.toContain('未走到');
  });

  test('改成不通過：原本做過的後續作廢，換另一邊走，包裝與其子流程未走到', () => {
    render(<Run doc={flow()} />);
    fill('良好'); press('完成此站：通過');
    open('包裝'); press('完成此站');
    open('檢驗'); press('完成此站：不通過');
    expect(session.completed).toEqual(['check']);
    for (const name of ['包裝', '裝箱', '出貨']) expect(station(name).textContent, name).toContain('未走到');
    open('報廢處理'); press('完成此站');
    expect(session.completed).toEqual(['check', 'scrap']);
  });

  test('改了分支站填的值，處置要重新說', () => {
    render(<Run doc={flow()} />);
    fill('良好'); press('完成此站：通過');
    fill('刮傷');
    expect(session.outcomes).toEqual({});
    expect(station('報廢處理').textContent).not.toContain('未走到');
  });

  test('兩邊會合的站：只要走到的那一邊做完就能做', () => {
    const doc = flow();
    doc.graphs[0] = graph('root', [node('check', '檢驗'), node('fix', '修整'), node('ship', '出貨')],
      [['start', 'check'], ['check', 'ship', 'pass'], ['check', 'fix', 'fail'], ['fix', 'ship'], ['ship', 'end']]);
    doc.forms = [];
    render(<Run doc={doc} />);
    press('完成此站：通過');
    open('出貨'); press('完成此站');
    expect(session.completed).toEqual(['check', 'ship']);
  });

  test('沒有選處置時什麼都不算未走到', () => {
    expect([...walkedStations(flow(), {}).skipped]).toEqual([]);
    expect([...walkedStations(flow(), {}).deadLines]).toEqual([]);
  });
});
