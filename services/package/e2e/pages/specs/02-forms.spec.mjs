// 通用表格: a form is designed, published, filled by upload, read and corrected on the screen. These are the steps a
// client's administrator takes with every form, so each one is checked by what the person sees afterwards, not by
// what the request returned.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab } from '../lib/stack.mjs';
import { addField, createPublishedForm, fieldRows, publish, qcCsv, qcFields, recordCell, saveDraft, selectForm, showRecords, subTab, uploadCsv } from '../lib/forms.mjs';

test.skip(!hasPage('forms'), 'generic-forms-kit is not in this combination');
test.describe.configure({ mode: 'serial' });

const code = `PTF${runId}`;
const lot = `L${runId}`;
const records = (/** @type {import('@playwright/test').Page} */ page) => page.locator('table').filter({ hasText: '建立時間' }).locator('tbody tr');

test('a form is created, given fields and published; until it is published it takes no data', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'forms');
  await page.getByRole('button', { name: '＋', exact: true }).click();
  await page.getByPlaceholder('代號 (英文大寫)').fill(code);
  await page.getByPlaceholder('名稱', { exact: true }).fill(`頁面測試 ${runId}`);
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByText(`(${code})`)).toBeVisible();
  for (const field of qcFields) await addField(page, field);
  await saveDraft(page);
  await expect(page.getByText('尚未發布')).toBeVisible();
  // A draft is not a form yet: its upload tab says so and offers nothing to press.
  await subTab(page, '上傳資料').click();
  await expect(page.getByText('這張表單尚未發布，還不能上傳資料')).toBeVisible();
  await expect(page.getByRole('button', { name: '開始上傳' })).toBeDisabled();
  await subTab(page, '欄位定義').click();
  await publish(page);
  await expect(page.getByText('目前使用版本 1')).toBeVisible();
});

test('a saved definition without a key field or without a reason is refused and says which', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'forms');
  const bare = `PTB${runId}`;
  await page.getByRole('button', { name: '＋', exact: true }).click();
  await page.getByPlaceholder('代號 (英文大寫)').fill(bare);
  await page.getByPlaceholder('名稱', { exact: true }).fill(`未完成 ${runId}`);
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByText(`(${bare})`)).toBeVisible();
  await addField(page, { name: 'only' });
  await page.getByRole('button', { name: '儲存欄位定義' }).click();
  await expect(page.getByText('至少需要勾選一個「識別鍵」欄位')).toBeVisible();
  await expect(page.getByText('請選擇編輯原因')).toBeVisible();
  await expect(page.getByText('尚未發布')).toBeVisible();
});

test('an upload writes its rows as records of the chosen scope, and the list shows them with the right values', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await selectForm(page, code);
  const result = await uploadCsv(page, 'qc.csv', qcCsv(lot, [['A01', 11, '2026-11-01', '首件'], ['A02', 12, '2026-11-02', '']]), 'line-a');
  await expect(result).toContainText('匯入：2 筆紀錄');
  await expect(result).toContainText('錯誤：0');
  await showRecords(page);
  await expect(page.getByText('共 2 筆')).toBeVisible();
  // Each value under its own column: a quantity of 11 must not be satisfied by the 11 of a date.
  const row = `${lot}A01`;
  await expect(await recordCell(page, row, '資料範圍')).toHaveText('line-a');
  await expect(await recordCell(page, row, 'qty')).toHaveText('11');
  await expect(await recordCell(page, row, 'made')).toHaveText('2026-11-01');
  await expect(await recordCell(page, row, 'note')).toHaveText('首件');
});

test('a file with a key that is already taken or a value of the wrong type is refused whole and names the rows', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await selectForm(page, code);
  const result = await uploadCsv(page, 'bad.csv', qcCsv(lot, [['A03', 5, '2026-11-03', ''], ['A01', 9, '2026-11-04', '重複'], ['A04', '十二', '2026-11-05', '']]), 'line-a');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(result).toContainText('匯入：0 筆紀錄');
  // The file has three data rows: the second repeats a key, the third has a quantity that is not a number. Both are
  // named, each with its row; the first, which is good, is not.
  const problems = await result.locator('li').allTextContents();
  expect(problems).toEqual(['第 2 列：鍵已存在，無法匯入', '第 3 列：「qty」的值「十二」不是整數']);
  await showRecords(page);
  // Nothing of the refused file was written, not even its one good row.
  await expect(page.getByText('共 2 筆')).toBeVisible();
  await expect(records(page).filter({ hasText: `${lot}A03` })).toHaveCount(0);
});

test('a record is corrected with a reason and the list shows the new value', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await selectForm(page, code);
  await subTab(page, '紀錄查詢').click();
  await records(page).filter({ hasText: `${lot}A02` }).getByRole('button', { name: '編輯' }).click();
  const dialog = page.locator('form').filter({ hasText: '編輯紀錄' });
  const save = dialog.getByRole('button', { name: '儲存' });
  await dialog.getByLabel('qty').fill('21');
  // Without a reason the correction cannot be sent.
  await expect(save).toBeDisabled();
  await dialog.getByLabel(/編輯原因/).selectOption({ index: 1 });
  await save.click();
  await expect(page.getByText('紀錄已更新')).toBeVisible();
  await expect(await recordCell(page, `${lot}A02`, 'qty')).toHaveText('21');
  await expect(await recordCell(page, `${lot}A01`, 'qty')).toHaveText('11');
});

test('a draft of a published form changes nothing a person uploads or reads until it is published (D218)', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await selectForm(page, code);
  const qty = fieldRows(page).nth(1);
  await qty.locator('input[type="text"], input:not([type])').nth(1).fill(`草稿數量${runId}`);
  await fieldRows(page).nth(3).locator('input[type="checkbox"]').last().check();
  await saveDraft(page);
  await expect(page.getByText(/目前使用版本 1；版本 2 為草稿/)).toBeVisible();
  await subTab(page, '上傳資料').click();
  await expect(page.getByText(`草稿數量${runId}`)).toHaveCount(0);
  await expect(page.getByText('備註')).toBeVisible();
  await subTab(page, '紀錄查詢').click();
  await expect(page.getByRole('columnheader', { name: 'qty' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: `草稿數量${runId}` })).toHaveCount(0);
  // Published, the same change takes effect: the display name replaces the field name in the list, and the
  // switched-off field is no longer offered for upload. Older records still show it (contract 13.2).
  await subTab(page, '欄位定義').click();
  await publish(page, { confirm: true });
  await subTab(page, '上傳資料').click();
  await expect(page.getByText('批號')).toBeVisible();
  await expect(page.getByText('備註')).toHaveCount(0);
  await subTab(page, '紀錄查詢').click();
  await expect(page.getByRole('columnheader', { name: `草稿數量${runId}` })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'qty' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'note' })).toBeVisible();
  await expect(records(page).filter({ hasText: `${lot}A01` })).toContainText('首件');
});

test('a form published through createPublishedForm is usable by the other page tests', async ({ page }) => {
  // The helper the other specs rely on is itself exercised here, so a break in it is reported once, in this file.
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, `PTH${runId}`, `輔助 ${runId}`, qcFields);
});
