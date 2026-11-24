// 檔案上傳 (the page of upload-validation-kit): a file is checked first and written only when the person confirms.
// The list of forms offers only forms that can take data (D218).
//
// A form made on the screen is published into a table of its own, and such a form takes a file whole or not at all
// (D209 decision 7, D216): the check answers for the whole file, by the same route that writes it (D220). Until D220
// the page sent these forms to the row-by-row routes, which refuse every published form; that finding (2026-11-24) is
// what these tests were first written against.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab, csvFile } from '../lib/stack.mjs';
import { addField, createPublishedForm, qcCsv, qcFields, recordCell, saveDraft, selectForm, showRecords } from '../lib/forms.mjs';

test.skip(!hasPage('upload'), 'upload-validation-kit is not in this combination');

const draftOnly = `PTD${runId}`;
const formMenu = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.upload-import-form select').first();
const scopeMenu = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.upload-import-form label').filter({ hasText: '資料範圍' }).locator('select');
const answer = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.upload-import-result');

/** Chooses the form, the scope and the file and asks for the check; returns the answer box. */
async function check(page, name, code, file) {
  // Through another page first: leaving the upload page empties it, so every check starts with nothing chosen.
  await openTab(page, 'forms');
  await openTab(page, 'upload');
  await formMenu(page).selectOption({ label: `${name}（${code}）` });
  // pt_admin may write into two scopes, so the page must ask which one, and must not let the check go without it.
  await page.getByLabel('CSV 檔案').setInputFiles(file);
  await expect(scopeMenu(page)).toBeVisible();
  await expect(page.getByRole('button', { name: '預覽檢查' })).toBeDisabled();
  await scopeMenu(page).selectOption('line-a');
  await page.getByRole('button', { name: '預覽檢查' }).click();
  await expect(answer(page)).toBeVisible();
  return answer(page);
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

test('the check says what the file would write and writes nothing; confirming writes the file into the chosen scope', async ({ page }) => {
  const code = `PTV${runId}`, name = `上傳預覽 ${runId}`, lot = `V${runId}`;
  const file = csvFile('upload.csv', qcCsv(lot, [['B01', 3, '2026-11-03', ''], ['B02', 4, '2026-11-04', '複檢']]));
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, qcFields);
  await expect(await check(page, name, code, file)).toContainText('共 2 列，檢查通過，可匯入 2 筆紀錄');
  // Checking is not writing: the server answers that the form still has no record.
  await selectForm(page, code);
  await showRecords(page);
  await expect(page.getByText('共 0 筆')).toBeVisible();
  // The check took no key either: the same file is checked again, passes again, and is then written.
  const again = await check(page, name, code, file);
  await again.getByRole('button', { name: '匯入 2 筆' }).click();
  await expect(answer(page)).toContainText('匯入完成：新增 2 筆紀錄');
  await selectForm(page, code);
  await showRecords(page);
  await expect(page.getByText('共 2 筆')).toBeVisible();
  await expect(await recordCell(page, `${lot}B01`, '資料範圍')).toHaveText('line-a');
  await expect(await recordCell(page, `${lot}B02`, 'qty')).toHaveText('4');
  await expect(await recordCell(page, `${lot}B02`, 'note')).toHaveText('複檢');
});

test('a file with a taken key or a wrong value is refused whole at the check, names the rows and offers nothing to import', async ({ page }) => {
  const code = `PTW${runId}`, name = `上傳拒絕 ${runId}`, lot = `W${runId}`;
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, qcFields);
  const first = await check(page, name, code, csvFile('first.csv', qcCsv(lot, [['B01', 3, '2026-11-03', '']])));
  await first.getByRole('button', { name: '匯入 1 筆' }).click();
  await expect(answer(page)).toContainText('匯入完成：新增 1 筆紀錄');
  // Three rows: the first is good, the second repeats a key that is in the form, the third has a quantity that is
  // not a number. Both wrong rows are named, each with its row; the good one is not written on its own.
  const refused = await check(page, name, code, csvFile('bad.csv', qcCsv(lot, [['B02', 4, '2026-11-04', ''], ['B01', 9, '2026-11-05', ''], ['B03', '四', '2026-11-06', '']])));
  await expect(refused).toHaveAttribute('role', 'alert');
  await expect(refused).toContainText('2 列無法匯入');
  expect(await refused.locator('.upload-import-errors li').allTextContents()).toEqual(['第 2 列：鍵已存在，無法匯入', '第 3 列：「qty」的值「四」不是整數']);
  await expect(refused.getByRole('button')).toHaveCount(0);
  await expect(refused).toContainText('請修正檔案後重新預覽');
  await selectForm(page, code);
  await showRecords(page);
  await expect(page.getByText('共 1 筆')).toBeVisible();
  await expect(page.getByText(`${lot}B02`)).toHaveCount(0);
});

test('while a check is out nothing can be changed or sent again, so the answer belongs to what is on the screen', async ({ page }) => {
  // Why (Codex review, 2026-11-24): an answer arriving after the file, form or scope was changed would put the
  // import button under a summary of something else, and the import would send what was never checked.
  const code = `PTX${runId}`, name = `上傳等待 ${runId}`, lot = `X${runId}`;
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, qcFields);
  let release = () => {};
  const held = new Promise(resolve => { release = resolve; });
  let sent = 0;
  await page.route(`**/api/forms/${code}/upload`, async route => { sent += 1; await held; await route.continue(); });
  await openTab(page, 'forms');
  await openTab(page, 'upload');
  await formMenu(page).selectOption({ label: `${name}（${code}）` });
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('wait.csv', qcCsv(lot, [['B01', 3, '2026-11-03', '']])));
  await scopeMenu(page).selectOption('line-a');
  const button = page.getByRole('button', { name: '預覽檢查' });
  await button.click();
  await expect(page.getByText('處理中，請稍候。')).toBeVisible();
  await expect(formMenu(page)).toBeDisabled();
  await expect(scopeMenu(page)).toBeDisabled();
  await expect(page.getByLabel('CSV 檔案')).toBeDisabled();
  await expect(button).toBeDisabled();
  release();
  await expect(answer(page)).toContainText('共 1 列，檢查通過');
  await expect(formMenu(page)).toBeEnabled();
  expect(sent).toBe(1);
  // Changing the file after the answer takes the answer, and its import button, away.
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('other.csv', qcCsv(lot, [['B02', 4, '2026-11-04', '']])));
  await expect(answer(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^匯入/ })).toHaveCount(0);
});

test('when the scopes cannot be read the page says so and does not let a file be checked', async ({ page }) => {
  // Not knowing the scopes must not pass for having nothing to ask: the check would go out without a scope.
  const code = `PTY${runId}`, name = `上傳範圍 ${runId}`;
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, qcFields);
  await page.route(`**/api/forms/${code}/upload-scopes`, route => route.abort());
  await openTab(page, 'forms');
  await openTab(page, 'upload');
  await formMenu(page).selectOption({ label: `${name}（${code}）` });
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('scope.csv', qcCsv('S', [['B01', 3, '2026-11-03', '']])));
  await expect(page.getByRole('alert')).toContainText('無法取得可寫入的資料範圍');
  await expect(page.getByRole('button', { name: '預覽檢查' })).toBeDisabled();
});
