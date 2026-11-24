// Data scopes and roles on the screen: an account of one unit sees and writes that unit's records only, and an
// account without the right to design forms is told so instead of being let through or left guessing.
// Roles here are the product's own entry permissions, set up by deploy.sh for two synthetic accounts.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab } from '../lib/stack.mjs';
import { createPublishedForm, fieldRows, qcCsv, qcFields, selectForm, subTab, uploadCsv } from '../lib/forms.mjs';

test.skip(!hasPage('forms'), 'generic-forms-kit is not in this combination');
test.describe.configure({ mode: 'serial' });

const code = `PTS${runId}`;
const lot = `S${runId}`;
const records = (/** @type {import('@playwright/test').Page} */ page) => page.locator('table').filter({ hasText: '建立時間' }).locator('tbody tr');

test('an administrator uploads one file for each of two units', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, `範圍測試 ${runId}`, qcFields);
  await expect(await uploadCsv(page, 'a.csv', qcCsv(lot, [['A01', 1, '2026-11-01', '甲線']]), 'line-a')).toContainText('匯入：1 筆紀錄');
  await expect(await uploadCsv(page, 'b.csv', qcCsv(lot, [['B01', 2, '2026-11-02', '乙線']]), 'line-b')).toContainText('匯入：1 筆紀錄');
  await subTab(page, '紀錄查詢').click();
  await expect(page.getByText('共 2 筆')).toBeVisible();
});

test('the account of line-a sees the record of line-a and nothing of line-b', async ({ page }) => {
  await signIn(page, 'pt_line_a');
  await selectForm(page, code);
  await subTab(page, '紀錄查詢').click();
  await expect(page.getByText('共 1 筆')).toBeVisible();
  await expect(records(page)).toHaveCount(1);
  await expect(records(page).first()).toContainText(`${lot}A01`);
  await expect(page.getByText(`${lot}B01`)).toHaveCount(0);
  await expect(page.getByText('乙線')).toHaveCount(0);
});

test('what the account of line-a uploads lands in line-a without being asked, and the administrator sees it there', async ({ page }) => {
  await signIn(page, 'pt_line_a');
  await selectForm(page, code);
  await subTab(page, '上傳資料').click();
  // One scope only: there is nothing to choose, so no scope list is shown.
  await expect(page.getByLabel(/資料範圍/)).toHaveCount(0);
  await expect(await uploadCsv(page, 'a2.csv', qcCsv(lot, [['A02', 3, '2026-11-03', '']]), undefined)).toContainText('匯入：1 筆紀錄');
  await page.getByRole('button', { name: '登出' }).click();
  await signIn(page, 'pt_admin');
  await selectForm(page, code);
  await subTab(page, '紀錄查詢').click();
  await expect(records(page).filter({ hasText: `${lot}A02` })).toContainText('line-a');
});

test('the account of line-a cannot change the definition: the save is refused with the reason and nothing changes', async ({ page }) => {
  await signIn(page, 'pt_line_a');
  await selectForm(page, code);
  await fieldRows(page).nth(1).locator('input[type="text"], input:not([type])').nth(1).fill('不該存進去');
  const reason = page.locator('select').filter({ hasText: '選擇編輯原因' });
  await reason.selectOption({ index: 1 });
  await page.getByRole('button', { name: '儲存欄位定義' }).click();
  await expect(page.getByText('您的角色沒有這項操作的權限，請洽管理者。')).toBeVisible();
  await page.reload();
  await selectForm(page, code);
  await expect(page.getByText('目前使用版本 1')).toBeVisible();
  await expect(page.getByText(/為草稿/)).toHaveCount(0);
});

test('the account of line-a cannot create an edit reason and is told so', async ({ page }) => {
  test.skip(!hasPage('editReasons'), 'audit-edit-kit is not in this combination');
  await signIn(page, 'pt_line_a');
  await openTab(page, 'editReasons');
  await page.getByLabel('代碼').fill(`pt-no-${runId.toLowerCase()}`);
  await page.getByLabel('標籤').fill('不該建立');
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByText('您的角色沒有這項操作的權限，請洽管理者。')).toBeVisible();
  await expect(page.locator('.manager-table tbody tr').filter({ hasText: `pt-no-${runId.toLowerCase()}` })).toHaveCount(0);
});
