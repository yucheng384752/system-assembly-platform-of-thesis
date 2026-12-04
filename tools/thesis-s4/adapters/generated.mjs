// 產出系統（Composer 交付包組裝、安裝後的系統）的轉接層。
//
// 與 source.mjs 提供同一組操作（同樣的名稱、同樣的回傳形狀），情境才能用同一份去比。
//
// 原則（thread 20261112-thesis-form-analysis-reproduction.md 的階段三）：
// - 只翻譯路徑、欄位名稱與身分的帶法；不改寫狀態碼，不補造業務內容。
// - 產出系統沒有對應入口的操作，照來源的路徑與請求送出，回傳實際收到的狀態碼（通常是 404 或 405）。
//   這些地方都標了「產出系統沒有」。
// - 回應的形狀與預期不同時，欄位取不到就是空的，比對會列為不同；不在這裡補值。
// - 例外兩處，都是轉接層自己的判斷，user 尚未核定，結果要連同這兩處一起讀：
//   whoami 的 isAdmin（產出系統沒有這個欄位，這裡以角色推得）、deleteUser（對到停用，不照來源送 DELETE）。
//
// 身分的對應（user 2026-11-12 的決定，同一份 thread「WP-H 設計」）：
//   user          → 內建角色 operator 的帳號 s4_user
//   manager       → 內建角色 manager 的帳號 s4_manager
//   keyAndAccount → 自訂角色 system_admin（入口目錄的全部入口）的帳號 s4_sysadmin
//   keyOnly       → 自訂角色 account_admin（只有使用者管理）的帳號 s4_acctadmin
// 兩個自訂角色與四個帳號由 setup() 以安裝時的管理員建立；產品沒有內建這兩個角色。
//
// 產出系統新建或被重設密碼的帳號必須先改一次密碼才能做其他事。provision() 與 setup() 建立帳號後
// 代它改這一次（來源沒有這一步）；被情境裡的操作建立或重設的帳號不代改，照實留在「必須改密碼」的狀態。
import { randomBytes } from 'node:crypto';
import { createHttp, buildForm } from '../lib/http.mjs';
import { pollUntil, sleep } from '../lib/runner.mjs';
import { HEADERS, inputFiles } from '../lib/synthetic.mjs';

const ZERO_ID = '00000000-0000-0000-0000-000000000000';
// 來源的管理者金鑰標頭。產出系統不重做這個機制；只在「解鎖管理者頁籤」照來源的請求送出時用到。
const ADMIN_HEADER = 'X-Admin-API-Key';

const ACCOUNTS = { user: 's4_user', manager: 's4_manager', keyAndAccount: 's4_sysadmin', keyOnly: 's4_acctadmin' };
// 情境用的身分名稱 → 產出系統的角色名稱
const ROLE_NAMES = { user: 'operator', manager: 'manager', keyAndAccount: 'system_admin', keyOnly: 'account_admin' };
// 產出系統的角色名稱 → 情境比對用的名稱（只翻譯有對應的兩個內建角色，其餘原樣）
const NEUTRAL_ROLE = { operator: 'user', manager: 'manager' };
// 稽核事件的種類 → 產出系統的事件名稱。改密碼在產出系統不寫稽核事件，沿用來源的名稱查（查不到）。
const AUDIT_ACTIONS = { recordEdit: 'records.edit', passwordChange: 'auth.password.change', importCommit: 'import.job.commit.requested' };

const pick = (object, keys) =>
  Object.fromEntries(keys.filter((key) => object && key in object).map((key) => [key, object[key]]));
const sortBy = (list, keyOf) => [...list].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
const detailOf = (body) => (body && typeof body === 'object' ? body.detail : undefined);

// 驗證錯誤訊息 → 與措辭無關的類別（與 source.mjs 相同；Kit 的匯入驗證出自同一份程式）
function errorCategory(message) {
  const text = String(message || '');
  if (/^Missing /i.test(text)) return 'missing';
  if (/^Invalid .* format/i.test(text)) return 'invalid-format';
  if (/numeric/i.test(text)) return 'not-numeric';
  return 'other';
}

function normalizeRecord(record) {
  const type = record.data_type;
  const rows = (record.additional_data?.rows ?? []).map((row) => pick(row, HEADERS[type] ?? []));
  return {
    type,
    lot: record.lot_no,
    productionDate: record.production_date ?? null,
    winders: record.winder_numbers ?? null,
    productId: record.product_id ?? null,
    machine: record.machine_no ?? null,
    mold: record.mold_no ?? null,
    rows,
  };
}

const normalizeRecords = (body) =>
  sortBy((body?.records ?? []).map(normalizeRecord), (r) => `${r.type}|${r.lot}|${r.productId ?? ''}`);

/**
 * @param {{ baseUrl: string, altBaseUrl?: string, adminKey?: string, adminUser?: string, adminPassword?: string, log?: (line: string) => void }} options
 *   adminUser、adminPassword：安裝時建立的管理員與它目前的密碼。還沒改過第一次密碼時，setup() 代它改
 *   （新密碼只存在記憶體，這次執行結束就沒有人知道，所以同一套系統只能跑一次主階段）。不寫入結果。
 *   adminKey：照來源的請求送「解鎖管理者頁籤」時帶的值；產出系統不認得它，任何值皆可。
 */
export function createGeneratedDriver({ baseUrl, altBaseUrl, adminKey = 'S4-no-admin-key-in-this-system', adminUser = 'admin', adminPassword, log = () => {} }) {
  if (!adminPassword) throw new Error('缺少安裝時管理員的密碼（環境變數 S4_ADMIN_PASSWORD）');
  const http = createHttp(baseUrl);
  const altHttp = altBaseUrl ? createHttp(altBaseUrl) : null;
  const files = inputFiles();
  const tokens = {}; // 帳號 → 目前有效的權杖
  const passwords = {}; // 帳號 → 目前的密碼（只存在記憶體，不寫入任何檔案）
  const userIds = {};
  const roleIds = {}; // 產出系統的角色名稱 → 識別碼
  const roleNames = {}; // 識別碼 → 產出系統的角色名稱
  let adminToken = null;

  const newPassword = () => `S4-${randomBytes(12).toString('base64url')}`;
  const bearer = (token) => ({ Authorization: `Bearer ${token}` });

  function requireToken(account) {
    if (!tokens[account]) throw new Error(`帳號 ${account} 還沒有登入取得權杖`);
    return tokens[account];
  }
  // 身分：'anonymous' | 'user' | 'manager' | 'keyAndAccount' | 'keyOnly' | { account: '帳號' }
  function accountOf(role) {
    if (role && typeof role === 'object') return role.account;
    if (ACCOUNTS[role]) return ACCOUNTS[role];
    throw new Error(`身分 ${JSON.stringify(role)} 沒有對應的帳號`);
  }
  function headersFor(role) {
    if (role === 'anonymous') return {};
    if (role && typeof role === 'object') return bearer(requireToken(role.account));
    if (ACCOUNTS[role]) return bearer(requireToken(ACCOUNTS[role]));
    throw new Error(`未知的身分：${JSON.stringify(role)}`);
  }
  const neutralRole = (roleId) => {
    const name = roleNames[roleId] ?? null;
    return name === null ? null : NEUTRAL_ROLE[name] ?? name;
  };
  function roleIdOf(neutral) {
    const id = roleIds[ROLE_NAMES[neutral] ?? neutral];
    if (!id) throw new Error(`產出系統沒有角色 ${neutral}`);
    return id;
  }

  async function loginRaw(client, username, password) {
    const res = await client.post('/api/auth/login', { json: { username, password } });
    if (res.status === 200 && res.body?.access_token) tokens[username] = res.body.access_token;
    return res;
  }

  /** 以管理員建立帳號（密碼只在記憶體）。settle：登入並改掉第一次的密碼，之後才能做其他事。 */
  async function createAccount(username, neutral, { settle = true } = {}) {
    const initial = newPassword();
    const res = await http.post('/api/users', {
      headers: bearer(adminToken),
      json: { username, password: initial, display_name: username, role_id: roleIdOf(neutral) },
    });
    if (res.status !== 201) {
      throw new Error(`建立帳號 ${username} 失敗（${res.status}）：${JSON.stringify(res.body).slice(0, 200)}`);
    }
    userIds[username] = res.body.id;
    passwords[username] = initial;
    if (!settle) return;
    const first = await loginRaw(http, username, initial);
    if (first.status !== 200) throw new Error(`帳號 ${username} 登入失敗（${first.status}）`);
    const next = newPassword();
    const changed = await http.post('/api/auth/change-password', {
      headers: bearer(tokens[username]),
      json: { current_password: initial, new_password: next },
    });
    if (changed.status !== 200 || !changed.body?.access_token) {
      throw new Error(`帳號 ${username} 第一次改密碼失敗（${changed.status}）`);
    }
    passwords[username] = next;
    tokens[username] = changed.body.access_token;
  }

  async function ensureRole(name, displayName, { allScopes, entries }) {
    if (!roleIds[name]) {
      const created = await http.post('/api/roles', {
        headers: bearer(adminToken),
        json: { name, display_name: displayName, is_readonly: false, all_scopes: allScopes },
      });
      if (created.status !== 201) throw new Error(`建立角色 ${name} 失敗（${created.status}）：${JSON.stringify(created.body).slice(0, 200)}`);
      roleIds[name] = created.body.id;
      roleNames[created.body.id] = name;
    }
    const granted = await http.put(`/api/roles/${roleIds[name]}/entry-points`, { headers: bearer(adminToken), json: { entries } });
    if (granted.status !== 200) throw new Error(`設定角色 ${name} 的入口授權失敗（${granted.status}）：${JSON.stringify(granted.body).slice(0, 200)}`);
  }

  async function findRecordId(role, type, lot) {
    const res = await http.get('/api/v2/query/records', { headers: headersFor(role), query: { lot_no: lot, data_type: type } });
    const id = res.body?.records?.[0]?.id;
    if (res.status !== 200 || !id) throw new Error(`找不到 ${type} 批號 ${lot} 的紀錄（${res.status}）`);
    return id;
  }

  const ops = {
    // ---- 登入與身分 ----
    async login(_role, { account, password = 'right', via = 'main' }) {
      const client = via === 'alt' ? altHttp : http;
      if (!client) throw new Error('未執行：需要第二個來源位址（--alt-base-url）');
      const secret = password === 'right' ? passwords[account] ?? newPassword() : 'S4-definitely-wrong-password';
      const res = await loginRaw(client, account, secret);
      return { obs: { status: res.status } };
    },
    async whoami(role) {
      const res = await http.get('/api/auth/me', { headers: headersFor(role) });
      if (res.status !== 200) return { obs: { status: res.status, role: null, isAdmin: null } };
      const name = roleNames[res.body.role_id] ?? null;
      // 例外（待 user 核定）：產出系統沒有「是否持有管理者金鑰」這個欄位，這個值是轉接層以「是否為內建管理員
      // 角色」推得的，不是系統回的。照檔頭的原則應該是 null；改成 null 的話「L-登入與權杖」會由事先定義的
      // 差異變成不同。
      return { obs: { status: 200, role: neutralRole(res.body.role_id), isAdmin: name === 'admin' } };
    },
    async changePassword(role, { oldPassword = 'right', newPassword: kind = 'fresh' }) {
      let account = null;
      try {
        account = accountOf(role);
      } catch {
        // 沒有帳號的身分（未登入）：照樣送出，記錄被拒絕的狀態碼
      }
      const current = (account && passwords[account]) || 'S4-placeholder-old';
      const next = kind === 'same' ? current : kind === 'short' ? 'short' : newPassword();
      const res = await http.post('/api/auth/change-password', {
        headers: headersFor(role),
        json: { current_password: oldPassword === 'right' ? current : 'S4-definitely-wrong-password', new_password: next },
      });
      // 產出系統改密碼成功回 200 並附新權杖（來源回 204）；舊權杖從這一刻起失效。
      if (res.status === 200 && account) {
        passwords[account] = next;
        if (res.body?.access_token) tokens[account] = res.body.access_token;
      }
      return { obs: { status: res.status } };
    },
    // 產出系統沒有：管理者金鑰機制刻意不重做（凍結清單 3.4 第 3 點）。照來源的請求送出，回傳實際的狀態碼。
    async unlockAdmin(_role, { key }) {
      const value = key === 'valid' ? adminKey : 'S4-invalid-admin-key';
      const res = await http.get('/api/auth/bootstrap-status', { headers: { [ADMIN_HEADER]: value } });
      return { obs: { status: res.status } };
    },
    async tokenWorks(_role, { token }) {
      const res = await http.get('/api/auth/me', { headers: bearer(token) });
      return { obs: { status: res.status } };
    },

    // ---- CSV 匯入（路徑與欄位同來源）----
    async createImportJob(role, { table, fileKeys, allowDuplicate = false }) {
      const form = buildForm(
        { table_code: table, allow_duplicate: allowDuplicate },
        fileKeys.map((key) => ({ field: 'files', name: files[key].name, data: files[key].data, type: 'text/csv' })),
      );
      const res = await http.post('/api/v2/import/jobs', { headers: headersFor(role), form });
      const detail = detailOf(res.body);
      const errorCode = detail && typeof detail === 'object' ? detail.error_code ?? null : null;
      return { obs: { status: res.status, errorCode }, ref: res.body?.id ?? ZERO_ID };
    },
    async createImportJobFromText(role, { table, name, text, allowDuplicate = false }) {
      const form = buildForm({ table_code: table, allow_duplicate: allowDuplicate }, [
        { field: 'files', name, data: Buffer.from(text, 'utf8'), type: 'text/csv' },
      ]);
      const res = await http.post('/api/v2/import/jobs', { headers: headersFor(role), form });
      return { obs: { status: res.status }, ref: res.body?.id ?? ZERO_ID };
    },
    async importJobState(role, { job }) {
      const res = await http.get(`/api/v2/import/jobs/${job}`, { headers: headersFor(role) });
      return { obs: { status: res.status, state: res.status === 200 ? String(res.body.status) : null } };
    },
    async waitImportJob(role, { job, until }) {
      const res = await pollUntil(
        () => http.get(`/api/v2/import/jobs/${job}`, { headers: headersFor(role) }),
        (r) => r.status !== 200 || until.includes(String(r.body.status)),
        { what: `匯入工作到達 ${until.join(' 或 ')}` },
      );
      if (res.status !== 200) return { obs: { status: res.status, state: null } };
      return {
        obs: {
          status: 200,
          state: String(res.body.status),
          totalRows: res.body.total_rows ?? null,
          errorCount: res.body.error_count ?? null,
        },
      };
    },
    async importErrors(role, { job }) {
      const res = await http.get(`/api/v2/import/jobs/${job}/errors`, { headers: headersFor(role) });
      const rows = Array.isArray(res.body) ? res.body : [];
      return {
        obs: {
          status: res.status,
          rows: rows.map((row) => ({
            rowIndex: row.row_index,
            errors: (row.errors_json ?? row.errors ?? []).map((e) => ({ field: e.field, category: errorCategory(e.message) })),
          })),
        },
      };
    },
    async commitImportJob(role, { job }) {
      const res = await http.post(`/api/v2/import/jobs/${job}/commit`, { headers: headersFor(role) });
      return { obs: { status: res.status } };
    },
    async cancelImportJob(role, { job }) {
      const res = await http.post(`/api/v2/import/jobs/${job}/cancel`, { headers: headersFor(role) });
      return { obs: { status: res.status, state: res.status === 200 ? String(res.body.status) : null } };
    },

    // ---- PDF 轉 CSV（路徑與欄位同來源）----
    async uploadPdf(role, { fileKey }) {
      const file = files[fileKey];
      const form = buildForm({}, [{ field: 'file', name: file.name, data: file.data, type: 'application/pdf' }]);
      const res = await http.post('/api/upload/pdf', { headers: headersFor(role), form });
      return { obs: { status: res.status }, ref: res.body?.process_id ?? ZERO_ID };
    },
    async convertPdf(role, { pdf }) {
      const res = await http.post(`/api/upload/pdf/${pdf}/convert`, { headers: headersFor(role) });
      return { obs: { status: res.status } };
    },
    async waitPdf(role, { pdf, timeoutMs = 120_000 }) {
      const res = await pollUntil(
        () => http.get(`/api/upload/pdf/${pdf}/convert/status`, { headers: headersFor(role) }),
        (r) => r.status !== 200 || ['COMPLETED', 'FAILED'].includes(String(r.body.status)),
        { what: 'PDF 轉檔結束', timeoutMs },
      );
      if (res.status === 200 && String(res.body.status) === 'COMPLETED') {
        // 與來源相同的等待：標記完成之後才把收卷機編號寫回 CSV，沒有可輪詢的訊號。
        await sleep(1500);
      }
      return {
        obs: {
          status: res.status,
          state: res.status === 200 ? String(res.body.status) : null,
          errorStage: res.body?.error_summary?.stage ?? null,
        },
      };
    },
    async pdfStatus(role, { pdf }) {
      const res = await http.get(`/api/upload/pdf/${pdf}/convert/status`, { headers: headersFor(role) });
      return { obs: { status: res.status } };
    },
    async pdfOutputs(role, { pdf }) {
      const res = await http.get(`/api/upload/pdf/${pdf}/convert/outputs`, {
        headers: headersFor(role),
        query: { include_csv_text: 1 },
      });
      const outputs = res.status === 200 ? res.body.outputs ?? [] : [];
      return {
        obs: {
          status: res.status,
          files: sortBy(
            outputs.map((o) => ({ name: o.filename, csv: String(o.csv_text ?? '').replace(/\r\n/g, '\n') })),
            (o) => o.name,
          ),
        },
        ref: outputs,
      };
    },
    async ingestPdf(role, { pdf }) {
      const res = await http.post(`/api/upload/pdf/${pdf}/convert/ingest`, { headers: headersFor(role) });
      const uploads = res.status === 200 ? res.body.uploads ?? [] : [];
      return {
        obs: {
          status: res.status,
          uploads: sortBy(
            uploads.map((u) => ({
              name: u.filename,
              totalRows: u.total_rows,
              validRows: u.valid_rows,
              invalidRows: u.invalid_rows,
              hasImportJob: Boolean(u.import_job_id),
            })),
            (u) => u.name,
          ),
        },
      };
    },

    // ---- 查詢與追溯（路徑與欄位同來源）----
    async suggestLots(role, { term }) {
      const res = await http.get('/api/v2/query/lots/suggestions', { headers: headersFor(role), query: { term } });
      return { obs: { status: res.status, lots: Array.isArray(res.body) ? [...new Set(res.body)].sort() : [] } };
    },
    async queryRecords(role, { lot, type }) {
      const res = await http.get('/api/v2/query/records', { headers: headersFor(role), query: { lot_no: lot, data_type: type } });
      return { obs: { status: res.status, records: normalizeRecords(res.body) } };
    },
    async queryAdvanced(role, { type, lot, machine, mold, specification, material, winder, dateFrom, dateTo, ngOnly }) {
      const filters = [];
      if (lot) filters.push({ field: 'lot_no', op: 'eq', value: lot });
      if (machine) filters.push({ field: 'machine_no', op: 'all_of', value: [machine] });
      if (mold) filters.push({ field: 'mold_no', op: 'all_of', value: [mold] });
      if (specification) filters.push({ field: 'specification', op: 'all_of', value: [specification] });
      if (material) filters.push({ field: 'material', op: 'all_of', value: [material] });
      if (winder !== undefined) filters.push({ field: 'winder_number', op: 'eq', value: winder });
      if (dateFrom && dateTo) filters.push({ field: 'production_date', op: 'between', value: [dateFrom, dateTo] });
      if (ngOnly && type === 'P2') filters.push({ field: 'slitting_result', op: 'eq', value: 0 });
      if (ngOnly && type === 'P3') filters.push({ field: 'row_data.Finish', op: 'eq', value: '0' });
      const res = await http.post('/api/v2/query/records/dynamic', {
        headers: headersFor(role),
        json: { data_type: type ?? null, filters, page: 1, page_size: 200 },
      });
      return { obs: { status: res.status, records: normalizeRecords(res.body) } };
    },
    async queryOptions(role, { field }) {
      const res = await http.get(`/api/v2/query/options/${field}`, { headers: headersFor(role) });
      return { obs: { status: res.status, values: Array.isArray(res.body) ? [...res.body].sort() : [] } };
    },
    async traceProduct(role, { productId }) {
      const res = await http.get(`/api/traceability/product/${encodeURIComponent(productId)}`, { headers: headersFor(role) });
      if (res.status !== 200) return { obs: { status: res.status } };
      const { p3, p2, p1 } = res.body;
      return {
        obs: {
          status: 200,
          complete: res.body.trace_complete,
          missing: [...(res.body.missing_links ?? [])].sort(),
          p3: p3 ? { lot: p3.lot_no, productId: p3.product_id, sourceWinder: p3.source_winder ?? null } : null,
          p2: p2 ? { lot: p2.lot_no, winder: p2.winder_number } : null,
          p1: p1 ? { lot: p1.lot_no } : null,
        },
      };
    },
    async traceWinder(role, { lot, winder }) {
      const res = await http.get(`/api/traceability/winder/${encodeURIComponent(lot)}/${winder}`, { headers: headersFor(role) });
      if (res.status !== 200) return { obs: { status: res.status } };
      return {
        obs: {
          status: 200,
          p2: res.body.p2 ? { lot: res.body.p2.lot_no, winder: res.body.p2.winder_number } : null,
          p1: res.body.p1 ? { lot: res.body.p1.lot_no } : null,
          p3ProductIds: (res.body.p3_records ?? []).map((r) => r.product_id).sort(),
        },
      };
    },

    // ---- 修改已匯入的紀錄 ----
    // 產出系統沒有：初始化預設原因代碼的入口。照來源的路徑送出。
    async initReasons(role) {
      const res = await http.post('/api/edit/reasons/init', { headers: headersFor(role) });
      return { obs: { status: res.status, codes: Array.isArray(res.body) ? res.body.map((r) => r.code).sort() : [] } };
    },
    // 欄位名稱不同：來源的 reason_code、description 在產出系統是 code、label。
    async listReasons(role) {
      const res = await http.get('/api/edit/reasons', { headers: headersFor(role) });
      return {
        obs: { status: res.status, codes: Array.isArray(res.body) ? res.body.map((r) => r.code).sort() : [] },
        ref: Array.isArray(res.body) ? res.body : [],
      };
    },
    async createReason(role, { code, description }) {
      const res = await http.post('/api/edit/reasons', { headers: headersFor(role), json: { code, label: description } });
      return { obs: { status: res.status }, ref: res.body?.id ?? ZERO_ID };
    },
    async updateReason(role, { reason, description }) {
      const res = await http.patch(`/api/edit/reasons/${reason}`, { headers: headersFor(role), json: { label: description } });
      return { obs: { status: res.status, description: res.status === 200 ? res.body.label : null } };
    },
    // 請求的形狀不同：來源是 { updates, reason_text }；產出系統是 { changes, reason_id }，原因要是已存在且啟用的代碼。
    // reasonText 當作原因代碼去查識別碼；查不到（或沒給）就帶不存在的識別碼，由系統自己回應。
    // lookupAs：用哪個身分查出紀錄與原因代碼；被拒絕的身分查不到，所以由有權限的身分代查。
    async editRecord(role, { type, lot, updates, reasonText, lookupAs = 'manager' }) {
      const id = await findRecordId(lookupAs, type, lot);
      const reasons = await http.get('/api/edit/reasons', { headers: headersFor(lookupAs) });
      const reason = (Array.isArray(reasons.body) ? reasons.body : []).find((r) => r.code === reasonText);
      const res = await http.patch(`/api/edit/records/${type}/${id}`, {
        headers: headersFor(role),
        json: { reason_id: reason?.id ?? ZERO_ID, changes: updates },
      });
      const body = res.status === 200 ? res.body : {};
      return { obs: { status: res.status, lot: body.lot_no_raw ?? null, extras: pick(body.extras ?? {}, Object.keys(updates)) } };
    },
    // 產出系統沒有：單筆紀錄的修改歷史入口。照來源的路徑送出。
    async recordEdits(role, { type, lot, keys, lookupAs = 'manager' }) {
      const id = await findRecordId(lookupAs, type, lot);
      const res = await http.get(`/api/edit/records/${type}/${id}/edits`, { headers: headersFor(role) });
      const edits = Array.isArray(res.body) ? res.body : [];
      return {
        obs: {
          status: res.status,
          count: edits.length,
          latest: edits[0]
            ? {
                reasonText: edits[0].reason_text ?? null,
                before: pick(edits[0].before_json?.extras ?? {}, keys),
                after: pick(edits[0].after_json?.extras ?? {}, keys),
              }
            : null,
        },
      };
    },

    // ---- 分析（路徑與欄位同來源）----
    async analyze(role, { dateFrom, dateTo, stations, productIds = [] }) {
      const res = await http.post('/api/v2/analytics/analyze', {
        headers: headersFor(role),
        json: { start_date: dateFrom ?? null, end_date: dateTo ?? null, product_ids: productIds, stations },
      });
      return { obs: { status: res.status, result: res.status === 200 ? res.body : null } };
    },
    async extractionAnalysis(role, { station, dateFrom, dateTo }) {
      const res = await http.post('/api/v2/analytics/extraction-analysis', {
        headers: headersFor(role),
        json: { product_ids: [], start_date: dateFrom ?? null, end_date: dateTo ?? null, station },
      });
      const body = res.status === 200 ? res.body : {};
      return {
        obs: {
          status: res.status,
          ...pick(body, ['station', 'boundary_count', 'spe_score', 't2_score', 'final_raw_score', 'features_used', 'sample_counts']),
        },
      };
    },
    async complaintAnalysis(role, { productIds }) {
      const res = await http.post('/api/v2/analytics/complaint-analysis', {
        headers: headersFor(role),
        json: { product_ids: productIds, include_basic_stats: true, include_outliers: true },
      });
      if (res.status !== 200) return { obs: { status: res.status } };
      return {
        obs: {
          status: 200,
          requested: res.body.requested_ids,
          mapping: res.body.mapping,
          sourceScope: res.body.source_scope,
          winderDistribution: sortBy(
            (res.body.winder_distribution ?? []).map((w) => ({ name: w.name, count: w.count })),
            (w) => String(w.name),
          ),
        },
      };
    },
    async analysisArtifacts(role) {
      const list = await http.get('/api/v2/analytics/artifacts', { headers: headersFor(role) });
      const entries = Array.isArray(list.body) ? list.body : [];
      const views = {};
      for (const suffix of ['', '/list', '/snapshot']) {
        const res = await http.get(`/api/v2/analytics/artifacts/serialized_events${suffix}`, { headers: headersFor(role) });
        views[suffix || '/'] = res.status;
      }
      const resolve = await http.get('/api/v2/analytics/artifacts/serialized_events/resolve-input', {
        headers: headersFor(role),
        query: { product_ids: '' },
      });
      return {
        obs: {
          status: list.status,
          artifacts: sortBy(entries.map((e) => ({ key: e.key, exists: e.exists })), (e) => e.key),
          views,
          resolveInput: resolve.status,
        },
      };
    },
    // X2（/api/v2/ut/*）產出系統沒有：照來源的路徑送出。
    async externalEndpoints(role, { group }) {
      const paths = {
        X1: ['/api/v2/analytics/flatten?product_ids=none', '/api/v2/analytics/flatten/monthly?year=2050&month=1', '/api/v2/analytics/health'],
        X2: ['/api/v2/ut/flatten?year=2050&month=1&location=P1', '/api/v2/ut/health'],
        X3: ['/api/constants/materials', '/api/constants/slitting-machines', '/api/constants/slitting-machines/1', '/api/constants/all'],
      }[group];
      const statuses = [];
      for (const path of paths) statuses.push((await http.get(path, { headers: headersFor(role) })).status);
      return { obs: { statuses } };
    },

    // ---- 管理 ----
    // 路徑不同：來源 /api/auth/users，產出系統 /api/users；角色以識別碼表示，這裡翻回名稱。
    async listUsers(role) {
      const res = await http.get('/api/users', { headers: headersFor(role) });
      const users = Array.isArray(res.body) ? res.body : [];
      return {
        obs: {
          status: res.status,
          users: sortBy(users.map((u) => ({ username: u.username, role: neutralRole(u.role_id), active: u.is_active })), (u) => u.username),
        },
      };
    },
    async createUser(role, { username, userRole = 'user' }) {
      const password = newPassword();
      const res = await http.post('/api/users', {
        headers: headersFor(role),
        json: { username, password, display_name: username, role_id: roleIdOf(userRole) },
      });
      if (res.status === 201) {
        userIds[username] = res.body.id;
        passwords[username] = password;
      }
      return { obs: { status: res.status } };
    },
    async updateUser(role, { username, changes }) {
      const res = await http.patch(`/api/users/${userIds[username] ?? ZERO_ID}`, {
        headers: headersFor(role),
        json: { ...(changes.role ? { role_id: roleIdOf(changes.role) } : {}), ...(changes.active !== undefined ? { is_active: changes.active } : {}) },
      });
      return { obs: { status: res.status } };
    },
    // 產出系統沒有刪除使用者的入口。來源的「刪除」實際上是停用（清單 M4），所以對到產出系統的停用。
    // 例外（待 user 核定）：這是轉接層的判斷，不是既有決定；另一種做法是照來源送 DELETE（會得到 405）。
    // 現在回 200 的三個欄位（M1-M5 的 delete、PERM-14 的 manager 與 keyAndAccount）是語意對應後才與來源相同。
    async deleteUser(role, { username }) {
      const res = await http.patch(`/api/users/${userIds[username] ?? ZERO_ID}`, { headers: headersFor(role), json: { is_active: false } });
      return { obs: { status: res.status } };
    },
    async resetPassword(role, { username }) {
      const next = newPassword();
      const res = await http.post(`/api/users/${userIds[username] ?? ZERO_ID}/reset-password`, {
        headers: headersFor(role),
        json: { new_password: next },
      });
      if (res.status === 200) passwords[username] = next;
      return { obs: { status: res.status } };
    },
    async systemLogs(role) {
      const call = async (method, path, query) => (await http[method](path, { headers: headersFor(role), query })).status;
      return {
        obs: {
          files: await call('get', '/api/logs/files'),
          view: await call('get', '/api/logs/view/app', { limit: 1 }),
          stats: await call('get', '/api/logs/stats'),
          search: await call('get', '/api/logs/search', { query: 'S4', limit: 1 }),
          download: await call('get', '/api/logs/download/app'),
          cleanup: await call('delete', '/api/logs/cleanup'),
        },
      };
    },
    // 產出系統沒有：站點設定（M7、M8）的入口。照來源的路徑與請求送出。
    async readStations(role, { code }) {
      const get = async (path) => (await http.get(path, { headers: headersFor(role) })).status;
      const list = await http.get('/api/stations', { headers: headersFor(role) });
      return {
        obs: {
          list: list.status,
          codes: Array.isArray(list.body) ? list.body.map((s) => s.code).sort() : [],
          schema: await get(`/api/stations/${code}/schema`),
          fields: await get(`/api/stations/${code}/schema/fields`),
          rules: await get(`/api/stations/${code}/validation-rules`),
          mapping: await get(`/api/stations/${code}/analytics-mapping`),
          links: await get('/api/stations/links'),
          trace: await get('/api/stations/traceability/990101101'),
        },
      };
    },
    async writeStations(role, { code }) {
      const headers = headersFor(role);
      const other = `${code}B`;
      const steps = {};
      const send = async (name, method, path, json) => {
        const res = await http[method](path, { headers, json });
        steps[name] = res.status;
        return res;
      };
      await send('createStation', 'post', '/api/stations', { code, name: `S4 ${code}`, sort_order: 90 });
      await send('createSecondStation', 'post', '/api/stations', { code: other, name: `S4 ${other}`, sort_order: 91 });
      await send('updateStation', 'put', `/api/stations/${code}`, { name: `S4 ${code} renamed` });
      await send('upsertSchema', 'put', `/api/stations/${code}/schema`, {
        record_fields: [{ name: 'lot_no', type: 'string', required: true }],
      });
      const rule = await send('createRule', 'post', '/api/stations/validation-rules', {
        station_code: code,
        field_name: 'lot_no',
        rule_type: 'required',
        rule_config: {},
      });
      const ruleId = rule.body?.id ?? ZERO_ID;
      await send('updateRule', 'put', `/api/stations/validation-rules/${ruleId}`, { is_active: false });
      await send('deleteRule', 'delete', `/api/stations/validation-rules/${ruleId}`);
      const mapping = await send('createMapping', 'post', '/api/stations/analytics-mappings', {
        station_code: code,
        source_path: 'lot_no',
        output_column: 'S4 lot',
        output_order: 1,
      });
      const mappingId = mapping.body?.id ?? ZERO_ID;
      await send('updateMapping', 'put', `/api/stations/analytics-mappings/${mappingId}`, { output_order: 2 });
      await send('deleteMapping', 'delete', `/api/stations/analytics-mappings/${mappingId}`);
      const link = await send('createLink', 'post', '/api/stations/links', {
        from_station_code: code,
        to_station_code: other,
        link_type: 'lot',
      });
      const linkId = link.body?.id ?? ZERO_ID;
      await send('updateLink', 'put', `/api/stations/links/${linkId}`, { sort_order: 5 });
      await send('deleteLink', 'delete', `/api/stations/links/${linkId}`);
      await send('deleteStation', 'delete', `/api/stations/${code}`);
      await send('deleteSecondStation', 'delete', `/api/stations/${other}`);
      return { obs: { steps } };
    },
    // 路徑與回應的形狀不同：來源 /api/audit-events 回清單；產出系統 /api/audit/events 回 { items }。
    // 只回答「這類操作有沒有留下紀錄」，不比事件名稱。
    async auditRecorded(role, { kind }) {
      const action = AUDIT_ACTIONS[kind];
      if (!action) throw new Error(`未知的稽核種類：${kind}`);
      const res = await http.get('/api/audit/events', { headers: headersFor(role), query: { action, limit: 500 } });
      const items = res.status === 200 && Array.isArray(res.body?.items) ? res.body.items : null;
      return { obs: { status: res.status, recorded: items ? items.length > 0 : null } };
    },
  };

  return {
    label: `產出系統 ${baseUrl}`,
    hasAltAddress: Boolean(altHttp),
    /** 取出某帳號目前的權杖（只給「舊權杖是否失效」這類情境用，不得寫入結果） */
    currentToken: (account) => requireToken(account),
    async setup() {
      const signedIn = await http.post('/api/auth/login', { json: { username: adminUser, password: adminPassword } });
      if (signedIn.status !== 200 || !signedIn.body?.access_token) {
        throw new Error(`安裝時的管理員無法登入（POST /api/auth/login 回 ${signedIn.status}）；請確認 S4_ADMIN_USER 與 S4_ADMIN_PASSWORD`);
      }
      adminToken = signedIn.body.access_token;
      if (signedIn.body.must_change_password) {
        const changed = await http.post('/api/auth/change-password', {
          headers: bearer(adminToken),
          json: { current_password: adminPassword, new_password: newPassword() },
        });
        if (changed.status !== 200 || !changed.body?.access_token) throw new Error(`安裝時的管理員第一次改密碼失敗（${changed.status}）`);
        adminToken = changed.body.access_token;
      }
      const roles = await http.get('/api/roles', { headers: bearer(adminToken) });
      if (roles.status !== 200 || !Array.isArray(roles.body)) throw new Error(`讀不到角色清單（${roles.status}）`);
      for (const role of roles.body) {
        roleIds[role.name] = role.id;
        roleNames[role.id] = role.name;
      }
      const directory = await http.get('/api/entry-points', { headers: bearer(adminToken) });
      const keys = (Array.isArray(directory.body) ? directory.body : directory.body?.entryPoints ?? directory.body?.entries ?? [])
        .map((entry) => (typeof entry === 'string' ? entry : entry.key))
        .filter(Boolean);
      if (directory.status !== 200 || keys.length === 0) throw new Error(`讀不到入口目錄（${directory.status}）`);
      // 系統管理者：入口目錄的全部入口，不受資料範圍限制。帳號管理者：只有使用者管理。
      await ensureRole('system_admin', 'S4 系統管理者', { allScopes: true, entries: Object.fromEntries(keys.map((key) => [key, true])) });
      await ensureRole('account_admin', 'S4 帳號管理者', { allScopes: false, entries: { 'entry_permission.user_manage': true } });
      for (const neutral of ['manager', 'user', 'keyAndAccount', 'keyOnly']) await createAccount(ACCOUNTS[neutral], neutral);
      log(`已建立角色 system_admin、account_admin 與帳號 ${Object.values(ACCOUNTS).join('、')}（入口 ${keys.length} 個）`);
    },
    /** 建立情境專用帳號（密碼只在記憶體）。login：登入並改掉第一次的密碼。 */
    async provision(username, role = 'user', { login = true } = {}) {
      await createAccount(username, role, { settle: login });
    },
    async call(role, name, args = {}) {
      const op = ops[name];
      if (!op) throw new Error(`轉接層沒有這個操作：${name}`);
      return op(role, args);
    },
    operations: Object.keys(ops),
  };
}
