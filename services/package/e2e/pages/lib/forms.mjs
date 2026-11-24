// Operating the generic forms page (通用表格) the way a person does. Used by the forms tests themselves and by the
// tests of other pages that need a published form with records to look at.
import { expect } from '@playwright/test';
import { openTab, csvFile } from './stack.mjs';

/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {{ name: string, csv?: string, type?: 'string'|'integer'|'decimal'|'date'|'datetime'|'boolean', required?: boolean, key?: boolean }} Field */

export const notice = (/** @type {Page} */ page) => page.getByRole('status').or(page.getByRole('alert'));
export const fieldRows = (/** @type {Page} */ page) => page.locator('table').filter({ hasText: '欄位名稱' }).locator('tbody tr').filter({ has: page.locator('input') });
export const subTab = (/** @type {Page} */ page, /** @type {'欄位定義'|'上傳資料'|'紀錄查詢'} */ name) => page.getByRole('button', { name, exact: true });

/** Selects a form in the list on the left. */
export async function selectForm(/** @type {Page} */ page, /** @type {string} */ code) {
  await openTab(page, 'forms');
  await page.getByRole('searchbox', { name: '搜尋表單' }).fill(code);
  await page.getByText(new RegExp(`^${code}( v\\d+)?$`)).click();
  await expect(page.getByText(`(${code})`)).toBeVisible();
}

/** Adds one field row to the definition being edited and fills it. */
export async function addField(/** @type {Page} */ page, /** @type {Field} */ field) {
  const before = await fieldRows(page).count();
  await page.getByRole('button', { name: '＋ 新增欄位' }).click();
  const row = fieldRows(page).nth(before);
  await row.locator('input[type="text"], input:not([type])').nth(0).fill(field.name);
  if (field.csv) await row.locator('input[type="text"], input:not([type])').nth(2).fill(field.csv);
  if (field.type) await row.locator('select').selectOption(field.type);
  if (field.required) await row.locator('input[type="checkbox"]').nth(0).check();
  if (field.key) await row.locator('input[type="checkbox"]').nth(1).check();
}

/** Saves the definition as a draft: a reason is required every time (audit-edit-kit). */
export async function saveDraft(/** @type {Page} */ page) {
  const reason = page.locator('select').filter({ hasText: '選擇編輯原因' });
  await reason.selectOption({ index: 1 });
  await page.getByRole('button', { name: '儲存欄位定義' }).click();
  await expect(page.getByRole('status').filter({ hasText: '欄位定義已儲存為草稿' })).toBeVisible();
}

/** Publishes the draft; a change that tightens asks for a confirmation first (D214). */
export async function publish(/** @type {Page} */ page, { confirm = false } = {}) {
  await page.getByRole('button', { name: '發布', exact: true }).click();
  if (confirm) await page.getByRole('dialog', { name: '發布前的影響檢查' }).getByRole('button', { name: /確認發布|^發布$/ }).click();
  await expect(page.getByRole('status').filter({ hasText: /已發布版本 \d+/ })).toBeVisible();
}

/** Creates a form, defines its fields and publishes it, all on the screen. */
export async function createPublishedForm(/** @type {Page} */ page, /** @type {string} */ code, /** @type {string} */ name, /** @type {Field[]} */ fields) {
  await openTab(page, 'forms');
  await page.getByRole('button', { name: '＋', exact: true }).click();
  await page.getByPlaceholder('代號 (英文大寫)').fill(code);
  await page.getByPlaceholder('名稱', { exact: true }).fill(name);
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByText(`(${code})`)).toBeVisible();
  for (const field of fields) await addField(page, field);
  await saveDraft(page);
  await publish(page);
  await expect(page.getByText('目前使用版本 1')).toBeVisible();
}

/** Uploads a CSV on the upload tab of the selected form; returns the result box. */
export async function uploadCsv(/** @type {Page} */ page, /** @type {string} */ fileName, /** @type {string} */ text, /** @type {string|undefined} */ scope) {
  await subTab(page, '上傳資料').click();
  await page.locator('input[type="file"]').setInputFiles(csvFile(fileName, text));
  await expect(page.getByText(`已選擇：${fileName}`)).toBeVisible();
  const scopes = page.getByLabel(/資料範圍/);
  if (scope) await scopes.selectOption(scope);
  await page.getByRole('button', { name: '開始上傳' }).click();
  return page.getByText('上傳結果', { exact: true }).locator('..');
}

/** The standard small form the page tests use: a lot number as key, a quantity, a date and a note. */
export const qcFields = /** @type {Field[]} */ ([
  { name: 'lot', csv: '批號', type: 'string', required: true, key: true },
  { name: 'qty', csv: '數量', type: 'integer' },
  { name: 'made', csv: '日期', type: 'date' },
  { name: 'note', csv: '備註', type: 'string' },
]);
export const qcCsv = (/** @type {string} */ prefix, /** @type {[string, number|string, string, string][]} */ rows) =>
  ['批號,數量,日期,備註', ...rows.map(([lot, qty, made, note]) => `${prefix}${lot},${qty},${made},${note}`)].join('\n') + '\n';

/** Opens the record list and waits for its request, so that "0 records" is the server's answer and not the state
 *  the page starts from. */
export async function showRecords(/** @type {Page} */ page) {
  const answered = page.waitForResponse(response => /\/api\/(form-records\/|forms\/[^/]+\/records)/.test(response.url()) && response.request().method() === 'GET');
  await subTab(page, '紀錄查詢').click();
  const response = await answered;
  expect(response.status(), 'the record list request').toBe(200);
  await expect(page.getByText(/^共 \d+ 筆$/)).toBeVisible();
}
export const recordRows = (/** @type {Page} */ page) => page.locator('table').filter({ hasText: '建立時間' }).locator('tbody tr');
/** The cell of a record under the column with this heading, so a value is compared with its own column only. */
export async function recordCell(/** @type {Page} */ page, /** @type {string} */ rowText, /** @type {string} */ heading) {
  const headings = await page.locator('table').filter({ hasText: '建立時間' }).locator('thead th').allTextContents();
  const index = headings.indexOf(heading);
  if (index < 0) throw new Error(`no column "${heading}" among ${headings.join(', ')}`);
  return recordRows(page).filter({ hasText: rowText }).locator('td').nth(index);
}
