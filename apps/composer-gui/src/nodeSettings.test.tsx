// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { WorkflowTransfer } from './WorkflowTransfer';
import { emptyGraph, exportAovGraph } from './workflowGraph';
import { loadExample } from './exampleHints';
import { addTool, openFlow, startLogic } from './testNav';

afterEach(cleanup);
const step = (index: number) => fireEvent.click(within(screen.getByRole('navigation', { name: '組裝步驟' })).getAllByRole('button')[index]);
const kinds = () => screen.queryAllByLabelText('物料流類別') as HTMLSelectElement[];
async function importFile(text: string) {
  const toggle = screen.getByRole('button', { name: '匯入流程規格' });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
  const file = new File([text], 'flow.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => text });
  fireEvent.change(screen.getByLabelText('選擇流程規格檔'), { target: { files: [file] } });
  await waitFor(() => expect((screen.getByLabelText('選擇流程規格檔') as HTMLInputElement).disabled).toBe(false));
}

// Why: in the Composer the node settings live in step 02 and the flow is replaced in step 01. Settings are looked up by
// node identifier, and identifiers repeat from one flow to the next, so what was set for the old flow would be applied
// to the new one, out of sight, and go into the delivery package and the case library with it.
test('Composer: a flow file imported in step 01 drops the node settings of step 02 and says how many', async () => {
  const text = exportAovGraph(loadExample(emptyGraph));
  render(<App />); openFlow();
  await importFile(text);
  await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
  step(1);
  fireEvent.change(kinds()[0], { target: { value: 'pick' } });
  fireEvent.change(kinds()[1], { target: { value: 'sink' } });
  fireEvent.click(screen.getByRole('button', { name: '新增物料型別' }));
  step(0);
  await importFile(text); // the same file: every node comes back under the identifier it had
  await waitFor(() => expect(screen.getByText(/^節點細項裡原本 2 個節點的物料流設定已清除/)).toBeTruthy());
  step(1);
  expect(kinds().length).toBeGreaterThan(1);
  expect(kinds().map(select => select.value).join('')).toBe('');
  expect(screen.getByRole('group', { name: /^物料型別 1/ })).toBeTruthy(); // not tied to a node: kept
});

test('Composer: an example loaded in step 01 drops the node settings of step 02 after saying so', async () => {
  render(<App />); openFlow();
  await importFile(exportAovGraph(loadExample(emptyGraph)));
  await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
  step(1);
  fireEvent.change(kinds()[0], { target: { value: 'pick' } });
  step(0);
  fireEvent.click(screen.getByRole('button', { name: '範例庫' }));
  fireEvent.click(screen.getAllByRole('button', { name: /^載入到畫布/ }).find(button => !(button as HTMLButtonElement).disabled)!);
  expect(screen.getByText('節點細項裡 1 個節點的物料流設定也會清除；物料型別與表單庫保留。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '確認載入' }));
  step(1);
  expect(kinds().map(select => select.value).join('')).toBe('');
  // The example's nodes have other identifiers, so an empty screen proves nothing: the settings are gone only if the
  // next import finds none to drop.
  step(0);
  await importFile(exportAovGraph(loadExample(emptyGraph)));
  await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
  expect(screen.queryByText(/物料流設定已清除/)).toBeNull();
});

// Why: a chosen file is read before it is installed, and on the canvas page the node settings stay editable meanwhile.
// What is said must be what is dropped at that moment, not what was there when the file was chosen.
test('the number of dropped settings is the one held when the file is installed', async () => {
  const text = exportAovGraph(loadExample(emptyGraph));
  let finish: (value: string) => void = () => {};
  const file = new File([text], 'flow.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => new Promise<string>(resolve => { finish = resolve; }) });
  const view = render(<WorkflowTransfer onChange={vi.fn()} nodeSettings={0} />);
  fireEvent.click(screen.getByRole('button', { name: '匯入流程規格' }));
  fireEvent.change(screen.getByLabelText('選擇流程規格檔'), { target: { files: [file] } });
  view.rerender(<WorkflowTransfer onChange={vi.fn()} nodeSettings={3} />);
  finish(text);
  await waitFor(() => expect(screen.getByText(/^節點細項裡原本 3 個節點的物料流設定已清除/)).toBeTruthy());
});

// Why: a new node is given the lowest free identifier, which is the one a deleted node just freed.
test('Composer: a node made after another was deleted does not start with the settings of the deleted node', () => {
  render(<App />); openFlow();
  startLogic();
  addTool('業務節點'); addTool('業務節點');
  step(1);
  fireEvent.change(kinds()[0], { target: { value: 'pick' } });
  fireEvent.change(kinds()[1], { target: { value: 'sink' } });
  step(0);
  fireEvent.click(within(document.querySelector<HTMLElement>('.step-list')!).getAllByRole('button', { name: '業務節點' })[1]);
  fireEvent.click(screen.getByRole('button', { name: '刪除節點' }));
  // Why: the settings were made in another step and are out of sight here; the confirmation lists what goes with the node,
  // so it has to say this too, before the person confirms.
  expect(screen.getByRole('region', { name: '確認刪除節點' }).textContent).toContain('物料流設定也會移除');
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }));
  step(1);
  expect(kinds().map(select => select.value)).toEqual(['pick']); // the node that is still there keeps its settings
  step(0);
  addTool('業務節點');
  step(1);
  expect(kinds().map(select => select.value)).toEqual(['pick', '']);
  // A node with no settings has nothing to lose: the confirmation must not warn about settings that do not exist.
  step(0);
  fireEvent.click(within(document.querySelector<HTMLElement>('.step-list')!).getAllByRole('button', { name: '業務節點' })[1]);
  fireEvent.click(screen.getByRole('button', { name: '刪除節點' }));
  expect(screen.getByRole('region', { name: '確認刪除節點' }).textContent).not.toContain('物料流設定');
});
