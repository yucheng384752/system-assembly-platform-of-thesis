// @vitest-environment jsdom
// The sidebar and the home page on their own: what they show does not depend on the step flow, so these tests do not
// mount the whole app. What only the app decides (the page it opens on, what survives a page change) is in shell.test.tsx.
import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppShell, HomePage, type PageId } from './AppShell';
import { emptyGraph } from './workflowGraph';
import { addCanvasNode, addFactory, addLogic } from './canvasEditing';
afterEach(cleanup);

function Shell() {
  const [page, setPage] = useState<PageId>('home');
  return <AppShell page={page} onNavigate={setPage}><p>內容：{page}</p></AppShell>;
}

// Collapsing only hides text: every entry stays reachable by name, and the control says what it will do next.
test('the sidebar collapses and expands without losing any navigation entry', () => {
  const { container } = render(<Shell />);
  const toggle = () => screen.getByRole('button', { name: /導覽$/ });
  expect(toggle().textContent).toBe('收合導覽');
  expect(toggle().getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(toggle());
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  expect(toggle().textContent).toBe('展開導覽');
  expect(container.querySelector('.app-shell')?.classList.contains('sidebar-collapsed')).toBe(true);
  for (const title of ['首頁', '流程', '案例庫', '發布準備', '資料集', '執行記錄', '系統設定']) {
    const entry = screen.getByRole('button', { name: title });
    expect(entry.getAttribute('title')).toBe(title);
    expect(entry.querySelector('.visually-hidden')?.textContent).toBe(title);
  }
  // A collapsed sidebar still navigates, and marks the page the user is on.
  fireEvent.click(screen.getByRole('button', { name: '資料集' }));
  expect(screen.getByText('內容：datasets')).toBeTruthy();
  expect(screen.getByRole('button', { name: '資料集' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(toggle());
  expect(container.querySelector('.app-shell')?.classList.contains('sidebar-collapsed')).toBe(false);
  expect(toggle().textContent).toBe('收合導覽');
});

test('the sidebar shows navigation only: no project or site text', () => {
  render(<Shell />);
  expect(screen.queryByText(/專案：/)).toBeNull();
  expect(screen.queryByText(/場域：/)).toBeNull();
});

// The numbers must come from the document of the session, not from stored or made-up history (D16).
test('home counts what the session holds and states that no execution history exists', () => {
  const count = (label: string) => within(screen.getByRole('region', { name: '設定概況' })).getByText(label).nextElementSibling?.textContent;
  const empty = render(<HomePage aov={emptyGraph} enabledKits={0} onNavigate={() => {}} />);
  expect([count('工廠'), count('流程節點'), count('已啟用功能')]).toEqual(['0', '0', '0']);
  expect(screen.getByText(/尚無執行紀錄/)).toBeTruthy();
  empty.unmount();
  let doc = addLogic(addFactory(emptyGraph, '測試工廠')!.value, 'factory-1', '')!.value;
  doc = addCanvasNode(addCanvasNode(doc, 'graph-1', null), 'graph-1', null);
  render(<HomePage aov={doc} enabledKits={3} onNavigate={() => {}} />);
  expect([count('工廠'), count('流程節點'), count('已啟用功能')]).toEqual(['1', '2', '3']);
});

// D231. Why: Composer has two ways of working, and the second one (keeping versions in the case library, drawing on the
// standalone canvas) could only be found by someone who already knew it existed. The home page names both and leads to each;
// the standalone canvas opens in a new tab so the flow being configured here is not thrown away by leaving the page.
test('home lists both routes: configuring a flow, and AoV management (case library and standalone canvas)', () => {
  const onNavigate = vi.fn();
  render(<HomePage aov={emptyGraph} enabledKits={0} onNavigate={onNavigate} />);
  const routes = within(screen.getByRole('region', { name: '兩條工作路線' }));
  expect(routes.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['設定流程', 'AoV 管理']);
  fireEvent.click(routes.getByRole('button', { name: '前往流程' })); expect(onNavigate).toHaveBeenLastCalledWith('flow');
  fireEvent.click(routes.getByRole('button', { name: '前往案例庫' })); expect(onNavigate).toHaveBeenLastCalledWith('cases');
  const canvas = routes.getByRole('link', { name: '開啟 AoV 畫布（新分頁）' });
  expect([canvas.getAttribute('href'), canvas.getAttribute('target'), canvas.getAttribute('rel')]).toEqual(['aov-canvas.html', '_blank', 'noopener']);
  expect(screen.getAllByRole('button', { name: '前往流程' }), '入口只有一個，不重複').toHaveLength(1);
});
