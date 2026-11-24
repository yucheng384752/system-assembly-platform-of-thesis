// 檔案上傳 (the base upload page): a file is checked first and written only when the person confirms. The list of
// forms offers only forms that can take data (D218).
//
// FINDING (2026-11-24, main c76102a): the list offers published forms but the preview and commit routes of this page
// refuse every published form ("此表單已發布，紀錄請在「上傳資料」頁上傳"), so on a new system nothing can be uploaded
// here. The tests state what the page is for. Where exactly that refusal is seen, and only there, a test is marked
// as an expected failure; any other failure fails the test, and once the page works the mark no longer applies.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab, csvFile } from '../lib/stack.mjs';
import { addField, createPublishedForm, qcCsv, qcFields, saveDraft, selectForm, showRecords, uploadCsv } from '../lib/forms.mjs';

test.skip(!hasPage('upload'), 'upload-validation-kit is not in this combination');

const draftOnly = `PTD${runId}`;
const formMenu = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.upload-import-form select');
const REFUSAL = '此表單已發布';

/** Chooses the form and the file and asks for the preview; says whether the known refusal was what came back. */
async function preview(page, name, code, file) {
  await openTab(page, 'upload');
  await formMenu(page).selectOption({ label: `${name}（${code}）` });
  await page.getByLabel('CSV 檔案').setInputFiles(file);
  await page.getByRole('button', { name: '預覽檢查' }).click();
  const result = page.locator('.upload-import-result');
  const alert = page.getByRole('alert');
  await expect(result.or(alert)).toBeVisible();
  return { result, refused: await alert.isVisible() && ((await alert.textContent()) ?? '').includes(REFUSAL) };
}

test('the form list offers a published form and leaves out one that only has a draft', async ({ page }) => {
  const code = `PTU${runId}`;
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, `上傳選單 ${runId}`, qcFields);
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

test('the preview counts good and wrong rows and writes nothing; the commit writes the good rows', async ({ page }) => {
  const code = `PTV${runId}`, name = `上傳預覽 ${runId}`, lot = `V${runId}`;
  const file = csvFile('upload.csv', qcCsv(lot, [['B01', 3, '2026-11-03', ''], ['B02', 4, '2026-11-04', ''], ['B03', '四', '2026-11-05', '']]));
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, qcFields);
  const first = await preview(page, name, code, file);
  test.fail(first.refused, 'the upload page refuses every published form it lists');
  await expect(first.result).toContainText('共 3 筆：可匯入 2 筆，重複 0 筆，有錯誤 1 筆');
  await expect(first.result.locator('.upload-import-errors li')).toHaveCount(1);
  // Previewing is not writing: the server answers that the form still has no record.
  await selectForm(page, code);
  await showRecords(page);
  await expect(page.getByText('共 0 筆')).toBeVisible();
  const second = await preview(page, name, code, file);
  await second.result.getByRole('button', { name: '匯入 2 筆' }).click();
  await expect(page.locator('.upload-import-result')).toContainText('匯入完成：新增 2 筆');
  await selectForm(page, code);
  await showRecords(page);
  await expect(page.getByText('共 2 筆')).toBeVisible();
  await expect(page.getByText(`${lot}B03`)).toHaveCount(0);
});

test('a file whose rows are all in the form already is all duplicates and offers nothing to import', async ({ page }) => {
  // A form and two records of this test's own, written on the forms page, which does take published forms.
  const code = `PTW${runId}`, name = `上傳重複 ${runId}`, lot = `W${runId}`;
  const text = qcCsv(lot, [['B01', 3, '2026-11-03', ''], ['B02', 4, '2026-11-04', '']]);
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, qcFields);
  await expect(await uploadCsv(page, 'first.csv', text, 'line-a')).toContainText('匯入：2 筆紀錄');
  const again = await preview(page, name, code, csvFile('again.csv', text));
  test.fail(again.refused, 'the upload page refuses every published form it lists');
  await expect(again.result).toContainText('可匯入 0 筆，重複 2 筆');
  await expect(page.getByRole('button', { name: /^匯入 0 筆/ })).toBeDisabled();
  await expect(page.getByText('沒有可匯入的資料')).toBeVisible();
});
