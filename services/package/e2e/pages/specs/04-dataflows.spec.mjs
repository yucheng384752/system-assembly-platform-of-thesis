// 資料流管理: which form feeds which. A link is added, changed and removed on the screen, and a refusal from the
// server reaches the person in words.
import { test, expect } from '@playwright/test';
import { hasPage, runId, signIn, openTab } from '../lib/stack.mjs';
import { addField, createPublishedForm, qcFields, saveDraft } from '../lib/forms.mjs';

test.skip(!hasPage('dataflows'), 'generic-forms-kit is not in this combination');
test.describe.configure({ mode: 'serial' });

const up = `PTA${runId}`, down = `PTZ${runId}`, published = `PTP${runId}`;
const flow = `pt-${runId.toLowerCase()}`;
const linkRow = (/** @type {import('@playwright/test').Page} */ page) => page.locator('table tbody tr').filter({ hasText: up }).filter({ hasText: down });

async function draftForm(page, code, name) {
  await page.getByRole('button', { name: '＋', exact: true }).click();
  await page.getByPlaceholder('代號 (英文大寫)').fill(code);
  await page.getByPlaceholder('名稱', { exact: true }).fill(name);
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByText(`(${code})`)).toBeVisible();
  await addField(page, { name: 'lot', key: true });
  await saveDraft(page);
}
async function fillLink(page, from, to) {
  await page.getByLabel('資料流', { exact: true }).fill(flow);
  await page.getByLabel('上游站別').selectOption(from);
  await page.getByLabel('下游站別').selectOption(to);
}

test('a link between two forms is added and listed under its flow', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'forms');
  await draftForm(page, up, `上游 ${runId}`);
  await draftForm(page, down, `下游 ${runId}`);
  await openTab(page, 'dataflows');
  await fillLink(page, up, down);
  await page.getByLabel('上游欄位（選填）').fill('lot');
  await page.getByLabel('下游欄位（選填）').fill('lot');
  await page.getByRole('button', { name: '新增', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('連結已新增。');
  await expect(linkRow(page)).toHaveCount(1);
  await expect(linkRow(page)).toContainText('lot → lot');
});

test('the link is changed, and the list keeps the change after a reload', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'dataflows');
  await page.getByLabel('資料流', { exact: true }).fill(flow);
  await page.getByRole('button', { name: '重新整理' }).click();
  await linkRow(page).getByRole('button', { name: '編輯' }).click();
  // The two ends identify the link, so they cannot be changed while editing.
  await expect(page.getByLabel('上游站別')).toBeDisabled();
  await page.getByLabel('下游欄位（選填）').fill('lot_no');
  await page.getByRole('button', { name: '更新', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('連結已更新。');
  await page.reload();
  await openTab(page, 'dataflows');
  await page.getByLabel('資料流', { exact: true }).fill(flow);
  await page.getByRole('button', { name: '重新整理' }).click();
  await expect(linkRow(page)).toContainText('lot → lot_no');
});

test('removing a link asks first; declining keeps it, accepting removes it', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'dataflows');
  await page.getByLabel('資料流', { exact: true }).fill(flow);
  await page.getByRole('button', { name: '重新整理' }).click();
  page.once('dialog', dialog => dialog.dismiss());
  await linkRow(page).getByRole('button', { name: '刪除' }).click();
  await expect(linkRow(page)).toHaveCount(1);
  page.once('dialog', dialog => dialog.accept());
  await linkRow(page).getByRole('button', { name: '刪除' }).click();
  await expect(page.getByRole('status')).toHaveText('連結已刪除。');
  await expect(linkRow(page)).toHaveCount(0);
});

test('a link to a published form is refused here and the page says why', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await createPublishedForm(page, published, `已發布 ${runId}`, qcFields);
  await openTab(page, 'dataflows');
  await fillLink(page, up, published);
  await page.getByRole('button', { name: '新增', exact: true }).click();
  // The refusal is the one for a published form, in the server's words, not any error at all.
  await expect(page.getByRole('alert')).toHaveText('已發布的表單之間的關聯不在這裡設定，請洽管理者');
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.locator('table tbody tr').filter({ hasText: published })).toHaveCount(0);
});
