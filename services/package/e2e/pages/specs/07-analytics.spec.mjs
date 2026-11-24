// 資料分析: the counts and the numeric summary of a form follow the records it holds, and the upload history can be
// taken out as a file.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab } from '../lib/stack.mjs';
import { createPublishedForm, qcCsv, qcFields, uploadCsv } from '../lib/forms.mjs';

test.skip(!hasPage('analysis'), 'analytics-kit is not in this combination');

const code = `PTN${runId}`;
const name = `分析測試 ${runId}`;
const lot = `N${runId}`;

// FINDING (2026-11-24, main c76102a): the page reads GET /api/forms/{code}/records, which answers 409 for a published
// form; the page drops that form without a word and shows 0 records. The first test states what the page is for and
// is expected to fail until that is fixed.
test('the form chosen shows the number of its records and a summary of its numeric field', async ({ page }) => {
  test.fail(true, 'the analytics page cannot read the records of a published form and hides the refusal');
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, qcFields);
  await expect(await uploadCsv(page, 'n.csv', qcCsv(lot, [['S01', 10, '2026-11-10', ''], ['S02', 30, '2026-11-11', '']]), 'line-a')).toContainText('匯入：2 筆紀錄');
  await openTab(page, 'analysis');
  await page.getByLabel('表單', { exact: true }).selectOption({ label: name });
  await expect(page.getByText('1 張表，2 筆資料')).toBeVisible();
  const summary = page.locator('table').filter({ hasText: '數值欄位' }).locator('tbody tr').filter({ hasText: 'qty' });
  await expect(summary).toContainText('40');
  await expect(summary).toContainText('20');
});

test('no request of the page is refused: a form it cannot read must not be dropped silently', async ({ page }) => {
  test.fail(true, 'GET /api/forms/{code}/records answers 409 for every published form');
  /** @type {string[]} */
  const refused = [];
  page.on('response', response => { if (response.status() >= 400 && response.url().includes('/api/')) refused.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  await signIn(page, 'pt_admin');
  await openTab(page, 'analysis');
  await expect(page.getByRole('heading', { name: '匯入趨勢' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(refused).toEqual([]);
});

test('the trend can be read by day, week and month without an error', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'analysis');
  for (const unit of ['週', '月', '日']) {
    const answered = page.waitForResponse(response => response.url().includes('/api/analytics/trend'));
    await page.getByRole('button', { name: unit, exact: true }).click();
    expect((await answered).status()).toBe(200);
    await expect(page.getByText(/趨勢載入失敗/)).toHaveCount(0);
  }
});

test('the upload history is exported as a CSV file with its header row', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'analysis');
  await expect(page.getByRole('heading', { name: '上傳紀錄' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '匯出 CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  const stream = await file.createReadStream();
  let text = '';
  for await (const chunk of stream) text += chunk.toString('utf8');
  expect(text.split(/\r?\n/)[0].split(',').length).toBeGreaterThan(3);
  await expect(page.getByText(/上傳紀錄載入失敗/)).toHaveCount(0);
});
