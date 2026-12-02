// 消融測試第二階段 C、B、E 組：以瀏覽器登入已安裝的系統，記下分頁（名稱與順序）、逐一開啟每個分頁時被拒或失敗的請求，
// 以及畫面上是否出現指定的字。做法取自 services/package/e2e/pages/specs/01-shell.spec.mjs，差別是分頁清單不是事先寫死的，
// 而是讀畫面上有的，再由呼叫的人與變體的預期比對。
// 用法：node tabs.mjs <網址> <帳號檔> <輸出.json> <截圖資料夾> [要在各分頁找的字,以逗號分隔]
// 密碼只從帳號檔讀入並填進登入表單，不顯示也不寫入結果。Playwright 用主資料夾 services/package/e2e/pages 已安裝的那一份（PT_PAGES 可改）。
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const pages = process.env.PT_PAGES ?? 'C:/Users/gslab/Desktop/composer-refactor/services/package/e2e/pages';
const require = createRequire(path.join(pages, 'package.json'));
const { chromium } = require('@playwright/test');
const [base, accountsFile, resultFile, shots, wordsArg] = process.argv.slice(2);
if (!shots) { console.error('用法：node tabs.mjs <網址> <帳號檔> <輸出.json> <截圖資料夾> [要找的字,...]'); process.exit(2); }
const words = wordsArg ? wordsArg.split(',') : [];
mkdirSync(shots, { recursive: true });
/** 分頁名稱（zh-TW）對應的頁面識別碼，與 services/package/e2e/pages/lib/stack.mjs 的 TAB_LABELS 相同。 */
const IDS = { 檔案上傳: 'upload', 資料查詢: 'query', 資料分析: 'analysis', 通用表格: 'forms', 資料流管理: 'dataflows', 編輯原因管理: 'editReasons', 日誌: 'logs', 製造數據分析: 'analyticalFour' };

const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1680, height: 1100 }, locale: 'zh-TW' })).newPage();
/** @type {{at: string, line: string}[]} */
const bad = [];
/** @type {Record<string, number>} */
const asked = {};
let at = 'sign-in';
page.on('response', response => {
  const url = new URL(response.url());
  if (!url.pathname.startsWith('/api/')) return;
  asked[at] = (asked[at] ?? 0) + 1;
  if (response.status() >= 400) bad.push({ at, line: `${response.status()} ${response.request().method()} ${url.pathname}` });
});
page.on('requestfailed', request => { const url = new URL(request.url()); if (url.pathname.startsWith('/api/')) bad.push({ at, line: `failed ${request.method()} ${url.pathname}` }); });
page.on('pageerror', error => bad.push({ at, line: `script error: ${error.message}` }));

await page.goto(base);
await page.getByLabel('帳號').fill('pt_admin');
await page.getByLabel('密碼').fill(JSON.parse(readFileSync(accountsFile, 'utf8')).pt_admin.password);
await page.getByRole('button', { name: '登入' }).click();
await page.getByRole('button', { name: '登出' }).waitFor();
await page.waitForLoadState('networkidle');
const bar = page.locator('.app-main-tabs');
const labels = (await bar.getByRole('button').allInnerTexts()).map(text => text.trim());
const first = (await bar.locator('.is-active').innerText()).trim();
for (const one of bad) one.at = IDS[first] ?? first;
if (asked['sign-in']) { asked[IDS[first] ?? first] = asked['sign-in']; delete asked['sign-in']; }
/** @type {Record<string, {buttons: string[], headings: string[], found: Record<string, boolean>}>} */
const seen = {};
for (const label of labels) {
  at = IDS[label] ?? label;
  await bar.getByRole('button', { name: label, exact: true }).click();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);
  const text = await page.locator('body').innerText();
  seen[at] = {
    // 畫面上的按鈕與表頭文字（都是介面的字，不是資料）
    buttons: [...new Set((await page.getByRole('button').allInnerTexts()).map(t => t.trim()).filter(Boolean))].slice(0, 60),
    headings: [...new Set((await page.locator('h1, h2, h3, th').allInnerTexts()).map(t => t.trim()).filter(Boolean))].slice(0, 60),
    found: Object.fromEntries(words.map(word => [word, text.includes(word)])),
  };
  await page.screenshot({ path: path.join(shots, `tab-${at}.png`) });
}
const result = { tabs: labels.map(label => IDS[label] ?? label), labels, firstOpen: IDS[first] ?? first, requests: asked, bad, pages: seen };
writeFileSync(resultFile, `${JSON.stringify(result, null, 2)}\n`);
await browser.close();
console.log(`分頁：${result.tabs.join('、')}；一開始開著的是 ${result.firstOpen}；被拒或失敗的請求 ${bad.length} 個`);
for (const one of bad) console.log(`  ${one.at}: ${one.line}`);
