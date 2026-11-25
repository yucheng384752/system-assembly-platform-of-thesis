// The frame every combination shares: signing in and out, and that the tabs are exactly the pages of the Kits that
// were selected. A page of a Kit that was not selected must not be reachable, and every page that is shown must load
// its data without the server refusing or failing.
import { test, expect } from '@playwright/test';
import { TAB_LABELS, pageIds, signIn, openTab } from '../lib/stack.mjs';

const tabs = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.app-main-tabs').getByRole('button');

test('a wrong password is refused with a reason and shows no page of the system', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('帳號').fill('pt_admin');
  await page.getByLabel('密碼').fill('not-the-password');
  await page.getByRole('button', { name: '登入' }).click();
  await expect(page.getByRole('alert')).toContainText('帳號或密碼錯誤');
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '登出' })).toHaveCount(0);
});

test('the tabs are the pages of the selected Kits and nothing else, and the first one is open', async ({ page }) => {
  await signIn(page, 'pt_admin');
  const shown = await tabs(page).allTextContents();
  // In order: the Recipe may set it (D224), and a system that shows the right tabs in another order did not apply it.
  expect(shown).toEqual(pageIds.map(id => TAB_LABELS[id]));
  await expect(tabs(page).first()).toHaveClass(/is-active/);
  await expect(page.locator('.app-main-tabs .is-active')).toHaveCount(1);
});

// What each page shows once its own data has arrived. A page that only rendered its frame would pass a heading check,
// so the responses are watched too: none may be a refusal or a server error for an administrator.
const landmarks = {
  upload: page => page.getByRole('heading', { name: '檔案上傳', exact: true, level: 2 }),
  forms: page => page.getByText('表單類型', { exact: true }),
  dataflows: page => page.getByRole('heading', { name: '資料流管理', exact: true, level: 2 }),
  editReasons: page => page.getByRole('heading', { name: '編輯原因管理', exact: true, level: 2 }),
  query: page => page.getByRole('heading', { name: '資料查詢', exact: true, level: 2 }),
  analysis: page => page.getByRole('heading', { name: '資料分析', exact: true, level: 2 }),
  logs: page => page.getByRole('heading', { name: '系統日誌', exact: true, level: 2 }),
  analyticalFour: page => page.locator('.a4-page').getByRole('tablist'),
};

test('every page opens for an administrator and none of its requests is refused or fails', async ({ page }) => {
  /** @type {{ at: string, line: string }[]} */
  const bad = [];
  let at = 'sign-in';
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.pathname.startsWith('/api/') && response.status() >= 400) bad.push({ at, line: `${response.status()} ${response.request().method()} ${url.pathname}` });
  });
  // A request that never got an answer has no response to look at.
  page.on('requestfailed', request => { const url = new URL(request.url()); if (url.pathname.startsWith('/api/')) bad.push({ at, line: `failed ${request.method()} ${url.pathname}` }); });
  page.on('pageerror', error => bad.push({ at, line: `script error: ${error.message}` }));
  await signIn(page, 'pt_admin');
  // Signing in opens the first tab: what was asked for until now belongs to that page.
  const first = await page.locator('.app-main-tabs .is-active').textContent();
  const opened = pageIds.find(id => TAB_LABELS[id] === first) ?? 'sign-in';
  for (const one of bad) one.at = opened;
  for (const id of pageIds) {
    at = id;
    await openTab(page, id);
    await expect(landmarks[id](page), `page ${id}`).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  // One refusal is known and has tests of its own (07-analytics.spec.mjs, finding of 2026-11-24): on the analytics
  // page, and only there, the records of published forms are asked for through a route that refuses them.
  const known = /^409 GET \/api\/forms\/[^/]+\/records$/;
  expect(bad.filter(one => !(one.at === 'analysis' && known.test(one.line)))).toEqual([]);
});

test('the language switch changes the tab names and back', async ({ page }) => {
  await signIn(page, 'pt_admin');
  const before = await tabs(page).allTextContents();
  await page.getByRole('tab', { name: /English/ }).click();
  await expect(tabs(page).first()).not.toHaveText(before[0]);
  // In English the tab for Chinese has an English name; it is the first of the two.
  await page.getByRole('tablist').first().getByRole('tab').first().click();
  expect(await tabs(page).allTextContents()).toEqual(before);
});

test('signing out returns to the sign-in page and a reload does not bring the session back', async ({ page }) => {
  await signIn(page, 'pt_admin');
  await page.getByRole('button', { name: '登出' }).click();
  await expect(page.getByRole('heading', { name: '登入' })).toBeVisible();
  await expect(tabs(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: '登入' })).toBeVisible();
  await expect(tabs(page)).toHaveCount(0);
});
