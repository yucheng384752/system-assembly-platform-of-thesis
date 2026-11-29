// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { emptyGraph, exportAovGraph } from './workflowGraph';
import { loadExample } from './exampleHints';
import { openFlow } from './testNav';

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
  step(0);
  await importFile(text); // the same file: every node comes back under the identifier it had
  await waitFor(() => expect(screen.getByText(/^節點細項裡原本 2 個節點的物料流設定已清除/)).toBeTruthy());
  step(1);
  expect(kinds().length).toBeGreaterThan(1);
  expect(kinds().map(select => select.value).join('')).toBe('');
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
