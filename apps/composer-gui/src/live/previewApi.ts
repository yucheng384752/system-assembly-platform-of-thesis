import { PREVIEW_BASE, type Fetcher } from '../previewBackend';

// Response shapes were measured against the running preview backend (smoke.mjs and the kit routes), not guessed.
export interface FormSummary { id: string; code: string; name: string; fieldCount: number }
export interface FormRecord { id: string; lotNo: string; data: Record<string, string>; createdAt: string }
export interface RecordPage { total: number; records: FormRecord[] }
export interface UploadError { rowIndex: number; field: string; message: string }
export interface UploadResult { processId: string; totalRows: number; validRows: number; invalidRows: number; errors: UploadError[] }
export interface UploadStatus { status: string; filename: string; totalRows: number; validRows: number; invalidRows: number }
export interface LotGroup { stationName: string; records: FormRecord[] }
export interface TraceNode { key: string; stationName: string; lotNo: string; depth: number }
export interface TraceResult { nodes: TraceNode[]; edgeCount: number }

export class PreviewError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
const text = (value: unknown): string => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

// The backend contract (kit routes and their pydantic models) fixes these shapes; a body that does not match is reported, never
// turned into an empty list or a zero. Status 0 means "not an HTTP failure", so describeError shows the message as is.
function malformed(what: string): never { throw new PreviewError(0, `預覽後端回應格式不正確（${what}）`); }
const str = (value: unknown, what: string): string => typeof value === 'string' ? value : malformed(what);
const int = (value: unknown, what: string): number => typeof value === 'number' && Number.isFinite(value) ? value : malformed(what);
const arr = (value: unknown, what: string): unknown[] => Array.isArray(value) ? value : malformed(what);
const obj = (value: unknown, what: string): Record<string, unknown> => isRecord(value) ? value : malformed(what);
// Only fields the contract declares nullable get a default.
const nullableInt = (value: unknown, what: string): number => value === null ? 0 : int(value, what);

function toRecord(value: unknown, what: string): FormRecord {
  const row = obj(value, what);
  const data = Object.fromEntries(Object.entries(obj(row.data, what)).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v) ?? '']));
  return { id: str(row.id, what), lotNo: str(row.lot_no_raw, what), data, createdAt: row.created_at === null ? '' : str(row.created_at, what) };
}
function toForm(value: unknown, what: string): FormSummary {
  const r = obj(value, what);
  const fieldCount = r.fields === null || r.fields === undefined ? 0 : arr(r.fields, what).length; // StationRead.fields defaults to None
  return { id: str(r.id, what), code: str(r.code, what), name: str(r.name, what), fieldCount };
}
const stationName = (x: Record<string, unknown>, what: string): string => str(x.station_name, what) || str(x.station_code, what);

async function detail(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  if (isRecord(body) && typeof body.detail === 'string') return body.detail;
  if (isRecord(body) && Array.isArray(body.detail)) return body.detail.map(d => isRecord(d) ? text(d.msg) : '').filter(Boolean).join('；');
  return '';
}

export function createPreviewApi(fetcher: Fetcher) {
  async function request(path: string, init?: RequestInit): Promise<unknown> {
    let response: Response;
    try { response = await fetcher(`${PREVIEW_BASE}${path}`, init); }
    catch { throw new PreviewError(0, '無法連線到預覽後端'); }
    if (!response.ok) throw new PreviewError(response.status, await detail(response));
    try { return await response.json(); }
    catch { return malformed('不是 JSON'); }
  }
  return {
    async listForms(): Promise<FormSummary[]> {
      return arr(await request('/api/forms'), '表單清單').map(item => toForm(item, '表單清單'));
    },
    async createForm(code: string, name: string): Promise<FormSummary> {
      return toForm(await request('/api/forms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, name }) }), '建立的表單');
    },
    async listRecords(code: string): Promise<RecordPage> {
      const r = obj(await request(`/api/forms/${encodeURIComponent(code)}/records`), '資料列');
      return { total: int(r.total, '資料列'), records: arr(r.records, '資料列').map(row => toRecord(row, '資料列')) };
    },
    async upload(file: File): Promise<UploadResult> {
      const form = new FormData(); form.append('file', file, file.name);
      const r = obj(await request('/api/upload', { method: 'POST', body: form }), '上傳結果');
      const w = '上傳結果';
      return { processId: str(r.process_id, w), totalRows: int(r.total_rows, w), validRows: int(r.valid_rows, w), invalidRows: int(r.invalid_rows, w),
        errors: arr(r.sample_errors, w).map(e => { const x = obj(e, w); return { rowIndex: int(x.row_index, w), field: str(x.field, w), message: str(x.message, w) }; }) };
    },
    async uploadStatus(processId: string): Promise<UploadStatus> {
      const x = obj(await request(`/api/upload/${encodeURIComponent(processId)}/status`), '處理狀態');
      const w = '處理狀態';
      return { status: str(x.status, w), filename: str(x.filename, w), totalRows: nullableInt(x.total_rows, w), validRows: nullableInt(x.valid_rows, w), invalidRows: nullableInt(x.invalid_rows, w) };
    },
    async lot(lotNo: string): Promise<LotGroup[]> {
      return arr(await request(`/api/v2/query/lot/${encodeURIComponent(lotNo)}`), '批號查詢結果').map(g => {
        const x = obj(g, '批號查詢結果'); return { stationName: stationName(x, '批號查詢結果'), records: arr(x.records, '批號查詢結果').map(row => toRecord(row, '批號查詢結果')) };
      });
    },
    async trace(lotNo: string): Promise<TraceResult> {
      const x = obj(await request(`/api/v2/query/trace/${encodeURIComponent(lotNo)}`), '追溯結果');
      const w = '追溯結果';
      return { edgeCount: arr(x.edges, w).length, nodes: arr(x.nodes, w).map(n => {
        const y = obj(n, w); return { key: str(y.key, w), stationName: stationName(y, w), lotNo: toRecord(y.record, w).lotNo, depth: int(y.depth, w) };
      }) };
    },
  };
}
export type PreviewApi = ReturnType<typeof createPreviewApi>;

// Business-language error text; status stays visible so a failure can be traced.
export function describeError(error: unknown, notFound = '找不到對應的資料'): string {
  if (!(error instanceof PreviewError)) return '發生未預期的錯誤';
  if (error.status === 0) return error.message;
  if (error.status === 404) return `${notFound}（HTTP 404）${error.message ? `：${error.message}` : ''}`;
  return `預覽後端無法完成這個操作（HTTP ${error.status}）${error.message ? `：${error.message}` : ''}`;
}
export const INIT_HINT = '預覽資料尚未初始化：請先在預覽後端執行種子指令（docker compose ... exec -T backend python -m app.preview_seed）。';
