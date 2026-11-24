// 檔案上傳 (the base upload page): a file is checked first and written only when the person confirms. The list of
// forms offers only forms that can take data (D218).
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab, csvFile } from '../lib/stack.mjs';
import { addField, createPublishedForm, qcCsv, qcFields, saveDraft, selectForm, subTab } from '../lib/forms.mjs';

test.skip(!hasPage('upload'), 'upload-validation-kit is not in this combination');
// Not serial: the tests below do not depend on each other's data, only on the form of the first one.

const code = `PTU${runId}`;
const draftOnly = `PTD${runId}`;
const lot = `U${runId}`;
const formMenu = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.upload-import-form select');

test('the form list offers a published form and leaves out one that only has a draft', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, `上傳測試 ${runId}`, qcFields);
  await page.getByRole('button', { name: '＋', exact: true }).click();
  await page.getByPlaceholder('代號 (英文大寫)').fill(draftOnly);
  await page.getByPlaceholder('名稱', { exact: true }).fill(`只有草稿 ${runId}`);
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByText(`(${draftOnly})`)).toBeVisible();
  await addField(page, { name: 'lot', key: true });
  await saveDraft(page);
  await openTab(page, 'upload');
  const options = formMenu(page).locator('option');
  await expect(options.filter({ hasText: `（${code}）` })).toHaveCount(1);
  await expect(options.filter({ hasText: `（${draftOnly}）` })).toHaveCount(0);
});

// FINDING (2026-11-24, main c76102a): the list offers published forms (D218) but the preview and commit routes of this
// page refuse every published form ("此表單已發布，紀錄請在「上傳資料」頁上傳"), so on a new system nothing can be uploaded
// here. The two tests below state what the page is for and are expected to fail until that is decided and fixed;
// the third states what a person sees today.
test('the preview counts good, duplicate and wrong rows and writes nothing; the commit writes the good rows', async ({ page }) => {
  test.fail(true, 'the upload page refuses every published form it lists');
  await signIn(page, 'pt_admin');
  await openTab(page, 'upload');
  await formMenu(page).selectOption({ label: `上傳測試 ${runId}（${code}）` });
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('upload.csv', qcCsv(lot, [['B01', 3, '2026-11-03', ''], ['B02', 4, '2026-11-04', ''], ['B03', '四', '2026-11-05', '']])));
  await page.getByRole('button', { name: '預覽檢查' }).click();
  const result = page.locator('.upload-import-result');
  await expect(result).toContainText('共 3 筆：可匯入 2 筆，重複 0 筆，有錯誤 1 筆');
  await expect(result.locator('.upload-import-errors li')).toHaveCount(1);
  await expect(result.locator('.upload-import-errors li')).toContainText('第');
  // Previewing is not writing: the form still has no record.
  await selectForm(page, code);
  await subTab(page, '紀錄查詢').click();
  await expect(page.getByText('共 0 筆')).toBeVisible();
  await openTab(page, 'upload');
  await formMenu(page).selectOption({ label: `上傳測試 ${runId}（${code}）` });
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('upload.csv', qcCsv(lot, [['B01', 3, '2026-11-03', ''], ['B02', 4, '2026-11-04', ''], ['B03', '四', '2026-11-05', '']])));
  await page.getByRole('button', { name: '預覽檢查' }).click();
  await page.getByRole('button', { name: '匯入 2 筆' }).click();
  await expect(page.locator('.upload-import-result')).toContainText('匯入完成：新增 2 筆');
  await selectForm(page, code);
  await subTab(page, '紀錄查詢').click();
  await expect(page.getByText('共 2 筆')).toBeVisible();
  await expect(page.getByText(`${lot}B03`)).toHaveCount(0);
});

test('the same file again is all duplicates and offers nothing to import', async ({ page }) => {
  test.fail(true, 'the upload page refuses every published form it lists');
  await signIn(page, 'pt_admin');
  await openTab(page, 'upload');
  await formMenu(page).selectOption({ label: `上傳測試 ${runId}（${code}）` });
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('again.csv', qcCsv(lot, [['B01', 3, '2026-11-03', ''], ['B02', 4, '2026-11-04', '']])));
  await page.getByRole('button', { name: '預覽檢查' }).click();
  await expect(page.locator('.upload-import-result')).toContainText('可匯入 0 筆，重複 2 筆');
  await expect(page.getByRole('button', { name: /^匯入 0 筆/ })).toBeDisabled();
  await expect(page.getByText('沒有可匯入的資料')).toBeVisible();
});

test('today: previewing a file for a published form is refused, and the page says where to upload instead', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'upload');
  await formMenu(page).selectOption({ label: `上傳測試 ${runId}（${code}）` });
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('upload.csv', qcCsv(lot, [['C01', 3, '2026-11-03', '']])));
  await page.getByRole('button', { name: '預覽檢查' }).click();
  await expect(page.getByRole('alert')).toContainText('此表單已發布');
  await expect(page.locator('.upload-import-result')).toHaveCount(0);
  await selectForm(page, code);
  await subTab(page, '紀錄查詢').click();
  await expect(page.getByText('共 0 筆')).toBeVisible();
});
