// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, test } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { emptyFormLibrary, type FormLibrary } from '../../../libs/aov-integration/formLibrary';
import { emptyProjectDetails, type ProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { App } from './App';
import { NodeDetailsStep, nodeDetailsError } from './NodeDetailsStep';
import { openFlow } from './testNav';
import { emptyGraph, type AovGraphDocument, type GraphNode } from './workflowGraph';
afterEach(cleanup);

const node = (id: string, name: string, kind: GraphNode['kind'] = 'node'): GraphNode =>
  ({ id, kind, name, when: '', owner: '', actionId: null, params: {}, formIds: [], childGraphId: null });
const graph: AovGraphDocument = {
  ...emptyGraph,
  factories: [{ id: 'f1', name: 'DF', logicGraphIds: ['g1'] }],
  graphs: [{ id: 'g1', name: '錫棒生產', nodes: [node('s', '開始', 'start'), node('n1', '領料'), node('n2', '入庫'), node('n3', '加工'), node('e', '結束', 'end')], edges: [] }],
};
const base: ProjectDetails = { ...emptyProjectDetails, materials: [{ key: 'ingot', name: '原料錫錠', dimension: 'mass', baseUnit: 'kg' }] };

let latest: ProjectDetails = base;
let latestForms: FormLibrary = emptyFormLibrary;
let replaceAll: (details: ProjectDetails) => void = () => {}; // what loading another details file does: the whole table is swapped
const note = () => [...document.querySelectorAll('.key-note')].map(a => a.textContent).join('');
import { readFileSync } from 'node:fs';
function Harness({ initial = base, library = emptyFormLibrary }: { initial?: ProjectDetails; library?: FormLibrary }) {
  const [details, setDetails] = useState(initial);
  const [forms, setForms] = useState(library);
  latest = details; latestForms = forms; replaceAll = setDetails;
  return <NodeDetailsStep graph={graph} details={details} forms={forms} onChange={setDetails} onFormsChange={setForms} />;
}
const card = (name: string) => screen.getByRole('group', { name });
const choose = (label: string, value: string, scope: HTMLElement = document.body) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });

test('只列出最上層的一般節點：開始與結束是畫布裝飾，不需要設定', () => {
  render(<Harness />);
  expect(screen.getAllByRole('group').map(g => g.querySelector('legend')?.textContent)).toEqual(expect.arrayContaining(['領料', '入庫', '加工']));
  expect(screen.queryByRole('group', { name: '開始' })).toBeNull();
  expect(screen.queryByRole('group', { name: '結束' })).toBeNull();
});

test('領料只問倉位與物料；入庫或出庫多問方向，切換類別時保留已填的倉位與物料', () => {
  render(<Harness />);
  choose('物料流類別', 'pick', card('領料'));
  expect(within(card('領料')).queryByLabelText('方向')).toBeNull();
  choose('倉位代碼', 'wh.raw', card('領料')); choose('物料型別', 'ingot', card('領料'));
  expect(latest.nodes.n1).toEqual({ kind: 'pick', location: 'wh.raw', material: 'ingot' });

  choose('物料流類別', 'sink', card('領料'));
  expect(latest.nodes.n1).toEqual({ kind: 'sink', direction: '', location: 'wh.raw', material: 'ingot' });
  const options = within(within(card('領料')).getByLabelText('方向')).getAllByRole('option').map(o => o.textContent);
  expect(options).toEqual(['請選擇', '入庫', '入庫（回鍋）', '出庫（給客戶）', '出庫（到外部）', '出庫（報廢）']);
});

test('選回「尚未設定」就移除該節點的設定', () => {
  render(<Harness initial={{ ...base, nodes: { n1: { kind: 'pick', location: 'wh.raw', material: 'ingot' } } }} />);
  choose('物料流類別', '', card('領料'));
  expect(latest.nodes).toEqual({});
});

test('填到一半的設定擋下步驟並用業務語言說明；完整後顯示可以轉成專案', () => {
  render(<Harness />);
  choose('物料流類別', 'sink', card('入庫'));
  expect(nodeDetailsError(latest, graph)).toContain('尚未選擇入庫或出庫的方向');
  // Why: the person named the node 入庫 on the canvas and never saw its identifier (n2); a message that says n2 does not
  // tell them which card to fix. Both places that show it are checked: the step's own notice and the list on the right.
  expect(nodeDetailsError(latest, graph)).toBe('節點「入庫」尚未選擇入庫或出庫的方向。');
  expect(screen.getByRole('status').textContent).toContain('節點「入庫」的倉位代碼');
  expect(screen.getByRole('status').textContent).not.toContain('n2');
  expect(within(screen.getByRole('status')).getByText(/尚有未填完的設定/)).toBeTruthy();
  choose('方向', 'stock-in', card('入庫')); choose('倉位代碼', 'wh.fg', card('入庫')); choose('物料型別', 'ingot', card('入庫'));
  expect(nodeDetailsError(latest, graph)).toBe('');
});

test('還沒設定的節點不擋步驟（目前只支援三種），但轉成專案時被指出', () => {
  render(<Harness initial={{ ...base, nodes: { n1: { kind: 'pick', location: 'wh.raw', material: 'ingot' } } }} />);
  expect(nodeDetailsError(latest, graph)).toBe('');
  const status = screen.getByRole('status');
  expect(within(status).getByText('尚不能轉成專案：')).toBeTruthy();
  expect(within(status).getByText('節點「入庫」還沒有設定物料流類別（領料、入庫或出庫）。')).toBeTruthy();
  expect(within(status).getByText('DF / 錫棒生產')).toBeTruthy();
});

test('被節點使用的物料型別不能移除、識別碼不能改；沒被使用的可以', () => {
  render(<Harness initial={{ ...base, materials: [...base.materials, { key: 'bar', name: '錫棒', dimension: 'mass', baseUnit: 'kg' }], nodes: { n1: { kind: 'pick', location: 'wh.raw', material: 'ingot' } } }} />);
  const [first, second] = screen.getAllByRole('group').filter(g => g.querySelector('legend')?.textContent?.startsWith('物料型別'));
  expect((within(first).getByRole('button', { name: '移除物料型別' }) as HTMLButtonElement).disabled).toBe(true);
  expect((within(first).getByLabelText(/識別碼/) as HTMLInputElement).readOnly).toBe(true);
  fireEvent.click(within(second).getByRole('button', { name: '移除物料型別' }));
  expect(latest.materials.map(m => m.key)).toEqual(['ingot']);
});

test('新增物料型別給一個不會重複的英文識別碼，名稱留白待填；換量綱時單位跟著換', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: '新增物料型別' }));
  expect(latest.materials[1]).toEqual({ key: 'material2', name: '', dimension: 'mass', baseUnit: 'kg' });
  expect(nodeDetailsError(latest, graph)).toContain('沒有名稱');
  const group = screen.getAllByRole('group').find(g => g.querySelector('legend')?.textContent === '物料型別 2')!;
  choose('量綱', 'count', group);
  expect(latest.materials[1]).toMatchObject({ dimension: 'count', baseUnit: 'pcs' });
});

test('沒有工廠時提示先建立，而不是顯示空白', () => {
  render(<NodeDetailsStep graph={emptyGraph} details={emptyProjectDetails} forms={emptyFormLibrary} onChange={() => {}} onFormsChange={() => {}} />);
  expect(screen.getByText('請先在「流程畫布」建立工廠與生產邏輯。')).toBeTruthy();
});

test('步驟條在「流程畫布」與「功能選配」之間多了「節點細項」', () => {
  render(<App />); openFlow();
  const names = screen.getAllByRole('button', { name: /^0\d / }).map(b => b.textContent?.replace(/\s+/g, ' ').trim());
  expect(names.slice(0, 3).map(n => n?.slice(0, 7))).toEqual(['01 流程畫布', '02 節點細項', '03 功能選配']);
  fireEvent.click(screen.getByRole('button', { name: /02 節點細項/ }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('節點細項');
});

test('載入了別的流程的設定：對應的節點已不在流程中時，右側列出節點識別碼', () => {
  render(<Harness initial={{ ...base, nodes: { n1: { kind: 'pick', location: 'wh.raw', material: 'ingot' }, gone: { kind: 'pick', location: 'wh.raw', material: 'ingot' } } }} />);
  expect(screen.getByText(/有 1 個設定對應的節點已不在目前的流程中（gone）/)).toBeTruthy();
});


test('加工：還沒有加工操作時提示先新增；新增後才能選，並出現可重工對照表（D249）', () => {
  render(<Harness />);
  choose('物料流類別', 'process', card('加工'));
  expect(within(card('加工')).getByText(/還沒有加工操作/)).toBeTruthy();
  expect(screen.queryByText('可重工對照表')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: '新增加工操作' }));
  expect(latest.operations).toEqual([{ key: 'operation1', name: '' }]);
  fireEvent.change(within(screen.getByRole('group', { name: /^加工操作 1/ })).getByLabelText('名稱'), { target: { value: '澆鑄' } });
  choose('加工操作', 'operation1', card('加工'));
  expect(latest.nodes.n3).toEqual({ kind: 'process', material: '', operation: 'operation1' });

  // the table has a row per material and operation, and an undeclared cell stays undeclared (no default)
  const cell = screen.getByLabelText(/原料錫錠做過「澆鑄」/);
  expect((cell as HTMLSelectElement).value).toBe('');
  fireEvent.change(cell, { target: { value: 'no' } });
  expect(latest.rework).toEqual([{ material: 'ingot', operation: 'operation1', reworkable: false }]);
  fireEvent.change(cell, { target: { value: '' } });
  expect(latest.rework).toEqual([]);
});

test('改識別碼或移除物料與加工操作時，對照表跟著動，不留下畫面看不到也修不了的格子', () => {
  const start: ProjectDetails = { ...base, operations: [{ key: 'cast', name: '澆鑄' }, { key: 'draw', name: '拉伸' }],
    rework: [{ material: 'ingot', operation: 'cast', reworkable: true }, { material: 'ingot', operation: 'draw', reworkable: false }] };
  render(<Harness initial={start} />);
  fireEvent.change(within(screen.getByRole('group', { name: /^物料型別 1/ })).getByLabelText('識別碼（英文字母、數字與底線）'), { target: { value: 'tin' } });
  expect(latest.rework.map(r => r.material)).toEqual(['tin', 'tin']);
  fireEvent.click(screen.getAllByRole('button', { name: '移除加工操作' })[1]);
  expect(latest.operations.map(o => o.key)).toEqual(['cast']);
  expect(latest.rework).toEqual([{ material: 'tin', operation: 'cast', reworkable: true }]);
  fireEvent.click(screen.getByRole('button', { name: '移除物料型別' }));
  expect(latest.rework).toEqual([]);
});

test('已有加工節點使用的加工操作不能移除；上游有不可重工的加工時，設定檢查擋下連到回鍋入庫的連線', () => {
  const used: ProjectDetails = { ...base, operations: [{ key: 'cast', name: '澆鑄' }], nodes: { n3: { kind: 'process', material: 'ingot', operation: 'cast' } } };
  render(<Harness initial={used} />);
  expect((screen.getByRole('button', { name: '移除加工操作' }) as HTMLButtonElement).disabled).toBe(true);
  cleanup();

  const chained: AovGraphDocument = { ...graph, graphs: [{ ...graph.graphs[0], edges: [{ id: 'e1', from: 'n3', to: 'n2' }] }] };
  const blocked: ProjectDetails = { ...used, rework: [{ material: 'ingot', operation: 'cast', reworkable: false }],
    nodes: { n3: used.nodes.n3, n2: { kind: 'sink', direction: 'rework', location: 'wh.rw', material: 'ingot' } } };
  expect(nodeDetailsError(blocked, chained)).toContain('不可重工');
  expect(nodeDetailsError({ ...blocked, rework: [{ material: 'ingot', operation: 'cast', reworkable: true }] }, chained)).toBe('');
});

test('改識別碼途中打成另一個已有的識別碼：這個改動不被採用，兩個加工操作與各自的對照表格子都不動', () => {
  const start: ProjectDetails = { ...base, operations: [{ key: 'operation1', name: '甲' }, { key: 'operation12', name: '乙' }],
    rework: [{ material: 'ingot', operation: 'operation1', reworkable: true }, { material: 'ingot', operation: 'operation12', reworkable: false }] };
  render(<Harness initial={start} />);
  const second = () => within(screen.getByRole('group', { name: /^加工操作 2/ })).getByLabelText('識別碼（英文字母、數字與底線）');
  fireEvent.change(second(), { target: { value: 'operation1' } }); // one character deleted: now the same as the first
  expect(latest.operations.map(o => o.key), '撞名的文字不交給畫面外的設定').toEqual(['operation1', 'operation12']);
  expect(latest.rework).toEqual(start.rework);
  expect(note(), '撞名時要說明原因，不能無聲卡住').toContain('不能相同');
  expect((second() as HTMLInputElement).value, '輸入框顯示正在打的字').toBe('operation1');
  fireEvent.change(second(), { target: { value: 'operation13' } }); // keeps typing to a free key
  expect(note()).toBe('');
  expect(latest.rework).toEqual([{ material: 'ingot', operation: 'operation1', reworkable: true }, { material: 'ingot', operation: 'operation13', reworkable: false }]);

  cleanup();
  const twoMaterials: ProjectDetails = { ...start, materials: [...base.materials, { key: 'ingot2', name: '錫錠二', dimension: 'mass', baseUnit: 'kg' }],
    rework: [{ material: 'ingot', operation: 'operation1', reworkable: true }, { material: 'ingot2', operation: 'operation1', reworkable: false }] };
  render(<Harness initial={twoMaterials} />);
  fireEvent.change(within(screen.getByRole('group', { name: /^物料型別 2/ })).getByLabelText('識別碼（英文字母、數字與底線）'), { target: { value: 'ingot' } });
  expect(latest.materials.map(m => m.key)).toEqual(['ingot', 'ingot2']);
  expect(latest.rework).toEqual(twoMaterials.rework);
});

test('撞名時離開欄位會還原；想把 a 改成既有的 b 再清空，清空後設定也跟著變成空白', () => {
  const start: ProjectDetails = { ...base, operations: [{ key: 'a', name: '甲' }, { key: 'b', name: '乙' }] };
  render(<Harness initial={start} />);
  const first = () => within(screen.getByRole('group', { name: /^加工操作 1/ })).getByLabelText('識別碼（英文字母、數字與底線）') as HTMLInputElement;
  fireEvent.change(first(), { target: { value: 'b' } });
  expect(note()).not.toBe('');
  fireEvent.change(first(), { target: { value: '' } }); // delete it: free again (an empty key is for the check to report, not for this field)
  expect(note()).toBe('');
  fireEvent.change(first(), { target: { value: 'b' } });
  fireEvent.blur(first());
  expect(first().value, '離開欄位還原成目前採用的值（清空那一刻已採用空白）').toBe('');
  expect(latest.operations.map(o => o.key)).toEqual(['', 'b']);
});

test('外部改動（改名、整份換掉）時，打到一半的字只被丟棄、不會被寫進設定；欄位回到設定裡的字', () => {
  const start: ProjectDetails = { ...base, operations: [{ key: 'a', name: '甲' }, { key: 'b', name: '乙' }],
    rework: [{ material: 'ingot', operation: 'a', reworkable: true }, { material: 'ingot', operation: 'b', reworkable: false }] };
  render(<Harness initial={start} />);
  const field = (n: number) => within(screen.getByRole('group', { name: new RegExp(`^加工操作 ${n}`) })).getByLabelText('識別碼（英文字母、數字與底線）') as HTMLInputElement;
  fireEvent.change(field(1), { target: { value: 'b' } });
  expect(note(), '說明還原成哪一個值').toContain('目前採用的「a」');
  // the second row is renamed from outside: the typed 'b' is dropped, never written
  fireEvent.change(field(2), { target: { value: 'c' } });
  expect(note()).toBe('');
  expect(field(1).value).toBe('a');
  expect(latest.operations.map(o => o.key), '欄位顯示的就是設定').toEqual(['a', 'c']);

  // another details file is loaded while row 2 is half typed into a clash: the new file's table must not change
  const loaded: ProjectDetails = { ...base, operations: [{ key: 'x', name: '新甲' }, { key: 'b', name: '新乙' }],
    rework: [{ material: 'ingot', operation: 'x', reworkable: true }, { material: 'ingot', operation: 'b', reworkable: false }] };
  fireEvent.change(field(2), { target: { value: 'x' } });
  act(() => replaceAll(loaded));
  expect(latest, '載入的檔案原樣，草稿沒有被寫進去').toEqual(loaded);
  expect([field(1).value, field(2).value]).toEqual(['x', 'b']);
  expect(note()).toBe('');
});

test('載入的檔案本身就有重複識別碼：說明講的是重複，不是「還原成」同一個字', () => {
  const duplicated: ProjectDetails = { ...base, operations: [{ key: 'a', name: '甲' }, { key: 'a', name: '乙' }] };
  render(<Harness initial={duplicated} />);
  expect(note()).toContain('與另一項重複');
  expect(note()).not.toContain('還原成');
});

test('撞名說明的元素一直在、是常駐的即時區域，只換文字（報讀器才念得出來）；位置預留固定高度的樣式存在', () => {
  const start: ProjectDetails = { ...base, operations: [{ key: 'a', name: '甲' }, { key: 'b', name: '乙' }] };
  render(<Harness initial={start} />);
  const group = within(screen.getByRole('group', { name: /^加工操作 1/ }));
  const input = group.getByLabelText('識別碼（英文字母、數字與底線）');
  const el = input.closest('details')!.querySelector('.key-note')!;
  expect(el.getAttribute('aria-live'), '常駐的即時區域：內容換字就會被念出來').toBe('assertive');
  expect(el.textContent).toBe('');
  fireEvent.change(input, { target: { value: 'b' } });
  expect(input.closest('details')!.querySelector('.key-note'), '同一個元素，不是新插入的一行').toBe(el);
  expect(el.textContent).not.toBe('');
  // jsdom has no layout, so the reservation itself is held by the stylesheet rule: a fixed height, not min-height, or the line grows with its text
  const css = readFileSync(import.meta.dirname + '/style.css', 'utf8');
  const rule = /\.key-note\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(rule).toMatch(/(^|[\s;])height:\s*[\d.]+em/);
  expect(rule).not.toMatch(/min-height|display:\s*none/);
});
