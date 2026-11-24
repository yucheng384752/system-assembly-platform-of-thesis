// 資料查詢: a lot number that was uploaded is found with its values, and one that was not says so.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab } from '../lib/stack.mjs';
import { createPublishedForm, qcCsv, qcFields, uploadCsv } from '../lib/forms.mjs';

test.skip(!hasPage('query'), 'query-traceability-kit is not in this combination');

const code = `PTQ${runId}`;
const lot = `Q${runId}`;

// FINDING (2026-11-24, main c76102a): the lot search reads the older record table only (routes_query_v2.py,
// GenericRecord). Records of a published form are in the form's own table (D209), so a lot uploaded on the screen is
// answered with "no data". The first test states what the page is for and is expected to fail until that is fixed.
test('a lot that was uploaded is found, under the form it belongs to, with its values', async ({ page }) => {
  test.fail(true, 'the lot search does not read the tables of published forms');
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, `查詢測試 ${runId}`, qcFields);
  await expect(await uploadCsv(page, 'q.csv', qcCsv(lot, [['K01', 7, '2026-11-07', '可查']]), 'line-a')).toContainText('匯入：1 筆紀錄');
  await openTab(page, 'query');
  await page.getByPlaceholder('請輸入批號').fill(`${lot}K01`);
  await page.getByRole('button', { name: '查詢', exact: true }).click();
  const card = page.locator('.station-card').filter({ hasText: code });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('1 筆');
  await expect(card).toContainText(`${lot}K01`);
  await expect(card).toContainText('可查');
});

test('a lot nobody uploaded is answered with "no data", not with an error or an empty page', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'query');
  await page.getByPlaceholder('請輸入批號').fill(`NOSUCH${runId}`);
  await page.getByRole('button', { name: '查詢', exact: true }).click();
  await expect(page.locator('.query-empty')).toHaveText('查無資料');
  await expect(page.locator('.query-error')).toHaveCount(0);
});

test('the trace view answers for the same lot without an error', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'query');
  await page.getByRole('button', { name: '追溯路徑' }).click();
  await page.getByPlaceholder('請輸入批號').fill(`${lot}K01`);
  await page.getByRole('button', { name: '查詢', exact: true }).click();
  await expect(page.locator('.query-results, .query-empty')).toBeVisible();
  await expect(page.locator('.query-error')).toHaveCount(0);
});
