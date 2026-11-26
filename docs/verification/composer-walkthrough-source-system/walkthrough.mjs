// Operates Composer in a browser the way a person does and saves a screenshot after each action (see README.md).
// usage: node walkthrough.mjs <folder of de-identified UT forms> [url]
//   inputs: node tools/ut-deidentify/deidentify.mjs <source> <folder>   (P1/, P2/, P3/ of de-identified CSV files)
//   needs a running Composer (start.cmd) and the Playwright of services/package/e2e/pages (npm.cmd ci there).
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const require = createRequire(path.join(repo, 'services/package/e2e/pages/package.json'));
const { chromium } = require('@playwright/test');
const inputs = process.argv[2];
const url = process.argv[3] ?? 'http://127.0.0.1:5173/';
if (!inputs) { console.error('usage: node walkthrough.mjs <folder of de-identified UT forms> [url]'); process.exit(2); }
// The first files of each form, in name order. The de-identified names are the same on every run of the tool.
const filesOf = (form, n) => {
  const names = readdirSync(path.join(inputs, form)).filter(name => name.endsWith('.csv')).sort().slice(0, n);
  if (names.length < n) throw new Error(`walkthrough: ${form} needs ${n} files, found ${names.length}`);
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
const log = [];
let count = 0;
// One entry per action: what was done, and what the page said afterwards (read from the page, not written by hand).
async function shot(id, action, { fullPage = false, locator } = {}) {
  await page.waitForTimeout(350);
  count += 1;
  const file = `${String(count).padStart(2, '0')}-${id}.png`;
  await (locator ?? page).screenshot({ path: path.join(shots, file), ...(locator ? {} : { fullPage }) });
  const note = page.getByText(/^尚無法確認本步驟/).first();
  const blocked = await note.isVisible() ? (await note.innerText()).replace(/\s+/g, ' ').trim() : '';
  log.push({ n: count, file, action, blocked });
  console.log(`${file}  ${action}${blocked ? `\n      ${log.at(-1).blocked}` : ''}`);
}
const nav = name => page.getByRole('navigation').first().getByRole('button', { name, exact: true }).click();
const pick = async name => { await page.locator('.step-list').getByRole('button', { name, exact: true }).first().click(); await page.waitForTimeout(250); };
const sample = async file => { await page.locator('#node-sample').setInputFiles(path.join(inputs, file)); await page.locator('#node-form-name').waitFor(); };
// Scrolls the panel that holds the element, then puts the page itself back at the top.
const reveal = async locator => { await locator.evaluate(el => el.scrollIntoView({ block: 'start' })); await page.evaluate(() => window.scrollTo(0, 0)); };
const blockedBy = async () => { const note = page.getByText(/^尚無法確認本步驟/).first(); return await note.isVisible() ? (await note.innerText()).replace(/\s+/g, ' ').trim() : ''; };
const must = (condition, message) => { if (!condition) throw new Error(`walkthrough: ${message}`); };
const finish = async () => { writeFileSync(path.join(here, 'actions.json'), `${JSON.stringify({ url, pageErrors, actions: log }, null, 2)}\n`); await browser.close(); };

// ---- 1. home
await page.goto(url);
await page.getByRole('heading', { name: '首頁' }).waitFor();
await shot('home', '開啟 Composer，首頁顯示本次工作階段的設定概況');

// ---- 2. step 01: the flow of the source system
await nav('流程');
await shot('canvas-empty', '進入「流程」，步驟 01 流程畫布：尚未建立工廠');
await page.locator('#workflow-file').setInputFiles(path.join(repo, 'docs/thesis-case/form-analysis.aov.json'));
await page.getByRole('button', { name: /開啟.*上傳/ }).waitFor();
await shot('flow-imported', '按「匯入流程規格」，選擇來源系統整理出的流程規格檔（docs/thesis-case/form-analysis.aov.json）');

// ---- 3. step 01: the forms the nodes need, from the de-identified UT files
await page.getByRole('button', { name: /開啟.*上傳/ }).click();
await page.locator('.react-flow__node').first().waitFor();
await shot('upload-logic', '開啟生產邏輯「上傳」：畫布顯示來源系統上傳流程的 18 個步驟');
await pick('建立匯入工作並驗證');
await shot('node-selected', '在「選取節點」點「建立匯入工作並驗證」，右側出現節點細項；動作是「匯入工作追蹤」，需要一張標準表單');
await sample(p1A);
await shot('form-p1', '在節點細項的「標準表單」按「選擇標準 CSV 樣本」，選去識別化後的 UT P1 檔；系統由標題列推測欄位，資料列不保留', { fullPage: true });

// Every node whose action needs a form gets one of its own: Composer has no way to give two nodes the same form.
const formOf = async (node, file, name) => { await pick(node); await sample(file); await page.locator('#node-form-name').fill(name); };
await page.locator('#node-form-name').fill('P1 擠出紀錄');
await page.getByLabel('欄位 1 識別欄位').check();
await reveal(page.locator('#node-form-title'));
await shot('form-p1-named', '把表單改名為「P1 擠出紀錄」，並把第 1 欄（LOT NO.）勾為識別欄位');
for (const [node, file, name] of [
  ['內容重複時詢問是否仍要匯入', p1B, 'P1 擠出紀錄（重複檔）'],
  ['等待解析與驗證結束', p2A, 'P2 分條檢驗'],
  ['顯示錯誤列', p1C, 'P1 擠出紀錄（含錯誤列）'],
  ['以修正後的內容重新驗證', p1C, 'P1 擠出紀錄（修正後）'],
  ['匯入通過驗證的資料', p2B, 'P2 分條檢驗（匯入）'],
  ['確認匯入完成或失敗', p3A, 'P3 沖孔檢驗'],
  ['保存 PDF 檔', p2C, 'P2 分條檢驗（PDF 保存）'],
  ['啟動 PDF 轉檔', p2C, 'P2 分條檢驗（PDF 轉檔）'],
  ['等待轉檔結束', p2C, 'P2 分條檢驗（轉檔進度）'],
  ['取回轉出的表格', p2C, 'P2 分條檢驗（轉出）'],
  ['檢視修正轉出的表格後送驗證', p2A, 'P2 分條檢驗（轉出後送驗）'],
  ['取消匯入工作', p3B, 'P3 沖孔檢驗（取消）'],
  ['由轉檔結果直接建立匯入工作', p2B, 'P2 分條檢驗（轉檔直接匯入）'],
]) await formOf(node, file, name);
await reveal(page.locator('#node-form-title'));
await shot('upload-forms-done', '對「上傳」其餘 13 個需要表單的節點重複同樣的操作（各選一份去識別化後的 UT P1、P2 或 P3 檔並命名）');

// The relation between P1 and P2: the column names differ, so it is not offered and is added by hand.
await pick('等待解析與驗證結束');
await page.getByLabel('欄位 3 識別欄位').check();
await reveal(page.locator('#node-relations-title'));
await shot('relation-candidates', '選「等待解析與驗證結束」（P2 分條檢驗），把第 3 欄（半成品批號）勾為識別欄位，看「關聯」區塊列出的候選與未成為候選的原因');
await page.locator('#from-form').selectOption({ label: 'P1 擠出紀錄' });
await page.locator('#from-field').selectOption({ index: 1 });
await page.locator('#to-form').selectOption({ label: 'P2 分條檢驗' });
await page.locator('#to-field').selectOption({ index: 3 });
await page.getByRole('button', { name: '新增關聯', exact: true }).click();
must(await page.getByText(/^已確認關聯：/).isVisible(), 'the relation between P1 and P2 was not added');
await reveal(page.getByText('已確認的關聯', { exact: true }));
await shot('relation-added', '在「手動新增關聯」選上游 P1 擠出紀錄的 LOT NO.、下游 P2 分條檢驗的批號欄，按「新增關聯」');

await page.getByRole('navigation', { name: '流程層級' }).getByRole('button', { name: '工廠', exact: true }).click();
await page.getByRole('button', { name: /開啟.*查詢/ }).click();
await page.locator('.react-flow__node').first().waitFor();
await formOf('修改已匯入的紀錄', p3A, 'P3 沖孔檢驗（修正）');
await reveal(page.locator('#node-form-title'));
await shot('query-form', '回到「工廠」，開啟生產邏輯「查詢」，為「修改已匯入的紀錄」選去識別化後的 UT P3 檔');

// ---- 4. step 01: what the page still asks for, answered one message at a time
// Composer names one unfinished thing at a time. Each is answered the way a person would: open the node it names and
// fill in the setting it names. The values are placeholders; the page asks for them at design time.
const answered = [];
for (let i = 0; i < 40; i += 1) {
  const message = await blockedBy();
  const m = /節點「(.+?)」的「(.+?)」尚未填寫/.exec(message);
  if (!m) break;
  const [, nodeName, setting] = m;
  await page.getByRole('navigation', { name: '流程層級' }).getByRole('button', { name: '工廠', exact: true }).click();
  let found = false;
  const logics = await page.getByRole('button', { name: /^開啟/ }).count();
  for (let k = 0; k < logics; k += 1) {
    await page.getByRole('button', { name: /^開啟/ }).nth(k).click();
    await page.locator('.react-flow__node').first().waitFor();
    if (await page.locator('.step-list').getByRole('button', { name: nodeName, exact: true }).count()) { found = true; break; }
    await page.getByRole('navigation', { name: '流程層級' }).getByRole('button', { name: '工廠', exact: true }).click();
  }
  must(found, `node ${nodeName} was not found in any production logic`);
  await pick(nodeName);
  const input = page.locator('[id^="param-"]').and(page.getByLabel(setting, { exact: false })).first();
  const value = await input.getAttribute('type') === 'number' ? '1' : '執行時取得';
  await input.fill(value);
  answered.push({ node: nodeName, setting, value });
  if (answered.length === 1) { await reveal(input); await shot('required-setting', `畫面下方指出節點「${nodeName}」的「${setting}」尚未填寫：選該節點，在節點細項填入「${value}」`); }
}
must(!/尚未填寫/.test(await blockedBy()), 'a required setting is still empty');
await shot('required-settings-done', `依畫面下方的提示逐一補上其餘必填設定（共 ${answered.length} 項：${answered.map(a => `${a.node}的${a.setting}`).join('、')}）`);

// ---- 5. step 01: the analysis run of analytical-four, added by hand as a seventh production logic
// Loading the example of a Kit replaces the whole flow (the page says so), so it cannot be put on top of the imported
// flow; the nodes are added from the toolbox instead.
await page.getByRole('navigation', { name: '流程層級' }).getByRole('button', { name: '工廠', exact: true }).click();
await page.getByRole('button', { name: '範例庫' }).click();
await page.getByRole('button', { name: /載入到畫布.*製造數據分析/ }).click();
await reveal(page.getByRole('group', { name: '確認載入：製造數據分析' }));
await shot('example-would-replace', '開「範例庫」想載入「製造數據分析」的範例：畫面說明載入會替換目前的流程、表單與關聯');
await page.getByRole('group', { name: '確認載入：製造數據分析' }).getByRole('button', { name: '取消' }).click();
await page.getByRole('button', { name: '範例庫' }).click();
await page.getByRole('button', { name: /建立生產邏輯.*表單資料分析/ }).click();
await page.locator('.react-flow__node').first().waitFor();
await page.getByRole('navigation', { name: '流程層級' }).getByRole('button', { name: '工廠', exact: true }).click();
await page.getByLabel('生產邏輯名稱').last().fill('製造數據分析');
await shot('a4-logic-created', '按取消，改按「建立生產邏輯」，回工廠頁把新的生產邏輯命名為「製造數據分析」');
await page.getByRole('button', { name: /開啟.*製造數據分析/ }).click();
await page.locator('.react-flow__node').first().waitFor();
while (await page.locator('.tool-group h3 button[aria-expanded="false"]').count()) await page.locator('.tool-group h3 button[aria-expanded="false"]').first().click();
const addTool = async (tool, after, rename) => {
  await page.getByRole('button', { name: `加入到畫布：${tool}`, exact: true }).click();
  await page.locator('#node-name').waitFor();
  if (rename) await page.locator('#node-name').fill(rename);
  await page.getByRole('group', { name: '接續在哪些節點之後' }).getByLabel(after, { exact: true }).check();
};
await addTool('載入分析示範資料', '開始');
await reveal(page.getByRole('group', { name: '接續在哪些節點之後' }));
await shot('a4-first-node', '開啟「製造數據分析」，在工具箱按「載入分析示範資料」的加號，並在節點細項「接續在哪些節點之後」勾「開始」');
const run = [
  ['下載分析範本與需求表', '載入分析示範資料'], ['上傳分析資料與設定檔', '下載分析範本與需求表'], ['接受或丟棄上傳的檔案', '上傳分析資料與設定檔'],
  ['調整分析設定', '接受或丟棄上傳的檔案'], ['確認分析就緒', '調整分析設定'], ['檢查分析資料檔與欄位對照', '確認分析就緒'], ['啟動分析', '檢查分析資料檔與欄位對照'],
  ['業務節點', '啟動分析', '各分析階段依序執行'], ['查看分析執行狀態', '各分析階段依序執行'], ['取得分析結果', '查看分析執行狀態'],
  ['提交確認結果', '取得分析結果'], ['核可分析回饋', '提交確認結果'], ['發布案例庫版本', '核可分析回饋'],
];
for (const [tool, after, rename] of run) await addTool(tool, after, rename);
await pick('結束');
await page.getByRole('group', { name: '接續在哪些節點之後' }).getByLabel('發布案例庫版本', { exact: true }).check();
await page.getByRole('button', { name: '關閉細項' }).click();
await page.getByRole('button', { name: '適合畫面' }).click();
await shot('a4-logic-done', `依序加入其餘 ${run.length} 個節點並逐一勾選前一個節點，最後讓「結束」接在「發布案例庫版本」之後；按「適合畫面」看整條流程`);
must(!(await blockedBy()), `step 01 is still blocked: ${await blockedBy()}`);
await page.getByRole('button', { name: '確認並繼續' }).click();

// ---- 6. step 02: node details
await page.getByRole('heading', { name: '節點細項', level: 1 }).or(page.getByRole('heading', { name: '節點細項' }).first()).waitFor();
await shot('details-step', '按「確認並繼續」進入步驟 02 節點細項');
// The source system moves no material, so the material settings stay empty (the page does not block on them).
// The form library reads another layout than the sample of a node: the first column must be the form name.
// The file is rewritten outside Composer (a column in front; rows without any value would be dropped, this file has none),
// as a person would in a spreadsheet.
await page.getByLabel('上傳客戶表單 CSV').setInputFiles(path.join(inputs, p1A));
await page.getByText('無法讀取這個檔案').waitFor();
await shot('form-library-refused', '在「表單庫」按「上傳 CSV」，選同一份 P1 檔：被拒絕，原因是第 1 欄的標題必須是「表單名稱」');
const adapted = path.join(out, 'form-library');
mkdirSync(adapted, { recursive: true });
const lines = readFileSync(path.join(inputs, p1A), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.replaceAll(',', '').trim());
const withName = path.join(adapted, path.basename(p1A));
writeFileSync(withName, `\uFEFF${lines.map((line, index) => `${index ? 'P1 擠出紀錄' : '表單名稱'},${line}`).join('\n')}\n`);
await page.getByLabel('上傳客戶表單 CSV').setInputFiles(withName);
await page.getByRole('button', { name: '儲存表單' }).waitFor();
await reveal(page.getByRole('heading', { name: '表單庫' }));
await shot('form-library-editor', '在 Composer 之外把檔案改成表單庫要的版面（最前面加一欄「表單名稱」）後再上傳：開啟「新增表單」，要求表單與每個欄位的英文識別碼，以及這張表單描述哪一種物料');
// The form library describes material that moves through a plant, for the plan a factory executes. The source system
// moves records, not material, so nothing here fits it: the form is not saved and the material settings stay empty.
await page.locator('section[aria-labelledby="form-library-title"]').getByRole('button', { name: '取消', exact: true }).click();
await shot('form-library-cancelled', '按「取消」：表單庫與物料流是給工廠執行的計畫用的，來源系統處理的是紀錄而不是物料，這一步不設定（畫面下方說明不會擋下本步驟）');
must(!(await blockedBy()), `step 02 is blocked: ${await blockedBy()}`);
await page.getByRole('button', { name: '確認並繼續' }).click();

// ---- 7. step 03: functions
await page.getByRole('heading', { name: '功能選配' }).first().waitFor();
await shot('features-step', '按「確認並繼續」進入步驟 03 功能選配');
// Nothing is ticked by hand: every function below was put there by the flow, each with the nodes that ask for it.
await page.locator('#tab-query-traceability-kit').click();
await reveal(page.locator('#tab-query-traceability-kit'));
await shot('preview-query', '往下看「即時預覽」，點「查詢與追溯」分頁：未連上預覽後端時顯示內建模擬資料');
await page.locator('#tab-analytical-four-kit').click();
await reveal(page.locator('#tab-analytical-four-kit'));
await shot('preview-a4', '點「製造數據分析」分頁，看加上去的分析功能的預覽');
must(!(await blockedBy()), `step 03 is blocked: ${await blockedBy()}`);
await page.getByRole('button', { name: '確認並繼續' }).click();

// ---- 8. step 04: parameters
await page.getByRole('heading', { name: '參數設定' }).first().waitFor();
await shot('parameters-step', '按「確認並繼續」進入步驟 04 參數設定');
await page.getByRole('button', { name: '新增批號格式' }).click();
await page.getByLabel('格式名稱').fill('半成品批號');
await page.getByLabel('格式內容').fill('{日期}_{流水號}');
await page.getByLabel('預設格式').selectOption({ label: '半成品批號' });
await shot('lot-format', '按「新增批號格式」，填名稱「半成品批號」、內容「{日期}_{流水號}」，並選為預設格式');
await page.getByRole('button', { name: '新增產品規格' }).click();
await page.getByLabel('產品代碼').fill('PR04');
await page.getByLabel('產品名稱').fill('PR04 產品');
await page.locator('label', { hasText: /^批號格式/ }).locator('select').selectOption({ label: '半成品批號' });
await page.getByLabel('檢驗表單').selectOption({ label: 'P2 分條檢驗' });
await page.getByLabel('檢驗欄位').selectOption({ label: 'Thicknessss High(μm)' });
await page.getByLabel('下限').fill('250');
await page.getByLabel('上限').fill('400');
await page.getByLabel('單位').fill('μm');
await reveal(page.getByRole('heading', { name: '產品與檢驗規格' }));
await shot('product-spec', '按「新增產品規格」，填去識別化後的產品代碼「PR04」，檢驗表單選「P2 分條檢驗」、檢驗欄位選厚度上限欄，上下限填 250 與 400（示範值）、單位 μm');
must(!(await blockedBy()), `step 04 is blocked: ${await blockedBy()}`);
await page.getByRole('button', { name: '確認並繼續' }).click();

// ---- 9. step 05: output
await page.getByRole('heading', { name: '輸出' }).first().waitFor();
await shot('output-step', '按「確認並繼續」進入步驟 05 輸出');
// Upload, query and analysis first, as the three business tabs of the source system are ordered.
for (let i = 0; i < 6; i += 1) await page.getByRole('button', { name: /上移.*檔案上傳/ }).click();
for (let i = 0; i < 5; i += 1) await page.getByRole('button', { name: /上移.*資料查詢/ }).click();
await reveal(page.getByRole('heading', { name: '分頁順序' }));
await shot('tab-order', '在「分頁順序」把「檔案上傳」上移到第一個、「資料查詢」上移到第二個，讓上傳、查詢、分析排在前三個');
await page.locator('#client-name').fill('client-a');
await reveal(page.locator('#client-name'));
await shot('client-name', '在「設定交付包」填去識別化的客戶代稱「client-a」，下載按鈕變為可按');
const download = page.waitForEvent('download');
await page.getByRole('button', { name: '下載設定交付包' }).click();
const packageFile = await download;
await packageFile.saveAs(path.join(out, packageFile.suggestedFilename()));
await shot('package-downloaded', `按「下載設定交付包」，瀏覽器存下 ${packageFile.suggestedFilename()}`);
must(!(await blockedBy()), `step 05 is blocked: ${await blockedBy()}`);
await page.getByRole('button', { name: '確認本步驟' }).click();
await page.evaluate(() => window.scrollTo(0, 0));
await shot('all-steps-confirmed', '按「確認本步驟」：五個步驟都已確認');

// ---- 10. publishing preparation
await nav('發布準備');
await shot('publish-page', '在左側導覽點「發布準備」');
const results = [];
for (const [logic, id] of [['上傳', 'form-analysis-upload'], ['製造數據分析', 'form-analysis-a4']]) {
  const source = page.locator('section[aria-labelledby="publish-source-title"]');
  const select = source.locator('select').first();
  const option = (await select.locator('option').allInnerTexts()).find(text => text.includes(logic));
  must(option, `production logic ${logic} is not offered for publishing`);
  await select.selectOption({ label: option });
  await source.locator('input').nth(0).fill(`表單資料分析－${logic}`);
  await source.locator('input').nth(1).fill(id);
  await page.getByRole('button', { name: '產生計畫' }).click();
  await page.waitForTimeout(1500);
  const result = (await page.locator('section[aria-labelledby="publish-result-title"]').innerText()).replace(/\s+/g, ' ').trim();
  results.push({ logic, result });
  await shot(`plan-${id}`, `生產邏輯選「${logic}」，填專案名稱與英文識別碼，版本 1，按「產生計畫」`);
}
writeFileSync(path.join(out, 'publish-results.json'), `${JSON.stringify(results, null, 2)}
`);
await nav('首頁');
await shot('home-after', '回到「首頁」：設定概況顯示這次工作階段建立的工廠、節點、表單、關聯與功能數');
await finish();
