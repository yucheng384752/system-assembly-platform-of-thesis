// 資料分析: the counts and the numeric summary of a form follow the records it holds, and the upload history can be
// taken out as a file.
//
// Records of a form made on the screen are in the form's own table (D209). Until D222 the page read the older record
// route, which answers 409 for such a form, dropped the form without a word and showed 0 records; that finding
// (2026-11-24) is what the first two tests were written against.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab } from '../lib/stack.mjs';
import { createPublishedForm, qcCsv, qcFields, uploadCsv } from '../lib/forms.mjs';

test.skip(!hasPage('analysis'), 'analytics-kit is not in this combination');

const code = `PTN${runId}`;
const name = `分析測試 ${runId}`;
const lot = `N${runId}`;

/** Every refused or failed request of the page from now on, as "status method path". */
function watch(page) {
  /** @type {string[]} */
  const seen = [];
  page.on('response', response => { const url = new URL(response.url()); if (url.pathname.startsWith('/api/') && response.status() >= 400) seen.push(`${response.status()} ${response.request().method()} ${url.pathname}`); });
  page.on('requestfailed', request => { const url = new URL(request.url()); if (url.pathname.startsWith('/api/')) seen.push(`failed ${request.method()} ${url.pathname}`); });
  return seen;
}

test('the form chosen shows the number of its records and a summary of its numeric field', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, name, qcFields);
  await expect(await uploadCsv(page, 'n.csv', qcCsv(lot, [['S01', 10, '2026-11-10', ''], ['S02', 30, '2026-11-11', '']]), 'line-a')).toContainText('匯入：2 筆紀錄');
  const seen = watch(page);
  await openTab(page, 'analysis');
  await expect(page.getByRole('heading', { name: '匯入趨勢' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.locator('label').filter({ hasText: /^表單/ }).locator('select').selectOption({ label: name });
  const count = page.getByText(/^\d+ 張表，\d+ 筆資料$/);
  await expect(count).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('1 張表，2 筆資料')).toBeVisible();
  // Only the field defined as a number is summarised: not the lot, the date or the empty note.
  const rows = page.locator('table').filter({ hasText: '數值欄位' }).locator('tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('td')).toHaveText(['qty', '2', '40.00', '20.00', '10.00', '30.00']);
  // The two records were uploaded just now, so the trend of this form has something to draw.
  await expect(page.getByRole('img', { name: '匯入筆數趨勢圖' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(seen).toEqual([]);
});

test('no request of the page is refused: a form it cannot read must not be dropped silently', async ({ page }) => {
  await signIn(page, 'pt_admin');
  const seen = watch(page);
  await openTab(page, 'analysis');
  await expect(page.getByRole('heading', { name: '匯入趨勢' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(seen).toEqual([]);
});

test('the trend is asked for by day, week and month, and each answer is shown without an error', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'analysis');
  await expect(page.getByRole('heading', { name: '匯入趨勢' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  for (const [label, unit] of [['週', 'week'], ['月', 'month'], ['日', 'day']]) {
    const answered = page.waitForResponse(response => response.url().includes('/api/analytics/trend') && new URL(response.url()).searchParams.get('granularity') === unit);
    await page.getByRole('button', { name: label, exact: true }).click();
    expect((await answered).status(), `trend by ${unit}`).toBe(200);
    await expect(page.getByText(/趨勢載入失敗/)).toHaveCount(0);
    await expect(page.getByRole('img', { name: '匯入筆數趨勢圖' }).or(page.getByText('此區間沒有資料'))).toBeVisible();
  }
});

test('the upload history is exported as a CSV file whose header names the columns of the list', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'analysis');
  await expect(page.getByRole('heading', { name: '上傳紀錄' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '匯出 CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  let text = '';
  for await (const chunk of await file.createReadStream()) text += chunk.toString('utf8');
  const header = text.replace(/^﻿/, '').split(/\r?\n/)[0];
  expect(header).toBe('created_at,process_id,filename,status,total_rows,valid_rows,invalid_rows,actor');
  await expect(page.getByText(/上傳紀錄載入失敗/)).toHaveCount(0);
});


test('a form whose records cannot be read is named with the reason, not shown as a form without records', async ({ page }) => {
  // Why (D222, Codex review): the page used to turn every refused read into "0 records". Here the read of the
  // published forms is refused on purpose, and the page must say so for the form of the first test, by name.
  await signIn(page, 'pt_admin');
  await page.route(/\/api\/form-records\//, route => route.fulfill({ status: 403, contentType: 'application/json', body: '{"detail":"refused for the test"}' }));
  await openTab(page, 'analysis');
  await expect(page.getByRole('heading', { name: '匯入趨勢' })).toBeVisible();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('的紀錄讀不到');
  await expect(alert).toContainText(name);
  await expect(alert).toContainText('您的角色沒有查看這項資料的權限');
  await page.locator('label').filter({ hasText: /^表單/ }).locator('select').selectOption({ label: name });
  await expect(page.getByText('讀不到紀錄', { exact: true })).toBeVisible();
});
