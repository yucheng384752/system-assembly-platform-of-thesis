import { useState, useEffect, useMemo, useRef, type CSSProperties } from "react";
import { getApiKeyValue, getApiKeyHeaderName } from "../services/auth";
import { TENANT_STORAGE_KEY } from "../services/tenant";
import { EditRecordModal } from "../components/EditRecordModal";
import { EMPTY_FIELDS, columnTitle, editWindowFields, fieldsOf, forSaving, inUse, matchingForms, normalizeField, readColumns, recordsSort, renamed, optionsText, parseOptions, type FieldDef, type FieldType, type FormFields } from "./formFields";
import { PublishCheckPanel } from "./PublishCheckPanel";
import { heldCheck, type PublishCheckResult } from "./publishCheck";

export type { FieldDef, FieldType };

interface FormType {
  id: string;
  code: string;
  name: string;
  sort_order: number;
  schema_version: number | null;
  fields: FieldDef[] | null;
  status?: string | null;               // of the version above: draft, published or retired
  published_version?: number | null;    // the version records are written to; null until the form is published
  has_items?: boolean;                  // a record of this form carries items (several rows of the file under one record)
  item_fields?: FieldDef[] | null;      // the definition of an item, in the format of `fields`; null when there are none
  unique_key_fields?: string[] | null;  // the field keys that together identify a record
  version_fields?: Record<string, string[]> | null;  // the record field keys of each version, by version id (D214)
  in_use?: FormFields["in_use"];        // the version records are written to (D218); the fields above are the latest
}

interface ItemRow {
  id: string;
  row_no: number;
  values: Record<string, unknown>;
}

export interface RecordRow {
  id: string;
  lot_no_raw: string;
  data: Record<string, unknown>;
  created_at: string;
  values?: Record<string, unknown>;   // a published form's record, by field key
  scope_code?: string | null;
  schema_version_id?: string | null;  // the version the record was written under (a published form's record)
}

type SubTab = "schema" | "upload" | "records";
type EditReason = { id: string; code: string; label: string; is_active: boolean };

const FIELD_TYPES: FieldType[] = ["string", "integer", "decimal", "date", "datetime", "boolean"];
const TYPE_LABELS: Record<FieldType, string> = { string: "文字", integer: "整數", decimal: "數值", date: "日期", datetime: "日期時間", boolean: "是否" };

type Notice = { kind: "ok" | "error"; text: string };

// Business wording for a failed request; a missing permission must never look like "nothing happened".
async function failureText(res: Response, fallback: string): Promise<string> {
  if (res.status === 401) return "登入已逾時，請重新登入。";
  if (res.status === 403) return "您的角色沒有這項操作的權限，請洽管理者。";
  const body = await res.json().catch(() => ({}));
  return typeof body.detail === "string" && body.detail ? body.detail : `${fallback}（${res.status}）`;
}

function apiHeaders(extra: Record<string, string> = {}): HeadersInit {
  const tenantId = window.localStorage.getItem(TENANT_STORAGE_KEY) || "";
  const apiKey = getApiKeyValue();
  const h: Record<string, string> = { ...extra };
  if (tenantId) h["X-Tenant-Id"] = tenantId;
  if (apiKey) h[getApiKeyHeaderName()] = apiKey;
  return h;
}

const cell: CSSProperties = { padding: "6px 8px", border: "1px solid #ddd" };
const btn = (color = "#2563eb"): CSSProperties => ({
  padding: "5px 12px", background: color, color: "#fff", border: "none",
  borderRadius: 4, cursor: "pointer", fontSize: 13,
});

// The columns a file must have to be uploaded, one chip per field: the column name of the file, then the field's
// display name when it differs. Shared by the fields of a record and those of an item.
function ImportColumns({ fields }: { fields: FieldDef[] }) {
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {fields.map(f => {
        const column = f.sourceName || f.name;
        const shown = columnTitle(f);
        const bg = f.is_key ? "#dbeafe" : f.required ? "#fef2f2" : "#f3f4f6";
        const border = f.is_key ? "#93c5fd" : f.required ? "#fca5a5" : "#d1d5db";
        return (
          <span key={f.fieldKey ?? f.name} style={{ padding: "2px 8px", background: bg, border: `1px solid ${border}`, borderRadius: 12, fontSize: 12 }}>
            {f.required && <span style={{ color: "#dc2626", marginRight: 2 }}>*</span>}
            {column}
            {f.is_key ? "（識別鍵）" : ""}
            {shown !== column && <span style={{ marginLeft: 4, color: "#4b5563" }}>{shown}</span>}
            <span style={{ marginLeft: 4, color: "#6b7280", fontSize: 10 }}>{TYPE_LABELS[f.type] ?? f.type}</span>
          </span>
        );
      })}
    </div>
  );
}

// The fields of a definition that cannot be changed here, as a plain table.
function ReadOnlyFields({ title, fields, showKey = false }: { title: string; fields: FieldDef[]; showKey?: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ fontWeight: 600, fontSize: 14 }}>{title}</div>
      <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
        <thead>
          <tr style={{ background: "#f9fafb" }}>
            <th style={cell}>顯示名稱</th>
            <th style={cell}>匯入檔欄名</th>
            <th style={cell}>型別</th>
            <th style={{ ...cell, textAlign: "center" }}>必填</th>
            {showKey && <th style={{ ...cell, textAlign: "center" }}>識別鍵</th>}
          </tr>
        </thead>
        <tbody>
          {fields.map(f => (
            <tr key={f.fieldKey ?? f.name}>
              <td style={cell}>{f.label || f.name}</td>
              <td style={cell}>{f.sourceName || f.name}</td>
              <td style={cell}>{TYPE_LABELS[f.type] ?? f.type}</td>
              <td style={{ ...cell, textAlign: "center" }}>{f.required ? "是" : ""}</td>
              {showKey && <td style={{ ...cell, textAlign: "center" }}>{f.is_key ? "是" : ""}</td>}
            </tr>
          ))}
          {fields.length === 0 && (
            <tr><td colSpan={showKey ? 5 : 4} style={{ ...cell, textAlign: "center", color: "#6b7280" }}>沒有欄位</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function FormsPage() {
  const [forms, setForms] = useState<FormType[]>([]);
  const [selected, setSelected] = useState<FormType | null>(null);
  const [subTab, setSubTab] = useState<SubTab>("schema");
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [formQuery, setFormQuery] = useState("");  // the search box above the list of forms

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // create dialog
  const [creating, setCreating] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");

  // schema editor
  const [editFields, setEditFields] = useState<FieldDef[]>([]);
  const [schemaSaving, setSchemaSaving] = useState(false);
  const [schemaErrors, setSchemaErrors] = useState<string[]>([]);
  const [editReasons, setEditReasons] = useState<EditReason[]>([]);
  const [loadingReasons, setLoadingReasons] = useState(true);
  const [reasonLoadFailed, setReasonLoadFailed] = useState(false);
  const [schemaReasonId, setSchemaReasonId] = useState("");

  // upload
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [allowDup, setAllowDup] = useState(false);
  // The scopes the caller may upload a published form into (null until known), and the one chosen when there are several.
  const [uploadScopes, setUploadScopes] = useState<string[] | null>(null);
  const [uploadScope, setUploadScope] = useState("");
  const [uploading, setUploading] = useState(false);
  // imported_records / imported_items: what was written, in one sense for every form (records, and item rows under them).
  // stored_only: columns of the file kept only, not read into a field, because the form was changed (D214).
  const [uploadResult, setUploadResult] = useState<{ imported_records: number; imported_items: number; skipped: number; errors: { row: number; errors: string[] }[]; stored_only?: { column: string; message: string }[] } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  // records
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [editingRecord, setEditingRecord] = useState<RecordRow | null>(null);
  const [shownItems, setShownItems] = useState<{ recordId: string; rows: ItemRow[] } | null>(null);
  const [publishing, setPublishing] = useState(false);
  // The impact check of the draft while the person decides whether to publish it (D214); null when none is open.
  const [pendingCheck, setPendingCheck] = useState<PublishCheckResult | null>(null);
  const PAGE_SIZE = 50;

  async function loadForms() {
    setLoading(true);
    try {
      const res = await fetch("/api/forms", { headers: apiHeaders() });
      if (res.ok) setForms(await res.json());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadForms(); }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/edit/reasons", { headers: apiHeaders() })
      .then(res => (res.ok ? (res.json() as Promise<EditReason[]>) : Promise.reject(res.status)))
      .then(body => { if (!cancelled) setEditReasons(body.filter(r => r.is_active)); })
      .catch(() => { if (!cancelled) { setEditReasons([]); setReasonLoadFailed(true); } })
      .finally(() => { if (!cancelled) setLoadingReasons(false); });
    return () => { cancelled = true; };
  }, []);

  function selectForm(f: FormType) {
    setSelected(f);
    setSubTab("schema");
    setEditFields(fieldsOf(f));
    setSchemaReasonId("");
    setUploadResult(null);
    setUploadFile(null);
    setAllowDup(false);
    setUploadScopes(null);
    setUploadScope("");
    setRecords([]);
    setPage(1);
    setTotal(0);
    setShownItems(null);
    setPendingCheck(null);
  }

  async function createForm() {
    if (!newCode.trim()) return;
    const res = await fetch("/api/forms", {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ code: newCode.trim().toUpperCase(), name: newName.trim() || newCode.trim(), sort_order: 0 }),
    });
    if (res.ok) {
      const created: FormType = await res.json();
      setCreating(false);
      setNewCode(""); setNewName("");
      await loadForms();
      selectForm(created);
      setNotice({ kind: "ok", text: "表單已建立，請接著定義欄位。" });
    } else {
      setNotice({ kind: "error", text: await failureText(res, "建立表單失敗") });
    }
  }

  async function deleteForm(code: string) {
    if (!confirm(`確定刪除表單 ${code} 及其所有紀錄？`)) return;
    const res = await fetch(`/api/forms/${code}`, { method: "DELETE", headers: apiHeaders() });
    if (!res.ok) { setNotice({ kind: "error", text: await failureText(res, "刪除表單失敗") }); return; }
    if (selected?.code === code) setSelected(null);
    setNotice({ kind: "ok", text: "表單已刪除。" });
    loadForms();
  }

  function validateSchema(fields: FieldDef[]): string[] {
    const errs: string[] = [];
    if (fields.length === 0) errs.push("至少需要一個欄位");
    const names = fields.map(f => f.name.trim());
    names.forEach((n, i) => {
      if (!n) errs.push(`第 ${i + 1} 個欄位名稱不可為空`);
      else if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) errs.push(`欄位名稱 "${n}" 只能包含英文字母、數字與底線，且不可以數字開頭`);
    });
    const dupes = names.filter((n, i) => n && names.indexOf(n) !== i);
    if (dupes.length > 0) errs.push(`欄位名稱重複：${[...new Set(dupes)].join("、")}`);
    const keyFields = fields.filter(f => f.is_key);
    if (keyFields.length === 0) errs.push("至少需要勾選一個「識別鍵」欄位（用來判斷重複）");
    return errs;
  }

  async function saveSchema() {
    if (!selected) return;
    const errs = validateSchema(editFields);
    if (!schemaReasonId) errs.push("請選擇編輯原因");
    if (errs.length > 0) { setSchemaErrors(errs); return; }
    setSchemaErrors([]);
    setSchemaSaving(true);
    try {
      const res = await fetch(`/api/forms/${selected.code}/schema`, {
        method: "PUT",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ fields: editFields.map(forSaving), reason_id: schemaReasonId }),
      });
      if (res.ok) {
        const updated: FormType = await res.json();
        setForms(prev => prev.map(f => f.code === updated.code ? updated : f));
        setSelected(updated);
        setEditFields(fieldsOf(updated));
        setSchemaReasonId("");
        setPendingCheck(null);
        setNotice({ kind: "ok", text: `欄位定義已儲存為草稿（版本 ${updated.schema_version ?? "-"}），發布後才會套用到紀錄。` });
      } else {
        setSchemaErrors([await failureText(res, "儲存失敗")]);
      }
    } finally {
      setSchemaSaving(false);
    }
  }

  // Publishing is the only step that changes where records are stored; until then a saved definition is a draft (D209).
  // A change to a published form is checked first (D214): one that only loosens is published at once; one that
  // tightens is shown with the older records that no longer fit and published only once the person confirms it.
  async function publishForm() {
    if (!selected) return;
    setPublishing(true);
    try {
      const res = await fetch(`/api/forms/${selected.code}/publish-check`, { headers: apiHeaders() });
      if (!res.ok) { setNotice({ kind: "error", text: await failureText(res, "檢查發布的影響失敗") }); return; }
      const check: PublishCheckResult = await res.json();
      if (check.tier !== 1) { setPendingCheck(check); return; }
    } finally {
      setPublishing(false);
    }
    await sendPublish(null);
  }

  async function sendPublish(confirm: string | null) {
    if (!selected) return;
    setPublishing(true);
    try {
      const res = await fetch(`/api/forms/${selected.code}/publish`, {
        method: "POST", headers: apiHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({ confirm }),
      });
      if (!res.ok) {
        const body = res.status === 409 ? await res.clone().json().catch(() => ({})) : {};
        const held = heldCheck((body as { detail?: unknown }).detail);
        if (held) {
          // What holds it now, not what was confirmed: the draft, the form or a link changed in between.
          setPendingCheck(held);
          setNotice({ kind: "error", text: ((body as { detail: { message?: string } }).detail.message) ?? "請重新確認後再發布" });
          return;
        }
        setNotice({ kind: "error", text: await failureText(res, "發布失敗") });
        return;
      }
      setPendingCheck(null);
      const done: { version: number } = await res.json();
      const res2 = await fetch("/api/forms", { headers: apiHeaders() });
      if (res2.ok) {
        const all: FormType[] = await res2.json();
        setForms(all);
        const updated = all.find(f => f.code === selected.code);
        if (updated) setSelected(updated);
      }
      setNotice({ kind: "ok", text: `已發布版本 ${done.version}，之後上傳的紀錄依此版本儲存。` });
    } finally {
      setPublishing(false);
    }
  }

  function updateField(idx: number, key: keyof FieldDef, value: unknown) {
    setEditFields(prev => prev.map((f, i) => i === idx ? { ...f, [key]: value } : f));
  }

  function renameField(idx: number, name: string) {
    setEditFields(prev => prev.map((f, i) => i === idx ? renamed(f, name) : f));
  }

  // Limits only make sense on numbers and options on text; the inputs for the other types are not shown.
  function isNumber(f: FieldDef) { return f.type === "integer" || f.type === "decimal"; }

  function addField() {
    setEditFields(prev => [...prev, { name: "", type: "string", label: "", required: false, is_key: false, sourceName: "" }]);
  }

  async function uploadCsv() {
    if (!selected || !uploadFile) return;
    setUploading(true);
    setUploadResult(null);
    try {
      const fd = new FormData();
      fd.append("file", uploadFile);
      // A published form never takes a second record with the same key, so the box is not offered there.
      fd.append("allow_duplicate", String(allowDup && selected.published_version == null));
      if (selected.published_version != null && uploadScope) fd.append("scope_code", uploadScope);
      const res = await fetch(`/api/forms/${selected.code}/upload`, { method: "POST", headers: apiHeaders(), body: fd });
      if (res.ok) { setUploadResult(await res.json()); return; }
      // A published form refuses the whole file and lists the rows; show them instead of a bare status.
      const body = res.status === 409 || res.status === 422 ? await res.clone().json().catch(() => ({})) : {};
      const detail = (body as { detail?: { message?: string; errors?: { row: number; errors: string[] }[] } }).detail;
      if (detail && typeof detail === "object" && Array.isArray(detail.errors)) {
        setUploadResult({ imported_records: 0, imported_items: 0, skipped: 0, errors: detail.errors });
        setNotice({ kind: "error", text: detail.message ?? "上傳失敗" });
      } else {
        setNotice({ kind: "error", text: await failureText(res, "上傳失敗") });
      }
    } finally {
      setUploading(false);
    }
  }

  async function loadRecords(p = page) {
    if (!selected) return;
    if (selected.published_version != null) {
      // A published form's records come from its own table, limited to the caller's data scopes (D209).
      const res = await fetch(`/api/form-records/${selected.id}?limit=${PAGE_SIZE}&offset=${(p - 1) * PAGE_SIZE}&sort=${encodeURIComponent(recordsSort(inUse(selected)))}`,
        { headers: apiHeaders() });
      if (!res.ok) { setNotice({ kind: "error", text: await failureText(res, "讀取紀錄失敗") }); return; }
      const data: { total: number; records: { id: string; created_at: string; scope_code: string | null; schema_version_id: string | null; values: Record<string, unknown> }[] } = await res.json();
      const fields = fieldsOf(inUse(selected));
      setRecords(data.records.map(r => ({
        id: r.id, lot_no_raw: r.scope_code ?? "", created_at: r.created_at, values: r.values, scope_code: r.scope_code,
        schema_version_id: r.schema_version_id,
        // A form that ships with a Kit names its fields by key only; fieldsOf gives each a column name.
        data: Object.fromEntries(fields.filter(f => f.fieldKey).map(f => [f.name, r.values[f.fieldKey as string]])),
      })));
      setTotal(data.total);
      return;
    }
    const res = await fetch(`/api/forms/${selected.code}/records?page=${p}&page_size=${PAGE_SIZE}`, { headers: apiHeaders() });
    if (res.ok) {
      const data = await res.json();
      setRecords(data.records);
      setTotal(data.total);
    }
  }

  useEffect(() => {
    if (subTab === "records" && selected) loadRecords(page);
  }, [subTab, selected, page]);

  // A record of a published form goes into one data scope of the caller. With one there is nothing to ask; with several
  // the person chooses before uploading, since the system will not guess (contract 3.4).
  useEffect(() => {
    if (subTab !== "upload" || !selected || selected.published_version == null || uploadScopes !== null) return;
    let cancelled = false;
    fetch(`/api/forms/${selected.code}/upload-scopes`, { headers: apiHeaders() })
      .then(async res => {
        if (!res.ok) throw new Error(await failureText(res, "讀取資料範圍失敗"));
        return res.json() as Promise<{ scopes: string[] }>;
      })
      .then(body => { if (!cancelled) setUploadScopes(body.scopes); })
      .catch(cause => { if (!cancelled) { setUploadScopes([]); setNotice({ kind: "error", text: cause instanceof Error ? cause.message : "讀取資料範圍失敗" }); } });
    return () => { cancelled = true; };
  }, [subTab, selected, uploadScopes]);

  // The items of one record of a published form, in the order of the file, under the same data scopes as the record.
  async function loadItems(recordId: string) {
    if (!selected) return;
    const res = await fetch(`/api/form-records/${selected.id}/${recordId}/items`, { headers: apiHeaders() });
    if (!res.ok) { setNotice({ kind: "error", text: await failureText(res, "讀取明細失敗") }); return; }
    const data: { items: ItemRow[] } = await res.json();
    setShownItems({ recordId, rows: data.items });
  }

  async function deleteRecord(id: string) {
    if (!selected) return;
    const res = await fetch(`/api/forms/${selected.code}/records/${id}`, { method: "DELETE", headers: apiHeaders() });
    if (!res.ok) { setNotice({ kind: "error", text: await failureText(res, "刪除紀錄失敗") }); return; }
    setNotice({ kind: "ok", text: "紀錄已刪除。" });
    loadRecords(page);
  }

  // drag-drop
  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) setUploadFile(f);
  }

  // The upload page, the record list and the edit window show the version in use, never a draft (D218); only the
  // field editor reads the latest version.
  const recordFields = selected ? fieldsOf(inUse(selected)) : EMPTY_FIELDS;
  const columns = recordFields.map(f => f.name);
  // The edit window reads and shows a record by the same field names as the table above, so that a form whose fields
  // have a key but no name (one that ships with a Kit) shows its current values. Memoized: the window starts over
  // whenever it is handed a new list of fields.
  const editingFields = useMemo(() => {
    if (!selected || !editingRecord) return EMPTY_FIELDS;
    return editWindowFields(inUse(selected), editingRecord.values, editingRecord.schema_version_id);
  }, [selected, editingRecord]);
  const published = selected?.published_version != null;
  // The definition of a form with items comes with the system; this screen can only show it (the route refuses a save).
  const fixedDefinition = Boolean(selected?.has_items);
  const itemFields = (selected?.in_use?.item_fields ?? EMPTY_FIELDS).map(f => normalizeField(f));
  const itemLabels = new Map(itemFields.map(f => [f.fieldKey ?? f.name, f.label || f.name]));

  return (
    <div style={{ display: "flex", height: "100%", minHeight: 0 }}>
      {/* Left panel */}
      <div style={{ width: 220, borderRight: "1px solid #e5e7eb", padding: "12px 8px", display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>表單類型</span>
          <div style={{ display: "flex", gap: 4 }}>
            <button style={btn("#6b7280")} onClick={loadForms} >重新整理</button>
            <button style={btn()} onClick={() => setCreating(true)}>＋</button>
          </div>
        </div>

        {creating && (
          <div style={{ background: "#f9fafb", border: "1px solid #d1d5db", borderRadius: 6, padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
            <input placeholder="代號 (英文大寫)" value={newCode} onChange={e => setNewCode(e.target.value)}
              style={{ padding: "4px 6px", border: "1px solid #d1d5db", borderRadius: 4, fontSize: 13 }} />
            <input placeholder="名稱" value={newName} onChange={e => setNewName(e.target.value)}
              style={{ padding: "4px 6px", border: "1px solid #d1d5db", borderRadius: 4, fontSize: 13 }} />
            <div style={{ display: "flex", gap: 4 }}>
              <button style={btn()} onClick={createForm}>建立</button>
              <button style={btn("#6b7280")} onClick={() => { setCreating(false); setNewCode(""); setNewName(""); }}>取消</button>
            </div>
          </div>
        )}

        {loading ? <span style={{ fontSize: 13, color: "#6b7280" }}>載入中…</span> : null}

        <input type="search" aria-label="搜尋表單" placeholder="搜尋名稱或代號" value={formQuery}
          onChange={e => setFormQuery(e.target.value)}
          style={{ padding: "4px 6px", border: "1px solid #d1d5db", borderRadius: 4, fontSize: 13 }} />
        {!loading && forms.length > 0 && matchingForms(forms, formQuery).length === 0 && (
          <span style={{ fontSize: 13, color: "#6b7280" }}>沒有符合「{formQuery.trim()}」的表單</span>
        )}

        {matchingForms(forms, formQuery).map(f => (
          <div key={f.code}
            style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 8px", borderRadius: 6, cursor: "pointer", background: selected?.code === f.code ? "#eff6ff" : "transparent", border: selected?.code === f.code ? "1px solid #bfdbfe" : "1px solid transparent" }}
            onClick={() => selectForm(f)}
          >
            <div>
              <div style={{ fontWeight: 500, fontSize: 13 }}>{f.name}</div>
              <div style={{ fontSize: 11, color: "#6b7280" }}>{f.code}{f.schema_version ? ` v${f.schema_version}` : ""}</div>
            </div>
            {/* Only a draft can be deleted: a published form keeps its records in a table of its own, and a form that
                ships with the system is not the screen's to remove (the route refuses both). */}
            {f.published_version == null && !f.has_items && (
              <button style={{ background: "none", border: "none", cursor: "pointer", color: "#ef4444", fontSize: 14 }}
                onClick={e => { e.stopPropagation(); deleteForm(f.code); }}>刪除</button>
            )}
          </div>
        ))}
      </div>

      {/* Right panel */}
      <div style={{ flex: 1, padding: 16, display: "flex", flexDirection: "column", gap: 12, minWidth: 0, overflow: "auto" }}>
        {!selected ? (
          <div style={{ color: "#6b7280", margin: "auto" }}>請從左側選擇表單類型</div>
        ) : (
          <>
            <div>
              <div style={{ fontWeight: 700, fontSize: 18 }}>{selected.name} <span style={{ fontWeight: 400, fontSize: 13, color: "#6b7280" }}>({selected.code})</span></div>
            </div>

            {/* Sub-tabs */}
            <div style={{ display: "flex", gap: 4, borderBottom: "1px solid #e5e7eb" }}>
              {(["schema", "upload", "records"] as SubTab[]).map(t => (
                <button key={t}
                  style={{ padding: "6px 14px", border: "none", borderBottom: subTab === t ? "2px solid #2563eb" : "2px solid transparent", background: "none", cursor: "pointer", fontWeight: subTab === t ? 600 : 400, color: subTab === t ? "#2563eb" : "#374151", fontSize: 14 }}
                  onClick={() => setSubTab(t)}
                >
                  {{ schema: "欄位定義", upload: "上傳資料", records: "紀錄查詢" }[t]}
                </button>
              ))}
            </div>

            {/* Schema tab */}
            {subTab === "schema" && fixedDefinition && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 6, padding: "10px 14px", fontSize: 13, color: "#374151" }}>
                  這張表單由系統提供，每筆紀錄帶有明細。欄位定義只能查看，不能在這裡修改或發布。
                  {selected.published_version != null ? `目前使用版本 ${selected.published_version}。` : "尚未發布。"}
                </div>
                <ReadOnlyFields title="紀錄欄位" fields={fieldsOf(selected)} showKey />
                <ReadOnlyFields title="明細欄位（每筆紀錄可有多筆明細）" fields={(selected.item_fields ?? EMPTY_FIELDS).map(f => normalizeField(f))} />
              </div>
            )}
            {subTab === "schema" && !fixedDefinition && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {schemaErrors.length > 0 && (
                  <div style={{ background: "#fef2f2", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px" }}>
                    {schemaErrors.map((e, i) => (
                      <div key={i} style={{ color: "#dc2626", fontSize: 13 }}>{e}</div>
                    ))}
                  </div>
                )}
                <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: "#f9fafb" }}>
                      <th style={cell}>欄位名稱 <span style={{ color: "#6b7280", fontWeight: 400, fontSize: 11 }}>(英文/底線)</span></th>
                      <th style={cell}>顯示名稱 <span style={{ color: "#6b7280", fontWeight: 400, fontSize: 11 }}>(紀錄清單、編輯與訊息都用這個名稱)</span></th>
                      <th style={cell}>CSV 對應欄位 <span style={{ color: "#6b7280", fontWeight: 400, fontSize: 11 }}>(留空＝同欄位名稱)</span></th>
                      <th style={cell}>型別</th>
                      <th style={{ ...cell, textAlign: "center" }}>必填 *</th>
                      <th style={{ ...cell, textAlign: "center" }}>識別鍵</th>
                      <th style={cell}>下限 ／ 上限 <span style={{ color: "#6b7280", fontWeight: 400, fontSize: 11 }}>(數字欄位)</span></th>
                      <th style={cell}>選項 <span style={{ color: "#6b7280", fontWeight: 400, fontSize: 11 }}>(文字欄位，以、分隔)</span></th>
                      <th style={{ ...cell, textAlign: "center" }}>停用</th>
                      <th style={cell}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {editFields.map((f, i) => {
                      const nameInvalid = !f.name.trim() || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(f.name.trim());
                      const nameDupe = editFields.some((o, j) => j !== i && o.name.trim() === f.name.trim() && f.name.trim());
                      const inputBorder = (nameInvalid || nameDupe) ? "1px solid #f87171" : "1px solid #d1d5db";
                      return (
                        <tr key={i} style={{ background: (nameInvalid || nameDupe) ? "#fff5f5" : undefined }}>
                          <td style={cell}>
                            <input value={f.name} onChange={e => { renameField(i, e.target.value); setSchemaErrors([]); }}
                              style={{ width: "100%", padding: "3px 6px", border: inputBorder, borderRadius: 4 }}
                              placeholder="field_name" />
                          </td>
                          <td style={cell}>
                            <input aria-label={`${f.name} 顯示名稱`} value={f.label} onChange={e => updateField(i, "label", e.target.value)}
                              style={{ width: "100%", padding: "3px 6px", border: "1px solid #d1d5db", borderRadius: 4 }}
                              placeholder={f.name || "同欄位名稱"} />
                            {/* A display name kept from an earlier save heads the records: it must be seen to differ. */}
                            {f.label && f.label !== f.name && (
                              <div style={{ fontSize: 11, color: "#6b7280", marginTop: 2 }}>與欄位名稱「{f.name}」不同，表頭與訊息顯示「{f.label}」</div>
                            )}
                          </td>
                          <td style={cell}>
                            <input value={f.sourceName} onChange={e => updateField(i, "sourceName", e.target.value)}
                              style={{ width: "100%", padding: "3px 6px", border: "1px solid #d1d5db", borderRadius: 4 }}
                              placeholder={f.name || "同欄位名稱"} />
                          </td>
                          <td style={cell}>
                            <select value={f.type} onChange={e => updateField(i, "type", e.target.value)}
                              style={{ padding: "3px 6px", border: "1px solid #d1d5db", borderRadius: 4 }}>
                              {FIELD_TYPES.map(t => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
                            </select>
                          </td>
                          <td style={{ ...cell, textAlign: "center" }}>
                            <input type="checkbox" checked={f.required} onChange={e => updateField(i, "required", e.target.checked)} />
                          </td>
                          <td style={{ ...cell, textAlign: "center" }}>
                            <input type="checkbox" checked={f.is_key} onChange={e => updateField(i, "is_key", e.target.checked)} />
                          </td>
                          <td style={cell}>
                            {isNumber(f) && (
                              <div style={{ display: "flex", gap: 4 }}>
                                <input aria-label={`${f.name} 下限`} value={f.min ?? ""} inputMode="decimal" onChange={e => updateField(i, "min", e.target.value)}
                                  style={{ width: 70, padding: "3px 6px", border: "1px solid #d1d5db", borderRadius: 4 }} placeholder="不限" />
                                <input aria-label={`${f.name} 上限`} value={f.max ?? ""} inputMode="decimal" onChange={e => updateField(i, "max", e.target.value)}
                                  style={{ width: 70, padding: "3px 6px", border: "1px solid #d1d5db", borderRadius: 4 }} placeholder="不限" />
                              </div>
                            )}
                          </td>
                          <td style={cell}>
                            {f.type === "string" && (
                              <input aria-label={`${f.name} 選項`} defaultValue={optionsText(f)} key={`${i}-${optionsText(f)}`}
                                onBlur={e => updateField(i, "options", parseOptions(e.target.value))}
                                style={{ width: "100%", padding: "3px 6px", border: "1px solid #d1d5db", borderRadius: 4 }} placeholder="不限" />
                            )}
                          </td>
                          <td style={{ ...cell, textAlign: "center" }}>
                            {/* A key field is how records are told apart, so it cannot be switched off. */}
                            <input type="checkbox" aria-label={`${f.name} 停用`} checked={Boolean(f.disabled)} disabled={f.is_key}
                              onChange={e => updateField(i, "disabled", e.target.checked)} />
                          </td>
                          <td style={cell}>
                            <button style={btn("#ef4444")} onClick={() => setEditFields(prev => prev.filter((_, j) => j !== i))}>移除</button>
                          </td>
                        </tr>
                      );
                    })}
                    {editFields.length === 0 && (
                      <tr><td colSpan={10} style={{ ...cell, textAlign: "center", color: "#9ca3af" }}>尚未定義欄位，請點擊「新增欄位」</td></tr>
                    )}
                  </tbody>
                </table>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <button style={btn("#6b7280")} onClick={addField}>＋ 新增欄位</button>
                  <select value={schemaReasonId} disabled={loadingReasons || editReasons.length === 0}
                    onChange={e => { setSchemaReasonId(e.target.value); setSchemaErrors([]); }}
                    style={{ padding: "5px 8px", border: "1px solid #d1d5db", borderRadius: 4, fontSize: 13 }}>
                    <option value="">選擇編輯原因</option>
                    {editReasons.map(r => <option key={r.id} value={r.id}>{r.label} ({r.code})</option>)}
                  </select>
                  <button style={btn()} onClick={saveSchema} disabled={schemaSaving}>
                    {schemaSaving ? "儲存中…" : "儲存欄位定義"}
                  </button>
                  <button style={btn("#16a34a")} onClick={publishForm} disabled={publishing || selected.status !== "draft"}>
                    {publishing ? "發布中…" : "發布"}
                  </button>
                  <span style={{ fontSize: 12, color: "#374151" }}>
                    {selected.published_version != null ? `目前使用版本 ${selected.published_version}` : "尚未發布"}
                    {selected.status === "draft" ? `；版本 ${selected.schema_version} 為草稿，發布後才會套用` : ""}
                  </span>
                  <span style={{ fontSize: 12, color: "#6b7280" }}>* 必填欄位在 CSV 上傳時若缺少值將報錯；識別鍵用於去重</span>
                </div>
                {pendingCheck && (
                  <PublishCheckPanel check={pendingCheck} busy={publishing}
                    onConfirm={() => sendPublish(pendingCheck.fingerprint)} onCancel={() => setPendingCheck(null)} />
                )}
                {!loadingReasons && editReasons.length === 0 && (
                  <div style={{ fontSize: 12, color: "#d97706" }}>
                    {reasonLoadFailed
                      ? "無法載入編輯原因清單，請稍後再試或聯絡管理者。"
                      : "尚無可用編輯原因，請先由管理者於「編輯原因管理」建立後再儲存欄位定義。"}
                  </div>
                )}
              </div>
            )}

            {/* Upload tab */}
            {subTab === "upload" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {recordFields.length === 0 ? (
                  <div style={{ background: "#fffbeb", border: "1px solid #fbbf24", borderRadius: 6, padding: "10px 14px", fontSize: 13, color: "#92400e" }}>
                    {/* A saved draft is not something records can go to: say so rather than "no fields" (D218). */}
                    {selected.in_use == null
                      ? "這張表單尚未發布，還不能上傳資料。請先在「欄位定義」頁儲存欄位定義，再按「發布」。"
                      : "尚未定義欄位。請先至「欄位定義」分頁建立欄位再上傳 CSV。"}
                  </div>
                ) : (
                  <div>
                    {fixedDefinition && (
                      <div style={{ background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 6, padding: "10px 14px", fontSize: 13, color: "#374151", marginBottom: 8 }}>
                        {`這張表單的每筆紀錄帶有明細。檔案中識別鍵（${recordFields.filter(f => f.is_key).map(columnTitle).join("、")}）相同的各列會合成一筆紀錄，`
                          + "每一列成為這筆紀錄的一筆明細，依檔案順序編號；同一筆紀錄的各列，紀錄欄位的值必須相同。"
                          + "整份檔案全部寫入或全部不寫入；識別鍵已存在的紀錄不會被覆寫，也不會補上明細。"}
                      </div>
                    )}
                    <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 6 }}>
                      {fixedDefinition ? "紀錄欄位的檔案欄名" : "CSV 欄位對應"}（<span style={{ color: "#dc2626" }}>*</span> 必填，標「識別鍵」者為識別鍵）：
                    </div>
                    <ImportColumns fields={readColumns(recordFields)} />
                    {fixedDefinition && (
                      <>
                        <div style={{ fontSize: 12, color: "#6b7280", margin: "8px 0 6px" }}>明細欄位的檔案欄名（每一列一筆明細）：</div>
                        <ImportColumns fields={readColumns(itemFields)} />
                      </>
                    )}
                    {recordFields.some(f => f.required) && (
                      <div style={{ marginTop: 6, fontSize: 12, color: "#dc2626" }}>
                        <span style={{ color: "#dc2626" }}>*</span> 標示欄位為必填，CSV 中對應欄若為空值將計為錯誤
                      </div>
                    )}
                  </div>
                )}

                <div ref={dropRef}
                  onDrop={onDrop} onDragOver={e => e.preventDefault()}
                  onClick={() => fileInputRef.current?.click()}
                  style={{ border: "2px dashed #d1d5db", borderRadius: 8, padding: "32px 16px", textAlign: "center", cursor: "pointer", background: uploadFile ? "#f0fdf4" : "#fafafa" }}
                >
                  <input ref={fileInputRef} type="file" accept=".csv" style={{ display: "none" }}
                    onChange={e => setUploadFile(e.target.files?.[0] ?? null)} />
                  {uploadFile
                    ? <div style={{ color: "#16a34a", fontWeight: 500 }}>已選擇：{uploadFile.name}</div>
                    : <div style={{ color: "#6b7280" }}>拖放 CSV 或點擊選擇檔案</div>
                  }
                </div>

                {!published && (
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
                    <input type="checkbox" checked={allowDup} onChange={e => setAllowDup(e.target.checked)} />
                    允許重複匯入（相同識別鍵）
                  </label>
                )}

                {published && uploadScopes !== null && uploadScopes.length > 1 && (
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
                    資料範圍 <span style={{ color: "#dc2626" }}>*</span>
                    <select value={uploadScope} onChange={e => setUploadScope(e.target.value)}
                      style={{ padding: "4px 8px", border: "1px solid #d1d5db", borderRadius: 4, fontSize: 13 }}>
                      <option value="">請選擇這份檔案的資料範圍</option>
                      {uploadScopes.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </label>
                )}
                {published && uploadScopes !== null && uploadScopes.length === 0 && (
                  <div style={{ fontSize: 13, color: "#dc2626" }}>您的帳號沒有可用的資料範圍，無法上傳，請洽管理者。</div>
                )}

                <button style={btn()} onClick={uploadCsv}
                  disabled={!uploadFile || uploading || recordFields.length === 0
                    || (published && (uploadScopes === null || uploadScopes.length === 0 || (uploadScopes.length > 1 && !uploadScope)))}>
                  {uploading ? "上傳中…" : "開始上傳"}
                </button>

                {uploadResult && (
                  <div style={{ background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 6, padding: 12 }}>
                    <div style={{ fontWeight: 600, marginBottom: 6 }}>上傳結果</div>
                    <div style={{ fontSize: 14, display: "flex", gap: 16 }}>
                      <span style={{ color: "#16a34a" }}>{fixedDefinition
                        ? `匯入：${uploadResult.imported_records} 筆紀錄、${uploadResult.imported_items} 列明細`
                        : `匯入：${uploadResult.imported_records} 筆紀錄`}</span>
                      <span style={{ color: "#d97706" }}>跳過：{uploadResult.skipped}</span>
                      <span style={{ color: uploadResult.errors.length > 0 ? "#dc2626" : "#6b7280" }}>錯誤：{uploadResult.errors.length}</span>
                    </div>
                    {uploadResult.errors.length > 0 && (
                      <ul style={{ marginTop: 8, fontSize: 12, color: "#dc2626" }}>
                        {uploadResult.errors.map(e => (
                          <li key={e.row}>第 {e.row} 列：{e.errors.join("、")}</li>
                        ))}
                      </ul>
                    )}
                    {/* Written, but these columns went into no field: the person must not have to find that out later. */}
                    {(uploadResult.stored_only ?? []).length > 0 && (
                      <div style={{ marginTop: 8, fontSize: 12, color: "#92400e" }}>
                        <div>下列欄位只保存、沒有寫進表單欄位，查詢時看不到：</div>
                        <ul style={{ margin: "4px 0 0" }}>
                          {(uploadResult.stored_only ?? []).map(one => <li key={one.column}>{one.column}：{one.message}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Records tab */}
            {subTab === "records" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 13, color: "#6b7280" }}>共 {total} 筆</span>
                  <button style={btn("#6b7280")} onClick={() => loadRecords(page)}>重新整理</button>
                </div>

                <div style={{ overflowX: "auto" }}>
                  <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
                    <thead>
                      <tr style={{ background: "#f9fafb" }}>
                        <th style={cell}>{published ? "資料範圍" : "識別鍵"}</th>
                        {recordFields.map(f => <th key={f.name} style={cell}>{columnTitle(f)}</th>)}
                        <th style={cell}>建立時間</th>
                        <th style={cell}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {records.map(r => (
                        <tr key={r.id}>
                          <td style={cell}>{r.lot_no_raw}</td>
                          {columns.map(c => <td key={c} style={cell}>{String(r.data[c] ?? "")}</td>)}
                          <td style={cell}>{r.created_at?.slice(0, 19).replace("T", " ")}</td>
                          <td style={cell}>
                            <div style={{ display: "flex", gap: 6 }}>
                              <button style={btn()} onClick={() => setEditingRecord(r)}>編輯</button>
                              {selected.published_version != null && selected.has_items && (
                                <button style={btn("#6b7280")} aria-pressed={shownItems?.recordId === r.id}
                                  onClick={() => (shownItems?.recordId === r.id ? setShownItems(null) : loadItems(r.id))}>
                                  {shownItems?.recordId === r.id ? "收起明細" : "明細"}
                                </button>
                              )}
                              {selected.published_version == null && (
                                <button style={btn("#ef4444")} onClick={() => deleteRecord(r.id)}>刪除</button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                      {records.length === 0 && (
                        <tr><td colSpan={columns.length + 3} style={{ ...cell, textAlign: "center", color: "#6b7280" }}>無紀錄</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {shownItems && (() => {
                  const owner = records.find(r => r.id === shownItems.recordId);
                  const itemColumns = Object.keys(shownItems.rows[0]?.values ?? {});
                  return (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>
                        明細{owner ? `（${columns.map(c => String(owner.data[c] ?? "")).join("／")}）` : ""}
                        <span style={{ fontWeight: 400, fontSize: 13, color: "#6b7280" }}>　共 {shownItems.rows.length} 筆，依檔案順序</span>
                      </div>
                      <div style={{ overflowX: "auto" }}>
                        <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
                          <thead>
                            <tr style={{ background: "#f9fafb" }}>
                              <th style={cell}>序號</th>
                              {itemColumns.map(c => <th key={c} style={cell}>{itemLabels.get(c) ?? c}</th>)}
                            </tr>
                          </thead>
                          <tbody>
                            {shownItems.rows.map(item => (
                              <tr key={item.id}>
                                <td style={cell}>{item.row_no}</td>
                                {itemColumns.map(c => <td key={c} style={cell}>{String(item.values[c] ?? "")}</td>)}
                              </tr>
                            ))}
                            {shownItems.rows.length === 0 && (
                              <tr><td style={{ ...cell, textAlign: "center", color: "#6b7280" }}>這筆紀錄沒有明細</td></tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}

                {total > PAGE_SIZE && (
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <button style={btn("#6b7280")} disabled={page === 1} onClick={() => setPage(p => p - 1)}>上一頁</button>
                    <span style={{ fontSize: 13 }}>{page} / {Math.ceil(total / PAGE_SIZE)}</span>
                    <button style={btn("#6b7280")} disabled={page >= Math.ceil(total / PAGE_SIZE)} onClick={() => setPage(p => p + 1)}>下一頁</button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {notice ? (
        <div role={notice.kind === "error" ? "alert" : "status"}
          style={{ position: "fixed", right: 20, bottom: 20, maxWidth: 360, padding: "10px 14px", borderRadius: 6, color: "#fff", fontSize: 13, zIndex: 50,
            background: notice.kind === "error" ? "#dc2626" : "#16a34a" }}>
          {notice.text}
        </div>
      ) : null}
      {selected && editingRecord ? (
        <EditRecordModal
          tableCode={selected.code}
          formId={selected.published_version != null ? selected.id : undefined}
          fields={editingFields}
          record={editingRecord}
          onClose={() => setEditingRecord(null)}
          onSaved={() => loadRecords(page)}
        />
      ) : null}
    </div>
  );
}
