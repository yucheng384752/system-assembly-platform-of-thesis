// @vitest-environment jsdom
// D225: the tab order of the built system is set in Composer and travels in the Recipe. These tests hold the three things
// that make the list on the screen trustworthy: it shows the names and the order the built system will have, a change
// reaches the Recipe as a list the assembler accepts, and a list that could not be built is refused on the way in.
import { useState } from 'react';
import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

test('a feature added after the order was set shows its page last, and one that is removed leaves the file', () => {
  const order = [{ tab: 'upload', labelKey: 'tabs.upload', kit: 'upload-validation-kit' }, { tab: 'forms', labelKey: 'tabs.forms', kit: 'generic-forms-kit' }];
  const withLogs: Recipe = { ...initialRecipe, enabledKits: [...initialRecipe.enabledKits, 'logs-ops-kit'], frontendNavigation: [...order, { tab: 'logs', labelKey: 'tabs.logs', kit: 'logs-ops-kit' }] };
  render(<TabOrder recipe={withLogs} pages={pages} onChange={() => {}} />);
  expect(shown()).toEqual(['檔案上傳', '通用表格', '日誌', '編輯原因管理', '資料流管理']);
  cleanup();
  // logs-ops-kit is no longer selected: its entry must not reach the file, where the assembler would refuse it.
  const without: Recipe = { ...withLogs, enabledKits: initialRecipe.enabledKits };
  render(<TabOrder recipe={without} pages={pages} onChange={() => {}} />);
  expect(shown()).toEqual(['檔案上傳', '通用表格', '編輯原因管理', '資料流管理']);
  expect(JSON.parse(exportRecipe(without, catalog)).frontendNavigation).toEqual(order);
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
});
