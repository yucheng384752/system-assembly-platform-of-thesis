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

// D226: the page finds the form of a file by its column names. The columns carry the run id, so the forms other tests
// made (which all read 批號, 數量, 日期, 備註) do not fit these files.
const hint = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.upload-import-hint');
const detectFields = (/** @type {string} */ column) => /** @type {import('../lib/forms.mjs').Field[]} */ ([
  { name: 'lot', csv: column, type: 'string', required: true, key: true },
  { name: 'qty', csv: '數量', type: 'integer' },
]);
const NONE = '沒有表單的欄位符合這個檔案。請自行選擇表單，並以預覽檢查確認。';

test('choosing a file alone chooses the form its columns belong to; a form the person chose is kept', async ({ page }) => {
  const code = `PTG${runId}`, name = `自動識別 ${runId}`, other = `PTI${runId}`, otherName = `另一張 ${runId}`;
  const file = csvFile('detect.csv', `識別批號${runId},數量\nD${runId}01,3\n`);
  const chosen = `依檔案的欄位名稱，已選擇表單「${name}（${code}）」。不是這張的話，請在上方改選。`;
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, detectFields(`識別批號${runId}`));
  await createPublishedForm(page, other, otherName, detectFields(`另一批號${runId}`));
  await openTab(page, 'upload');
  await expect(formMenu(page)).toHaveValue('');
  await page.getByLabel('CSV 檔案').setInputFiles(file);
  await expect(formMenu(page)).toHaveValue(code);
  await expect(hint(page)).toHaveText(chosen);
  // The form the page chose is used like one chosen by hand: its scopes are asked and the file is checked against it.
  await scopeMenu(page).selectOption('line-a');
  await page.getByRole('button', { name: '預覽檢查' }).click();
  await expect(answer(page)).toContainText('共 1 列，檢查通過，可匯入 1 筆紀錄');
  // Another file that fits no form: the form the page chose goes with the file it was chosen for, and so does the
  // answer about that file. Nothing of the first file is left to import.
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('none.csv', `沒有這個欄位${runId},其他\nx,y\n`));
  await expect(hint(page)).toHaveText(NONE);
  await expect(formMenu(page)).toHaveValue('');
  await expect(answer(page)).toHaveCount(0);
  await page.getByLabel('CSV 檔案').setInputFiles(file);
  await expect(formMenu(page)).toHaveValue(code);
  // The person chooses another form, then the same file again: their choice stands and the page only says what it sees.
  await formMenu(page).selectOption({ label: `${otherName}（${other}）` });
  await expect(hint(page)).toHaveText('');
  await page.getByLabel('CSV 檔案').setInputFiles(file);
  await expect(hint(page)).toHaveText(`這個檔案的欄位比較符合「${name}（${code}）」，目前選的是另一張表單；要換的話請在上方改選。`);
  await expect(formMenu(page)).toHaveValue(other);
  // Choosing "no form" hands the choice back to the page.
  await formMenu(page).selectOption('');
  await expect(formMenu(page)).toHaveValue(code);
  await expect(hint(page)).toHaveText(chosen);
});

test('a file that two forms fit equally, that no form fits, or whose names are not certain chooses nothing and says why', async ({ page }) => {
  const first = `PTJ${runId}`, second = `PTK${runId}`, column = `雙胞批號${runId}`;
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, first, `雙胞一 ${runId}`, detectFields(column));
  await createPublishedForm(page, second, `雙胞二 ${runId}`, detectFields(column));
  await openTab(page, 'upload');
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('twins.csv', `${column},數量\nT${runId}01,3\n`));
  await expect(hint(page)).toHaveText(`有多張表單的欄位都符合這個檔案，請自行選擇：雙胞一 ${runId}（${first}）、雙胞二 ${runId}（${second}）。`);
  await expect(formMenu(page)).toHaveValue('');
  await expect(page.getByRole('button', { name: '預覽檢查' })).toBeDisabled();
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('none.csv', `沒有這個欄位${runId},其他\nx,y\n`));
  await expect(hint(page)).toHaveText(NONE);
  await expect(formMenu(page)).toHaveValue('');
  // The same column twice: the server would call the second one by another name, so the page does not choose from it.
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('twice.csv', `${column},${column}\nT${runId}02,3\n`));
  await expect(hint(page)).toContainText('無法只憑欄位名稱判斷這個檔案屬於哪張表單');
  await expect(formMenu(page)).toHaveValue('');
});

test('until the page has made up its mind about a file nothing can be checked, so a check never goes to a form it is about to replace', async ({ page }) => {
  const code = `PTM${runId}`, name = `等待識別 ${runId}`, other = `PTO${runId}`, otherName = `先前那張 ${runId}`;
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, detectFields(`等待批號${runId}`));
  await createPublishedForm(page, other, otherName, detectFields(`先前批號${runId}`));
  // The list of forms is held back, so the page cannot yet know which form the file is for.
  let release = () => {};
  const held = new Promise(resolve => { release = () => resolve(undefined); });
  await page.route(url => url.pathname === '/api/forms', async route => { await held; await route.continue(); });
  await openTab(page, 'upload');
  await page.getByLabel('CSV 檔案').setInputFiles(csvFile('wait.csv', `等待批號${runId},數量\nW${runId}01,3\n`));
  await expect(hint(page)).toHaveText('正在讀取檔案的欄位名稱。');
  await expect(page.getByRole('button', { name: '預覽檢查' })).toBeDisabled();
  release();
  await expect(formMenu(page)).toHaveValue(code);
  await scopeMenu(page).selectOption('line-a');
  await expect(page.getByRole('button', { name: '預覽檢查' })).toBeEnabled();
});
