// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { applyRecipe, kitMode, probeBackend, PUSH_DEBOUNCE_MS, usePreviewBackend, type Capabilities, type Fetcher, type PreviewState } from './previewBackend';
import { createPreviewApi, describeError, PreviewError } from './live/previewApi';
import { LiveGenericForms } from './live/LiveGenericForms';
import { LiveUpload } from './live/LiveUpload';
import { LiveTrace } from './live/LiveTrace';
import { KitPreview } from './KitPreview';
import { catalog } from './previewCatalog';
import type { Recipe } from '../../../libs/ui-runtime/types';

afterEach(() => { cleanup(); });

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const caps = (over: Partial<Capabilities> = {}): Capabilities => ({ mode: 'recipe', enabledKits: ['generic-forms-kit', 'upload-validation-kit', 'query-traceability-kit', 'analytics-kit'],
  allowed: ['forms.list', 'forms.create', 'forms.records.list', 'upload.file.create', 'upload.status.get', 'query.lot.search', 'query.trace.lot'], denied: [], unavailable: [], warnings: [], ...over });
const live = (over: Partial<PreviewState> = {}): PreviewState => ({ status: 'online', applied: true, capabilities: caps(), ...over });

// D116: the backend only counts when it identifies itself as the preview backend.
describe('probeBackend', () => {
  it('is connected only for a 200 body with preview true and status ok', async () => {
    expect(await probeBackend(() => json({ status: 'ok', preview: true }))).toBe(true);
  });
  it('treats a wrong body, an error status, a network failure and a timeout as offline', async () => {
    expect(await probeBackend(() => json({ status: 'ok' }))).toBe(false);
    expect(await probeBackend(() => json({ status: 'ok', preview: true }, 503))).toBe(false);
    expect(await probeBackend(() => Promise.reject(new TypeError('fail')))).toBe(false);
    const hang: Fetcher = (_url, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    expect(await probeBackend(hang, 20)).toBe(false);
  });
});

// D116/D118: the badge says real preview only when every condition holds; removing any one falls back to mock data.
describe('kitMode', () => {
  it('marks only the kit left out of the image and keeps the others live (D120)', () => {
    const state = live({ capabilities: caps({ unavailable: [{ kit: 'query-traceability-kit', reason: '未納入此映像' }] }) });
    expect(kitMode(state, 'query-traceability-kit')).toMatchObject({ live: false, note: expect.stringContaining('未納入此映像') });
    expect(kitMode(state, 'generic-forms-kit').live).toBe(true);
    expect(kitMode(state, 'upload-validation-kit').live).toBe(true);
  });
  it('is live for a first-batch kit when all four conditions hold', () => {
    for (const kit of ['generic-forms-kit', 'upload-validation-kit', 'query-traceability-kit']) expect(kitMode(live(), kit).live).toBe(true);
  });
  it.each([
    ['backend offline', live({ status: 'offline' })],
    ['still probing', live({ status: 'checking' })],
    ['recipe not applied', live({ applied: false })],
    ['recipe rejected', live({ applied: false, capabilities: undefined, recipeError: '缺少必要功能' })],
    ['kit not enabled', live({ capabilities: caps({ enabledKits: ['analytics-kit'] }) })],
    ['kit unavailable in preview', live({ capabilities: caps({ unavailable: [{ kit: 'generic-forms-kit', reason: '預覽無來源' }] }) })],
    ['required capability closed', live({ capabilities: caps({ allowed: ['forms.list'] }) })],
  ])('falls back to mock data when %s', (_name, state) => { expect(kitMode(state, 'generic-forms-kit').live).toBe(false); });
  it('keeps a kit outside the first batch on mock data even when the backend opens it', () => {
    const mode = kitMode(live(), 'analytics-kit');
    expect(mode.live).toBe(false);
    expect(mode.note).toContain('尚未接上真實資料');
  });
  it('shows the backend reason when the recipe is rejected', () => {
    expect(kitMode(live({ applied: false, capabilities: undefined, recipeError: '缺少必要功能' }), 'generic-forms-kit').note).toContain('缺少必要功能');
  });
});

describe('applyRecipe', () => {
  const recipe = { enabledKits: ['generic-forms-kit'] } as unknown as Recipe;
  it('puts the recipe with the fixed fake admin header and then reads capabilities', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetcher: Fetcher = (url, init) => { calls.push([url, init]); return url.endsWith('/recipe') ? json({ ok: true }) : json({ mode: 'recipe', enabledKits: ['generic-forms-kit'], allowed: ['forms.list'], denied: [], unavailable: [], warnings: [] }); };
    const result = await applyRecipe(recipe, fetcher);
    expect(result.ok && result.capabilities.enabledKits).toEqual(['generic-forms-kit']);
    expect(calls[0][0]).toBe('/preview-api/_preview/recipe');
    expect(calls[0][1]?.method).toBe('PUT');
    expect(new Headers(calls[0][1]?.headers).get('X-Admin-API-Key')).toBe('preview-fake-admin-key');
    expect(calls[1][0]).toBe('/preview-api/_preview/capabilities');
  });
  it('reports the backend reason on 422 and does not read capabilities', async () => {
    const fetcher = vi.fn<Fetcher>(() => json({ detail: '缺少必要功能：platform-core-kit' }, 422));
    const result = await applyRecipe(recipe, fetcher);
    expect(result).toEqual({ ok: false, message: '缺少必要功能：platform-core-kit' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('live screens', () => {
  it('lists forms, creates one only on the button, and shows its records as plain text', async () => {
    const calls: string[] = [];
    const fetcher: Fetcher = (url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url === '/preview-api/api/forms' && init?.method === 'POST') return json({ id: '2', code: 'new', name: '新表單', fields: null }, 201);
      if (url === '/preview-api/api/forms') return json([{ id: '1', code: 'old', name: '舊表單', fields: [{ name: 'a' }] }]);
      return json({ total: 1, records: [{ id: 'r', lot_no_raw: 'L1', data: { note: '<b>x</b>' }, created_at: '' }] });
    };
    render(<LiveGenericForms api={createPreviewApi(fetcher)} />);
    await screen.findByText('舊表單');
    expect(calls).toEqual(['GET /preview-api/api/forms']);
    fireEvent.click(screen.getByRole('button', { name: '檢視資料列：舊表單' }));
    expect(await screen.findByText('<b>x</b>')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('表單代碼'), { target: { value: 'new' } });
    fireEvent.change(screen.getByLabelText('表單名稱'), { target: { value: '新表單' } });
    expect(calls.some(c => c.startsWith('POST'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /建立表單（寫入預覽資料庫/ }));
    await waitFor(() => expect(calls).toContain('POST /preview-api/api/forms'));
    expect(await screen.findByText('已建立表單「新表單」。')).toBeTruthy();
  });
  it('explains an uninitialised preview when the form list answers 404', async () => {
    render(<LiveGenericForms api={createPreviewApi(() => json({ detail: 'No tenant' }, 404))} />);
    expect((await screen.findByRole('alert')).textContent).toContain('預覽資料尚未初始化');
  });
  it('uploads only after the button, then shows counts and validation errors', async () => {
    const calls: string[] = [];
    const fetcher: Fetcher = (url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      return url.endsWith('/status') ? json({ process_id: 'p', status: 'VALIDATED', filename: 'u.csv', total_rows: 2, valid_rows: 0, invalid_rows: 2 })
        : json({ process_id: 'p', total_rows: 2, valid_rows: 0, invalid_rows: 2, sample_errors: [{ row_index: 0, field: 'lot_no', error_code: 'X', message: '批號格式錯誤' }] });
    };
    render(<LiveUpload api={createPreviewApi(fetcher)} />);
    fireEvent.change(screen.getByLabelText('選擇要檢查的檔案'), { target: { files: [new File(['lot_no\nA'], 'u.csv', { type: 'text/csv' })] } });
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /上傳並檢查/ }));
    expect((await screen.findByRole('status')).textContent).toContain('有問題 2 列');
    expect(screen.getByText('批號格式錯誤')).toBeTruthy();
    expect(calls).toEqual(['POST /preview-api/api/upload', 'GET /preview-api/api/upload/p/status']);
  });
  it('looks up a lot and its trace without any write', async () => {
    const methods: string[] = [];
    const fetcher: Fetcher = (url, init) => {
      methods.push(init?.method ?? 'GET');
      return url.includes('/trace/') ? json({ nodes: [{ key: 'k', station_code: 's', station_name: '站一', record: { id: 'r', lot_no_raw: 'L1', data: {}, created_at: null }, depth: 0 }], edges: [] })
        : json([{ station_code: 's', station_name: '站一', records: [{ id: 'r', lot_no_raw: 'L1', data: { v: '1' }, created_at: '' }] }]);
    };
    render(<LiveTrace api={createPreviewApi(fetcher)} />);
    fireEvent.change(screen.getByLabelText('批號'), { target: { value: 'L1' } });
    fireEvent.click(screen.getByRole('button', { name: '查詢批號' }));
    expect(await screen.findByText('第 1 層：站一（L1）')).toBeTruthy();
    expect(methods.every(m => m === 'GET')).toBe(true);
  });
  it('describes errors in business language with the status', () => {
    expect(describeError(new PreviewError(500, 'boom'))).toContain('HTTP 500');
    expect(describeError(new PreviewError(0, '無法連線到預覽後端'))).toBe('無法連線到預覽後端');
  });
});

// D116/D117: the badge in the configurator follows the real connection and recipe state.
describe('KitPreview wiring', () => {
  const recipe: Recipe = { recipeVersion: '1', name: 't', sourceManifest: 'm', database: { engine: 'postgresql' }, enabledKits: ['query-traceability-kit'], selectedSubfeatures: {}, selectedSubfeatureOptions: {}, uiOverrides: {} };
  const capsBody = { mode: 'recipe', enabledKits: ['query-traceability-kit'], allowed: ['query.lot.search', 'query.trace.lot'], denied: [], unavailable: [], warnings: [] };
  const mount = (fetcher: Fetcher) => render(<KitPreview split recipe={recipe} onChange={() => undefined} catalog={catalog} fetcher={fetcher} />);

  it('stays on mock data when the backend is unreachable', async () => {
    mount(() => Promise.reject(new TypeError('offline')));
    await waitFor(() => expect(screen.getByText('預覽後端：未連線')).toBeTruthy());
    expect(screen.getAllByText('模擬資料').length).toBeGreaterThan(0);
    expect(screen.queryByText('真實預覽')).toBeNull();
  });
  it('switches to real preview only after the recipe is applied and the kit is open', async () => {
    const fetcher: Fetcher = url => url.endsWith('/healthz') ? json({ status: 'ok', preview: true }) : url.endsWith('/recipe') ? json({ ok: true }) : json(capsBody);
    mount(fetcher);
    expect((await screen.findAllByText('真實預覽', {}, { timeout: 3000 })).length).toBeGreaterThan(0);
    expect(screen.getByLabelText('批號')).toBeTruthy();
  });
  it('returns to mock data and shows the reason when the backend rejects the recipe', async () => {
    const fetcher: Fetcher = url => url.endsWith('/healthz') ? json({ status: 'ok', preview: true }) : json({ detail: '缺少必要功能' }, 422);
    mount(fetcher);
    expect((await screen.findByText(/缺少必要功能/, {}, { timeout: 3000 })).textContent).toContain('未套用');
    expect(screen.queryByText('真實預覽')).toBeNull();
  });
});

// Audit fixes: a malformed body is an error, not an empty list or a zero (the screens would otherwise show "no data").
describe('previewApi response shapes', () => {
  const api = (body: unknown) => createPreviewApi(() => json(body));
  const malformed = expect.objectContaining({ message: expect.stringContaining('預覽後端回應格式不正確') });
  it.each([
    ['form list is not a list', () => api({ forms: [] }).listForms()],
    ['form without code', () => api([{ id: '1', name: 'x', fields: null }]).listForms()],
    ['form fields is not a list', () => api([{ id: '1', code: 'c', name: 'x', fields: 'a,b' }]).listForms()],
    ['records page without total', () => api({ records: [] }).listRecords('c')],
    ['records is not a list', () => api({ total: 1, records: null }).listRecords('c')],
    ['record data is not an object', () => api({ total: 1, records: [{ id: 'r', lot_no_raw: 'L', data: null, created_at: null }] }).listRecords('c')],
    ['upload counts are text', () => api({ process_id: 'p', total_rows: '2', valid_rows: 0, invalid_rows: 2, sample_errors: [] }).upload(new File(['a'], 'u.csv'))],
    ['upload without sample errors', () => api({ process_id: 'p', total_rows: 2, valid_rows: 0, invalid_rows: 2 }).upload(new File(['a'], 'u.csv'))],
    ['status without status', () => api({ filename: 'u.csv', total_rows: null, valid_rows: null, invalid_rows: null }).uploadStatus('p')],
    ['lot answer is an object', () => api({}).lot('L1')],
    ['trace without edges', () => api({ nodes: [] }).trace('L1')],
    ['trace node without depth', () => api({ nodes: [{ key: 'k', station_code: 's', station_name: '站', record: { id: 'r', lot_no_raw: 'L', data: {}, created_at: null } }], edges: [] }).trace('L1')],
  ])('rejects when %s', async (_name, call) => {
    await expect(call()).rejects.toBeInstanceOf(PreviewError);
    await expect(call()).rejects.toEqual(malformed);
  });
  it('rejects a body that is not JSON', async () => {
    await expect(createPreviewApi(() => Promise.resolve(new Response('<html>', { status: 200 }))).listForms()).rejects.toEqual(malformed);
  });
  it('accepts the nullable fields the contract allows', async () => {
    expect(await api([{ id: '1', code: 'c', name: '表', fields: null }]).listForms()).toEqual([{ id: '1', code: 'c', name: '表', fieldCount: 0 }]);
    expect(await api({ process_id: 'p', status: 'PENDING', filename: 'u.csv', total_rows: null, valid_rows: null, invalid_rows: null, created_at: null }).uploadStatus('p'))
      .toEqual({ status: 'PENDING', filename: 'u.csv', totalRows: 0, validRows: 0, invalidRows: 0 });
    expect((await api({ total: 1, records: [{ id: 'r', lot_no_raw: 'L', data: { n: 3 }, created_at: null }] }).listRecords('c')).records).toEqual([{ id: 'r', lotNo: 'L', data: { n: '3' }, createdAt: '' }]);
  });
  it('shows the format problem on the screen instead of an empty result', async () => {
    render(<LiveTrace api={api({ unexpected: true })} />);
    fireEvent.change(screen.getByLabelText('批號'), { target: { value: 'L1' } });
    fireEvent.click(screen.getByRole('button', { name: '查詢批號' }));
    expect((await screen.findByRole('alert')).textContent).toContain('預覽後端回應格式不正確');
    expect(screen.queryByText('查無此批號的資料。')).toBeNull();
  });
});

type Deferred = { resolve: (r: Response) => void };
const respond = (d: Deferred, body: unknown) => d.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));

describe('LiveTrace request order', () => {
  const lotBody = (lot: string) => [{ station_code: 's', station_name: `站-${lot}`, records: [{ id: lot, lot_no_raw: lot, data: {}, created_at: null }] }];
  const traceBody = { nodes: [], edges: [] };
  it('keeps the latest lookup when an older one answers later, and names the lot of the result', async () => {
    const pending: Record<string, Deferred[]> = {};
    const fetcher: Fetcher = url => {
      const lot = decodeURIComponent(url.split('/').pop() ?? '');
      return new Promise<Response>(resolve => { (pending[lot] ??= []).push({ resolve }); });
    };
    render(<LiveTrace api={createPreviewApi(fetcher)} />);
    const ask = (lot: string) => { fireEvent.change(screen.getByLabelText('批號'), { target: { value: lot } }); fireEvent.click(screen.getByRole('button', { name: '查詢批號' })); };
    ask('OLD'); ask('NEW');
    await waitFor(() => expect(pending.NEW).toHaveLength(2));
    respond(pending.NEW[0], lotBody('NEW')); respond(pending.NEW[1], traceBody);
    expect(await screen.findByText('批號「NEW」的查詢結果')).toBeTruthy();
    respond(pending.OLD[0], lotBody('OLD')); respond(pending.OLD[1], traceBody);
    await new Promise(r => setTimeout(r, 20));
    expect(screen.getByText('批號「NEW」的查詢結果')).toBeTruthy();
    expect(screen.queryByText('站-OLD')).toBeNull();
    expect(screen.getByText('站-NEW')).toBeTruthy();
  });
});

// Scan item 6: a result must belong to the form or file currently chosen, whatever order the answers arrive in.
describe('LiveGenericForms switching forms', () => {
  const formsBody = [{ id: '1', code: 'A', name: '表單A', fields: [] }, { id: '2', code: 'B', name: '表單B', fields: [] }];
  const page = (code: string) => ({ total: 1, records: [{ id: code, lot_no_raw: `批-${code}`, data: {}, created_at: '' }] });
  const setup = () => {
    const pending: Record<string, Deferred[]> = {};
    const fetcher: Fetcher = url => {
      if (url === '/preview-api/api/forms') return json(formsBody);
      const code = decodeURIComponent(url.split('/').at(-2) ?? '');
      return new Promise<Response>(resolve => { (pending[code] ??= []).push({ resolve }); });
    };
    render(<LiveGenericForms api={createPreviewApi(fetcher)} />);
    return pending;
  };
  it('hides the previous form rows and says it is loading while the new form has not answered', async () => {
    const pending = setup();
    fireEvent.click(await screen.findByRole('button', { name: '檢視資料列：表單A' }));
    await waitFor(() => expect(pending.A).toHaveLength(1));
    respond(pending.A[0], page('A'));
    expect(await screen.findByText('批-A')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '檢視資料列：表單B' }));
    expect(screen.queryByText('批-A')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('正在讀取資料列');
    await waitFor(() => expect(pending.B).toHaveLength(1));
    respond(pending.B[0], page('B'));
    expect(await screen.findByText('批-B')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('does not show the earlier answer when the same form is closed and opened again', async () => {
    const pending = setup();
    const toggleA = async () => fireEvent.click(await screen.findByRole('button', { name: '檢視資料列：表單A' }));
    await toggleA();
    await waitFor(() => expect(pending.A).toHaveLength(1));
    respond(pending.A[0], page('A'));
    expect(await screen.findByText('批-A')).toBeTruthy();
    await toggleA(); await toggleA();
    expect(screen.queryByText('批-A')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('正在讀取資料列');
    await waitFor(() => expect(pending.A).toHaveLength(2));
    respond(pending.A[1], { total: 1, records: [{ id: 'A2', lot_no_raw: '批-A-新', data: {}, created_at: '' }] });
    expect(await screen.findByText('批-A-新')).toBeTruthy();
  });
  it('keeps the newer form when the older one answers later', async () => {
    const pending = setup();
    fireEvent.click(await screen.findByRole('button', { name: '檢視資料列：表單A' }));
    fireEvent.click(screen.getByRole('button', { name: '檢視資料列：表單B' }));
    await waitFor(() => expect(pending.B).toHaveLength(1));
    respond(pending.B[0], page('B'));
    expect(await screen.findByText('批-B')).toBeTruthy();
    respond(pending.A[0], page('A'));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.getByText('批-B')).toBeTruthy();
    expect(screen.queryByText('批-A')).toBeNull();
  });
});

describe('LiveUpload changing the file during an upload', () => {
  const uploadBody = (total: number) => ({ process_id: `p${total}`, total_rows: total, valid_rows: total, invalid_rows: 0, sample_errors: [] });
  const setup = () => {
    const uploads: Deferred[] = [];
    const calls: string[] = [];
    const fetcher: Fetcher = (url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/status')) return json({ process_id: 'p', status: 'VALIDATED', filename: 'x.csv', total_rows: 0, valid_rows: 0, invalid_rows: 0 });
      return new Promise<Response>(resolve => { uploads.push({ resolve }); });
    };
    render(<LiveUpload api={createPreviewApi(fetcher)} />);
    const pick = (name: string) => fireEvent.change(screen.getByLabelText('選擇要檢查的檔案'), { target: { files: [new File(['lot_no'], name, { type: 'text/csv' })] } });
    const send = () => fireEvent.click(screen.getByRole('button', { name: /上傳並檢查/ }));
    return { uploads, calls, pick, send };
  };
  it('drops the first file result when it answers after another file was picked', async () => {
    const { uploads, calls, pick, send } = setup();
    pick('a.csv'); send();
    await waitFor(() => expect(uploads).toHaveLength(1));
    pick('b.csv');
    expect((screen.getByRole('button', { name: /上傳並檢查/ }) as HTMLButtonElement).disabled).toBe(false);
    respond(uploads[0], uploadBody(5));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.getByText('已選擇：b.csv')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(calls.some(c => c.endsWith('/status'))).toBe(false);
  });
  it('keeps the second file result when the first upload answers after it', async () => {
    const { uploads, pick, send } = setup();
    pick('a.csv'); send();
    await waitFor(() => expect(uploads).toHaveLength(1));
    pick('b.csv'); send();
    await waitFor(() => expect(uploads).toHaveLength(2));
    respond(uploads[1], uploadBody(7));
    expect((await screen.findByRole('status')).textContent).toContain('共 7 列');
    respond(uploads[0], uploadBody(5));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.getByRole('status').textContent).toContain('共 7 列');
    expect(screen.queryByText(/共 5 列/)).toBeNull();
  });
});

describe('usePreviewBackend recipe writes', () => {
  const recipe = (kit: string): Recipe => ({ recipeVersion: '1', name: 't', sourceManifest: 'm', database: { engine: 'postgresql' }, enabledKits: [kit], selectedSubfeatures: {}, selectedSubfeatureOptions: {}, uiOverrides: {} });
  it('never overlaps writes, sends only the newest waiting Recipe, and takes the state from the last finished write', async () => {
    const puts: { kit: string; reply: Deferred }[] = [];
    let backendKits: string[] = [];
    let inFlight = 0, maxInFlight = 0;
    const fetcher: Fetcher = (url, init) => {
      if (url.endsWith('/healthz')) return json({ status: 'ok', preview: true });
      if (url.endsWith('/capabilities')) return json({ mode: 'recipe', enabledKits: backendKits, allowed: [], denied: [], unavailable: [], warnings: [] });
      const kit = (JSON.parse(String(init?.body)) as Recipe).enabledKits[0];
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<Response>(resolve => { puts.push({ kit, reply: { resolve: r => { inFlight--; backendKits = [kit]; resolve(r); } } }); });
    };
    const { result, rerender } = renderHook(({ r }: { r: Recipe }) => usePreviewBackend(r, true, fetcher), { initialProps: { r: recipe('a-kit') } });
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 3000 });
    rerender({ r: recipe('b-kit') });
    await new Promise(r => setTimeout(r, PUSH_DEBOUNCE_MS + 100));
    rerender({ r: recipe('c-kit') });
    await new Promise(r => setTimeout(r, PUSH_DEBOUNCE_MS + 100));
    expect(puts.map(p => p.kit)).toEqual(['a-kit']); // b and c wait for a instead of racing it
    respond(puts[0].reply, { ok: true });
    await waitFor(() => expect(puts).toHaveLength(2), { timeout: 3000 });
    expect(puts[1].kit).toBe('c-kit'); // b was superseded while waiting and is never sent
    expect(result.current.applied).toBe(false); // a finished, but the screen wants c
    respond(puts[1].reply, { ok: true });
    await waitFor(() => expect(result.current.applied).toBe(true), { timeout: 3000 });
    expect(result.current.capabilities?.enabledKits).toEqual(['c-kit']);
    expect(maxInFlight).toBe(1);
    expect(puts).toHaveLength(2);
  });
  // Scan item 4: leaving the 功能選配 step unmounts the hook while its PUT is still in flight. The screen that mounts on
  // return must queue behind that PUT, or the old Recipe can land on the backend after the new one and undo it while the
  // screen shows the new one as applied.
  it('a write from an unmounted screen still holds back the write of the next screen until it finishes', async () => {
    const puts: { kit: string; reply: Deferred }[] = [];
    let backendKits: string[] = [];
    let inFlight = 0, maxInFlight = 0;
    const fetcher: Fetcher = (url, init) => {
      if (url.endsWith('/healthz')) return json({ status: 'ok', preview: true });
      if (url.endsWith('/capabilities')) return json({ mode: 'recipe', enabledKits: backendKits, allowed: [], denied: [], unavailable: [], warnings: [] });
      const kit = (JSON.parse(String(init?.body)) as Recipe).enabledKits[0];
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<Response>(resolve => { puts.push({ kit, reply: { resolve: r => { inFlight--; backendKits = [kit]; resolve(r); } } }); });
    };
    const first = renderHook(() => usePreviewBackend(recipe('a-kit'), true, fetcher));
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 3000 });
    first.unmount();
    const second = renderHook(() => usePreviewBackend(recipe('b-kit'), true, fetcher));
    await new Promise(r => setTimeout(r, PUSH_DEBOUNCE_MS + 100));
    expect(puts.map(p => p.kit)).toEqual(['a-kit']); // b waits for the old screen's a
    respond(puts[0].reply, { ok: true });
    await waitFor(() => expect(puts).toHaveLength(2), { timeout: 3000 });
    expect(second.result.current.applied).toBe(false); // a finished, but this screen wants b
    respond(puts[1].reply, { ok: true });
    await waitFor(() => expect(second.result.current.applied).toBe(true), { timeout: 3000 });
    expect(second.result.current.capabilities?.enabledKits).toEqual(['b-kit']);
    expect(backendKits).toEqual(['b-kit']);
    expect(maxInFlight).toBe(1);
  });
});
