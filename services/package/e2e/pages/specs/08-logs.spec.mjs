// 日誌: what a person did on the screen can be found afterwards, and the filters narrow the list.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab } from '../lib/stack.mjs';

test.skip(!hasPage('logs'), 'logs-ops-kit is not in this combination');
test.describe.configure({ mode: 'serial' });

const code = `PTL${runId}`;
const rows = (/** @type {import('@playwright/test').Page} */ page) => page.locator('table tbody tr');

test('creating a form is recorded, and the entry names the form', async ({ page }) => {
  test.skip(!hasPage('forms'), 'needs the forms page to do something that is logged');
  await signIn(page, 'pt_admin');
  await openTab(page, 'forms');
  await page.getByRole('button', { name: '＋', exact: true }).click();
  await page.getByPlaceholder('代號 (英文大寫)').fill(code);
  await page.getByPlaceholder('名稱', { exact: true }).fill(`日誌測試 ${runId}`);
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByText(`(${code})`)).toBeVisible();
  await openTab(page, 'logs');
  const entry = rows(page).filter({ hasText: `form=${code}` }).filter({ hasText: 'forms.create' });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText('使用者操作');
  await expect(entry).toContainText('success');
});

test('the keyword filter keeps the entry of this run and only matching actions; clearing it brings the rest back', async ({ page }) => {
  test.skip(!hasPage('forms'), 'needs the entry the first test made');
  await signIn(page, 'pt_admin');
  await openTab(page, 'logs');
  const mine = rows(page).filter({ hasText: `form=${code}` });
  await expect(mine).toHaveCount(1);
  const search = () => page.waitForResponse(response => response.url().includes('/api/logs/'));
  let answered = search();
  await page.getByPlaceholder('依動作關鍵字篩選…').fill('forms.create');
  await page.getByRole('button', { name: '搜尋' }).click();
  expect((await answered).status()).toBe(200);
  // The filter is known to have kept something (this run's entry), so "every row matches" cannot pass on an empty list.
  await expect(mine).toHaveCount(1);
  const actions = await rows(page).locator('td:nth-child(4)').allTextContents();
  expect(actions.length).toBeGreaterThan(0);
  for (const text of actions) expect(text).toContain('forms.create');
  // A keyword nothing matches leaves no entry, this run's included: the filter does filter.
  answered = search();
  await page.getByPlaceholder('依動作關鍵字篩選…').fill(`no-such-action-${runId}`);
  await page.getByRole('button', { name: '搜尋' }).click();
  expect((await answered).status()).toBe(200);
  await expect(mine).toHaveCount(0);
  answered = search();
  await page.getByRole('button', { name: '清除' }).click();
  expect((await answered).status()).toBe(200);
  await expect(mine).toHaveCount(1);
});

test('the level filter shows the entries of that level and none of another', async ({ page }) => {
  test.skip(!hasPage('forms'), 'needs the entry the first test made');
  await signIn(page, 'pt_admin');
  await openTab(page, 'logs');
  const mine = rows(page).filter({ hasText: `form=${code}` });
  await expect(mine).toHaveCount(1);
  const level = page.locator('select').filter({ hasText: '全部層級' });
  for (const [label, kept] of [['資訊', 1], ['錯誤', 0]]) {
    const answered = page.waitForResponse(response => response.url().includes('/api/logs/'));
    await level.selectOption({ label });
    await page.getByRole('button', { name: '搜尋' }).click();
    expect((await answered).status()).toBe(200);
    // This run's entry is of level 資訊: it stays under 資訊 and goes under 錯誤.
    await expect(mine).toHaveCount(kept);
    for (const text of await rows(page).locator('td:nth-child(3)').allTextContents()) expect(text).toBe(label);
  }
});
