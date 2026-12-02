// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import faBefore from '../../../docs/thesis-case/form-analysis-compare/form-analysis-before.aov.json';
import { contentSha256, validateAovBundle, type AovBundle } from '../../../libs/aov-integration';
import { emptyFormLibrary } from '../../../libs/aov-integration/formLibrary';
import { emptyProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { App as StandaloneCanvas } from './AovCanvasApp';
import { CanvasCaseSave } from './CanvasCaseSave';
import { canvasToBundle, NON_MATERIAL_PATH } from './canvasBundle';
import { bundleCanvas, bundleInput } from './canvasBundle.fixture';
import { createCaseStoreClient, type CaseResult, type CaseStoreClient, type FlowVersion } from './caseStoreClient';
import { WorkflowTransfer } from './WorkflowTransfer';
import { exportAovGraph, importAovGraph } from './workflowGraph';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const ok = <T,>(value: T): CaseResult<T> => ({ ok: true, value });
const version = (n: number): FlowVersion => ({ case_id: 'a', version: n, parent_version: n === 1 ? null : n - 1, change_reason: '修改', author: '作者', created_at: '2026-11-27', content: '{}', content_hash: 'hash', verified_report: '{"passed":true}' });
function clientMock() {
  return {
    ...createCaseStoreClient(async () => { throw new Error('not used'); }),
    listCases: vi.fn<CaseStoreClient['listCases']>().mockResolvedValue(ok([{ case_id: 'a', name: '錫棒入庫', created_at: '2026-11-27', state: 'active' as const, state_reason: null, state_at: null }])),
    listVersions: vi.fn<CaseStoreClient['listVersions']>().mockResolvedValue(ok([version(1), version(2)])),
    saveVersion: vi.fn<CaseStoreClient['saveVersion']>().mockResolvedValue(ok(version(3))),
  };
}
function source() { const { doc, details, forms } = bundleCanvas(); return { graph: doc, details, forms }; }
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const change = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function fill() {
  change('要保存節點細項的生產邏輯', 'g/g'); change(/版本內的專案識別碼/, 'tin-bar');
  change(/修改原因（必填/, '由畫布保存'); change(/作者（必填/, '測試者');
}

// Why: the standalone canvas is used by people who only draw flows. It must keep working with no case library running, so it
// asks the library nothing until the person chooses to save there.
test('the canvas page does not contact the case library until the panel is opened', async () => {
  const client = clientMock();
  render(<CanvasCaseSave canvas={source()} client={client} />);
  expect(button('保存到案例庫').getAttribute('aria-expanded')).toBe('false');
  expect(client.listCases).not.toHaveBeenCalled();
  const fetcher = vi.fn(async () => { throw new Error('offline'); }); vi.stubGlobal('fetch', fetcher);
  cleanup(); render(<StandaloneCanvas />);
  expect(screen.getByRole('region', { name: '保存到案例庫' })).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled(); expect(screen.queryByRole('alert')).toBeNull();
});

// Why (completion condition e): when the case library is not running, the person must learn that nothing was saved and how
// to start it. Showing an empty case list or a save button that pretends to work would lose their version without a word.
test('when the case library cannot be reached the panel says so, offers no save, and can reconnect', async () => {
  let online = false;
  const client = createCaseStoreClient(async () => { if (!online) throw new Error('offline'); return new Response('[]'); });
  render(<CanvasCaseSave canvas={source()} client={client} />);
  fireEvent.click(button('保存到案例庫'));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('案例庫服務尚未啟動，無法保存版本；畫布上的流程沒有變動。');
  expect(screen.getByText('npm.cmd run case-store').closest('details')?.open).toBe(false);
  expect(screen.queryByRole('button', { name: '保存為新版本' })).toBeNull();
  online = true; fireEvent.click(button('重新連線'));
  expect((await screen.findByText('案例庫裡還沒有案例，請先到 Composer 的「案例庫」建立案例。')).getAttribute('role')).toBe('status');
});

// Why (completion condition a): the flow on the canvas becomes the next version of the chosen case, with the author and
// reason the history needs, built on the latest version the person was shown.
test('the canvas is saved as the next version of the chosen case with author and reason', async () => {
  const client = clientMock(); const canvas = source();
  render(<CanvasCaseSave canvas={canvas} client={client} />);
  fireEvent.click(button('保存到案例庫'));
  await screen.findByLabelText('案例');
  expect(button('保存為新版本').disabled).toBe(true);
  change('案例', 'a');
  expect(await screen.findByText('此案例目前最新是版本 2，保存後是版本 3。')).toBeTruthy();
  fill();
  for (const [label, invalid, valid] of [[/修改原因（必填/, ' ', '由畫布保存'], [/作者（必填/, '字'.repeat(101), '測試者']] as const) {
    change(label, invalid); expect(button('保存為新版本').disabled).toBe(true); change(label, valid);
  }
  fireEvent.click(button('保存為新版本'));
  await screen.findByText('已保存版本 3。');
  const [caseId, sent] = client.saveVersion.mock.calls[0];
  expect([caseId, sent.expectedParent, sent.changeReason, sent.author]).toEqual(['a', 2, '由畫布保存', '測試者']);
  expect((await validateAovBundle(sent.content)).ok).toBe(true);
  expect((JSON.parse(sent.content) as AovBundle).platform).toEqual(JSON.parse(exportAovGraph(canvas.graph)));
  expect(screen.getByText('這個版本沒有包含下列內容：')).toBeTruthy();
  expect(screen.getByText('此案例目前最新是版本 3，保存後是版本 4。')).toBeTruthy();
});

// Why: two people saving to one case must not overwrite each other's place in the history. The loser is told, nothing is
// stored under a wrong parent, and saving again is only possible after the latest version has been read again.
test('unfinished canvases and stale versions are refused; reload reads the latest version before saving again', async () => {
  const client = clientMock(); const canvas = source();
  const { n2: _removed, ...nodes } = canvas.details.nodes;
  const view = render(<CanvasCaseSave canvas={{ ...canvas, details: { ...canvas.details, nodes } }} client={client} />);
  fireEvent.click(button('保存到案例庫')); await screen.findByLabelText('案例'); change('案例', 'a');
  await screen.findByText(/此案例目前最新是版本 2/); fill(); fireEvent.click(button('保存為新版本'));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('未保存');
  expect(within(alert).getAllByRole('listitem').map(li => li.textContent)).toEqual(['節點「入庫」還沒有設定物料流類別（領料、入庫或出庫）。']);
  expect(client.saveVersion).not.toHaveBeenCalled();

  view.rerender(<CanvasCaseSave canvas={canvas} client={client} />);
  client.saveVersion.mockResolvedValueOnce({ ok: false, errors: [{ code: 'E-VERSION-CONFLICT', message: '原始說明' }] });
  fireEvent.click(button('保存為新版本'));
  await screen.findByText('其他人已先保存版本，請重新載入後再保存。');
  expect(button('保存為新版本').disabled).toBe(true); expect(screen.queryByText(/已保存版本/)).toBeNull();
  client.listVersions.mockResolvedValue(ok([version(1), version(2), version(3), version(4)]));
  fireEvent.click(button('重新載入'));
  await screen.findByText('此案例目前最新是版本 4，保存後是版本 5。');
  fireEvent.click(button('保存為新版本'));
  await waitFor(() => expect(client.saveVersion).toHaveBeenCalledTimes(2));
  expect(client.saveVersion.mock.calls[1][1].expectedParent).toBe(4);
});

// Why (completion condition b): a version downloaded from the case library goes back onto the canvas through the same import
// button as every other file, and the person sees what came back and what the version never contained.
test('the import button loads a bundle from the case library and lists what it did not carry', async () => {
  const made = await canvasToBundle(bundleInput());
  if (!made.ok) throw new Error(made.issues.join('；'));
  const onChange = vi.fn();
  render(<WorkflowTransfer onChange={onChange} />);
  fireEvent.click(button('匯入流程規格'));
  change('流程 JSON', made.text); fireEvent.click(button('匯入流程 JSON'));
  const notices = await waitFor(() => { const items = within(screen.getByRole('status')).getAllByRole('listitem').map(li => li.textContent); expect(items.length).toBeGreaterThan(0); return items; });
  expect(notices[0]).toBe('流程匯入成功，已替換流程、表單與關聯。');
  expect(notices).not.toContain('舊版流程已轉換為畫布，請確認節點與表單設定。');
  expect(notices).toContain('填單節點「流程會用到的欄位」不在整合包內，已留空。');
  expect(notices).toContain(`保存時的紀錄：${made.bundle.migrationReport[2].summary}${made.bundle.migrationReport[2].suggestedAction}`);
  const [doc, extra] = onChange.mock.calls[0];
  expect(JSON.parse(exportAovGraph(doc))).toEqual(made.bundle.platform);
  expect(Object.keys(extra.details.nodes)).toHaveLength(7); expect(extra.forms.forms).toHaveLength(1);

  // A file changed after it was saved is refused and the canvas keeps what it had.
  const tampered = structuredClone(made.bundle); tampered.platform.graphs[0].name = '被改掉';
  change('流程 JSON', JSON.stringify(tampered)); fireEvent.click(button('匯入流程 JSON'));
  expect((await screen.findByRole('alert')).textContent).toBe('整合包未通過檢查：整合包內容與保存時的紀錄不符。原流程已保留。');
  expect(onChange).toHaveBeenCalledTimes(1);
});

async function seal(bundle: AovBundle) {
  const parts: [string, unknown][] = [['platform.json', bundle.platform], ['aov.json', bundle.aov], ['bindings.json', bundle.bindings], ['migration-report.json', bundle.migrationReport]];
  bundle.manifest = await Promise.all(parts.map(async ([path, part]) => ({ path, sha256: await contentSha256(part), sourceProject: 'synthetic', sourceVersion: '1' })));
  return JSON.stringify(bundle);
}
function choose(text: string, name = 'version.json') {
  const file = new File([text], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => text });
  fireEvent.change(screen.getByLabelText('選擇流程規格檔'), { target: { files: [file] } });
  return file;
}

// Why: the screens look node details up by node identifier. The import entry therefore always hands the details and the form
// library over together with a bundle's flow, empty when they cannot be restored, so a host replaces what the previous flow
// left behind instead of applying it to the new flow's nodes; and the person is told the old settings are gone.
test('a bundle whose project cannot be restored replaces node details with empty ones and says so', async () => {
  const made = await canvasToBundle(bundleInput());
  if (!made.ok) throw new Error(made.issues.join('；'));
  (made.bundle.aov.nodes[0] as { category: string }).category = 'transform';
  const onChange = vi.fn();
  render(<WorkflowTransfer onChange={onChange} />);
  fireEvent.click(button('匯入流程規格'));
  change('流程 JSON', await seal(made.bundle)); fireEvent.click(button('匯入流程 JSON'));
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  expect(onChange.mock.calls[0][1]).toEqual({ details: emptyProjectDetails, forms: emptyFormLibrary });
  expect(screen.getByRole('status').textContent).toContain('節點細項與表單庫已清空，原本畫布上的設定不再套用，請重新設定。');
  expect(screen.getByRole('status').textContent).not.toContain('維持原狀');
});

// Why: a version of up to 10,000,000 bytes can be stored and downloaded, so the same file must be accepted by the file
// button, not only by pasting; files of the other formats keep their 2 MB limit and are refused with the reason.
test('a bundle file larger than 2 MB is loaded through the file button; a flow file of that size is still refused', async () => {
  const made = await canvasToBundle(bundleInput());
  if (!made.ok) throw new Error(made.issues.join('；'));
  made.bundle.migrationReport = Array.from({ length: 1000 }, (_, i) => ({ sourcePath: `/note/${i}`, summary: '紀'.repeat(1000), suggestedAction: '無。' }));
  const text = await seal(made.bundle);
  const onChange = vi.fn();
  render(<WorkflowTransfer onChange={onChange} />);
  fireEvent.click(button('匯入流程規格'));
  expect(choose(text).size).toBeGreaterThan(2 * 1024 * 1024);
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  expect(JSON.parse(exportAovGraph(onChange.mock.calls[0][0]))).toEqual(made.bundle.platform);
  choose(exportAovGraph(bundleCanvas().doc) + ' '.repeat(2 * 1024 * 1024), 'flow.json');
  expect((await screen.findByRole('alert')).textContent).toBe('流程規格與專案檔不可超過 2 MB；只有整合包可以到 10 MB。原流程已保留。');
  choose(text + ' '.repeat(10_000_000));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('檔案不可超過 10 MB。'));
  expect(onChange).toHaveBeenCalledTimes(1);
});

// Why (D233): a retired case takes no new version. Offering it here would let a person fill in everything and be refused
// at the last step, with no way on this page to restore it.
test('a retired case is not offered for saving, and the panel says where it went', async () => {
  const active = { case_id: 'a', name: '錫棒入庫', created_at: '2026-11-27', state: 'active' as const, state_reason: null, state_at: null };
  const retired = { case_id: 'r', name: '舊流程', created_at: '2026-11-01', state: 'retired' as const, state_reason: '停用', state_at: '2026-11-20' };
  const client = clientMock(); client.listCases.mockResolvedValue(ok([active, retired]));
  const view = render(<CanvasCaseSave canvas={source()} client={client} />);
  fireEvent.click(button('保存到案例庫'));
  const select = await screen.findByLabelText<HTMLSelectElement>('案例');
  expect([...select.options].map(option => option.textContent)).toEqual(['請選擇', '錫棒入庫']);
  expect(screen.getByText('已淘汰的案例（1 個）不在清單內，還原後才能保存新版本。')).toBeTruthy();
  view.unmount();
  client.listCases.mockResolvedValue(ok([retired]));
  render(<CanvasCaseSave canvas={source()} client={client} />);
  fireEvent.click(button('保存到案例庫'));
  expect((await screen.findByText('案例庫裡的案例都已淘汰，請先到 Composer 的「案例庫」還原案例或建立新案例。')).getAttribute('role')).toBe('status');
  expect(screen.queryByLabelText('案例')).toBeNull();
});

test('a case retired after it was chosen is no longer chosen once the panel reads the list again', async () => {
  const active = { case_id: 'a', name: '錫棒入庫', created_at: '2026-11-27', state: 'active' as const, state_reason: null, state_at: null };
  const client = clientMock(); client.listCases.mockResolvedValue(ok([active]));
  client.saveVersion.mockResolvedValue({ ok: false, errors: [{ code: 'E-CASE-RETIRED', message: '原始說明' }] });
  render(<CanvasCaseSave canvas={source()} client={client} />);
  fireEvent.click(button('保存到案例庫'));
  await screen.findByLabelText('案例');
  change('案例', 'a');
  await screen.findByText('此案例目前最新是版本 2，保存後是版本 3。');
  fill(); change(/修改原因（必填/, '由畫布保存'); change(/作者（必填/, '測試者');
  fireEvent.click(button('保存為新版本'));
  await screen.findByRole('alert'); // refused: the case was retired by someone else meanwhile
  client.listCases.mockResolvedValue(ok([{ ...active, state: 'retired' as const, state_reason: '停用', state_at: '2026-11-29' }, { ...active, case_id: 'b', name: '另一個案例' }]));
  fireEvent.click(button('重新載入'));
  await waitFor(() => expect([...screen.getByLabelText<HTMLSelectElement>('案例').options].map(option => option.textContent)).toEqual(['請選擇', '另一個案例']));
  expect(screen.getByLabelText<HTMLSelectElement>('案例').value).toBe('');
  expect(button('保存為新版本').disabled).toBe(true);
});

// D242。為什麼重要：沒有物料流的流程（登入、上傳、查詢）要能存進案例庫，但只能在人明確宣告之後；
// 宣告是開關，預設關閉，所以一般的物料流流程照舊要選生產邏輯、照舊檢查節點細項。
// 開關被拿掉、預設變成開啟、或宣告後仍要求選生產邏輯，這個測試都會失敗。
test('宣告「這份流程沒有物料流」後不必選生產邏輯，送出的版本內容帶著這項宣告', async () => {
  const client = clientMock();
  const flow = importAovGraph(JSON.stringify(faBefore)).value;
  render(<CanvasCaseSave canvas={{ graph: flow, details: emptyProjectDetails, forms: emptyFormLibrary }} client={client} />);
  fireEvent.click(button('保存到案例庫'));
  await screen.findByLabelText('案例');
  change('案例', 'a');
  await screen.findByText('此案例目前最新是版本 2，保存後是版本 3。');
  change(/版本內的專案名稱/, 'Form-analysis'); change(/版本內的專案識別碼/, 'form-analysis');
  change(/修改原因（必填/, '初版'); change(/作者（必填/, '測試者');
  const declare = screen.getByRole<HTMLInputElement>('switch', { name: '這份流程沒有物料流' });
  expect(declare.checked, '預設不宣告').toBe(false);
  expect(button('保存為新版本').disabled, '沒宣告也沒選生產邏輯時不能保存').toBe(true);
  fireEvent.click(declare);
  // D239：宣告不可推動其下的欄位，所以生產邏輯選單留在原位、停用，並以選項文字說明原因；隱藏它的話這裡會失敗。
  const logic = screen.getByLabelText<HTMLSelectElement>('要保存節點細項的生產邏輯');
  expect(logic.disabled).toBe(true);
  expect(logic.selectedOptions[0].textContent).toBe('不適用：已宣告沒有物料流，不保存節點細項');
  expect(button('保存為新版本').disabled).toBe(false);
  fireEvent.click(button('保存為新版本'));
  await screen.findByText('已保存版本 3。');
  const sent = JSON.parse(client.saveVersion.mock.calls[0][1].content) as AovBundle;
  expect(sent.migrationReport.map(r => r.sourcePath)).toEqual([NON_MATERIAL_PATH]);
  expect(sent.aov.nodes).toEqual([]);
  expect(screen.getByText(/^保存時宣告這份流程沒有物料流：52 個節點是操作步驟/)).toBeTruthy();
});

// 為什麼重要：宣告涵蓋整份流程。畫布上已有節點設定了物料流類別時照樣保存，等於悄悄丟掉那些設定，
// 也讓宣告變成繞過節點細項檢查的捷徑。
test('畫布上有節點設定了物料流類別時，宣告沒有物料流會被拒絕，什麼都不送出', async () => {
  const client = clientMock();
  render(<CanvasCaseSave canvas={source()} client={client} />);
  fireEvent.click(button('保存到案例庫'));
  await screen.findByLabelText('案例');
  change('案例', 'a');
  await screen.findByText('此案例目前最新是版本 2，保存後是版本 3。');
  change(/版本內的專案名稱/, '錫棒入庫'); change(/版本內的專案識別碼/, 'tin-bar');
  change(/修改原因（必填/, '由畫布保存'); change(/作者（必填/, '測試者');
  fireEvent.click(screen.getByRole('switch', { name: '這份流程沒有物料流' }));
  fireEvent.click(button('保存為新版本'));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('畫布內容還不能保存為版本；未保存。');
  expect(alert.textContent).toContain('已宣告這份流程沒有物料流，但節點「');
  expect(client.saveVersion).not.toHaveBeenCalled();
});
