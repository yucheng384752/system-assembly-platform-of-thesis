// 製造數據分析: its four sections open and load their data. Running an analysis is not operated here: it needs
// prepared data files and takes minutes; the Kit's own tests and e2e/kit-matrix/a4_complaint.py cover the engine.
import { test, expect } from '@playwright/test';
import { hasPage, signIn, openTab } from '../lib/stack.mjs';

test.skip(!hasPage('analyticalFour'), 'analytical-four-kit is not in this combination');

const sections = ['資料準備', '分析設定', '執行分析', '回饋與案例庫'];

test('each of the four sections opens, shows its content and no request of it is refused or fails', async ({ page }) => {
  /** @type {string[]} */
  const bad = [];
  page.on('response', response => { if (response.status() >= 400 && response.url().includes('/api/')) bad.push(`${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`); });
  page.on('requestfailed', request => { if (request.url().includes('/api/')) bad.push(`failed ${request.method()} ${new URL(request.url()).pathname}`); });
  page.on('pageerror', error => bad.push(`script error: ${error.message}`));
  await signIn(page, 'pt_admin');
  await openTab(page, 'analyticalFour');
  const tabs = page.locator('.a4-tabs').getByRole('tab');
  await expect(tabs).toHaveText(sections);
  for (const name of sections) {
    await tabs.filter({ hasText: name }).click();
    await expect(tabs.filter({ hasText: name })).toHaveAttribute('aria-selected', 'true');
    const panel = page.getByRole('tabpanel');
    await expect(panel).not.toBeEmpty();
    await page.waitForLoadState('networkidle');
    await expect(panel.getByText('操作失敗')).toHaveCount(0);
    await expect(panel.getByText('無法連線到伺服器')).toHaveCount(0);
  }
  expect(bad).toEqual([]);
});

test('the sections can be reached with the arrow keys, as a tab list is', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await openTab(page, 'analyticalFour');
  const tabs = page.locator('.a4-tabs').getByRole('tab');
  await tabs.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true');
});
