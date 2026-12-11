// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { WorkflowCanvas } from './WorkflowCanvas';
import { writeRefusal } from './canvasEditing';
import { addLine, addLineSubflow, lineWalks, newLineProblem, removeLine, removeLineSubflow, renameLine } from './lineEditing';
import { LineManager } from './LineManager';
import { resolveLine } from './lines';
import { exportAovGraph, graphErrors, importAovGraph, integrityErrors, newGraphParts, orderedNodes, type AovGraphDocument, type Graph, type GraphNode } from './workflowGraph';

afterEach(cleanup);

// Fictional steps and lines (M01). The inspection station has a default sub-flow of two checks, the first with a form.
const node = (id: string, name: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, kind: 'node', name, when: '', owner: '', actionId: null, params: {}, formIds: [], childGraphId: null, ...extra });
function graph(id: string, name: string, nodes: GraphNode[]): Graph {
  const [start, end] = newGraphParts(id, name).graph.nodes;
  const all = [start, ...nodes, end];
  return { id, name, nodes: all, edges: all.slice(1).map((n, i) => ({ id: `${id}-edge-${i}`, from: all[i].id, to: n.id })) };
}
const field = { id: 'f1', name: '批號', type: 'text' as const, required: true, isKey: true };
function plain(): AovGraphDocument {
  return {
    format: 'composer-aov-list', version: 10, factories: [{ id: 'f', name: '示範工廠', logicGraphIds: ['root'] }],
    graphs: [
      graph('root', '主流程', [node('receive', '收料', { formIds: ['form-receive'] }), node('check', '檢驗', { childGraphId: 'sub' })]),
      graph('sub', '檢驗步驟', [node('look', '外觀', { formIds: ['form-look'] }), node('size', '尺寸')]),
    ],
    layout: { sub: { look: { x: 5, y: 6 } } },
    forms: [{ id: 'form-receive', name: '收料單', fields: [field] }, { id: 'form-look', name: '外觀單', fields: [field] }],
    relations: [{ id: 'rel-1', kind: 'shared-key', from: { formId: 'form-receive', fieldId: 'f1' }, to: { formId: 'form-look', fieldId: 'f1' }, origin: 'user', confirmed: true }],
  };
}
const withLine = () => addLine(plain(), { code: 'LINE-B', name: 'B 線' });
function withSubflow() {
  const made = addLineSubflow(withLine(), 'check', 'LINE-B');
  if ('problem' in made) throw new Error(made.problem);
  return made;
}
const at = (doc: AovGraphDocument, id: string) => doc.graphs.flatMap(g => g.nodes).find(n => n.id === id)!;
const names = (doc: AovGraphDocument) => orderedNodes(doc).filter(o => o.node.kind === 'node').map(o => o.node.name);

describe('D259: 各產線的專用子流程', () => {
  // Why it matters: the line starts from what it walks today, so only the differences are edited; and the default stays untouched.
  test('以預設子流程複製一份：內容相同、識別碼全是新的，預設的不動，文件通過全部檢查', () => {
    const before = withLine();
    const { value, graphId } = withSubflow();
    expect(integrityErrors(value)).toEqual([]);
    expect(graphErrors(value)).toEqual([]);
    expect(at(value, 'check').childGraphByLine).toEqual({ 'LINE-B': graphId });
    expect(at(value, 'check').childGraphId).toBe('sub');
    expect(value.graphs.find(g => g.id === 'sub')).toEqual(before.graphs.find(g => g.id === 'sub'));
    const copy = value.graphs.find(g => g.id === graphId)!;
    expect(copy.nodes.map(n => n.name)).toEqual(['開始', '外觀', '尺寸', '結束']);
    expect(copy.nodes.some(n => ['look', 'size'].includes(n.id))).toBe(false);
    const copiedForm = copy.nodes.find(n => n.name === '外觀')!.formIds[0];
    expect(copiedForm).not.toBe('form-look');
    expect(value.forms.find(f => f.id === copiedForm)).toMatchObject({ name: '外觀單（B 線）', fields: [field] });
    expect(value.relations.map(r => `${r.from.formId}>${r.to.formId}`)).toEqual(['form-receive>form-look', `form-receive>${copiedForm}`]);
    expect(Object.values(value.layout[graphId])).toEqual([{ x: 5, y: 6 }]);
    expect(names(resolveLine(value, 'LINE-B'))).toEqual(['收料', '檢驗', '外觀', '尺寸']);
  });

  test('沒有預設子流程的節點給一張空的；同一條產線不能建兩次', () => {
    const made = addLineSubflow(withLine(), 'receive', 'LINE-B');
    if ('problem' in made) throw new Error(made.problem);
    expect(made.value.graphs.find(g => g.id === made.graphId)!.nodes.map(n => n.kind)).toEqual(['start', 'end']);
    expect(addLineSubflow(withSubflow().value, 'check', 'LINE-B')).toEqual({ problem: '這條產線已經有專用的子流程。' });
  });

  // The second guard refuses a missing key, so a deliberate removal has to leave the emptied one behind.
  test('改回預設：專用子流程與它的表單、關聯一起刪掉，留下空的紀錄，寫得進去', () => {
    const { value } = withSubflow();
    const removal = removeLineSubflow(value, 'check', 'LINE-B');
    expect(at(removal.value, 'check').childGraphByLine).toEqual({});
    expect(removal.value.graphs.map(g => g.id)).toEqual(['root', 'sub']);
    expect(removal.value.forms.map(f => f.id)).toEqual(['form-receive', 'form-look']);
    expect(removal.value.relations.map(r => r.id)).toEqual(['rel-1']);
    expect(writeRefusal(value, removal.value)).toBeUndefined();
    expect(exportAovGraph(removal.value)).not.toContain('childGraphByLine');
  });

  test('刪除全部產線：留下空的 lines，寫得進去，匯出不寫出，再匯入等於沒有產線', () => {
    const { value } = withSubflow();
    const removal = removeLine(value, 'LINE-B');
    expect(removal.value.lines).toEqual([]);
    expect(removal.graphs.map(g => g.name)).toEqual(['檢驗步驟（B 線）']);
    expect(writeRefusal(value, removal.value)).toBeUndefined();
    expect(integrityErrors(removal.value)).toEqual([]);
    const back = importAovGraph(exportAovGraph(removal.value)).value;
    expect('lines' in back).toBe(false);
    expect(back.graphs.map(g => g.id)).toEqual(['root', 'sub']);
  });

  // The canvas asks this one function for both guards; the second one must hold without the first.
  test('由某條產線展開結果算出的文件，就算沒有唯讀理由也不寫入', () => {
    const { value } = withSubflow();
    expect(writeRefusal(value, resolveLine(value, 'LINE-B'))).toContain('沒有寫入');
    expect(writeRefusal(value, value, '唯讀中')).toBe('唯讀中');
    expect(writeRefusal(value, value)).toBeUndefined();
  });

  test('代碼與名稱不能用時說得出原因', () => {
    const doc = withLine();
    expect(newLineProblem(doc, '線一', '甲')).toContain('英文字母');
    expect(newLineProblem(doc, 'line-b', '甲')).toContain('不分大小寫');
    expect(newLineProblem(doc, 'C', '   ')).toBe('請填產線名稱。');
    expect(newLineProblem(doc, 'C', ' B 線 ')).toContain('已經有叫「B 線」');
    expect(newLineProblem(doc, 'C', 'C 線')).toBe('');
  });
});

describe('D259: 複製的上限與巢狀', () => {
  // A copy that passes here and fails at export would show the person a raw schema message.
  test('表單或關聯超過文件上限時不複製，用中文說出原因', () => {
    const forms = withLine();
    for (let i = 0; i < 48; i++) forms.forms.push({ id: `extra-${i}`, name: `單${i}`, fields: [field] });
    expect(addLineSubflow(forms, 'check', 'LINE-B')).toEqual({ problem: '流程最多 50 張表單，目前已有 50 張，複製會再增加 1 張。' });
    const relations = withLine();
    for (let i = 0; i < 1224; i++) relations.relations.push({ ...relations.relations[0], id: `many-${i}` });
    const refused = addLineSubflow(relations, 'check', 'LINE-B');
    expect('problem' in refused && refused.problem).toContain('最多 1225 條表單關聯');
  });

  // Why it matters: copying the deeper line sub-flow again would leave the original where the line no longer walks.
  test('下層原本替這條產線建的子流程移到複本裡，不再複製一份，也不留在走不到的地方', () => {
    const base = withLine();
    base.graphs.push(graph('deeper', '深層', [node('deep', '深層步驟')]));
    base.graphs.find(g => g.id === 'sub')!.nodes.find(n => n.id === 'size')!.childGraphId = 'deeper';
    const first = addLineSubflow(base, 'size', 'LINE-B');
    if ('problem' in first) throw new Error(first.problem);
    const second = addLineSubflow(first.value, 'check', 'LINE-B');
    if ('problem' in second) throw new Error(second.problem);
    const value = second.value;
    expect(integrityErrors(value)).toEqual([]);
    expect(value.graphs.map(g => g.name)).not.toContain('深層（B 線）（B 線）');
    expect(at(value, 'size').childGraphByLine).toEqual({});
    const copiedSize = value.graphs.find(g => g.id === second.graphId)!.nodes.find(n => n.name === '尺寸')!;
    expect(copiedSize.childGraphId).toBe(first.graphId);
    expect(writeRefusal(first.value, value)).toBeUndefined();
    expect(names(resolveLine(value, 'LINE-B'))).toEqual(names(resolveLine(first.value, 'LINE-B')));
  });

  test('上層已換成專用子流程後，下層節點不能再替那條產線建立（走不到）', () => {
    const { value } = withSubflow();
    expect(lineWalks(value, 'look', 'LINE-B')).toBe(false);
    const refused = addLineSubflow(value, 'look', 'LINE-B');
    expect('problem' in refused && refused.problem).toContain('走不到這個節點');
  });

  test('改名存的是去掉前後空白的名稱，和新增一致', () => {
    expect(renameLine(withLine(), 'LINE-B', '  二號線 ').lines).toEqual([{ code: 'LINE-B', name: '二號線' }]);
  });
});

describe('D259: 畫面上管理產線', () => {
  let current: AovGraphDocument;
  let path: string[];
  function Editor({ initial = plain() }: { initial?: AovGraphDocument }) {
    const [doc, setDoc] = useState(initial); const [open, setPath] = useState(['root']); current = doc; path = open;
    return <WorkflowCanvas value={doc} onChange={setDoc} path={open} onPathChange={setPath} />;
  }
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const dialog = () => within(screen.getByRole('dialog'));
  const fill = (label: RegExp | string, value: string) => fireEvent.change(dialog().getByLabelText(label), { target: { value } });

  test('新增、改名、刪除；不能用的代碼與名稱說明原因、不寫入', () => {
    render(<Editor />);
    click('產線');
    fill(/產線代碼/, '線一'); fill('產線名稱', '甲線'); click('新增產線');
    expect(dialog().getByRole('alert').textContent).toContain('英文字母');
    expect(current.lines).toBeUndefined();
    fill(/產線代碼/, 'A'); click('新增產線');
    fill(/產線代碼/, 'B'); fill('產線名稱', '乙線'); click('新增產線');
    expect(current.lines).toEqual([{ code: 'A', name: '甲線' }, { code: 'B', name: '乙線' }]);
    const first = dialog().getAllByLabelText('名稱')[0];
    fireEvent.change(first, { target: { value: '乙線' } });
    expect(dialog().getByText('已經有叫「乙線」的產線。')).toBeTruthy();
    expect(current.lines![0].name).toBe('甲線');
    fireEvent.blur(first);
    expect((first as HTMLInputElement).value).toBe('甲線');
    fireEvent.change(first, { target: { value: '一號線' } });
    expect(current.lines![0].name).toBe('一號線');
    click('刪除產線：一號線'); click('確認刪除');
    click('刪除產線：乙線'); click('確認刪除');
    expect(current.lines).toEqual([]);
    expect(screen.queryByRole('combobox', { name: '檢視產線' })).toBeNull();
  });

  test('節點細項建立專用子流程後進到裡面並標明是哪條產線的；刪掉那條產線時退回上一層', () => {
    render(<Editor initial={withLine()} />);
    click('檢驗');
    click('建立「B 線」專用的子流程');
    expect(path).toHaveLength(2);
    expect(screen.getByText('這是產線「B 線」專用的子流程，只有這條產線會走到。')).toBeTruthy();
    click('產線'); click('刪除產線：B 線');
    expect(dialog().getByText('子流程：檢驗步驟（B 線）')).toBeTruthy();
    click('確認刪除');
    expect(path).toEqual(['root']);
    expect(current.graphs.map(g => g.id)).toEqual(['root', 'sub']);
  });

  // What the list leaves out is deleted without the person knowing.
  test('刪除產線與改回預設的清單都列出會一起刪掉的關聯', () => {
    render(<Editor initial={withSubflow().value} />);
    click('檢驗');
    click('「B 線」改回預設');
    expect(screen.getByRole('region', { name: '確認改回預設' }).textContent).toMatch(/關聯：.*收料單.*外觀單（B 線）/);
    click('產線'); click('刪除產線：B 線');
    expect(screen.getByRole('region', { name: '確認刪除產線' }).textContent).toMatch(/關聯：.*收料單.*外觀單（B 線）/);
  });

  test('寫入被拒時，抽屜裡自己說出原因', () => {
    const doc = withLine();
    render(<LineManager value={doc} onChange={() => false} returnFocusTo={{ current: null }} onClose={() => {}} />);
    fill(/產線代碼/, 'C'); fill('產線名稱', 'C 線'); click('新增產線');
    expect(dialog().getByRole('alert').textContent).toBe('這次修改沒有寫入。');
    fireEvent.change(dialog().getByLabelText('名稱'), { target: { value: '二號線' } });
    fireEvent.blur(dialog().getByLabelText('名稱'));
    expect(dialog().getByRole('alert').textContent).toBe('這次修改沒有寫入。');
  });

  test('改回預設要先列出會刪掉什麼，確認後才刪', () => {
    render(<Editor initial={withSubflow().value} />);
    click('檢驗');
    click('「B 線」改回預設');
    expect(screen.getByRole('region', { name: '確認改回預設' }).textContent).toContain('表單：外觀單（B 線）');
    expect(current.graphs).toHaveLength(3);
    click('確認改回預設');
    expect(current.graphs).toHaveLength(2);
    expect(screen.getByText('B 線：用預設')).toBeTruthy();
  });

  // Lines are edited on the document itself, so opening the drawer from a line's view goes back to the default flow first.
  test('檢視某條產線時打開產線管理，先回到預設流程，改得進去', () => {
    render(<Editor initial={withSubflow().value} />);
    fireEvent.change(screen.getByRole('combobox', { name: '檢視產線' }), { target: { value: 'LINE-B' } });
    click('產線');
    fireEvent.change(dialog().getByLabelText('名稱'), { target: { value: '二號線' } });
    expect(current.lines).toEqual([{ code: 'LINE-B', name: '二號線' }]);
    expect(current.graphs).toHaveLength(3);
  });
});
