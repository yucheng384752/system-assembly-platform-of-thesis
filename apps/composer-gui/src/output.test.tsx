// @vitest-environment jsdom
import { addTool, openAdvancedFiles, openFlow, startLogic, wireChain } from './testNav';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App, initialRecipe } from './App';
import { exportRecipe, importRecipe } from '../../../libs/ui-runtime/recipe';
import { validateSchema } from '../../../libs/ui-runtime/schema';
import { catalog } from './previewCatalog';
import { downloadJson } from './fileTransfer';
import { sha256Hex } from './workflow';
import { OutputPage } from './OutputPage';
import { emptyGraph, graphIssues, type AovGraphDocument } from './workflowGraph';
import type { Recipe } from '../../../libs/ui-runtime/types';
import { readZip } from './testZip';
import { parseSite } from '../../../libs/ui-runtime/site';
import * as manual from './manual';
import siteA from '../../../config/site/examples/demo-site-a.site.json';
import siteB from '../../../config/site/examples/demo-site-b.site.json';

// Each test renders the whole App; alone they take 1 to 1.5 s, but the first one runs 5 s+ when the full suite loads every worker.
vi.setConfig({ testTimeout: 30_000 });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
function captureDownloads(binary: Uint8Array[] = []) {
  const contents: string[] = [];
  const NativeBlob = Blob;
  vi.stubGlobal('Blob', class extends NativeBlob { constructor(parts: BlobPart[], options?: BlobPropertyBag) {
    super(parts, options);
    if (parts[0] instanceof Uint8Array) binary.push(parts[0]); else contents.push(parts.join(''));
  } });
  Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock'), configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return contents;
}
function csv(name: string, text: string) {
  const file = new File([text], name); Object.defineProperty(file, 'text', { value: async () => text }); return file;
}
// Two steps with one uploaded form each; the shared 批號 is a key on the upstream form.
async function buildWorkflow() {
  render(<App />); openFlow(); startLogic();
  for (const [i, name, owner] of [[1, '收料', '倉管'], [2, '檢驗', '品管']] as const) {
    addTool('業務節點');
    fireEvent.change(screen.getByLabelText('名稱'), { target: { value: name } });
    fireEvent.change(screen.getByLabelText('負責職務'), { target: { value: owner } });
  }
  for (const [step, file] of [['收料', csv('收料單.csv', '批號,數量\nPRIVATE_UPLOAD_SENTINEL,3')], ['檢驗', csv('檢驗單.csv', '批號,結果\nPRIVATE_UPLOAD_SENTINEL,ok')]] as const) {
    fireEvent.click(screen.getByRole('button', { name: step }));
    fireEvent.change(screen.getByLabelText('選擇標準 CSV 樣本'), { target: { files: [file] } });
    await waitFor(() => expect((screen.getByLabelText('表單名稱') as HTMLInputElement).value).toBe(file.name.replace('.csv', '')));
  }
  wireChain(['收料', '檢驗']);
  fireEvent.click(screen.getByRole('button', { name: '收料' }));
  fireEvent.click(screen.getByLabelText('欄位 1 識別欄位'));
}

test('relations: candidates need confirmation, type mismatches are refused, and the trace names step and owner (D19, A21, A23)', async () => {
  await buildWorkflow();
  expect(screen.getByText('尚未確認任何關聯。')).toBeTruthy();
  // Manual relation with mismatched types (數量 integer vs 結果 text) is refused and both fields are named.
  fireEvent.change(screen.getByLabelText('上游表單'), { target: { value: 'form-1' } });
  fireEvent.change(screen.getByLabelText('上游欄位'), { target: { value: 'field-2' } });
  fireEvent.change(screen.getByLabelText('下游表單'), { target: { value: 'form-2' } });
  fireEvent.change(screen.getByLabelText('下游欄位'), { target: { value: 'field-2' } });
  fireEvent.click(screen.getByRole('button', { name: '新增關聯' }));
  expect(screen.getByRole('alert').textContent).toBe('無法建立關聯：「收料單」的「數量」（整數）與「檢驗單」的「結果」（文字）型別不同，無法作為關聯鍵。');
  expect(screen.getByText('尚未確認任何關聯。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '確認關聯 「收料單」的「批號」 → 「檢驗單」的「批號」' }));
  expect(screen.getByText(/系統推測，已確認/)).toBeTruthy();
  expect(screen.getByText('目前沒有候選關聯。', { exact: false })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '檢驗' }));
  expect(screen.getByText('收料單（收料・倉管），以「批號」相連')).toBeTruthy();
  // The relation drives a fixed-rule suggestion that the user applies; tracing brings table management (D26).
  // Why (D239): the suggestion comes and goes with the flow; laid over the canvas it does so without moving anything.
  expect(screen.getByRole('button', { name: '加入「查詢追溯」節點' }).closest('.workflow-canvas .canvas-corner')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '加入「查詢追溯」節點' }));
  expect(screen.queryByRole('button', { name: '加入「查詢追溯」節點' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /03 功能選配/ }));
  expect((screen.getByRole('checkbox', { name: '查詢與追溯（流程需要）' }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole('checkbox', { name: '通用表單（流程需要）' }) as HTMLInputElement).disabled).toBe(true);
});
test('A22, A15: downloads validate, carry no rows, the Recipe checksum matches the Workflow bytes, and the package packs the same files', async () => {
  const zips: Uint8Array[] = []; const contents = captureDownloads(zips); const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const storage = vi.spyOn(Storage.prototype, 'setItem'); const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
  await buildWorkflow();
  fireEvent.click(screen.getByRole('button', { name: /^確認關聯/ }));
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  // D52: draft manuals are included, and their status must be readable before the download.
  expect(document.getElementById('manual-status')?.textContent).toContain('手冊齊全');
  expect(document.getElementById('manual-status')?.textContent).toContain('含草稿內容');
  expect((screen.getByRole('button', { name: '下載設定交付包' }) as HTMLButtonElement).disabled).toBe(true);
  // Output cannot be confirmed until the required client name is filled (G05).
  expect((screen.getByRole('button', { name: '確認本步驟' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('客戶代稱'), { target: { value: '示範客戶' } });
  expect((screen.getByRole('button', { name: '確認本步驟' }) as HTMLButtonElement).disabled).toBe(false);
  // D225: a tab moved on this step is in the file that is downloaded and in the package.
  fireEvent.click(screen.getByRole('button', { name: '下移：編輯原因管理' }));
  openAdvancedFiles();
  fireEvent.click(screen.getByRole('button', { name: '下載流程規格' }));
  await waitFor(() => expect((screen.getByRole('button', { name: '下載系統設定檔' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '下載系統設定檔' }));
  expect(contents).toHaveLength(2);
  const workflow = JSON.parse(contents[0]); const recipe = JSON.parse(contents[1]);
  expect(recipe.frontendNavigation.slice(0, 2).map((item: { tab: string }) => item.tab)).toEqual(['forms', 'editReasons']);
  validateSchema('aov', workflow); validateSchema('recipe', recipe);
  expect(workflow.relations).toHaveLength(1);
  expect(workflow.forms.map((f: { name: string }) => f.name)).toEqual(['收料單', '檢驗單']);
  expect(recipe.clientName).toBe('示範客戶');
  expect(recipe.workflowRef).toEqual({ path: 'workflow.aov.json', sha256: await sha256Hex(contents[0]) });
  expect(contents.join()).not.toMatch(/PRIVATE_UPLOAD_SENTINEL|password|token|tableData/);
  expect(contents[1]).not.toContain('steps');
  fireEvent.click(screen.getByRole('button', { name: '下載設定交付包' }));
  await waitFor(() => expect(zips).toHaveLength(1));
  expect(screen.getByText(/^已下載 my-system-delivery-[0-9a-f]{12}\.zip/)).toBeTruthy();
  const packed = Object.fromEntries(readZip(zips[0]).map(e => [e.path, new TextDecoder().decode(e.data)]));
  expect(packed['aov/workflow.aov.json']).toBe(contents[0]);
  expect(packed['config/system.recipe.json']).toBe(contents[1]);
  for (const role of manual.manualRoles) expect(packed[`docs/manual-${role}.md`]).toContain('本手冊含草稿內容，尚未經審閱');
  expect(packed['docs/manual-user.md']).toContain('操作順序：上傳頁 → 匯入工作頁 → 錯誤檢視頁');
  expect(Object.values(packed).join()).not.toMatch(/PRIVATE_UPLOAD_SENTINEL/);
  expect(fetch.mock.calls.filter(([url, init]) => url !== "/preview-api/healthz" && !(url === "/case-store-api/lifecycle" && init?.method === undefined && init?.body === undefined))).toEqual([]); expect(xhr).not.toHaveBeenCalled(); expect(storage).not.toHaveBeenCalled();
});

// D34: missing manual text must name the feature and role without disabling an otherwise valid download.
test('missing manual status names the feature and role while configuration delivery stays available', async () => {
  const fragments = manual.loadFragments();
  const kit = catalog.kits.find(k => k.id === initialRecipe.enabledKits[0])!;
  delete fragments[manual.fragmentPath(kit, 'user')];
  vi.spyOn(manual, 'loadFragments').mockReturnValue(fragments);
  const zips: Uint8Array[] = []; captureDownloads(zips);
  await buildWorkflow();
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  const status = document.getElementById('manual-status')!;
  expect(status.getAttribute('role')).toBe('status');
  expect(status.textContent).toContain(`${kit.displayName}（一般使用者）`);
  expect(status.textContent).toContain('仍可下載設定');
  expect(status.textContent).not.toContain(kit.id);
  fireEvent.change(screen.getByLabelText('客戶代稱'), { target: { value: '示範客戶' } });
  const button = screen.getByRole('button', { name: '下載設定交付包' }) as HTMLButtonElement;
  expect(button.getAttribute('aria-describedby')).toContain('manual-status');
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await waitFor(() => expect(zips).toHaveLength(1));
  expect(readZip(zips[0]).some(file => file.path.startsWith('docs/'))).toBe(false);
});
test('an incomplete Workflow blocks every download and says why', () => {
  render(<App />); openFlow();
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  fireEvent.change(screen.getByLabelText('客戶代稱'), { target: { value: '示範客戶' } });
  expect(screen.getByRole('alert').textContent).toContain('請先建立工廠與生產邏輯');
  openAdvancedFiles();
  expect((screen.getByRole('button', { name: '下載流程規格' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '下載系統設定檔' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '下載設定交付包' }) as HTMLButtonElement).disabled).toBe(true);
  expect(document.getElementById('step-status')!.textContent).toContain('流程規格尚未完成');
});
test('Recipe file import is atomic and restores flow selection and editor settings', async () => {
  render(<App />); openFlow();
  fireEvent.click(screen.getByRole('button', { name: /03 功能選配/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: '查詢追溯' }));
  fireEvent.click(screen.getByRole('tab', { name: '查詢與追溯' }));
  fireEvent.change(screen.getByLabelText('批號的名稱'), { target: { value: '保留中的欄位' } });
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  const input = screen.getByLabelText('選擇 JSON 檔案');
  const invalid = new File(['{}'], 'invalid.json'); Object.defineProperty(invalid, 'text', { value: async () => '{}' });
  fireEvent.change(input, { target: { files: [invalid] } });
  await waitFor(() => expect(document.getElementById('recipe-error')!.textContent).toContain('原設定已保留'));
  fireEvent.click(screen.getByRole('button', { name: /03 功能選配/ }));
  fireEvent.click(screen.getByRole('tab', { name: '查詢與追溯' }));
  expect(screen.getByRole('columnheader', { name: '保留中的欄位' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  const good = new File([''], 'valid.json');
  Object.defineProperty(good, 'text', { value: async () => exportRecipe({ ...initialRecipe, clientName: '匯入客戶' }, catalog) });
  fireEvent.change(screen.getByLabelText('選擇 JSON 檔案'), { target: { files: [good] } });
  await waitFor(() => expect((screen.getByLabelText('客戶代稱') as HTMLInputElement).value).toBe('匯入客戶'));
  fireEvent.click(screen.getByRole('button', { name: /03 功能選配/ }));
  expect(screen.queryByRole('tab', { name: '查詢與追溯' })).toBeNull();
  expect((screen.getByRole('checkbox', { name: '查詢追溯' }) as HTMLInputElement).checked).toBe(false);
});
test('real Recipe rejects omitted dependencies and projects out secrets; download releases object URLs', () => {
  const missing = { ...initialRecipe, enabledKits: initialRecipe.enabledKits.filter(id => id !== 'entry-permission-kit') };
  expect(() => importRecipe(JSON.stringify(missing), catalog)).toThrow('相依');
  const extra = { ...initialRecipe, clientName: '示範', password: 'SECRET_SENTINEL', rows: [{ data: 'PRIVATE_UPLOAD_SENTINEL' }], database: { ...initialRecipe.database, token: 'TOKEN_SENTINEL' } };
  expect(exportRecipe(extra, catalog)).not.toMatch(/SECRET_SENTINEL|PRIVATE_UPLOAD_SENTINEL|TOKEN_SENTINEL/);
  captureDownloads(); vi.useFakeTimers(); downloadJson('{}', 'example.json');
  expect(document.querySelector('a[download]')).toBeNull();
  vi.advanceTimersByTime(1000); expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
});

// A09/D60 integration: real import -> locked preview -> exact package bytes, replace Site, then remove it.
test('場域 A／B 匯入、預覽及交付包使用同一份設定，移除後還原使用者值', async () => {
  const zips: Uint8Array[] = []; const contents = captureDownloads(zips);
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const storage = vi.spyOn(Storage.prototype, 'setItem');
  const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
  await buildWorkflow();
  const page = (number: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${number} `) }));
  page('03'); fireEvent.click(screen.getByRole('tab', { name: '檔案上傳與驗證' }));
  fireEvent.change(screen.getByLabelText('資料列的欄寬'), { target: { value: '210' } });
  page('05'); fireEvent.change(screen.getByLabelText('客戶代稱'), { target: { value: '模擬客戶' } });
  for (const [index, site] of [siteA, siteB].entries()) {
    const text = ` ${JSON.stringify(site, null, 3)}\r\n`;
    fireEvent.change(screen.getByLabelText('匯入場域設定'), { target: { files: [csv('mock.site.json', `\uFEFF${text}`)] } });
    await screen.findByText(`目前場域：${site.displayName}，版本 1.0.0`);
    page('03'); fireEvent.click(screen.getByRole('tab', { name: '檔案上傳與驗證' }));
    const key = 'upload-validation-kit::csv-excel-error-summary';
    const width = screen.getByLabelText('資料列的欄寬') as HTMLInputElement;
    expect(width.disabled).toBe(true);
    expect(width.value).toBe(String(site.optionOverrides[key]['row-width']));
    expect(document.getElementById(`${width.id}-site`)?.textContent).toContain(`最大 ${site.optionLimits[key]['row-width'].maximum}`);
    expect(screen.getByRole('columnheader', { name: site.optionOverrides[key]['row-label'] }).style.width).toBe(`${width.value}px`);
    page('05');
    await waitFor(() => expect((screen.getByRole('button', { name: '下載設定交付包' }) as HTMLButtonElement).disabled).toBe(false));
  openAdvancedFiles();
    fireEvent.click(screen.getByRole('button', { name: '下載系統設定檔' }));
    fireEvent.click(screen.getByRole('button', { name: '下載設定交付包' }));
    await waitFor(() => expect(zips).toHaveLength(index + 1));
    const files = Object.fromEntries(readZip(zips[index]).map(e => [e.path, new TextDecoder().decode(e.data)]));
    expect(files['config/site/site.profile.json']).toBe(text);
    const recipe = JSON.parse(files['config/system.recipe.json']);
    expect(files['config/system.recipe.json']).toBe(contents[index]);
    expect(recipe.siteRef).toEqual({ path: 'site.profile.json', sha256: await sha256Hex(text) });
    // Recipe preserves the user's lower layer; Site stays in its own declared artifact.
    expect(recipe.selectedSubfeatureOptions[key]['row-width']).toBe(210);
  }
  expect(zips[0]).not.toEqual(zips[1]);
  fireEvent.click(screen.getByRole('button', { name: '移除場域' }));
  page('03'); fireEvent.click(screen.getByRole('tab', { name: '檔案上傳與驗證' }));
  expect((screen.getByLabelText('資料列的欄寬') as HTMLInputElement).value).toBe('210');
  expect((screen.getByLabelText('資料列的欄寬') as HTMLInputElement).disabled).toBe(false);
  page('05');
  await waitFor(() => expect((screen.getByRole('button', { name: '下載設定交付包' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '下載設定交付包' }));
  await waitFor(() => expect(zips).toHaveLength(3));
  const removed = Object.fromEntries(readZip(zips[2]).map(e => [e.path, new TextDecoder().decode(e.data)]));
  expect(removed['config/site/site.profile.json']).toBeUndefined();
  expect(JSON.parse(removed['config/system.recipe.json']).siteRef).toBeUndefined();
  expect(fetch.mock.calls.filter(([url, init]) => url !== "/preview-api/healthz" && !(url === "/case-store-api/lifecycle" && init?.method === undefined && init?.body === undefined))).toEqual([]); expect(xhr).not.toHaveBeenCalled(); expect(storage).not.toHaveBeenCalled();
});

// D86: the package is the one download to hand over; the loose files and the settings loader are tucked under an advanced disclosure.
test('the output step leads with the delivery package and keeps the loose files under an advanced disclosure', () => {
  render(<App />); openFlow();
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  const packageButton = screen.getByRole('button', { name: '下載設定交付包' });
  expect(packageButton.className).toContain('primary');
  // Closed: the loose downloads are not offered (and not reachable by assistive technology).
  const toggle = screen.getByRole('button', { name: '進階：個別檔案與載入設定' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: '下載流程規格' })).toBeNull();
  expect(screen.queryByRole('button', { name: '下載系統設定檔' })).toBeNull();
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  const workflowButton = screen.getByRole('button', { name: '下載流程規格' });
  const recipeButton = screen.getByRole('button', { name: '下載系統設定檔' });
  // The loose files are secondary and say what they are for; the package is the only primary download.
  expect(workflowButton.className).not.toContain('primary');
  expect(recipeButton.className).not.toContain('primary');
  expect([...document.querySelectorAll('.columns button.primary')].map(b => b.textContent)).toEqual(['下載設定交付包']);
  expect(screen.getByText(/交付請使用上面的設定交付包/)).toBeTruthy();
  // The package comes first in reading order, before the advanced block.
  expect(packageButton.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('the contents column says what the package holds and that it is not an installer', () => {
  render(<App />); openFlow();
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  const contents = screen.getByRole('region', { name: '檔案內容' });
  expect(within(contents).getByText('設定交付包包含')).toBeTruthy();
  expect(within(contents).getByText(/檔案清單：各檔案的校驗碼/)).toBeTruthy();
  expect(within(contents).getByText(/程式碼、資料庫變更與安裝腳本：設定交付包不是安裝包/)).toBeTruthy();
  expect(screen.getByRole('region', { name: '設定交付包' }).textContent).toContain('不能直接安裝或部署');
});

// D256. Why: the confirmed relations reach the delivered system only when the feature that keeps links between forms is
// selected. The person making the package must be told which of the two will happen, here, not learn at the site that
// the relations they confirmed are not there.
const related: AovGraphDocument = { ...emptyGraph,
  forms: [{ id: 'form-1', name: '押出', fields: [{ id: 'field-1', name: '批號', type: 'text', required: true, isKey: true }] },
    { id: 'form-2', name: '分條', fields: [{ id: 'field-1', name: '母批', type: 'text', required: true, isKey: true }] }],
  relations: [{ id: 'rel-1', kind: 'shared-key', from: { formId: 'form-1', fieldId: 'field-1' }, to: { formId: 'form-2', fieldId: 'field-1' }, origin: 'user', confirmed: true }] };
const outputWith = (workflow: AovGraphDocument, enabledKits: string[]) => render(<OutputPage recipe={{ ...initialRecipe, clientName: '示範客戶', enabledKits }}
  workflow={workflow} selectedFlows={[]} onChange={() => {}} onImport={() => {}} />);

test('the output step says the confirmed relations travel with the system package when the linking feature is selected (D256)', () => {
  outputWith(related, [...new Set([...initialRecipe.enabledKits, 'station-data-link-kit'])]);
  const note = document.getElementById('relation-delivery')!;
  expect(note.textContent).toBe('1 條已確認的表單關聯會隨系統包帶入，安裝後即生效。');
  expect(note.className).not.toContain('note-warning');
  // Read out with the button it is about: a person using a screen reader hears it before downloading.
  expect(screen.getByRole('button', { name: /下載設定交付包/ }).getAttribute('aria-describedby')!.split(' ')).toContain('relation-delivery');
});

test('the output step warns that the confirmed relations stay behind when the linking feature is not selected, and names it (D256)', () => {
  outputWith(related, initialRecipe.enabledKits.filter(id => id !== 'station-data-link-kit'));
  const note = document.getElementById('relation-delivery')!;
  expect(note.textContent).toContain('1 條已確認的表單關聯');
  expect(note.textContent).toContain('不會帶進系統');
  // By the name people chose the feature under, never by its identifier.
  expect(note.textContent).toContain('「站點資料串聯」');
  expect(note.textContent).not.toContain('station-data-link-kit');
  expect(note.className).toContain('note-warning');
  // It informs; the package can still be made (decided 2026-12-08: such flows were delivered before).
  // The warning belongs to the button: without it in the description a screen reader user downloads unwarned.
  expect(screen.getByRole('button', { name: /下載設定交付包/ }).getAttribute('aria-describedby')!.split(' ')).toContain('relation-delivery');
});

// D239。為什麼：「下載設定交付包」是這一步的主要操作，錯誤訊息每多一行按鈕就往下移，使用者要追著按鈕找。
// 本測試只保證「參數設定錯誤、場域衝突、流程規格錯誤、待修正流程清單」不在按鈕之前：這幾項多寡不同時，按鈕前的內容完全相同。
// 客戶代稱的 client-error 與場域匯入後的結果區由下一個測試涵蓋（user 2026-12-11 決定也移到按鈕下方）。
// 訊息移到下方後，螢幕閱讀器使用者仍要在按鈕上聽到停用原因，因此每個原因都要在 aria-describedby 裡。
test('the package button keeps its place however many errors there are, and still names every reason it is disabled (D239)', () => {
  const product = (name: string) => ({ id: '', name, formatId: '', formId: '', fieldId: '', lower: null, upper: null, unit: '' });
  const noisy = { version: 1 as const, formats: [], defaultFormatId: 'missing', products: [product('甲'), product('乙'), product('丙')] };
  const before = (button: HTMLElement) => {
    const siblings: string[] = [];
    for (let node = button.previousElementSibling; node; node = node.previousElementSibling) siblings.unshift(node.outerHTML);
    return siblings;
  };
  const renderOutput = (productionSettings: Recipe['productionSettings'], siteConflict: string) => render(<OutputPage recipe={{ ...initialRecipe, clientName: '示範客戶', productionSettings }}
    workflow={emptyGraph} selectedFlows={[]} onChange={() => {}} onImport={() => {}} siteConflict={siteConflict} />);

  renderOutput(undefined, '');
  // 錯誤是否出現以 alert 的文字判斷、不依賴 id，舊版排版（訊息在按鈕之前）會在下面的版面比較失敗，而不是在找 id 時失敗。
  const settingsAlert = () => screen.queryAllByRole('alert').map(a => a.textContent ?? '').find(text => text.includes('請至「參數設定」修正'));
  const quiet = screen.getByRole('button', { name: /下載設定交付包/ });
  expect(settingsAlert()).toBeUndefined();
  const quietBefore = before(quiet);
  cleanup();

  renderOutput(noisy, '最大值超出場域上限。');
  const loud = screen.getByRole('button', { name: /下載設定交付包/ });
  // 先確認這次確實有多則錯誤，否則下面的比較什麼也證明不了。
  expect(settingsAlert()!.split('。').length).toBeGreaterThan(4);
  expect(screen.getAllByRole('alert').some(a => a.textContent?.includes('最大值超出場域上限'))).toBe(true);
  expect(before(loud)).toEqual(quietBefore);
  // 每一個會變長的訊息都在按鈕之後。
  const after = (element: Element | null) => Boolean(element && loud.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
  for (const id of ['package-error', 'settings-errors', 'site-conflict', 'workflow-error']) expect(after(document.getElementById(id))).toBe(true);
  // 空流程本身就有待修正項目，清單一定會出現。
  expect(graphIssues(emptyGraph).length).toBeGreaterThan(0);
  const issuesRegion = screen.getByRole('region', { name: '待修正流程' });
  expect(after(issuesRegion)).toBe(true);
  // 下載成功提示緊接在下載失敗訊息之後，不被待修正清單推遠。
  const notice = document.getElementById('package-error')!.nextElementSibling!;
  expect(notice.getAttribute('role')).toBe('status');
  expect(notice.compareDocumentPosition(issuesRegion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // 停用的每個原因都由按鈕的說明讀出。
  expect((loud as HTMLButtonElement).disabled).toBe(true);
  expect(loud.getAttribute('aria-describedby')!.split(' ')).toEqual(expect.arrayContaining(['settings-errors', 'site-conflict', 'workflow-error', 'client-error', 'package-error']));
});

test('a flow without relations says nothing about them on the output step (D256)', () => {
  outputWith(emptyGraph, initialRecipe.enabledKits);
  expect(document.getElementById('relation-delivery')).toBeNull();
  // Nothing is described by an element that is not there.
  expect(screen.getByRole('button', { name: /下載設定交付包/ }).getAttribute('aria-describedby')!.split(' ')).not.toContain('relation-delivery');
});

// D239，user 2026-12-11 決定第 3、5、6 項既有位移也移到按鈕下方。為什麼：客戶代稱是否填寫、場域是否匯入、有幾則待確認語意、匯入是否失敗，
// 都不該讓使用者要追著「下載設定交付包」找；按鈕前只留固定高度的內容（輸入框、說明、匯入控制），變動的文字都在按鈕之後。
test('the package button keeps its place when the client name is empty, a site is loaded with notices, or an import fails (D239)', async () => {
  const before = (button: HTMLElement) => {
    const siblings: string[] = [];
    for (let node = button.previousElementSibling; node; node = node.previousElementSibling) siblings.unshift(node.outerHTML.replace(/ value="[^"]*"/, ''));  // the typed name itself is not layout
    return siblings;
  };
  const profile = parseSite(JSON.stringify(siteA), catalog).site;
  const loaded = { text: '{}', site: profile, notices: ['待確認語意一', '待確認語意二', '待確認語意三'], sha256: 'x' };
  const renderOutput = (clientName: string, site: typeof loaded | undefined, referenced: boolean) => render(<OutputPage
    recipe={{ ...initialRecipe, clientName, ...(referenced ? { siteRef: { siteId: profile.siteId, siteVersion: profile.siteVersion, sha256: 'x' } } : {}) } as Recipe}
    workflow={emptyGraph} selectedFlows={[]} onChange={() => {}} onImport={() => {}} site={site} onSiteChange={() => {}} />);

  renderOutput('示範客戶', undefined, false);
  const quiet = screen.getByRole('button', { name: /下載設定交付包/ });
  const quietBefore = before(quiet);
  expect(screen.queryByText('請填寫客戶代稱後下載。')).toBeNull();
  cleanup();

  // Client name empty, a site with three notices loaded and referenced: every one of these used to push the button down.
  renderOutput('', loaded, true);
  const loud = screen.getByRole('button', { name: /下載設定交付包/ });
  const after = (element: Element | null) => Boolean(element && loud.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(before(loud)).toEqual(quietBefore);
  expect(after(screen.getByText('請填寫客戶代稱後下載。'))).toBe(true);
  expect(after(screen.getByText(`目前場域：${profile.displayName}，版本 ${profile.siteVersion}`))).toBe(true);
  expect(after(screen.getByRole('list', { name: '待確認的場域語意' }))).toBe(true);
  expect(after(screen.getByRole('button', { name: '移除場域' }))).toBe(true);
  // The importer itself stays where it was, above the button, and the user can still read the result (it is in the page, after the button).
  expect(before(loud).join('')).toContain('id="site-file"');
  expect(before(loud).join('')).not.toContain('目前場域');
  // Described by elements that exist, and the empty-name message is the reason the button is disabled.
  for (const id of loud.getAttribute('aria-describedby')!.split(' ')) if (id !== 'relation-delivery') expect(document.getElementById(id), id).not.toBeNull();
  expect(document.getElementById('client-error')!.textContent).toBe('請填寫客戶代稱後下載。');
  expect((loud as HTMLButtonElement).disabled).toBe(true);
  cleanup();

  // A failed import: the message and its details also come after the button, and the input points at the message.
  renderOutput('示範客戶', undefined, false);
  const again = screen.getByRole('button', { name: /下載設定交付包/ });
  const text = '{ not a site';
  const file = new File([text], 'bad.site.json'); Object.defineProperty(file, 'text', { value: async () => text });
  fireEvent.change(screen.getByLabelText('匯入場域設定'), { target: { files: [file] } });
  await waitFor(() => expect(document.getElementById('site-import-error')!.textContent).toContain('場域設定匯入失敗'));
  expect(before(again)).toEqual(quietBefore);
  expect(again.compareDocumentPosition(document.getElementById('site-import-error')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByLabelText('匯入場域設定').getAttribute('aria-describedby')).toContain('site-import-error');
  expect(document.getElementById('site-import-error')).not.toBeNull();
});
