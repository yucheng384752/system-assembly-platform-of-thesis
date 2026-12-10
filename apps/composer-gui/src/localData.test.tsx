// @vitest-environment jsdom
// The upload of a sample on the screen. Reading the fields out of the text itself is in localData.test.ts.
import { openFlow, startLogic, wireChain, addTool } from './testNav';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App, initialRecipe } from './App';
import { caseStoreClient } from './caseStoreClient';
import { exportRecipe } from '../../../libs/ui-runtime/recipe';
import { catalog } from './previewCatalog';
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function csv(name: string, text: string) {
  const file = new File([text], name); Object.defineProperty(file, 'text', { value: async () => text }); return file;
}
test('single-node upload names failures, retains only fields, and never sends or saves rows', async () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open'); const storage = vi.spyOn(Storage.prototype, 'setItem');
  render(<App />); openFlow(); startLogic();
  addTool('建立表單');
  fireEvent.change(screen.getByLabelText('名稱'), { target: { value: '檢驗' } });
  fireEvent.change(screen.getByLabelText('選擇標準 CSV 樣本'), { target: { files: [csv('broken.csv', 'a,a\n1,2')] } });
  await screen.findByText(/broken\.csv：第一列須為不重複/);
  fireEvent.change(screen.getByLabelText('選擇標準 CSV 樣本'), { target: { files: [csv('檢驗紀錄.csv', '批號,數量\nPRIVATE_SAMPLE_SENTINEL,3')] } });
  await waitFor(() => expect(screen.getByLabelText('欄位 1 名稱')).toBeTruthy());
  expect(document.body.textContent).not.toContain('PRIVATE_SAMPLE_SENTINEL');
  expect((screen.getByLabelText('表單名稱') as HTMLInputElement).value).toBe('檢驗紀錄');
  expect(screen.getByText(/表單名稱取自檔名，請確認已去識別化/)).toBeTruthy();
  expect((screen.getByLabelText('名稱') as HTMLInputElement).value).toBe('檢驗');
  expect((screen.getByLabelText('欄位 2 型別') as HTMLSelectElement).value).toBe('integer');
  fireEvent.click(screen.getByLabelText('欄位 1 識別欄位'));
  fireEvent.change(screen.getByLabelText('欄位 1 名稱'), { target: { value: '自訂名稱' } });
  fireEvent.click(screen.getByRole('button', { name: /03 功能選配/ }));
  fireEvent.click(screen.getByRole('button', { name: /01 流程畫布/ }));
  fireEvent.click(screen.getByRole('button', { name: '檢驗' }));
  expect((screen.getByLabelText('欄位 1 名稱') as HTMLInputElement).value).toBe('自訂名稱');
  expect((screen.getByLabelText('欄位 1 識別欄位') as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '新增欄位' }));
  const added = screen.getByLabelText('欄位 3 名稱') as HTMLInputElement;
  expect(document.activeElement).toBe(added);
  expect([added.selectionStart, added.selectionEnd]).toEqual([0, added.value.length]);
  expect(exportRecipe(initialRecipe, catalog)).not.toMatch(/PRIVATE_SAMPLE_SENTINEL|自訂名稱/);
  expect(fetch.mock.calls.filter(([url, init]) => url !== "/preview-api/healthz" && !(url === "/case-store-api/lifecycle" && init?.method === undefined && init?.body === undefined))).toEqual([]); expect(xhr).not.toHaveBeenCalled(); expect(storage).not.toHaveBeenCalled();
});
test('A20/D23: incomplete and unassigned forms block confirmation and name the form', () => {
  // Not about the case library: its status call gets a fixed answer at once instead of a failed request.
  vi.spyOn(caseStoreClient, 'lifecycle').mockResolvedValue({ ok: false, errors: [] });
  render(<App />); openFlow(); startLogic();
  addTool('業務節點');
  wireChain(['業務節點']);
  fireEvent.click(screen.getByRole('button', { name: '業務節點' }));
  fireEvent.click(screen.getByRole('button', { name: '新增空白表單' }));
  expect(document.getElementById('step-status')!.textContent).toContain('表單「新表單 1」尚未完成：尚未建立欄位');
  fireEvent.click(screen.getByRole('button', { name: '新增欄位' }));
  expect((screen.getByRole('button', { name: '確認並繼續' }) as HTMLButtonElement).disabled).toBe(false);
  // Imported drafts can contain an unassigned form; it must remain visible as an error (no silent removal).
  const value = { format: 'composer-aov-list', version: 4, rootGraphId: 'root', graphs: [{ id: 'root', name: '主流程', nodes: [{ id: 'n', name: '收料', when: '', owner: '', actionId: null, params: {}, formId: null, childGraphId: null }], edges: [] }], layout: {}, forms: [{ id: 'f', name: '待指派表單', fields: [{ id: 'field-1', name: '批號', type: 'text', required: true, isKey: false }] }], relations: [] };
  fireEvent.click(screen.getByText('匯入流程規格')); fireEvent.click(screen.getByText('進階：貼上流程 JSON'));
  fireEvent.change(screen.getByLabelText('流程 JSON'), { target: { value: JSON.stringify(value) } });
  fireEvent.click(screen.getByRole('button', { name: '匯入流程 JSON' }));
  expect(document.getElementById('step-status')!.textContent).toContain('表單「待指派表單」尚未指派給任何節點');
  expect((screen.getByRole('button', { name: '確認並繼續' }) as HTMLButtonElement).disabled).toBe(true);
});

// D227: after a sample is read the panel says what the sample could not tell, and warns when the only chosen key
// repeats inside the sample (a file of twenty rows of one lot, one per winder, was refused for exactly that).
test('D227: the sample reminder shows after an upload, and a key that repeats in the sample is called out until a second key is chosen', async () => {
  render(<App />); openFlow(); startLogic();
  addTool('建立表單');
  fireEvent.change(screen.getByLabelText('選擇標準 CSV 樣本'), { target: { files: [csv('分條.csv', ' 批號 ,卷號,厚度\nL1,1,300\nL1,2,301\n')] } });
  await waitFor(() => expect(screen.getByLabelText('欄位 1 名稱')).toBeTruthy());
  const notes = () => screen.getByRole('region', { name: '樣本提醒' }).textContent ?? '';
  expect(notes()).toContain('2 筆資料');
  expect(notes()).toContain('必填沒有預先勾選');
  expect(notes()).toMatch(/欄名前後有空白.*「批號」/);
  for (const index of [1, 2, 3]) expect((screen.getByLabelText(`欄位 ${index} 必填`) as HTMLInputElement).checked).toBe(false);
  expect(notes()).not.toContain('有重複的值');
  fireEvent.click(screen.getByLabelText('欄位 1 識別欄位'));
  expect(notes()).toMatch(/識別欄位「批號」在樣本中有重複的值/);
  // D255: the same note offers the item layer, with the warning that items cannot be added or removed after publishing.
  expect(notes()).toContain('「層」設為明細');
  expect(notes()).toContain('發布後不能增減明細');
  // Once a field is an item field the person has taken the suggestion: the note stays (the key still repeats) but no longer offers it.
  fireEvent.change(screen.getByLabelText('欄位 2 層'), { target: { value: 'item' } });
  expect(notes()).toMatch(/識別欄位「批號」在樣本中有重複的值/);
  expect(notes()).not.toContain('「層」設為明細');
  fireEvent.change(screen.getByLabelText('欄位 2 層'), { target: { value: 'record' } });
  fireEvent.click(screen.getByLabelText('欄位 2 識別欄位'));
  expect(notes()).not.toContain('有重複的值');
  expect(document.body.textContent).not.toMatch(/L1|300|301/);
});

// D227, found in review: form and field ids are used again after a deletion, and the dialog hides what is behind it.
test('D227: what the sample said does not pass to a field or form created after a deletion, and it is shown in the full-screen dialog too', async () => {
  render(<App />); openFlow(); startLogic();
  addTool('建立表單');
  const upload = () => fireEvent.change(screen.getByLabelText('選擇標準 CSV 樣本'), { target: { files: [csv('分條.csv', ' 批號 ,卷號\nL1,1\nL1,2\n')] } });
  const notes = () => screen.queryByRole('region', { name: '樣本提醒' })?.textContent ?? '';
  upload();
  await waitFor(() => expect(screen.getByLabelText('欄位 1 名稱')).toBeTruthy());
  // in the dialog
  fireEvent.click(screen.getByRole('button', { name: /展開全螢幕/ }));
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain('2 筆資料');
  expect(screen.getAllByRole('region', { name: '樣本提醒' })).toHaveLength(1);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  // a deleted field's findings do not pass to the field that takes its id
  expect(notes()).toContain('欄名前後有空白');
  fireEvent.click(screen.getByLabelText('刪除欄位 1'));
  fireEvent.click(screen.getByRole('button', { name: '確認刪除表單內容' }));
  fireEvent.click(screen.getByRole('button', { name: '新增欄位' }));
  fireEvent.click(screen.getByLabelText('欄位 2 識別欄位'));
  expect(notes()).not.toContain('欄名前後有空白');
  expect(notes()).not.toContain('有重複的值');
  // a deleted form's reminder does not pass to the form that takes its id
  fireEvent.click(screen.getByRole('button', { name: '刪除此表單' }));
  fireEvent.click(screen.getByRole('button', { name: '確認刪除表單內容' }));
  fireEvent.click(screen.getByRole('button', { name: '新增空白表單' }));
  expect(notes()).toBe('');
});

// D228: the person sees the title the files carry, can clear it when later files will not have the spaces, and can
// write one by hand for a file whose title differs from the name they want to read.
test('D228: the title read from the sample is shown as the column title of the files, and can be cleared or written by hand', async () => {
  render(<App />); openFlow(); startLogic();
  addTool('建立表單');
  fireEvent.change(screen.getByLabelText('選擇標準 CSV 樣本'), { target: { files: [csv('分條.csv', ' 檢驗員,卷號\n甲,1\n')] } });
  await waitFor(() => expect(screen.getByLabelText('欄位 1 名稱')).toBeTruthy());
  const title = (index: number) => screen.getByLabelText(`欄位 ${index} 檔案中的欄名`) as HTMLInputElement;
  const notes = () => screen.getByRole('region', { name: '樣本提醒' }).textContent ?? '';
  expect((screen.getByLabelText('欄位 1 名稱') as HTMLInputElement).value).toBe('檢驗員');
  expect(title(1).value).toBe(' 檢驗員');
  expect(title(2).value).toBe('');
  expect(screen.getByText('前後含空白')).toBeTruthy();
  expect(notes()).toContain('記在「檔案中的欄名」');
  // renaming the field does not change what the files are matched by
  fireEvent.change(screen.getByLabelText('欄位 1 名稱'), { target: { value: '檢驗人員' } });
  expect(title(1).value).toBe(' 檢驗員');
  fireEvent.change(title(1), { target: { value: '' } });
  expect(screen.queryByText('前後含空白')).toBeNull();
  expect(notes()).toContain('沒有記下檔案裡的寫法');
  // a title written by hand without spaces: the person has decided, and no note about spaces is left
  fireEvent.change(title(1), { target: { value: 'Inspector' } });
  expect(notes()).not.toContain('空白');
  fireEvent.change(title(1), { target: { value: '' } });
  // by hand, and two fields on one column are refused where the person is looking
  fireEvent.change(title(2), { target: { value: '檢驗人員' } });
  expect(screen.getByText('兩個欄位對應到檔案中的同一個欄名。')).toBeTruthy();
  fireEvent.change(title(2), { target: { value: 'Winder number' } });
  expect(screen.queryByText('兩個欄位對應到檔案中的同一個欄名。')).toBeNull();
  expect(document.body.textContent).not.toContain('甲');
});
