// Looks at the installed system in a browser, signed in as the synthetic administrator: which tabs it shows, and for
// the three forms the files went into, what the forms page shows of the definition and of the records.
// usage: node look.mjs <base url> <accounts.json> <result.json> <shots folder>
// The password is read from the accounts file and typed into the sign-in form; it is never printed or stored.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const require = createRequire(path.join(repo, 'services/package/e2e/pages/package.json'));
const { chromium } = require('@playwright/test');
const [base, accountsFile, resultFile, shots] = process.argv.slice(2);
if (!shots) { console.error('usage: node look.mjs <base url> <accounts.json> <result.json> <shots folder>'); process.exit(2); }
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1680, height: 1100 }, locale: 'zh-TW' })).newPage();
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(String(e)));
await page.goto(base);
await page.getByLabel('帳號').fill('pt_admin');
await page.getByLabel('密碼').fill(JSON.parse(readFileSync(accountsFile, 'utf8')).pt_admin.password);
await page.getByRole('button', { name: '登入' }).click();
await page.getByRole('button', { name: '登出' }).waitFor();
const tabs = (await page.locator('.app-main-tabs').getByRole('button').allInnerTexts()).map(text => text.trim());
await page.screenshot({ path: path.join(shots, '05-system-signed-in.png') });

await page.locator('.app-main-tabs').getByRole('button', { name: '通用表格', exact: true }).click();
const forms = [];
for (const code of ['form-1', 'form-3', 'form-7']) {
  await page.getByRole('searchbox', { name: '搜尋表單' }).fill(code);
  await page.getByText(new RegExp(`^${code}( v\\d+)?$`)).click();
  await page.getByText(`(${code})`).waitFor();
  const title = (await page.getByText(`(${code})`).first().innerText()).replace(/\s+/g, ' ').trim();
  const inUse = await page.getByText(/目前使用版本 \d+/).first().innerText();
  const fieldRows = await page.locator('table').filter({ hasText: '欄位名稱' }).locator('tbody tr').filter({ has: page.locator('input') }).count();
  await page.screenshot({ path: path.join(shots, `06-${code}-definition.png`) });
  // The record list, after its request has been answered: the count is the server's.
  const answered = page.waitForResponse(response => /\/api\/(form-records\/|forms\/[^/]+\/records)/.test(response.url()) && response.request().method() === 'GET');
  await page.getByRole('button', { name: '紀錄查詢', exact: true }).click();
  const response = await answered;
  const status = response.status();
  if (status !== 200) throw new Error(`look: the record list of ${code} answered HTTP ${status}`);
  const served = (await response.json()).total;
  if (!Number.isInteger(served)) throw new Error(`look: the record list of ${code} gave no count`);
  // The page shows "共 0 筆" until it has drawn the answer: wait for the count the server gave (fails if it never shows).
  await page.getByText(`共 ${served} 筆`, { exact: true }).waitFor({ timeout: 10000 });
  const total = await page.getByText(/^共 \d+ 筆$/).innerText();
  const headings = await page.locator('table').filter({ hasText: '建立時間' }).locator('thead th').allTextContents();
  await page.screenshot({ path: path.join(shots, `07-${code}-records.png`) });
  forms.push({ code, title, inUse, fieldRows, recordListHttp: status, served, total, firstHeadings: headings.slice(0, 6) });
  await page.getByRole('button', { name: '欄位定義', exact: true }).click();
}
writeFileSync(resultFile, `${JSON.stringify({ tabs, forms, pageErrors }, null, 2)}\n`);
await browser.close();
console.log(`tabs: ${tabs.join(', ')}`);
for (const form of forms) console.log(`${form.title}: ${form.inUse}, ${form.fieldRows} fields on the page, records ${form.total}`);
if (pageErrors.length) { console.error(`page errors: ${pageErrors.length}`); process.exit(1); }
