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

test('the keyword filter keeps only matching actions, and clearing it brings the rest back', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'logs');
  await expect(rows(page).first()).toBeVisible();
  const all = await page.getByText(/^共 \d+ 筆$/).textContent();
  await page.getByPlaceholder('依動作關鍵字篩選…').fill('forms.create');
  await page.getByRole('button', { name: '搜尋' }).click();
  await expect(page.getByText(/^共 \d+ 筆$/)).not.toHaveText(all ?? '');
  for (const text of await rows(page).locator('td:nth-child(4)').allTextContents()) expect(text).toContain('forms.create');
  await page.getByRole('button', { name: '清除' }).click();
  await expect(page.getByText(/^共 \d+ 筆$/)).toHaveText(all ?? '');
});

test('the level filter shows only entries of that level', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'logs');
  await expect(rows(page).first()).toBeVisible();
  await page.locator('select').filter({ hasText: '全部層級' }).selectOption({ label: '資訊' });
  await page.getByRole('button', { name: '搜尋' }).click();
  await page.waitForLoadState('networkidle');
  for (const text of await rows(page).locator('td:nth-child(3)').allTextContents()) expect(text).toBe('資訊');
});
