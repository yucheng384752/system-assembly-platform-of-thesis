// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Recipe } from '../../../libs/ui-runtime/types';
import { WorkflowCanvas } from './WorkflowCanvas';
import { WorkflowSimulation } from './WorkflowSimulation';
import { App } from './App';
import { emptySimulation, type SimulationSession } from './simulation';
import { addLineSubflow } from './lineEditing';
import { resolveLine } from './lines';
import { exportAovGraph, integrityErrors, newGraphParts, type AovGraphDocument, type Graph, type GraphNode } from './workflowGraph';

afterEach(cleanup);

// Fictional steps and lines (M01). 檢驗 has a default sub-flow: 量測 (fills the measuring form) and then 複核, which line B already does its own way.
// Inside line B's own 複核 the measuring form is passed from 看 to 記.
const node = (id: string, name: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, kind: 'node', name, when: '', owner: '', actionId: null, params: {}, formIds: [], childGraphId: null, ...extra });
function graph(id: string, nodes: GraphNode[], pairs: [string, string][], data: [string, string, string[]][] = []): Graph {
  const [start, end] = newGraphParts(id, id).graph.nodes;
  const at = (x: string) => x === 'start' ? start.id : x === 'end' ? end.id : x;
  return { id, name: id, nodes: [start, ...nodes, end], edges: [...pairs.map(([from, to], i) => ({ id: `${id}-${i}`, from: at(from), to: at(to) })),
    ...data.map(([from, to, formIds], i) => ({ id: `${id}-data-${i}`, from, to, kind: 'dataflow' as const, formIds }))] };
}
const sample = (): AovGraphDocument => ({
  format: 'composer-aov-list', version: 10, factories: [{ id: 'f', name: '示範工廠', logicGraphIds: ['root'] }], layout: {}, relations: [],
  lines: [{ code: 'LINE-B', name: 'B 線' }],
  forms: [{ id: 'form-size', name: '量測單', fields: [{ id: 'f1', name: '厚度', type: 'decimal', required: false, isKey: true }] }],
  graphs: [
    graph('root', [node('check', '檢驗', { childGraphId: 'sub' })], [['start', 'check'], ['check', 'end']]),
    graph('sub', [node('measure', '量測', { formIds: ['form-size'] }), node('review', '複核', { childGraphId: 'deep', childGraphByLine: { 'LINE-B': 'deepb' } })],
      [['start', 'measure'], ['measure', 'review'], ['review', 'end']]),
    graph('deep', [node('sign', '簽核')], [['start', 'sign'], ['sign', 'end']]),
    graph('deepb', [node('see', '看'), node('note', '記')], [['start', 'see'], ['see', 'note'], ['note', 'end']], [['see', 'note', ['form-size']]]),
  ],
});
const passed = (doc: AovGraphDocument, graphId: string) => doc.graphs.find(g => g.id === graphId)!.edges.find(e => e.kind === 'dataflow')!.formIds;
const made = () => {
  const result = addLineSubflow(sample(), 'check', 'LINE-B');
  if ('problem' in result) throw new Error(result.problem);
  return result.value;
};

describe('D259: 建立專用子流程時，移過去的下層資料流跟著改用複製的表單', () => {
  // Why it matters: the line no longer walks the original form, so a data line that still named it would pass nothing, without a word.
  test('移入的產線子流程仍傳遞同一份資料（改指複製品）', () => {
    const value = made();
    const copy = value.forms.find(f => f.name === '量測單（B 線）')!.id;
    expect(passed(value, 'deepb')).toEqual([copy]);
    expect(passed(resolveLine(value, 'LINE-B'), 'deepb')).toEqual([copy]);
    expect(integrityErrors(value)).toEqual([]);
  });

  // The same holds for a sub-flow of the line elsewhere in the flow, not only for the ones moved under the new copy.
  test('這條產線別處的專用子流程原本指到被換掉的表單，一樣改指複製品', () => {
    const doc = sample();
    doc.graphs[0] = graph('root', [node('check', '檢驗', { childGraphId: 'sub' }), node('pack', '包裝', { childGraphByLine: { 'LINE-B': 'packb' } })], [['start', 'check'], ['check', 'pack'], ['pack', 'end']]);
    doc.graphs.push(graph('packb', [node('p1', '秤重'), node('p2', '貼標')], [['start', 'p1'], ['p1', 'p2'], ['p2', 'end']], [['p1', 'p2', ['form-size']]]));
    const result = addLineSubflow(doc, 'check', 'LINE-B');
    if ('problem' in result) throw new Error(result.problem);
    expect(passed(result.value, 'packb')).toEqual([result.value.forms.find(f => f.name === '量測單（B 線）')!.id]);
  });

  test('產線自己的子流程指到這條產線走不到的表單，完整性檢查要擋', () => {
    const value = made();
    value.graphs.find(g => g.id === 'deepb')!.edges.find(e => e.kind === 'dataflow')!.formIds = ['form-size'];
    expect(integrityErrors(value)[0]).toContain('「B 線」的流程裡沒有「量測單」');
  });

  test('共用的子流程仍可指到某條產線換掉的表單（別的產線還用得到）', () => {
    const doc = sample();
    doc.graphs.find(g => g.id === 'sub')!.edges.push({ id: 'd', from: 'measure', to: 'review', kind: 'dataflow', formIds: ['form-size'] });
    expect(integrityErrors(doc)).toEqual([]);
  });

  test('在產線專用子流程裡指定資料流表單時，只列這條產線有的表單', () => {
    function Editor() {
      const [doc, setDoc] = useState(made); const [path, setPath] = useState(() => {
        const check = made().graphs[0].nodes.find(n => n.id === 'check')!;
        const own = check.childGraphByLine!['LINE-B'];
        const review = made().graphs.find(g => g.id === own)!.nodes.find(n => n.name === '複核')!;
        return ['root', own, review.childGraphId!];
      });
      return <WorkflowCanvas value={doc} onChange={setDoc} path={path} onPathChange={setPath} />;
    }
    const view = render(<Editor />);
    fireEvent.click(view.container.querySelector('.react-flow__node[data-id="note"]')!);
    const choices = screen.getByRole('group', { name: /傳遞的表單/ });
    expect([...choices.querySelectorAll('label')].map(l => l.textContent)).toEqual(['量測單（B 線）']);
  });
});

const recipe = (formId: string, fieldId = 'f1') => ({
  clientName: '', enabledKits: [], uiOverrides: {},
  productionSettings: { version: 1, formats: [{ id: 'fm', name: '格式', pattern: '{流水號}' }], defaultFormatId: 'fm',
    products: [{ id: 'P1', name: '示範品', formatId: 'fm', formId, fieldId, unit: 'mm', lower: 1, upper: 2 }] },
}) as unknown as Recipe;
function Run({ settings }: { settings: Recipe }) {
  const [state, setState] = useState<SimulationSession>(emptySimulation);
  const doc = made();
  return <WorkflowSimulation graph={resolveLine(doc, 'LINE-B')} whole={doc} lineName="B 線" recipe={settings} session={state} onChange={setState} />;
}
const finishFirst = () => { fireEvent.click(screen.getByRole('button', { name: '完成此站' })); return screen.getByRole('status').textContent; };

describe('D259: 模擬某條產線時，只用這條產線適用的產品檢驗綁定', () => {
  test('綁在別的流程表單上的產品不擋這條產線，並說明這次不檢查它的上下限', () => {
    render(<Run settings={recipe('form-size')} />);
    expect(screen.getByText(/「示範品」的檢驗欄位不在這條產線的流程裡/)).toBeTruthy();
    expect(finishFirst()).toContain('已完成填寫檢查');
  });

  test('這條產線自己的綁定錯了仍要擋', () => {
    const copy = made().forms.find(f => f.name === '量測單（B 線）')!.id;
    render(<Run settings={recipe(copy, 'f9')} />);
    expect(finishFirst()).toContain('檢驗欄位不存在');
  });

  // Why it matters: a broken binding is broken whichever line is practised; leaving it to "another line" would let it pass unseen.
  test.each([['欄位已刪除', 'f9'], ['欄位改成非數值', 'f2']])('別的流程表單上的綁定本身錯了（%s）仍要擋', (_name, fieldId) => {
    function Broken() {
      const [state, setState] = useState<SimulationSession>(emptySimulation);
      const doc = made();
      doc.forms.find(f => f.id === 'form-size')!.fields.push({ id: 'f2', name: '備註', type: 'text', required: false, isKey: false });
      return <WorkflowSimulation graph={resolveLine(doc, 'LINE-B')} whole={doc} lineName="B 線" recipe={recipe('form-size', fieldId)} session={state} onChange={setState} />;
    }
    render(<Broken />);
    expect(finishFirst()).toContain('檢驗欄位不存在或不是數值欄位');
  });

  test('綁到整份流程都沒有的表單仍要擋', () => {
    render(<Run settings={recipe('form-gone')} />);
    expect(finishFirst()).toContain('檢驗欄位不存在');
  });
});

// The screens in between: the product is bound on the settings step against the whole flow, then practised on one line.
test('整個畫面：參數設定綁了預設流程的表單，模擬 B 線不會被擋', () => {
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  render(<App />);
  click('流程'); click('匯入流程規格');
  fireEvent.change(screen.getByLabelText('流程 JSON'), { target: { value: exportAovGraph(made()) } });
  click('匯入流程 JSON'); click('關閉匯入');
  click('開啟：root');
  fireEvent.change(screen.getByRole('combobox', { name: '檢視產線' }), { target: { value: 'LINE-B' } });
  click('確認並繼續'); click('確認並繼續'); click('確認並繼續');
  click('新增批號格式'); click('新增產品規格');
  choose('產品代碼', 'P1'); choose('產品名稱', '示範品'); choose('檢驗表單', 'form-size'); choose('檢驗欄位', 'f1'); choose('下限', '1'); choose('上限', '2'); choose('單位', 'mm');
  click('上一步'); click('逐站模擬');
  expect(screen.getByText(/「示範品」的檢驗欄位不在這條產線的流程裡/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '完成此站' }));
  expect(screen.getByText(/已完成填寫檢查/)).toBeTruthy();
});
