// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CaseLibraryPage } from './CaseLibraryPage';
import { createCaseStoreClient, type CaseStoreClient, type CaseResult, type FlowVersion, type VersionSummary, type Lifecycle, type Usage } from './caseStoreClient';
import { WorkflowCanvas } from './WorkflowCanvas';
import { App } from './App';
import { actionCatalog } from './workflow';
import { emptyGraph, type AovGraphDocument } from './workflowGraph';
import { addCanvasNode, addFactory, addLogic } from './canvasEditing';
import { openToolGroups, startLogic } from './testNav';
import * as transfers from './fileTransfer';
import { validateAovBundle, type AovBundle } from '../../../libs/aov-integration';
import { bundleCanvas } from './canvasBundle.fixture';
import { exportAovGraph, importAovGraph } from './workflowGraph';
import faBefore from '../../../docs/thesis-case/form-analysis-compare/form-analysis-before.aov.json';
import { emptyFormLibrary } from '../../../libs/aov-integration/formLibrary';
import { emptyProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { NON_MATERIAL_PATH } from './canvasBundle';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const ok = <T,>(value: T): CaseResult<T> => ({ ok: true, value });
const fail = (code: string): CaseResult<never> => ({ ok: false, errors: [{ code, message: '原始說明' }] });
const caseA = { case_id: 'a', name: '案例甲', created_at: '2026-11-04', state: 'active' as const, state_reason: null, state_at: null };
const caseB = { case_id: 'b', name: '案例乙', created_at: '2026-11-04', state: 'active' as const, state_reason: null, state_at: null };
const version = (n: number, caseId = 'a'): FlowVersion => ({ case_id: caseId, version: n, parent_version: n === 1 ? null : n - 1, change_reason: `修改 ${n}`, author: `作者 ${n}`, created_at: `2026-11-0${n}`, content: `{"saved":${n}}`, content_hash: `hash-${n}`, verified_report: '{"passed":true}' });
const initialLife: Lifecycle = { nodes: [], combos: [] };
function clientMock() {
  return {
    listCases: vi.fn<CaseStoreClient['listCases']>().mockResolvedValue(ok([caseA])),
    createCase: vi.fn<CaseStoreClient['createCase']>().mockResolvedValue(ok(caseB)),
    listVersions: vi.fn<CaseStoreClient['listVersions']>().mockResolvedValue(ok([version(1), version(2)])),
    getVersion: vi.fn<CaseStoreClient['getVersion']>().mockImplementation(async (id, n) => ok(version(n, id))),
    saveVersion: vi.fn<CaseStoreClient['saveVersion']>().mockResolvedValue(ok(version(3))),
    lifecycle: vi.fn<CaseStoreClient['lifecycle']>().mockResolvedValue(ok(initialLife)),
    setNode: vi.fn<CaseStoreClient['setNode']>().mockResolvedValue(ok(null)),
    merge: vi.fn<CaseStoreClient['merge']>().mockResolvedValue(ok(null)),
    setCombo: vi.fn<CaseStoreClient['setCombo']>().mockResolvedValue(ok(null)),
    usage: vi.fn<CaseStoreClient['usage']>().mockResolvedValue(ok([])),
    retireCase: vi.fn<CaseStoreClient['retireCase']>().mockResolvedValue(ok(null)),
    restoreCase: vi.fn<CaseStoreClient['restoreCase']>().mockResolvedValue(ok(null)),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const change = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function ready(client = clientMock()) {
  const view = render(<CaseLibraryPage client={client} />);
  await screen.findByRole('button', { name: '版本 2' });
  return { client, ...view };
}
function upload(text = '{"bundle":"test"}', name = 'bundle.json') {
  const file = new File([text], name);
  Object.defineProperty(file, 'text', { value: async () => text });
  fireEvent.change(screen.getByLabelText('選擇整合包檔'), { target: { files: [file] } });
  return file;
}
function fillSave() { upload(); change(/修改原因（必填/, '更新檢驗流程'); change(/作者（必填/, '測試者'); }
const nodeLife = (state: 'deprecated' | 'merged', id = 'define-form'): Lifecycle => ({ nodes: [{ node_id: id, state, reason: '改用新版', replaced_by: state === 'merged' ? 'import-records' : null, at: '2026-11-04' }], combos: [] });

test.each(['network', 'html', 'object'] as const)('offline %s shows startup guidance instead of an empty library and can reconnect', async mode => {
  let online = false;
  const client = createCaseStoreClient(async url => {
    if (online) return new Response(JSON.stringify(url.endsWith('/lifecycle') ? initialLife : []));
    if (mode === 'network') throw new Error('offline');
    return new Response(mode === 'html' ? '<html>fallback</html>' : '{}');
  });
  const onLifecycle = vi.fn();
  render(<CaseLibraryPage client={client} onLifecycle={onLifecycle} />);
  expect(screen.getByRole('status').textContent).toContain('正在載入');
  expect((await screen.findByRole('alert')).textContent).toContain('案例庫服務尚未啟動');
  expect(screen.queryByText('尚無案例，請先建立案例。')).toBeNull();
  expect(screen.queryByRole('button', { name: '建立案例' })).toBeNull();
  expect(screen.getByText('npm.cmd run case-store').closest('details')?.open).toBe(false);
  expect(onLifecycle).toHaveBeenLastCalledWith(undefined);
  online = true; click('重新連線');
  await screen.findByText('尚無案例，請先建立案例。');
  expect(onLifecycle).toHaveBeenLastCalledWith(initialLife);
});

test('create requires a nonblank name, submits on the form, selects the new case and renders user text literally', async () => {
  const client = clientMock();
  const name = '<img src=x onerror=alert(1)>';
  client.listCases.mockResolvedValue(ok([])); client.createCase.mockResolvedValue(ok({ ...caseB, name })); client.listVersions.mockResolvedValue(ok([]));
  const { container } = render(<CaseLibraryPage client={client} />);
  await screen.findByText('尚無案例，請先建立案例。');
  expect(button('建立案例').disabled).toBe(true);
  change('案例名稱', '  '); expect(button('建立案例').disabled).toBe(true);
  change('案例名稱', name); expect(button('建立案例').disabled).toBe(false);
  fireEvent.submit(screen.getByLabelText('案例名稱').closest('form')!);
  const selected = await screen.findByRole('button', { name });
  expect(selected.getAttribute('aria-current')).toBe('true');
  expect(client.createCase).toHaveBeenCalledWith(name);
  expect(client.listVersions).toHaveBeenCalledWith('b');
  expect(await screen.findByText('此案例尚無版本。')).toBeTruthy();
  expect(container.querySelector('img')).toBeNull();
});

test('timeline is newest first, shows attribution, selects and downloads exact saved content without edit/delete controls', async () => {
  const { client, container } = await ready();
  const download = vi.spyOn(transfers, 'downloadJson').mockImplementation(() => {});
  const panel = screen.getByRole('region', { name: '案例版本' });
  const versions = within(panel).getAllByRole('button', { name: /^版本 / });
  expect(versions.map(b => b.textContent)).toEqual(['版本 2', '版本 1']);
  const newest = versions[0].closest('li')!;
  expect(newest.textContent).toContain('目前最新'); expect(newest.textContent).toContain('作者 2'); expect(newest.textContent).toContain('修改 2'); expect(newest.textContent).toContain('2026-11-02');
  expect(versions[1].closest('li')!.textContent).not.toContain('目前最新');
  expect(button('下載此版本').disabled).toBe(true);
  click('版本 1'); await waitFor(() => expect(button('下載此版本').disabled).toBe(false));
  expect(client.getVersion).toHaveBeenCalledWith('a', 1);
  expect(button('版本 1').getAttribute('aria-current')).toBe('true');
  click('下載此版本'); expect(download).toHaveBeenCalledWith(version(1).content, 'case-version-1.json');
  expect(screen.getByText('已下載版本 1。').getAttribute('role')).toBe('status');
  expect(screen.getByText('hash-1').closest('details')?.open).toBe(false);
  expect(within(panel).queryAllByRole('button', { name: /編輯|刪除/ })).toHaveLength(0);
  expect(container.querySelectorAll('input[value="修改 1"],textarea[value="修改 1"]')).toHaveLength(0);
  expect(screen.getByText('已保存的版本不能修改，要改請保存新版本。')).toBeTruthy();
  // Without a canvas handed to the page there is nothing to save from, so only the file is offered (D230).
  expect(screen.getByText('請選擇既有整合包檔。')).toBeTruthy(); expect(screen.queryByRole('radiogroup', { name: '版本內容的來源' })).toBeNull();
  expect(screen.getByText(/無法驗證身分/)).toBeTruthy();
  expect(screen.getByText(/未重跑瀏覽器內的互動模擬/)).toBeTruthy();
});

test('save requires a file, nonblank bounded reason and author; sends the last read parent and displays the new version', async () => {
  const { client } = await ready();
  expect(button('保存新版本').disabled).toBe(true);
  change(/修改原因（必填/, '更新'); change(/作者（必填/, '作者');
  expect(button('保存新版本').disabled).toBe(true);
  upload();
  for (const [label, invalid, valid] of [[/修改原因（必填/, ' ', '原因'], [/修改原因（必填/, '字'.repeat(2001), '字'.repeat(2000)], [/作者（必填/, ' ', '作者'], [/作者（必填/, '字'.repeat(101), '字'.repeat(100)]] as const) {
    change(label, invalid); expect(button('保存新版本').disabled).toBe(true);
    fireEvent.submit(button('保存新版本').closest('form')!); expect(client.saveVersion).not.toHaveBeenCalled();
    change(label, valid); expect(button('保存新版本').disabled).toBe(false);
  }
  change(/修改原因（必填/, '更新檢驗流程'); change(/作者（必填/, '測試者'); click('保存新版本');
  await screen.findByText('已保存版本 3。');
  expect(client.saveVersion).toHaveBeenCalledWith('a', { expectedParent: 2, content: '{"bundle":"test"}', changeReason: '更新檢驗流程', author: '測試者' });
  expect(button('版本 3').getAttribute('aria-current')).toBe('true');
  expect(button('版本 3').closest('li')!.textContent).toContain('目前最新');
});

test('the first version uses a null parent and a pending save cannot be submitted twice', async () => {
  const client = clientMock(); client.listVersions.mockResolvedValue(ok([]));
  const saved = deferred<CaseResult<FlowVersion>>(); client.saveVersion.mockReturnValue(saved.promise);
  render(<CaseLibraryPage client={client} />); await screen.findByText('此案例尚無版本。');
  fillSave(); click('保存新版本');
  await waitFor(() => expect(client.saveVersion).toHaveBeenCalledTimes(1));
  expect(button('保存新版本').disabled).toBe(true); click('保存新版本');
  expect(client.saveVersion.mock.calls[0][1].expectedParent).toBeNull(); expect(client.saveVersion).toHaveBeenCalledTimes(1);
  await act(async () => saved.resolve(ok(version(1))));
  expect(screen.getByText('已保存版本 1。')).toBeTruthy();
});

test.each(['extension', 'size', 'read'] as const)('invalid file %s never reaches save', async kind => {
  const { client } = await ready(); fillSave();
  const file = upload('{}', kind === 'extension' ? 'bundle.txt' : 'bundle.json');
  if (kind === 'size') Object.defineProperty(file, 'size', { value: 10000001 });
  if (kind === 'read') { const broken = new File(['{}'], 'broken.json'); Object.defineProperty(broken, 'text', { value: async () => { throw new Error('read'); } }); fireEvent.change(screen.getByLabelText('選擇整合包檔'), { target: { files: [broken] } }); }
  click('保存新版本');
  expect((await screen.findByRole('alert')).textContent).toContain('未保存');
  expect(client.saveVersion).not.toHaveBeenCalled(); expect(screen.queryByText(/已保存版本/)).toBeNull();
});

test('failed validation lists each reason, keeps raw details folded and clears a previous success', async () => {
  const { client } = await ready(); fillSave(); click('保存新版本'); await screen.findByText('已保存版本 3。');
  client.saveVersion.mockResolvedValue({ ok: false, errors: [{ code: 'E-NOT-VERIFIED', message: '未保存' }], report: { diagnostics: [{ code: 'secret', message: '/secret_ref: private' }, { code: 'data', message: '/rows: private' }] } });
  click('保存新版本');
  await screen.findByText('整合包驗證未通過。');
  expect(within(screen.getByRole('list', { name: '驗證原因' })).getAllByRole('listitem').map(li => li.textContent)).toEqual(['整合包含有機密資訊，請先移除。', '整合包不得包含實際資料列。']);
  expect(screen.getByRole('alert').textContent).toContain('未保存'); expect(screen.queryByText('已保存版本 3。')).toBeNull();
  expect(screen.getByText(/"\/secret_ref: private"/).closest('details')?.open).toBe(false);
});

test('a stale parent blocks resubmission until reload reads the new latest version', async () => {
  const { client } = await ready(); fillSave(); client.saveVersion.mockResolvedValueOnce(fail('E-VERSION-CONFLICT'));
  click('保存新版本'); await screen.findByText('其他人已先保存版本，請重新載入後再保存。');
  expect(button('保存新版本').disabled).toBe(true); expect(screen.queryByText(/已保存版本/)).toBeNull();
  client.listVersions.mockResolvedValue(ok([version(1), version(2), version(4)]));
  click('重新載入'); await screen.findByRole('button', { name: '版本 4' });
  expect(button('保存新版本').disabled).toBe(false); click('保存新版本');
  await waitFor(() => expect(client.saveVersion).toHaveBeenCalledTimes(2));
  expect(client.saveVersion.mock.calls[1][1].expectedParent).toBe(4);
});

test('case switch ignores stale list failures instead of replacing the new case with an offline screen', async () => {
  const client = clientMock(); client.listCases.mockResolvedValue(ok([caseA, caseB]));
  const old = deferred<CaseResult<VersionSummary[]>>();
  client.listVersions.mockImplementation(id => id === 'a' ? old.promise : Promise.resolve(ok([version(5, 'b')])));
  render(<CaseLibraryPage client={client} />); await screen.findByRole('button', { name: caseB.name }); click(caseB.name);
  await screen.findByRole('button', { name: '版本 5' });
  await act(async () => old.resolve(fail('E-CONNECTION')));
  expect(button(caseB.name).getAttribute('aria-current')).toBe('true'); expect(button('版本 5')).toBeTruthy(); expect(screen.queryByRole('alert')).toBeNull();
});

test.each(['success', 'offline'] as const)('case switch ignores stale version detail %s', async outcome => {
  const client = clientMock(); client.listCases.mockResolvedValue(ok([caseA, caseB]));
  const old = deferred<CaseResult<FlowVersion>>(); client.getVersion.mockImplementation((id, n) => id === 'a' ? old.promise : Promise.resolve(ok(version(n, id))));
  await ready(client); click('版本 1'); click(caseB.name); await screen.findByRole('button', { name: '版本 2' }); click('版本 2');
  await waitFor(() => expect(button('下載此版本').disabled).toBe(false));
  await act(async () => old.resolve(outcome === 'success' ? ok(version(1)) : fail('E-CONNECTION')));
  expect(button('版本 2').getAttribute('aria-current')).toBe('true'); expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('b / 2')).toBeTruthy(); expect(screen.queryByText('a / 1')).toBeNull();
});

test('late file reading after a case switch never saves to the previous case', async () => {
  const client = clientMock(); client.listCases.mockResolvedValue(ok([caseA, caseB])); await ready(client);
  fillSave(); const read = deferred<string>(); const file = new File(['{}'], 'slow.json'); Object.defineProperty(file, 'text', { value: () => read.promise });
  fireEvent.change(screen.getByLabelText('選擇整合包檔'), { target: { files: [file] } }); click('保存新版本'); click(caseB.name);
  await screen.findByRole('button', { name: '版本 2' }); await act(async () => read.resolve('{}'));
  expect(client.saveVersion).not.toHaveBeenCalled(); expect(button(caseB.name).getAttribute('aria-current')).toBe('true');
});

test('deprecation waits for usage, counts distinct cases/versions, requires a reason, and refreshes lifecycle', async () => {
  const { client } = await ready(); const usage = deferred<CaseResult<Usage[]>>(); client.usage.mockReturnValue(usage.promise);
  click('淘汰：建立表單'); expect(button('確認淘汰').disabled).toBe(true); expect(screen.getByText('正在查詢引用。')).toBeTruthy();
  expect(client.setNode).not.toHaveBeenCalled();
  await act(async () => usage.resolve(ok([{ case_id: 'a', version: 1, graph: 'g1' }, { case_id: 'a', version: 1, graph: 'g2' }, { case_id: 'a', version: 2, graph: 'g' }])));
  expect(screen.getByText('仍有 1 個案例、2 個版本引用。')).toBeTruthy(); expect(screen.getByText('案例甲：版本 1、2')).toBeTruthy();
  expect(client.usage).toHaveBeenCalledWith({ nodeId: 'define-form' });
  change(/變更原因（必填/, '  '); expect(button('確認淘汰').disabled).toBe(true);
  change(/變更原因（必填/, '字'.repeat(2001)); expect(button('確認淘汰').disabled).toBe(true);
  change(/變更原因（必填/, '<b>改版</b>'); expect(button('確認淘汰').disabled).toBe(false);
  client.lifecycle.mockResolvedValue(ok(nodeLife('deprecated'))); click('確認淘汰');
  await screen.findByRole('button', { name: '重新啟用：建立表單' }); expect(client.setNode).toHaveBeenCalledWith('define-form', 'deprecate', '<b>改版</b>');
  expect(client.lifecycle).toHaveBeenCalledTimes(2); expect(screen.getByText('已更新現況。')).toBeTruthy();
  // Why (D239): after a confirmed change the drawer closes and the keyboard focus must be back on the row's button. The
  // button is disabled while the change is sent, so this fails if the drawer closes before the list is usable again.
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '重新啟用：建立表單' }));
});

// Why (D239): with the list filtered to the nodes in use, the row of a node just retired leaves the list and its button with
// it. The focus must not be dropped on the page; it goes to the filter, which is where the person chose what is listed.
test('when the row leaves the filtered list after the change, the focus goes to the filter', async () => {
  const { client } = await ready();
  change('顯示的節點現況', 'active');
  click('淘汰：建立表單'); await screen.findByText('仍有 0 個案例、0 個版本引用。');
  change(/變更原因（必填/, '改版');
  client.lifecycle.mockResolvedValue(ok(nodeLife('deprecated'))); click('確認淘汰');
  await screen.findByText('已更新現況。');
  expect(screen.queryByRole('button', { name: /：建立表單$/ })).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText('顯示的節點現況'));
});

test('failed usage cannot be treated as zero references and cancel sends no mutation', async () => {
  const { client } = await ready(); client.usage.mockResolvedValueOnce(fail('E-CORRUPT'));
  click('淘汰：建立表單'); await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: '確認淘汰' })).toBeNull(); expect(screen.queryByText(/仍有 0 個案例/)).toBeNull(); expect(client.setNode).not.toHaveBeenCalled();
  click('淘汰：建立表單'); await screen.findByText('仍有 0 個案例、0 個版本引用。');
  // Why (D239): the list has one row per tool, and the question used to be asked after the last row, far from the button
  // that was pressed and out of the window. It is asked in a drawer over the page, which also takes the keyboard focus.
  const asked = screen.getByRole('dialog', { name: '確認現況變更' });
  expect(asked.classList.contains('drawer')).toBe(true);
  expect(within(asked).getByRole('region', { name: '確認現況變更' })).toBeTruthy();
  expect(document.querySelector('.case-management .case-confirm')).toBeNull();
  expect(asked.contains(document.activeElement)).toBe(true);
  click('取消');
  expect(screen.queryByRole('dialog')).toBeNull();
  // The focus goes back to the button that asked, so a keyboard user is still at the row they were working on.
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '淘汰：建立表單' }));
  expect(screen.queryByRole('region', { name: '確認現況變更' })).toBeNull(); expect(client.setNode).not.toHaveBeenCalled();
});

test('reactivation requires a reason and merged nodes have no operations or merge choices', async () => {
  const client = clientMock(); client.lifecycle.mockResolvedValue(ok({ nodes: [...nodeLife('deprecated').nodes, ...nodeLife('merged', 'trace-records').nodes], combos: [] }));
  await ready(client);
  const merged = screen.getByRole('heading', { name: '查詢追溯' }).closest('li')!;
  expect(merged.textContent).toContain('已合併為匯入資料列'); expect(within(merged).queryAllByRole('button')).toHaveLength(0);
  for (const label of ['保留的節點', '併入的節點']) expect(within(screen.getByLabelText(label)).queryByRole('option', { name: '查詢追溯' })).toBeNull();
  click('重新啟用：建立表單'); expect(button('確認重新啟用').disabled).toBe(true); change(/變更原因（必填/, '重新驗證完成');
  client.lifecycle.mockResolvedValue(ok(initialLife)); click('確認重新啟用'); await screen.findByRole('button', { name: '淘汰：建立表單' });
  expect(client.setNode).toHaveBeenCalledWith('define-form', 'reactivate', '重新驗證完成'); expect(client.usage).not.toHaveBeenCalled();
});

test('merge requires distinct nodes, an active keeper and a difference reason and updates the replacement label', async () => {
  const { client } = await ready();
  expect(button('合併節點').disabled).toBe(true);
  change('保留的節點', 'define-form'); change('併入的節點', 'import-records'); change('兩者差異與合併原因', ' ');
  expect(button('合併節點').disabled).toBe(true);
  change('兩者差異與合併原因', '字'.repeat(2001)); expect(button('合併節點').disabled).toBe(true);
  change('兩者差異與合併原因', '功能相同，保留新版'); expect(button('合併節點').disabled).toBe(false);
  change('保留的節點', 'import-records'); expect(button('合併節點').disabled).toBe(true);
  fireEvent.submit(button('合併節點').closest('form')!); expect(client.merge).not.toHaveBeenCalled();
  change('保留的節點', 'define-form');
  client.lifecycle.mockResolvedValue(ok({ nodes: [{ node_id: 'import-records', state: 'merged', reason: '功能相同', replaced_by: 'define-form', at: 'today' }], combos: [] }));
  click('合併節點'); await screen.findByText('已合併為建立表單');
  expect(client.merge).toHaveBeenCalledWith('define-form', 'import-records', '功能相同，保留新版');
  expect(screen.queryByRole('button', { name: '淘汰：匯入資料列' })).toBeNull();
});

test('combos preserve sequence order, need two nodes and usage confirmation, then can be reactivated', async () => {
  const { client } = await ready(); expect(screen.getByText(/只比對直接相連的節點/)).toBeTruthy();
  expect(button('淘汰此組合').disabled).toBe(true);
  change('下一個節點', 'import-records'); click('加入組合末端'); expect(button('淘汰此組合').disabled).toBe(true);
  change('下一個節點', 'define-form'); click('加入組合末端'); expect(button('淘汰此組合').disabled).toBe(false);
  expect(within(screen.getByRole('list', { name: '組合順序' })).getAllByRole('listitem').map(n => n.textContent)).toEqual(['匯入資料列', '建立表單']);
  click('淘汰此組合'); await screen.findByText('仍有 0 個案例、0 個版本引用。');
  expect(client.usage).toHaveBeenCalledWith({ combo: ['import-records', 'define-form'] }); expect(button('確認淘汰').disabled).toBe(true);
  change(/變更原因（必填/, '順序不適用');
  client.lifecycle.mockResolvedValue(ok({ nodes: [], combos: [{ combo: ['import-records', 'define-form'], state: 'deprecated', reason: '順序不適用', at: 'today' }] }));
  click('確認淘汰'); await screen.findByText('原因：順序不適用');
  expect(client.setCombo).toHaveBeenCalledWith(['import-records', 'define-form'], 'deprecate', '順序不適用');
  click('重新啟用組合：匯入資料列 → 建立表單'); expect(button('確認重新啟用').disabled).toBe(true); change(/變更原因（必填/, '已確認');
  client.lifecycle.mockResolvedValue(ok(initialLife)); click('確認重新啟用'); await screen.findByText('尚無已淘汰的組合。');
  expect(client.setCombo).toHaveBeenLastCalledWith(['import-records', 'define-form'], 'reactivate', '已確認');
  click('清空組合'); expect(within(screen.getByRole('list', { name: '組合順序' })).queryAllByRole('listitem')).toHaveLength(0);
});

test('failed lifecycle mutations show errors and never display success or change the state', async () => {
  const { client } = await ready(); client.setNode.mockResolvedValue(fail('E-DEPRECATED'));
  click('淘汰：建立表單'); await screen.findByText('仍有 0 個案例、0 個版本引用。'); change(/變更原因（必填/, '原因'); click('確認淘汰');
  await screen.findByRole('alert'); expect(screen.queryByText('已更新現況。')).toBeNull(); expect(button('淘汰：建立表單')).toBeTruthy(); expect(client.lifecycle).toHaveBeenCalledTimes(1);
});

function CanvasEditor({ lifecycle, initial, onChange }: { lifecycle?: Lifecycle; initial: AovGraphDocument; onChange: (doc: AovGraphDocument) => void }) {
  const [value, setValue] = useState(initial);
  return <WorkflowCanvas value={value} onChange={doc => { setValue(doc); onChange(doc); }} path={['graph-1']} onPathChange={() => {}} lifecycle={lifecycle} />;
}
function canvas(lifecycle?: Lifecycle, initial?: AovGraphDocument) {
  const doc = initial ?? addLogic(addFactory(emptyGraph, '測試廠')!.value, 'factory-1', '測試流程')!.value;
  const onChange = vi.fn(); const view = render(<CanvasEditor initial={doc} lifecycle={lifecycle} onChange={onChange} />); openToolGroups();
  return { ...view, onChange, doc };
}

test.each(['deprecated', 'merged'] as const)('toolbox %s disables adding and dragging but preserves existing nodes', state => {
  const initial = addCanvasNode(addLogic(addFactory(emptyGraph, '測試廠')!.value, 'factory-1', '測試流程')!.value, 'graph-1', 'define-form');
  const { onChange } = canvas(nodeLife(state), initial);
  const add = button('加入到畫布：建立表單'); expect(add.disabled).toBe(true);
  const card = add.closest<HTMLElement>('.tool-card')!; expect(card.draggable).toBe(false);
  expect(card.textContent).toContain(state === 'deprecated' ? '已淘汰：改用新版' : '已合併，請改用 匯入資料列');
  expect(add.getAttribute('aria-describedby')).toBe('case-tool-define-form');
  const setData = vi.fn(); fireEvent.dragStart(card, { dataTransfer: { setData } }); expect(setData).not.toHaveBeenCalled();
  fireEvent.click(add); expect(onChange).not.toHaveBeenCalled(); expect(button('建立表單')).toBeTruthy();
});

test('forged drop cannot bypass deprecated action guard', () => {
  const { container, onChange } = canvas(nodeLife('deprecated'));
  fireEvent.drop(container.querySelector('.workflow-canvas')!, { dataTransfer: { getData: () => 'define-form' }, clientX: 10, clientY: 10 });
  expect(onChange).not.toHaveBeenCalled(); expect(screen.getByRole('alert').textContent).toBe('已淘汰：改用新版');
});

test('industry template add paths are disabled when their underlying action is retired', () => {
  const { container, onChange } = canvas(nodeLife('deprecated'));
  const details = container.querySelector<HTMLDetailsElement>('.workflow-tools details')!; details.open = true;
  const buttons = within(details).getAllByRole<HTMLButtonElement>('button', { name: /^加入產業節點/ }); expect(buttons.length).toBeGreaterThan(0);
  for (const add of buttons) { expect(add.disabled).toBe(true); fireEvent.click(add); }
  expect(onChange).not.toHaveBeenCalled();
});

test('suggestion add path is disabled for a retired action', () => {
  const doc = addLogic(addFactory(emptyGraph, '測試廠')!.value, 'factory-1', '測試流程')!.value;
  doc.relations = [{ id: 'relation', kind: 'shared-key', from: { formId: 'f1', fieldId: 'lot' }, to: { formId: 'f2', fieldId: 'lot' }, origin: 'user', confirmed: true }];
  const { onChange } = canvas(nodeLife('deprecated', 'trace-records'), doc);
  const add = button('加入「查詢追溯」節點'); expect(add.disabled).toBe(true); fireEvent.click(add); expect(onChange).not.toHaveBeenCalled();
});

test('offline toolbox has the original enabled buttons and accepts both button and drop additions', () => {
  const { container, onChange } = canvas();
  for (const action of actionCatalog.actions) expect(button(`加入到畫布：${action.name}`).disabled).toBe(false);
  expect(button('加入到畫布：建立表單').closest<HTMLElement>('.tool-card')!.draggable).toBe(true);
  click('加入到畫布：建立表單'); expect(onChange).toHaveBeenCalledTimes(1);
  fireEvent.drop(container.querySelector('.workflow-canvas')!, { dataTransfer: { getData: () => 'import-records' }, clientX: 10, clientY: 10 });
  expect(onChange).toHaveBeenCalledTimes(2);
  const final = onChange.mock.calls[1][0] as AovGraphDocument;
  expect(final.graphs[0].nodes.filter(n => n.kind === 'node').map(n => n.actionId)).toEqual(['define-form', 'import-records']);
});

test('App wires lifecycle into the canvas and an offline refresh restores original tools without losing the flow', async () => {
  let online = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!online) throw new Error('offline');
    return new Response(JSON.stringify(url.endsWith('/lifecycle') ? nodeLife('deprecated') : []));
  }));
  render(<App />);
  const nav = screen.getByRole('navigation', { name: '主要導覽' });
  expect(within(nav).getAllByRole('button').map(b => b.textContent)).toEqual(['首頁', '流程', '案例庫', '發布準備', '資料集', '執行記錄', '系統設定']);
  click('流程'); startLogic(); openToolGroups();
  await waitFor(() => expect(button('加入到畫布：建立表單').disabled).toBe(true));
  click('案例庫'); await screen.findByText('尚無案例，請先建立案例。');
  expect(button('案例庫').getAttribute('aria-current')).toBe('page');
  online = false; click('流程');
  await waitFor(() => expect(button('加入到畫布：建立表單').disabled).toBe(false));
  click('加入到畫布：建立表單'); expect(button('建立表單')).toBeTruthy();
});

// ---- D230: a version made from the canvas ----
function canvasSource() { const { doc, details, forms } = bundleCanvas(); return { graph: doc, details, forms }; }
async function readyWithCanvas(canvas = canvasSource(), client = clientMock()) {
  render(<CaseLibraryPage client={client} canvas={canvas} />);
  await screen.findByRole('button', { name: '版本 2' });
  return { client, canvas };
}
function fillCanvasSave() {
  change('要保存節點細項的生產邏輯', 'g/g'); change(/版本內的專案識別碼/, 'tin-bar');
  change(/修改原因（必填/, '由畫布保存'); change(/作者（必填/, '測試者');
}

// Why: before D230 a person had to produce a bundle file somewhere else to keep a version, so in practice the flow on the
// canvas could not be kept. What is sent must be the canvas itself, built on the version the person was looking at.
test('with a canvas, the flow on it is saved as the next version and what the version leaves out is listed', async () => {
  const { client, canvas } = await readyWithCanvas();
  const source = screen.getByRole('radiogroup', { name: '版本內容的來源' });
  expect(within(source).getByRole<HTMLInputElement>('radio', { name: '目前畫布上的流程' }).checked).toBe(true);
  expect(screen.queryByLabelText('選擇整合包檔')).toBeNull();
  expect(button('保存新版本').disabled).toBe(true);
  fillCanvasSave();
  expect((screen.getByLabelText('版本內的專案名稱') as HTMLInputElement).value).toBe('測試流程');
  click('保存新版本');
  await screen.findByText('已保存版本 3。');
  const [caseId, sent] = client.saveVersion.mock.calls[0];
  expect([caseId, sent.expectedParent, sent.changeReason, sent.author]).toEqual(['a', 2, '由畫布保存', '測試者']);
  expect((await validateAovBundle(sent.content)).ok).toBe(true);
  const bundle = JSON.parse(sent.content) as AovBundle;
  expect(bundle.platform).toEqual(JSON.parse(exportAovGraph(canvas.graph)));
  expect(bundle.aov.meta).toEqual({ id: 'tin-bar', name: '測試流程', version: 1, status: 'published' });
  const losses = screen.getByText('這個版本沒有包含下列內容：').closest('[role=status]')!;
  expect(within(losses as HTMLElement).getAllByRole('listitem').map(li => li.textContent)).toEqual(bundle.migrationReport.map(r => r.summary));
  expect(losses.textContent).toContain('備用料');
});

// Why: a version is the record of a verified flow. A canvas that cannot make a complete bundle must not reach the case
// library at all, and the person needs every missing piece named so one pass over the canvas fixes them.
test('an unfinished canvas is not sent: every reason is listed and nothing is saved', async () => {
  const canvas = canvasSource();
  const { n2: _removed, ...nodes } = canvas.details.nodes;
  const broken = { ...canvas, graph: { ...canvas.graph, graphs: canvas.graph.graphs.map(g => g.id === 'g2' ? { ...g, edges: [] } : g) }, details: { ...canvas.details, nodes } };
  const { client } = await readyWithCanvas(broken);
  fillCanvasSave(); click('保存新版本');
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('未保存');
  expect(within(alert).getAllByRole('listitem').map(li => li.textContent)).toEqual(['流程尚未完成：節點「領料二」尚未接到開始與結束。', '節點「入庫」還沒有設定物料流類別（領料、入庫或出庫）。']);
  expect(client.saveVersion).not.toHaveBeenCalled(); expect(screen.queryByText(/已保存版本/)).toBeNull();
  change('要保存節點細項的生產邏輯', 'g/g2'); expect(screen.queryByRole('alert')).toBeNull();
});

// Why: bundles made elsewhere (and the ones downloaded from this library) must still be storable; adding the canvas as a
// source must not take the file away. An empty canvas offers nothing to choose and says so.
test('the bundle file stays available as the other source, and an empty canvas says there is no flow', async () => {
  const { client } = await readyWithCanvas({ ...canvasSource(), graph: emptyGraph });
  expect(screen.getByText('目前畫布上沒有流程，請先在流程畫布建立工廠與生產邏輯。')).toBeTruthy();
  change(/修改原因（必填/, '原因'); change(/作者（必填/, '作者'); expect(button('保存新版本').disabled).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: '整合包檔' }));
  upload(); click('保存新版本'); await screen.findByText('已保存版本 3。');
  expect(client.saveVersion.mock.calls[0][1].content).toBe('{"bundle":"test"}');
  expect(screen.queryByText('這個版本沒有包含下列內容：')).toBeNull();
});

// ---- D231: finding a case, filtering tool nodes ----
// Why: the library is meant to be used for years; with dozens of cases a person must reach one by its name. Filtering only
// narrows the list: the case being worked on stays open, and "no match" is said in words instead of an empty list.
test('the case list is searched by name without losing the selected case', async () => {
  const client = clientMock(); client.listCases.mockResolvedValue(ok([caseA, caseB, { case_id: 'c', name: 'Tin Bar 入庫', created_at: '2026-11-05', state: 'active' as const, state_reason: null, state_at: null }]));
  await ready(client);
  const names = () => within(screen.getByRole('region', { name: '案例清單' })).getAllByRole('button').map(b => b.textContent).filter(t => t !== '建立案例');
  expect(names()).toEqual(['案例甲', '案例乙', 'Tin Bar 入庫']);
  change('搜尋案例名稱', ' tin '); expect(names()).toEqual(['Tin Bar 入庫']);
  expect(screen.getByText('符合 1 個，共 3 個案例。').getAttribute('role')).toBe('status');
  expect(button('版本 2'), '篩選不會關掉正在看的案例').toBeTruthy();
  change('搜尋案例名稱', '不存在'); expect(names()).toEqual([]);
  expect(screen.getByText('沒有名稱符合的案例，共 3 個案例。')).toBeTruthy();
  change('搜尋案例名稱', ''); expect(names()).toHaveLength(3);
});

// Why: retired and merged nodes pile up over the years; the person deciding what to retire next needs to see only the ones
// still in use, or only the retired ones to bring one back.
test('tool nodes are filtered by their current state', async () => {
  const client = clientMock(); client.lifecycle.mockResolvedValue(ok({ nodes: [...nodeLife('deprecated').nodes, ...nodeLife('merged', 'trace-records').nodes], combos: [] }));
  await ready(client);
  const tools = () => [...document.querySelectorAll('.case-tools h3')].map(h => h.textContent);
  expect(tools()).toHaveLength(actionCatalog.actions.length);
  change('顯示的節點現況', 'deprecated'); expect(tools()).toEqual(['建立表單']);
  change('顯示的節點現況', 'merged'); expect(tools()).toEqual(['查詢追溯']);
  change('顯示的節點現況', 'active'); expect(tools()).toHaveLength(actionCatalog.actions.length - 2); expect(tools()).not.toContain('建立表單');
});

test('a state no node is in says so instead of showing an empty list', async () => {
  await ready();
  change('顯示的節點現況', 'merged');
  expect(screen.getByText('沒有這個現況的節點。').getAttribute('role')).toBe('status');
});

// ---- D233: retiring and restoring a case ----
// Why: a case nobody uses any more must be able to leave the list, but the versions are the record of what was delivered:
// nothing is deleted, the reason is kept, and the way back is always on the screen.
const retiredB = { ...caseB, state: 'retired' as const, state_reason: '客戶已不使用', state_at: '2026-11-20T00:00:00.000Z' };
const listedNames = () => within(screen.getByRole('region', { name: '案例清單' })).getAllByRole('button').map(b => b.textContent).filter(t => t !== '建立案例');
test('a retired case is out of the list until asked for, and is marked when shown', async () => {
  const client = clientMock(); client.listCases.mockResolvedValue(ok([caseA, retiredB]));
  await ready(client);
  expect(listedNames()).toEqual(['案例甲']);
  change('搜尋案例名稱', '案例'); expect(screen.getByText('符合 1 個，共 1 個案例。')).toBeTruthy(); change('搜尋案例名稱', '');
  fireEvent.click(screen.getByLabelText('顯示已淘汰的案例（1 個）'));
  expect(listedNames()).toEqual(['案例甲', '案例乙（已淘汰）']);
});

test('retiring needs a reason, tells the store, and the case stays open with the way back', async () => {
  const client = clientMock(); client.listCases.mockResolvedValue(ok([caseA, caseB]));
  await ready(client);
  const region = () => within(screen.getByRole('region', { name: '淘汰案例' }));
  expect(region().getByRole<HTMLButtonElement>('button', { name: '淘汰此案例' }).disabled).toBe(true);
  expect(region().getByText('淘汰後案例不再出現在清單，也不能保存新版本。案例與版本都不會刪除，之後可以還原。')).toBeTruthy();
  fireEvent.change(region().getByLabelText(/^淘汰原因/), { target: { value: '客戶已不使用' } });
  client.listCases.mockResolvedValue(ok([{ ...caseA, state: 'retired' as const, state_reason: '客戶已不使用', state_at: '2026-11-29T00:00:00.000Z' }, caseB]));
  fireEvent.click(region().getByRole('button', { name: '淘汰此案例' }));
  await waitFor(() => expect(client.retireCase).toHaveBeenCalledExactlyOnceWith('a', '客戶已不使用'));
  expect(await screen.findByText('已淘汰案例「案例甲」，版本仍保留，可以還原。')).toBeTruthy();
  // the case that was just retired is still on the screen: its versions, the reason, and the restore form
  const restore = within(await screen.findByRole('region', { name: '還原案例' }));
  expect(restore.getByText(/此案例已淘汰（2026-11-29T00:00:00.000Z）：客戶已不使用。/)).toBeTruthy();
  expect(await screen.findByRole('button', { name: '版本 2' })).toBeTruthy();
  fillSave(); // everything a save needs is there: only the retirement holds it back
  expect(button('保存新版本').disabled).toBe(true);
  expect(screen.getByText('此案例已淘汰，還原後才能保存新版本。')).toBeTruthy();
  expect(listedNames()).toEqual(['案例乙']);
  fireEvent.change(restore.getByLabelText(/^還原原因/), { target: { value: '恢復使用' } });
  client.listCases.mockResolvedValue(ok([caseA, caseB]));
  fireEvent.click(restore.getByRole('button', { name: '還原此案例' }));
  await waitFor(() => expect(client.restoreCase).toHaveBeenCalledExactlyOnceWith('a', '恢復使用'));
  expect(await screen.findByText('已還原案例「案例甲」。')).toBeTruthy();
  await waitFor(() => expect(listedNames()).toEqual(['案例甲', '案例乙']));
  await screen.findByRole('button', { name: '版本 2' });
  fillSave();
  expect(button('保存新版本').disabled).toBe(false);
});

test('a refusal from the store is shown and nothing changes', async () => {
  const client = clientMock(); client.retireCase.mockResolvedValue(fail('E-BUSY'));
  await ready(client);
  const region = within(screen.getByRole('region', { name: '淘汰案例' }));
  fireEvent.change(region.getByLabelText(/^淘汰原因/), { target: { value: '停用' } });
  fireEvent.click(region.getByRole('button', { name: '淘汰此案例' }));
  expect(await region.findByRole('alert')).toBeTruthy();
  expect(client.listCases).toHaveBeenCalledTimes(1);
  expect(listedNames()).toEqual(['案例甲']);
});

test('when every case is retired the page says so instead of showing an empty list', async () => {
  const client = clientMock(); client.listCases.mockResolvedValue(ok([retiredB]));
  render(<CaseLibraryPage client={client} />);
  expect(await screen.findByText('所有案例都已淘汰。勾選下方選項可以查看與還原。')).toBeTruthy();
  expect(screen.getByText('請從清單選擇案例。')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('顯示已淘汰的案例（1 個）'));
  click('案例乙（已淘汰）');
  expect(await screen.findByRole('region', { name: '還原案例' })).toBeTruthy();
});

// Why: two people can have the page open. What one of them sees must not stay wrong after the other retired the case.
test('a case retired by someone else is read again when this page is refused', async () => {
  const client = clientMock(); client.retireCase.mockResolvedValue(fail('E-CASE-STATE'));
  await ready(client);
  const region = within(screen.getByRole('region', { name: '淘汰案例' }));
  fireEvent.change(region.getByLabelText(/^淘汰原因/), { target: { value: '停用' } });
  client.listCases.mockResolvedValue(ok([{ ...caseA, state: 'retired' as const, state_reason: '別人先淘汰了', state_at: '2026-11-29T00:00:00.000Z' }]));
  fireEvent.click(region.getByRole('button', { name: '淘汰此案例' }));
  expect(await screen.findByText('案例「案例甲」的狀態已被其他人變更，已重新讀取。')).toBeTruthy();
  expect(within(await screen.findByRole('region', { name: '還原案例' })).getByText(/別人先淘汰了/)).toBeTruthy();
});

test('a save refused because the case was retired meanwhile says so and shows the way back', async () => {
  const client = clientMock(); client.saveVersion.mockResolvedValue(fail('E-CASE-RETIRED'));
  await ready(client);
  fillSave();
  client.listCases.mockResolvedValue(ok([{ ...caseA, state: 'retired' as const, state_reason: '別人先淘汰了', state_at: '2026-11-29T00:00:00.000Z' }]));
  click('保存新版本');
  await waitFor(() => expect(client.listCases).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole('region', { name: '還原案例' })).toBeTruthy();
  // the list is read again, which redraws the page: what happened must still be said afterwards
  expect(screen.getByText('案例「案例甲」已被其他人淘汰，這次沒有保存；還原後才能保存新版本。').getAttribute('role')).toBe('status');
});

test('an answer the page cannot read is not blamed only on a service that is down', async () => {
  const client = createCaseStoreClient(async input => new Response(JSON.stringify(String(input).endsWith('/lifecycle') ? initialLife : [{ case_id: 'a', name: '舊服務的案例', created_at: '2026-11-04' }])));
  render(<CaseLibraryPage client={client} />);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('案例庫服務尚未啟動，或服務的版本與這個畫面不符。');
  expect(alert.textContent).toContain('若已啟動，請更新後重新啟動再重試。');
});

// Why: the answer to a retire can arrive after the person opened another case. It must not redraw the page under them.
test('a late refusal for a case that is no longer open does not reload the page', async () => {
  const client = clientMock(); client.listCases.mockResolvedValue(ok([caseA, caseB]));
  const late = deferred<CaseResult<null>>(); client.retireCase.mockReturnValue(late.promise);
  await ready(client);
  const region = within(screen.getByRole('region', { name: '淘汰案例' }));
  fireEvent.change(region.getByLabelText(/^淘汰原因/), { target: { value: '停用' } });
  fireEvent.click(region.getByRole('button', { name: '淘汰此案例' }));
  click('案例乙');
  await screen.findByRole('button', { name: '版本 2' });
  late.resolve(fail('E-CASE-STATE'));
  await new Promise(done => setTimeout(done, 20));
  expect(client.listCases).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/狀態已被其他人變更/)).toBeNull();
});

test('what was said about a refused save is gone once a later save goes through', async () => {
  const client = clientMock(); client.saveVersion.mockResolvedValueOnce(fail('E-CASE-RETIRED'));
  await ready(client);
  fillSave(); click('保存新版本');
  // restored by someone else before the page read the list again: the case is active, the notice is still there
  expect(await screen.findByText(/已被其他人淘汰，這次沒有保存/)).toBeTruthy();
  await screen.findByRole('button', { name: '版本 2' });
  fillSave(); click('保存新版本');
  await screen.findByText('已保存版本 3。');
  expect(screen.queryByText(/已被其他人淘汰，這次沒有保存/)).toBeNull();
});

test('an unreadable answer to a later request is also not blamed only on a stopped service', async () => {
  const client = clientMock(); client.listVersions.mockResolvedValue(fail('E-RESPONSE'));
  render(<CaseLibraryPage client={client} />);
  expect((await screen.findByRole('alert')).textContent).toContain('案例庫服務尚未啟動，或服務的版本與這個畫面不符。');
});

// D242。為什麼重要：案例庫頁是保存版本的另一個入口，與畫布頁共用同一組欄位。沒有物料流的流程在這裡也必須存得進去，
// 而且只在人開啟開關之後；開關不可推動其下的欄位（D239），所以生產邏輯選單留在原位並停用。
// 這一頁的「可否保存」若仍要求選生產邏輯、或開關沒有接到送出的內容，這個測試會失敗。
test('案例庫頁：宣告「這份流程沒有物料流」後不必選生產邏輯，保存的版本帶著這項宣告', async () => {
  const flow = importAovGraph(JSON.stringify(faBefore)).value;
  const { client } = await readyWithCanvas({ graph: flow, details: emptyProjectDetails, forms: emptyFormLibrary });
  change('版本內的專案名稱', 'Form-analysis'); change(/版本內的專案識別碼/, 'form-analysis');
  change(/修改原因（必填/, '初版'); change(/作者（必填/, '測試者');
  const declare = screen.getByRole<HTMLInputElement>('switch', { name: '這份流程沒有物料流' });
  expect(declare.checked, '預設不宣告').toBe(false);
  expect(button('保存新版本').disabled, '沒宣告也沒選生產邏輯時不能保存').toBe(true);
  fireEvent.click(declare);
  const logic = screen.getByLabelText<HTMLSelectElement>('要保存節點細項的生產邏輯');
  expect(logic.disabled).toBe(true);
  expect(logic.selectedOptions[0].textContent).toBe('不適用：已宣告沒有物料流，不保存節點細項');
  expect(button('保存新版本').disabled).toBe(false);
  click('保存新版本');
  await screen.findByText('已保存版本 3。');
  const [caseId, sent] = client.saveVersion.mock.calls[0];
  expect([caseId, sent.expectedParent]).toEqual(['a', 2]);
  const bundle = JSON.parse(sent.content) as AovBundle;
  expect(bundle.migrationReport.map(r => r.sourcePath)).toEqual([NON_MATERIAL_PATH]);
  expect(bundle.aov.nodes).toEqual([]);
  expect(bundle.platform).toEqual(JSON.parse(exportAovGraph(flow)));
  // 關閉開關後回到原本的規則：選單恢復可用，沒選生產邏輯就不能保存。
  fireEvent.click(declare);
  expect(screen.getByLabelText<HTMLSelectElement>('要保存節點細項的生產邏輯').disabled).toBe(false);
  expect(button('保存新版本').disabled).toBe(true);
});
