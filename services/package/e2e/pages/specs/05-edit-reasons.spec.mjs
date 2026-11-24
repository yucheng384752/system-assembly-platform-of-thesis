// 編輯原因管理: the reasons a person must choose from when correcting a record or a definition. A reason that is
// switched off must stop being offered where corrections are made.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab } from '../lib/stack.mjs';

test.skip(!hasPage('editReasons'), 'audit-edit-kit is not in this combination');
test.describe.configure({ mode: 'serial' });

const code = `pt-${runId.toLowerCase()}`;
const row = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.manager-table tbody tr').filter({ hasText: code });

test('a reason is created and listed, and the same code a second time is refused with the reason', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'editReasons');
  await page.getByLabel('代碼').fill(code);
  await page.getByLabel('標籤').fill(`量測重做 ${runId}`);
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByText('編輯原因已建立')).toBeVisible();
  await expect(row(page)).toHaveCount(1);
  await expect(row(page).locator('input[type="checkbox"]')).toBeChecked();
  await page.getByLabel('代碼').fill(code);
  await page.getByLabel('標籤').fill('重複的代碼');
  await expect(page.getByText('編輯原因已建立')).toHaveCount(0);
  // The server's own reason must reach the person: the message on the screen is the one in the refusal.
  const refused = page.waitForResponse(response => response.url().endsWith('/api/edit/reasons') && response.request().method() === 'POST');
  await page.getByRole('button', { name: '建立', exact: true }).click();
  const response = await refused;
  // A taken code is a conflict, not a server error or a validation error of something else.
  expect(response.status()).toBe(409);
  const detail = (await response.json()).detail;
  expect(typeof detail).toBe('string');
  await expect(page.getByText(detail, { exact: true })).toBeVisible();
  await expect(page.getByText('編輯原因已建立')).toHaveCount(0);
  await expect(row(page)).toHaveCount(1);
});

test('a renamed reason keeps its new name after a reload', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'editReasons');
  await row(page).locator('input.manager-input').fill(`量測重做（改） ${runId}`);
  await row(page).getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('編輯原因已更新')).toBeVisible();
  await page.reload();
  await openTab(page, 'editReasons');
  await expect(row(page).locator('input.manager-input')).toHaveValue(`量測重做（改） ${runId}`);
});

test('a reason switched off is no longer offered when a definition is saved', async ({ page }) => {
  test.skip(!hasPage('forms'), 'needs the forms page to see where reasons are offered');
  await signIn(page, 'pt_admin');
  // A form of this test's own: the reason list is offered where its definition is saved.
  await openTab(page, 'forms');
  await page.getByRole('button', { name: '＋', exact: true }).click();
  await page.getByPlaceholder('代號 (英文大寫)').fill(`PTR${runId}`);
  await page.getByPlaceholder('名稱', { exact: true }).fill(`原因測試 ${runId}`);
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByText(`(PTR${runId})`)).toBeVisible();
  const options = page.locator('select').filter({ hasText: '選擇編輯原因' }).locator('option');
  const offered = async () => {
    await openTab(page, 'forms');
    await page.getByText(new RegExp(`^PTR${runId}( v\d+)?$`)).click();
    await expect(options).not.toHaveCount(1);
    return options.allTextContents();
  };
  expect((await offered()).some(text => text.includes(`(${code})`))).toBe(true);
  await openTab(page, 'editReasons');
  await row(page).locator('input[type="checkbox"]').uncheck();
  await row(page).getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('編輯原因已更新')).toBeVisible();
  await page.reload();
  expect((await offered()).some(text => text.includes(`(${code})`))).toBe(false);
});
