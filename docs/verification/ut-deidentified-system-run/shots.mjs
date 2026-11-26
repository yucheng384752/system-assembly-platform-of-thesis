// Screenshots of the deployed system after the upload and the analysis run. Signs in as the synthetic account.
// usage: PT_CONFIG=walk PT_ACCOUNTS=<file> node shots.mjs <pages folder of the repository> <base url> <out folder>
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [pagesArg, base, outArg] = process.argv.slice(2);
const pages = path.resolve(pagesArg), out = path.resolve(outArg);
const require = createRequire(path.join(pages, 'package.json'));
const { chromium } = require('@playwright/test');
const { openTab } = await import(pathToFileURL(path.join(pages, 'lib/stack.mjs')).href);
const { selectForm, subTab, showRecords } = await import(pathToFileURL(path.join(pages, 'lib/forms.mjs')).href);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1680, height: 1100 }, locale: 'zh-TW', baseURL: base })).newPage();
const bad = [];
page.on('response', r => { if (r.status() >= 400 && r.url().includes('/api/')) bad.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
page.on('requestfailed', r => { if (r.url().includes('/api/')) bad.push(`failed ${r.method()} ${new URL(r.url()).pathname}`); });
const notes = [];
let n = 0;
const shot = async (id, note, fullPage = false) => {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400);
  n += 1;
  const file = `${String(n).padStart(2, '0')}-${id}.png`;
  await page.screenshot({ path: path.join(out, file), fullPage });
  notes.push({ file, note });
  console.log(file, note);
};
const step = async (id, note, work, fullPage) => {
  try { await work(); await shot(id, note, fullPage); } catch (error) { notes.push({ file: null, note, failed: String(error).split('\n')[0] }); console.log('FAILED', id, String(error).split('\n')[0]); }
};

const account = JSON.parse(readFileSync(process.env.PT_ACCOUNTS, 'utf8')).pt_admin;
await page.goto('/');
await page.getByLabel('帳號').fill('pt_admin');
await page.getByLabel('密碼').fill(account.password);
await page.getByRole('button', { name: '登入' }).click();
await page.getByRole('button', { name: '登出' }).waitFor();
await step('tabs', '登入後的分頁', async () => {});
for (const [code, label] of [['utp1r', 'P1'], ['utp2k', 'P2'], ['utp3r', 'P3']]) {
  await step(`records-${code}`, `通用表格：${label} 表單（${code}）的紀錄查詢`, async () => {
    await openTab(page, 'forms');
    await selectForm(page, code);
    await showRecords(page);
  });
}
for (const [id, lot, note] of [['query-lot-underscore', '9900001_01', '資料查詢：輸入批號 9900001_01（來源系統慣用的底線寫法）'], ['query-lot-hyphen', '9900001-01', '資料查詢：輸入批號 9900001-01（檔案裡的連字號寫法）'], ['query-lot-p3', '9900001_02_10', '資料查詢：輸入 P3 的批號 9900001_02_10']]) {
  await step(id, note, async () => {
    await openTab(page, 'query');
    await page.getByPlaceholder('請輸入批號').fill(lot);
    const answered = page.waitForResponse(r => r.url().includes('/api/v2/query/'));
    await page.getByRole('button', { name: '查詢', exact: true }).click();
    await answered;
  }, true);
}
for (const name of ['資料準備', '分析設定', '執行分析', '回饋與案例庫']) {
  await step(`a4-${name}`, `製造數據分析：「${name}」`, async () => {
    await openTab(page, 'analyticalFour');
    await page.locator('.a4-tabs').getByRole('tab').filter({ hasText: name }).click();
  }, true);
}
writeFileSync(path.join(out, 'shots.json'), JSON.stringify({ notes, refusedOrFailedRequests: bad }, null, 2) + '\n');
console.log('refused or failed requests:', bad.length ? bad : 'none');
await browser.close();
