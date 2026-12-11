// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from './AovCanvasApp';
import * as transfer from './fileTransfer';
import { emptyGraph, exportAovGraph } from './workflowGraph';
import { loadExample } from './exampleHints';
import { addTool, startLogic } from './testNav';
import { readFileSync } from 'node:fs';
import { emptyProjectDetails, withoutNodeSettings, withoutRemovedNodes } from '../../../libs/aov-integration/projectDetails';
import { asOldVersion, asVersion7, asVersion8 } from './oldVersion.fixture';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
async function importFile(text: string) {
  const toggle = screen.getByRole('button', { name: '匯入流程規格' });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
  const file = new File([text], 'flow.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => text });
  fireEvent.change(screen.getByLabelText('選擇流程規格檔'), { target: { files: [file] } });
  await waitFor(() => expect((screen.getByLabelText('選擇流程規格檔') as HTMLInputElement).disabled).toBe(false));
}

test('standalone title, controls, empty factory screen and live canvas render', () => {
  render(<App />);
  expect(screen.getByRole('heading', { level: 1, name: 'AoV 畫布' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '匯入流程規格' }).getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByRole('button', { name: '下載流程規格' }).classList.contains('primary')).toBe(true);
  expect(screen.getByText('關閉或重新整理前請先下載流程規格')).toBeTruthy();
  expect(screen.getByLabelText('工廠名稱')).toBeTruthy();
  startLogic();
  expect(screen.getByRole('heading', { name: '工具箱' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '開始' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '結束' })).toBeTruthy();
});

test('exported file imports into the real canvas and downloads identical content', async () => {
  const download = vi.spyOn(transfer, 'downloadJson').mockImplementation(() => {});
  const value = loadExample(emptyGraph);
  const text = exportAovGraph(value);
  render(<App />);
  startLogic('舊工廠');
  await importFile(text);
  await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。').closest('[role="status"]')).toBeTruthy());
  expect(screen.queryByDisplayValue('舊工廠')).toBeNull();
  expect(screen.getByDisplayValue(value.factories[0].name)).toBeTruthy();
  click(new RegExp(`^開啟：${value.graphs[0].name}`));
  for (const node of value.graphs[0].nodes) expect(screen.getByRole('button', { name: node.name })).toBeTruthy();
  click('下載流程規格');
  expect(download).toHaveBeenCalledExactlyOnceWith(text, 'aov-flow.json');
  expect(JSON.parse(download.mock.calls[0][0])).toEqual(value);
  expect(screen.getByText('已下載流程規格').getAttribute('role')).toBe('status');
});

test('bad format alerts and keeps the current flow and open canvas', async () => {
  const download = vi.spyOn(transfer, 'downloadJson').mockImplementation(() => {});
  const value = loadExample(emptyGraph);
  const text = exportAovGraph(value);
  render(<App />);
  await importFile(text);
  await waitFor(() => expect(screen.getByDisplayValue(value.factories[0].name)).toBeTruthy());
  click(new RegExp(`^開啟：${value.graphs[0].name}`));
  await importFile('{"format":"unrecognized"}');
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('無法辨識的檔案格式。原流程已保留。'));
  expect(screen.getByRole('button', { name: '開始' })).toBeTruthy();
  click('下載流程規格');
  expect(download).toHaveBeenCalledExactlyOnceWith(text, 'aov-flow.json');
});

test('incomplete flow keeps download enabled but blocks the file with an alert', () => {
  const download = vi.spyOn(transfer, 'downloadJson').mockImplementation(() => {});
  render(<App />);
  expect((screen.getByRole('button', { name: '下載流程規格' }) as HTMLButtonElement).disabled).toBe(false);
  click('下載流程規格');
  expect(download).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toBe('流程規格尚未完成：請先建立工廠與生產邏輯。');
  startLogic();
  click('下載流程規格');
  expect(download).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('尚未建立節點');
});

test.each([5, 6, 7, 8, 9] as const)('importing a canvas file of version %i does not say an old flow was converted', async version => {
  // Versions 5 to 9 are already canvases (they load as version 9, losing nothing); only versions 1 to 4 are converted and get the notice.
  // Why 7 and 8 are here: the notice once keyed on "not 5 or 6", so a file of the newest versions was called an old flow.
  render(<App />);
  const current = JSON.parse(exportAovGraph(loadExample(emptyGraph)));
  await importFile(JSON.stringify(version === 9 ? current : version === 8 ? asVersion8(current) : version === 7 ? asVersion7(current) : asOldVersion(current, version)));
  await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
  expect(screen.queryByText(/舊版流程已轉換為畫布/)).toBeNull();
});

test('remount clears flow data without writing browser storage', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem');
  const view = render(<App />);
  await importFile(exportAovGraph(loadExample(emptyGraph)));
  await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
  expect(write).not.toHaveBeenCalled();
  view.unmount();
  render(<App />);
  expect((screen.getByLabelText('工廠名稱') as HTMLInputElement).value).toBe('');
  expect(screen.queryByRole('button', { name: /^開啟：/ })).toBeNull();
});

// jsdom has no layout, so a collapsed canvas is invisible to the render tests above. React Flow sizes itself from 100% of its
// parent, so the canvas needs a definite height: "height: auto" made it zero tall and the nodes were never drawn (found in Chrome).
test('the standalone page never gives the canvas an automatic height', () => {
  const css = readFileSync(`${import.meta.dirname}/style.css`, 'utf8');
  const rules = [...css.matchAll(/([^{}]*\.aov-standalone[^{}]*\.workflow-canvas\b[^{}]*)\{([^}]*)\}/g)];
  for (const [, , body] of rules) expect(body).not.toMatch(/(^|;)\s*height\s*:\s*auto/);
  expect(css).toContain('.workflow-canvas { height: 70vh; min-height: 28rem;');
});

// Why: node settings are looked up by node identifier, and identifiers repeat from one flow to the next. Settings left
// over from the flow that was replaced would be applied to nodes they were never made for, and saved with them.
const kinds = () => screen.getAllByLabelText('物料流類別') as HTMLSelectElement[];
test('importing a flow file drops the node settings of the flow it replaces and says how many', async () => {
  const text = exportAovGraph(loadExample(emptyGraph));
  render(<App />);
  await importFile(text);
  await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
  expect(screen.queryByText(/物料流設定已清除/)).toBeNull(); // nothing was set yet: nothing is said
  fireEvent.change(kinds()[0], { target: { value: 'pick' } });
  fireEvent.change(kinds()[1], { target: { value: 'sink' } });
  expect(kinds().filter(select => select.value).length).toBe(2);
  click('新增物料型別');
  expect(screen.getByRole('group', { name: /^物料型別 1/ })).toBeTruthy();
  await importFile(text); // the same file: every node comes back under the identifier it had
  await waitFor(() => expect(screen.getByText('節點細項裡原本 2 個節點的物料流設定已清除：設定是依節點對應的，不能沿用到匯入的流程，請重新設定。物料型別與表單庫保留。')).toBeTruthy());
  expect(kinds().map(select => select.value).join('')).toBe('');
  expect(screen.getByRole('group', { name: /^物料型別 1/ })).toBeTruthy(); // not tied to a node: kept
});

test('loading an example says the node settings go with the flow, and drops them', async () => {
  render(<App />);
  await importFile(exportAovGraph(loadExample(emptyGraph)));
  await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
  fireEvent.change(kinds()[0], { target: { value: 'pick' } });
  click('範例庫');
  fireEvent.click(screen.getAllByRole('button', { name: /^載入到畫布/ }).find(button => !(button as HTMLButtonElement).disabled)!);
  expect(screen.getByText('節點細項裡 1 個節點的物料流設定也會清除；物料型別與表單庫保留。')).toBeTruthy();
  click('取消');
  expect(kinds().filter(select => select.value).length).toBe(1); // cancelled: still there
  fireEvent.click(screen.getAllByRole('button', { name: /^載入到畫布/ }).find(button => !(button as HTMLButtonElement).disabled)!);
  click('確認載入');
  expect(screen.queryAllByLabelText('物料流類別').map(select => (select as HTMLSelectElement).value).join('')).toBe('');
  // The example's nodes have other identifiers, so an empty screen proves nothing: the settings are gone only if the
  // next import finds none to drop.
  await importFile(exportAovGraph(loadExample(emptyGraph)));
  await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
  expect(screen.queryByText(/物料流設定已清除/)).toBeNull();
});

test('dropping node settings keeps the material types', () => {
  const details = { ...emptyProjectDetails, materials: [{ key: 'ingot', name: '原料錫錠', dimension: 'mass' as const, baseUnit: 'kg' }], nodes: { 'node-1': { kind: 'pick' as const, location: 'wh.raw', material: 'ingot' } } };
  expect(withoutNodeSettings(details)).toEqual({ ...details, nodes: {} });
});

// Why: a new node is given the lowest free identifier, which is the one a deleted node just freed. Without this the new
// node would start with the settings of the node that was deleted.
test('a node made after another was deleted does not start with the settings of the deleted node', () => {
  render(<App />);
  startLogic();
  addTool('業務節點'); addTool('業務節點'); // the second one stays selected
  fireEvent.change(kinds()[0], { target: { value: 'pick' } });
  fireEvent.change(kinds()[1], { target: { value: 'sink' } });
  click('刪除節點'); click('確認刪除');
  expect(kinds().map(select => select.value)).toEqual(['pick']); // the node that is still there keeps its settings
  addTool('業務節點');
  expect(kinds().map(select => select.value)).toEqual(['pick', '']);
});

test('only settings of nodes the edit removed are dropped; settings loaded for nodes that were never there stay', () => {
  const pick = { kind: 'pick' as const, location: 'wh.raw', material: 'ingot' };
  const details = { ...emptyProjectDetails, nodes: { 'node-1': pick, 'node-2': pick, 'from-a-file': pick } };
  expect(Object.keys(withoutRemovedNodes(details, ['node-1', 'node-2'], ['node-2', 'node-3']).nodes)).toEqual(['node-2', 'from-a-file']);
  expect(withoutRemovedNodes(details, ['node-1', 'node-2'], ['node-1', 'node-2', 'node-3'])).toBe(details); // nothing removed: untouched
});
