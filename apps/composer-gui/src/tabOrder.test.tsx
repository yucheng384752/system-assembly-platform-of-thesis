// @vitest-environment jsdom
// D225: the tab order of the built system is set in Composer and travels in the Recipe. These tests hold the three things
// that make the list on the screen trustworthy: it shows the names and the order the built system will have, a change
// reaches the Recipe as a list the assembler accepts, and a list that could not be built is refused on the way in.
import { useState } from 'react';
import { afterEach, expect, test } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { tabs } from '../../../services/frontend/base/src/locales/zh-TW/common.json';
import { exportRecipe, importRecipe } from '../../../libs/ui-runtime/recipe';
import type { Recipe } from '../../../libs/ui-runtime/types';
import { App, initialRecipe } from './App';
import { catalog } from './previewCatalog';
import { TabOrder } from './TabOrder';
import { openFlow } from './testNav';

afterEach(cleanup);
const names: Record<string, string> = tabs;
const pages = catalog.pages!;
const shown = () => within(screen.getByRole('region', { name: '分頁順序' })).getAllByRole('listitem').map(item => item.querySelector('.tab-name')!.textContent);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function Harness({ start, seen }: { start: Recipe; seen: (recipe: Recipe) => void }) {
  const [recipe, setRecipe] = useState(start);
  return <TabOrder recipe={recipe} pages={pages} onChange={next => { seen(next); setRecipe(next); }} />;
}

test('every page a Kit can show has a name to list it by and belongs to a Kit that can be selected', () => {
  // Without the name the list would show a code; without the Kit the page could never be ordered.
  for (const [kit, list] of Object.entries(pages)) {
    expect(catalog.kits.some(item => item.id === kit), kit).toBe(true);
    for (const page of list) expect(names[page.label], `${kit} ${page.id}`).toBeTruthy();
  }
});

test('the list starts in the order the assembler gives, and a move reaches the Recipe as the whole order', () => {
  let latest: Recipe = initialRecipe;
  render(<Harness start={initialRecipe} seen={next => { latest = next; }} />);
  // Kits by name: audit-edit, generic-forms (two pages), upload-validation.
  expect(shown()).toEqual(['編輯原因管理', '通用表格', '資料流管理', '檔案上傳']);
  expect((screen.getByRole('button', { name: '上移：編輯原因管理' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '下移：檔案上傳' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '恢復預設順序' }) as HTMLButtonElement).disabled).toBe(true);
  press('上移：檔案上傳'); press('上移：檔案上傳'); press('上移：檔案上傳');
  expect(shown()).toEqual(['檔案上傳', '編輯原因管理', '通用表格', '資料流管理']);
  expect(screen.getByRole('status').textContent).toBe('「檔案上傳」已移到第 1 個，共 4 個分頁。');
  // At the top its own button is disabled; focus goes to the other button of the same tab, not to the page.
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '下移：檔案上傳' }));
  expect(latest.frontendNavigation).toEqual([
    { tab: 'upload', labelKey: 'tabs.upload', kit: 'upload-validation-kit' },
    { tab: 'editReasons', labelKey: 'tabs.editReasons', kit: 'audit-edit-kit' },
    { tab: 'forms', labelKey: 'tabs.forms', kit: 'generic-forms-kit' },
    { tab: 'dataflows', labelKey: 'tabs.dataflows', kit: 'generic-forms-kit' },
  ]);
  // The file that is downloaded carries the same list.
  expect(JSON.parse(exportRecipe(latest, catalog)).frontendNavigation).toEqual(latest.frontendNavigation);
  press('恢復預設順序');
  expect(shown()).toEqual(['編輯原因管理', '通用表格', '資料流管理', '檔案上傳']);
  expect(Object.hasOwn(latest, 'frontendNavigation')).toBe(false);
  expect(JSON.parse(exportRecipe(latest, catalog)).frontendNavigation).toBeUndefined();
});

test('a feature added after the order was set shows its page last; one that is removed leaves the file and comes back where it was', () => {
  let latest: Recipe = initialRecipe;
  let select: (kits: string[]) => void = () => {};
  function Selection() {
    const [recipe, setRecipe] = useState(initialRecipe);
    select = kits => setRecipe(current => ({ ...current, enabledKits: kits }));
    latest = recipe;
    return <TabOrder recipe={recipe} pages={pages} onChange={setRecipe} />;
  }
  const withLogs = [...initialRecipe.enabledKits, 'logs-ops-kit'];
  render(<Selection />);
  // The order is set while the log feature is not selected, so the list in the Recipe does not name its page.
  press('上移：檔案上傳'); press('上移：檔案上傳'); press('上移：檔案上傳');
  expect(latest.frontendNavigation!.map(item => item.tab)).toEqual(['upload', 'editReasons', 'forms', 'dataflows']);
  act(() => select(withLogs));
  expect(shown()).toEqual(['檔案上傳', '編輯原因管理', '通用表格', '資料流管理', '日誌']);
  // A message about an earlier move does not describe this list any more.
  expect(screen.getByRole('status').textContent).toBe('');
  press('上移：日誌'); press('上移：日誌'); press('上移：日誌'); press('上移：日誌');
  expect(shown()).toEqual(['日誌', '檔案上傳', '編輯原因管理', '通用表格', '資料流管理']);
  // The feature is removed: its page is neither listed nor written to the file, where the assembler would refuse it.
  act(() => select(initialRecipe.enabledKits));
  expect(shown()).toEqual(['檔案上傳', '編輯原因管理', '通用表格', '資料流管理']);
  expect(JSON.parse(exportRecipe(latest, catalog)).frontendNavigation.map((item: { tab: string }) => item.tab)).toEqual(['upload', 'editReasons', 'forms', 'dataflows']);
  // Moving another tab meanwhile must not cost the removed feature its place.
  press('下移：編輯原因管理');
  expect(shown()).toEqual(['檔案上傳', '通用表格', '編輯原因管理', '資料流管理']);
  act(() => select(withLogs));
  expect(shown()).toEqual(['日誌', '檔案上傳', '通用表格', '編輯原因管理', '資料流管理']);
});

test('a file that orders only some tabs shows them first and the rest after, as the assembler builds it', () => {
  const some: Recipe = { ...initialRecipe, frontendNavigation: [{ tab: 'dataflows', labelKey: 'tabs.dataflows', kit: 'generic-forms-kit' }] };
  render(<TabOrder recipe={some} pages={pages} onChange={() => {}} />);
  expect(shown()).toEqual(['資料流管理', '編輯原因管理', '通用表格', '檔案上傳']);
});

test('a loaded file keeps its order, and one whose order could not be built is refused', () => {
  const order = [{ tab: 'dataflows', labelKey: 'tabs.dataflows', kit: 'generic-forms-kit' }];
  const loaded = importRecipe(JSON.stringify({ ...initialRecipe, frontendNavigation: order }), catalog);
  expect(loaded.recipe.frontendNavigation).toEqual(order);
  expect(loaded.notices).toEqual([]);
  // An empty list says nothing, so it is neither kept nor reported as something that was dropped.
  const empty = importRecipe(JSON.stringify({ ...initialRecipe, frontendNavigation: [] }), catalog);
  expect(Object.hasOwn(empty.recipe, 'frontendNavigation')).toBe(false);
  expect(empty.notices).toEqual([]);
  const conditional = importRecipe(JSON.stringify({ ...initialRecipe, frontendNavigation: [{ ...order[0], visibleWhen: 'role == admin' }] }), catalog);
  expect(conditional.recipe.frontendNavigation).toEqual(order);
  expect(conditional.notices.join()).toContain('顯示條件');
  const refuse = (item: object, message: RegExp) => expect(() => importRecipe(JSON.stringify({ ...initialRecipe, frontendNavigation: [item] }), catalog)).toThrow(message);
  refuse({ tab: 'query', labelKey: 'tabs.query', kit: 'query-traceability-kit' }, /不是所選 Kit 的頁面/);
  refuse({ tab: 'upload', labelKey: 'tabs.upload', kit: 'generic-forms-kit' }, /屬於 upload-validation-kit/);
  refuse({ tab: 'upload', labelKey: 'tabs.import', kit: 'upload-validation-kit' }, /不能改名/);
  expect(() => importRecipe(JSON.stringify({ ...initialRecipe, frontendNavigation: [order[0], order[0]] }), catalog)).toThrow(/重複/);
  // A catalog without the page list cannot check an order; it says so and does not blame the tabs of the file.
  const { pages: _pages, ...bare } = catalog;
  expect(() => importRecipe(JSON.stringify({ ...initialRecipe, frontendNavigation: order }), bare)).toThrow(/沒有頁面清單/);
  expect(importRecipe(JSON.stringify(initialRecipe), bare).recipe.enabledKits).toEqual(initialRecipe.enabledKits);
});

test('on the output step the order is part of the session: it survives leaving the step and is replaced by a loaded file', async () => {
  render(<App />); openFlow();
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  press('下移：編輯原因管理');
  fireEvent.click(screen.getByRole('button', { name: /03 功能選配/ }));
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  expect(shown()).toEqual(['通用表格', '編輯原因管理', '資料流管理', '檔案上傳']);
  const text = exportRecipe({ ...initialRecipe, clientName: '匯入客戶', frontendNavigation: [{ tab: 'upload', labelKey: 'tabs.upload', kit: 'upload-validation-kit' }] }, catalog);
  const file = new File([''], 'order.json'); Object.defineProperty(file, 'text', { value: async () => text });
  fireEvent.change(screen.getByLabelText('選擇 JSON 檔案'), { target: { files: [file] } });
  expect(await screen.findByDisplayValue('匯入客戶')).toBeTruthy();
  expect(shown()).toEqual(['檔案上傳', '編輯原因管理', '通用表格', '資料流管理']);
  // The message of the move made before the file was loaded is gone with the order it described.
  expect(within(screen.getByRole('region', { name: '分頁順序' })).getByRole('status').textContent).toBe('');
});
