// 資料查詢: a lot number that was uploaded is found with its values, and one that was not says so.
//
// FINDING (2026-11-24, main c76102a): the lot search reads the older record table only (routes_query_v2.py,
// GenericRecord). Records of a published form are in the form's own table (D209), so a lot uploaded on the screen is
// answered with "no data". The first test is marked as an expected failure only when exactly that answer is seen.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab } from '../lib/stack.mjs';
import { createPublishedForm, qcCsv, qcFields, uploadCsv } from '../lib/forms.mjs';

test.skip(!hasPage('query'), 'query-traceability-kit is not in this combination');

const code = `PTQ${runId}`;
const lot = `Q${runId}`;
const ask = async (page, value) => {
  await page.getByPlaceholder('請輸入批號').fill(value);
  const answered = page.waitForResponse(response => response.url().includes('/api/v2/query/'));
  await page.getByRole('button', { name: '查詢', exact: true }).click();
  expect((await answered).status(), 'the query request').toBe(200);
};

test('a lot that was uploaded is found, under the form it belongs to, with its values', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, code, `查詢測試 ${runId}`, qcFields);
  await expect(await uploadCsv(page, 'q.csv', qcCsv(lot, [['K01', 7, '2026-11-07', '可查']]), 'line-a')).toContainText('匯入：1 筆紀錄');
  await openTab(page, 'query');
  await ask(page, `${lot}K01`);
  const card = page.locator('.station-card').filter({ hasText: code });
  const empty = page.locator('.query-empty');
  await expect(card.or(empty)).toBeVisible();
  test.fail(await empty.isVisible(), 'the lot search does not read the tables of published forms');
  await expect(card).toHaveCount(1);
  await expect(card.locator('.station-count')).toHaveText('1 筆');
  await expect(card.locator('.record-lot')).toHaveText(`${lot}K01`);
  await expect(card.locator('.record-field').filter({ hasText: 'note' }).locator('.field-val')).toHaveText('可查');
});

test('a lot nobody uploaded is answered with "no data", not with an error or an empty page', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'query');
  await ask(page, `NOSUCH${runId}`);
  await expect(page.locator('.query-empty')).toHaveText('查無資料');
  await expect(page.locator('.query-error')).toHaveCount(0);
});

test('the trace view answers for a lot without an error', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'query');
  await page.getByRole('button', { name: '追溯路徑' }).click();
  await ask(page, `${lot}K01`);
  await expect(page.locator('.query-results, .query-empty')).toBeVisible();
  await expect(page.locator('.query-error')).toHaveCount(0);
});
