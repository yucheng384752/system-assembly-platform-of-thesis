// Makes a configuration delivery package on the Composer's screens, the way a person does, for the end-to-end run of
// README.md: the package this script downloads is installed on the test machine as it is.
// usage: node walk.mjs <folder of de-identified UT forms> [url]
//   inputs: node tools/ut-deidentify/deidentify.mjs <source> <folder>   (P1/, P2/, P3/ of de-identified CSV files)
//   needs a running Composer (start.cmd) and the Playwright of services/package/e2e/pages (npm.cmd ci there).
// The steps are those of ../composer-walkthrough-source-system/walkthrough.mjs up to the download, without the
// analysis logic added by hand there, and with one addition: on the three forms the files go into, what the sample
// reminders ask for is done on the screen (whole numbers become decimals; the winder number becomes a second key of P2).
// Only clicks, file choices and typed values: no state of the page is set from here.
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const require = createRequire(path.join(repo, 'services/package/e2e/pages/package.json'));
const { chromium } = require('@playwright/test');
const inputs = process.argv[2];
const url = process.argv[3] ?? 'http://127.0.0.1:5173/';
if (!inputs) { console.error('usage: node walk.mjs <folder of de-identified UT forms> [url]'); process.exit(2); }
// The first files of each form, in name order. The de-identified names are the same on every run of the tool.
const filesOf = (form, n) => {
  const names = readdirSync(path.join(inputs, form)).filter(name => name.endsWith('.csv')).sort().slice(0, n);
  if (names.length < n) throw new Error(`walk: ${form} needs ${n} files, found ${names.length}`);
  return names.map(name => `${form}/${name}`);
};
const [p1A, p1B, p1C] = filesOf('P1', 3);
const [p2A, p2B, p2C] = filesOf('P2', 3);
const [p3A, p3B] = filesOf('P3', 2);
const shots = path.join(here, 'shots');
const out = path.join(here, 'output');
for (const folder of [shots, out]) { rmSync(folder, { recursive: true, force: true }); mkdirSync(folder, { recursive: true }); }

const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1680, height: 1100 }, acceptDownloads: true, locale: 'zh-TW' });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(String(e)));
const record = { url, forms: [], required: [], steps: [] };
const nav = name => page.getByRole('navigation').first().getByRole('button', { name, exact: true }).click();
const pick = async name => { await page.locator('.step-list').getByRole('button', { name, exact: true }).first().click(); await page.waitForTimeout(250); };
const sample = async file => { await page.locator('#node-sample').setInputFiles(path.join(inputs, file)); await page.locator('#node-form-name').waitFor(); };
const reveal = async locator => { await locator.evaluate(el => el.scrollIntoView({ block: 'start' })); await page.evaluate(() => window.scrollTo(0, 0)); };
const blockedBy = async () => { const note = page.getByText(/^尚無法確認本步驟/).first(); return await note.isVisible() ? (await note.innerText()).replace(/\s+/g, ' ').trim() : ''; };
const must = (condition, message) => { if (!condition) throw new Error(`walk: ${message}`); };
const shot = (name, options = {}) => page.screenshot({ path: path.join(shots, `${name}.png`), ...options });
const toFactory = () => page.getByRole('navigation', { name: '流程層級' }).getByRole('button', { name: '工廠', exact: true }).click();
const confirm = async (step, heading) => {
  must(!(await blockedBy()), `step ${step} is blocked: ${await blockedBy()}`);
  record.steps.push(step);
  await page.getByRole('button', { name: '確認並繼續' }).click();
  await page.getByRole('heading', { name: heading }).first().waitFor();
};
// The number (from 1) of the field with this name in the form that is open.
const fieldNumber = async name => {
  const names = await page.locator('input[aria-label^="欄位 "][aria-label$=" 名稱"]').evaluateAll(list => list.map(input => input.value));
  must(names.includes(name), `the open form has no field named ${name}`);
  return names.indexOf(name) + 1;
};
// What the sample reminders ask for, done on the open form: every whole number becomes a decimal, the named fields
// become keys. The reminders are read from the page before anything is changed.
const follow = async (name, keys) => {
  const reminders = await page.locator('section[aria-labelledby="sample-notes-title"] li').allInnerTexts();
  const types = page.locator('select[aria-label^="欄位 "][aria-label$=" 型別"]');
  let changed = 0;
  for (let i = 0; i < await types.count(); i += 1) if (await types.nth(i).inputValue() === 'integer') { await types.nth(i).selectOption('decimal'); changed += 1; }
  for (const key of keys) await page.getByLabel(`欄位 ${await fieldNumber(key)} 識別欄位`, { exact: true }).check();
  record.forms.push({ name, reminders, wholeNumbersMadeDecimal: changed, keys });
};

// ---- step 01: the flow of the source system, and a form for every node that needs one
await page.goto(url);
await page.getByRole('heading', { name: '首頁' }).waitFor();
await nav('流程');
await page.locator('#workflow-file').setInputFiles(path.join(repo, 'docs/thesis-case/form-analysis.aov.json'));
await page.getByRole('button', { name: /開啟.*上傳/ }).click();
await page.locator('.react-flow__node').first().waitFor();
// Every node whose action needs a form gets one of its own. keys: the fields a person ticks as keys (P1: the lot
// number; P2: the lot number, and the winder number the reminder asks for; P3: none).
const formOf = async (node, file, name, keys) => {
  await pick(node); await sample(file); await page.locator('#node-form-name').fill(name);
  if (keys) await follow(name, keys);
};
await formOf('建立匯入工作並驗證', p1A, 'P1 擠出紀錄', ['LOT NO.']);
await reveal(page.locator('#node-form-title'));
await shot('01-form-p1');
for (const [node, file, name, keys] of [
  ['內容重複時詢問是否仍要匯入', p1B, 'P1 擠出紀錄（重複檔）'],
  ['等待解析與驗證結束', p2A, 'P2 分條檢驗', ['Semi-finished productsLOT NO', 'Winder number']],
  ['顯示錯誤列', p1C, 'P1 擠出紀錄（含錯誤列）'],
  ['以修正後的內容重新驗證', p1C, 'P1 擠出紀錄（修正後）'],
  ['匯入通過驗證的資料', p2B, 'P2 分條檢驗（匯入）'],
  ['確認匯入完成或失敗', p3A, 'P3 沖孔檢驗', []],
  ['保存 PDF 檔', p2C, 'P2 分條檢驗（PDF 保存）'],
  ['啟動 PDF 轉檔', p2C, 'P2 分條檢驗（PDF 轉檔）'],
  ['等待轉檔結束', p2C, 'P2 分條檢驗（轉檔進度）'],
  ['取回轉出的表格', p2C, 'P2 分條檢驗（轉出）'],
  ['檢視修正轉出的表格後送驗證', p2A, 'P2 分條檢驗（轉出後送驗）'],
  ['取消匯入工作', p3B, 'P3 沖孔檢驗（取消）'],
  ['由轉檔結果直接建立匯入工作', p2B, 'P2 分條檢驗（轉檔直接匯入）'],
]) await formOf(node, file, name, keys);
await pick('等待解析與驗證結束');
await reveal(page.locator('#node-form-title'));
await shot('02-form-p2');
await toFactory();
await page.getByRole('button', { name: /開啟.*查詢/ }).click();
await page.locator('.react-flow__node').first().waitFor();
await formOf('修改已匯入的紀錄', p3A, 'P3 沖孔檢驗（修正）');

// What the page still asks for, answered one message at a time with placeholder values (as the walkthrough does).
for (let i = 0; i < 40; i += 1) {
  const m = /節點「(.+?)」的「(.+?)」尚未填寫/.exec(await blockedBy());
  if (!m) break;
  const [, nodeName, setting] = m;
  await toFactory();
  let found = false;
  const logics = await page.getByRole('button', { name: /^開啟/ }).count();
  for (let k = 0; k < logics; k += 1) {
    await page.getByRole('button', { name: /^開啟/ }).nth(k).click();
    await page.locator('.react-flow__node').first().waitFor();
    if (await page.locator('.step-list').getByRole('button', { name: nodeName, exact: true }).count()) { found = true; break; }
    await toFactory();
  }
  must(found, `node ${nodeName} was not found in any production logic`);
  await pick(nodeName);
  const input = page.locator('[id^="param-"]').and(page.getByLabel(setting, { exact: false })).first();
  const value = await input.getAttribute('type') === 'number' ? '1' : '執行時取得';
  await input.fill(value);
  record.required.push({ node: nodeName, setting, value });
}
await confirm('01 流程畫布', '節點細項');
await confirm('02 節點細項', '功能選配');
await shot('03-functions', { fullPage: true });
await confirm('03 功能選配', '參數設定');
await confirm('04 參數設定', '輸出');

// ---- step 05: the package
await page.locator('#client-name').fill('client-a');
const download = page.waitForEvent('download');
await page.getByRole('button', { name: '下載設定交付包' }).click();
const packageFile = await download;
await packageFile.saveAs(path.join(out, packageFile.suggestedFilename()));
await reveal(page.locator('#client-name'));
await shot('04-package-downloaded');
record.package = packageFile.suggestedFilename();
record.pageErrors = pageErrors;
writeFileSync(path.join(here, 'walk.json'), `${JSON.stringify(record, null, 2)}\n`);
await browser.close();
console.log(`${record.package}: ${record.forms.length} forms followed their reminders, ${record.required.length} required settings filled, page errors ${pageErrors.length}`);
must(pageErrors.length === 0, 'the page reported errors');
