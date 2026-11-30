// @vitest-environment jsdom
// What only the whole app decides: the page it opens on, what a page change keeps, and the flow toolbar. The sidebar
// and the home page on their own are in AppShell.test.tsx.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from './App';
import { caseStoreClient } from './caseStoreClient';
import { actionCatalog } from './workflow';
import { openToolGroups, startLogic } from './testNav';
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
// These tests are not about the case library: its status call gets a fixed answer at once instead of a failed request.
beforeEach(() => { vi.spyOn(caseStoreClient, 'lifecycle').mockResolvedValue({ ok: false, errors: [] }); });

const nav = () => screen.getByRole('navigation', { name: '主要導覽' });
const go = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

test('the app opens on the home page with seven navigation entries, the case library right after the flow page, and the counts of a new session (D63, D181)', () => {
  render(<App />);
  expect([...nav().querySelectorAll('button')].map(b => b.textContent)).toEqual(['首頁', '流程', '案例庫', '發布準備', '資料集', '執行記錄', '系統設定']);
  expect(screen.getByRole('button', { name: '首頁' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('heading', { level: 1, name: '首頁' })).toBeTruthy();
  expect(within(screen.getByRole('region', { name: '設定概況' })).getByText('流程節點').nextElementSibling?.textContent).toBe('0');
  expect(screen.getByText(/尚無執行紀錄/)).toBeTruthy();
});

test('leaving the flow page does not lose the step the user was on, so shell navigation never discards work', () => {
  render(<App />); go('流程');
  fireEvent.click(screen.getByRole('button', { name: /^02/ }));
  go('資料集'); go('流程');
  expect(screen.getByRole('button', { name: /^02/ }).getAttribute('aria-current')).toBe('step');
});

test('pages that are not built yet say so instead of showing made-up data (D16, D63)', () => {
  render(<App />);
  for (const title of ['資料集', '執行記錄', '系統設定']) {
    go(title);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    expect(screen.getAllByText('尚未提供').length).toBeGreaterThan(0);
  }
});

test('the toolbox lists tools by name only, and importing a workflow is a button beside the flow breadcrumb in both views', () => {
  const { container } = render(<App />); go('流程');
  const toolbar = () => within(container.querySelector('.canvas-toolbar') as HTMLElement);
  // The factory list already offers the import (a document can be loaded before any factory exists).
  expect(toolbar().getByRole('button', { name: '匯入流程規格' })).toBeTruthy();
  startLogic();
  openToolGroups();
  const tools = screen.getByRole('region', { name: '工具箱' });
  // One lookup of the visible tool headings, compared with the catalog: a tool left in a closed group is not in it.
  const listed = within(tools).getAllByRole('heading', { level: 4 }).map(h => h.textContent);
  for (const action of actionCatalog.actions) {
    expect(listed).toContain(action.name);
    expect(tools.textContent).not.toContain(action.description);
  }
  const importButton = toolbar().getByRole('button', { name: '匯入流程規格' });
  expect(toolbar().getByRole('button', { name: '工廠' })).toBeTruthy();
  expect(toolbar().getByRole('button', { name: '生產邏輯 1' })).toBeTruthy();
  expect(importButton.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(importButton);
  expect(importButton.getAttribute('aria-expanded')).toBe('true');
  // Why (D239): the import opens over the page, in a drawer. Inside the toolbar it took room above the canvas and pushed the
  // canvas down; so its content must be in the dialog and must not be in the toolbar.
  const drawer = screen.getByRole('dialog', { name: '匯入流程規格' });
  expect(within(drawer).getByText('選擇流程規格檔')).toBeTruthy();
  expect(drawer.classList.contains('drawer')).toBe(true);
  expect(toolbar().queryByText('選擇流程規格檔')).toBeNull();
  expect(container.querySelector('.canvas-toolbar #workflow-transfer')).toBeNull();
  // Going back to the factory list keeps the opened import panel: the button sits in the same place in both views.
  fireEvent.click(toolbar().getByRole('button', { name: '工廠' }));
  expect(toolbar().getByRole('button', { name: '匯入流程規格' }).getAttribute('aria-expanded')).toBe('true');
});
