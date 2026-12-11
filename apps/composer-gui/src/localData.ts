export const fieldTypes = { text: '文字', integer: '整數', decimal: '小數', boolean: '是／否', date: '日期' };
export type FieldType = keyof typeof fieldTypes;
// isKey marks a shared identifier (e.g. lot number) that may link forms (spec 4.2, D19).
// Field rules (D72); which rule applies depends on the type. Dates are ISO 8601 calendar dates, YYYY-MM-DD.
export interface FieldValidation { minimum?: number; maximum?: number; maxLength?: number; allowedValues?: string[]; minimumDate?: string; maximumDate?: string }
// sourceName (D228): the column title as the files write it, only when it is not the name. The name is what people
// read; the title is what an upload is matched by, spaces at either end included.
// layer absent means the record (D255, document version 8); 'item' is a field of the rows under a record, for a form whose rows are one record.
export type FieldLayer = 'record' | 'item';
export interface FormField { id: string; name: string; type: FieldType; required: boolean; isKey: boolean; layer?: FieldLayer; sourceName?: string; validation?: FieldValidation }
export const MAX_SOURCE_NAME = 200;
// What the schema accepts as a column title: something, no line breaks or other control characters. Length in
// characters as the schema counts them (code points), not UTF-16 units.
export const sourceNameOk = (title: string) => title.length > 0 && [...title].length <= MAX_SOURCE_NAME && !/[\u0000-\u001f\u007f]/.test(title);
// The title a field is matched by in a file: the name exactly as the document carries it, not trimmed, because
// that is what the system compares with the file.
export const sourceOf = (field: FormField) => field.sourceName ?? field.name;
export interface FormDraft { id: string; name: string; fields: FormField[] }
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
// Multi-file limits per selection and per Workflow (D25).
export const MAX_FILES = 10;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
export const MAX_FORMS = 50;

function inferType(value: string): FieldType {
  if (/^(true|false)$/i.test(value)) return 'boolean';
  if (/^-?(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value))) return 'integer';
  if (/^-?(0|[1-9]\d*)\.\d+$/.test(value) && Number.isFinite(Number(value))) return 'decimal';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const time = new Date(value).getTime();
    if (Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value) return 'date';
  }
  return 'text';
}

// What the person should know about one sample before trusting what was inferred from it (D227). Field ids and
// counts only: no cell value is kept. Ids, not names, so that a renamed field is still the same field.
export interface SampleReport {
  /** Data rows that held at least one value. */
  rows: number;
  /** Fields whose column title had spaces before or after it in the file; the field name is the title without them,
   *  and the title as written is the field's sourceName where it can be one (D228). */
  paddedTitles: string[];
  /** Fields that hold the same value in more than one row: on its own such a field cannot tell records apart. */
  repeated: string[];
  /** Fields without a value in any row: their type is a guess. */
  empty: string[];
}

export function inferFields(text: string, separator: ',' | '\t'): FormField[] {
  return inferSample(text, separator).fields;
}

// Raw cells exist only during inference. No data rows or samples leave this function.
export function inferSample(text: string, separator: ',' | '\t'): { fields: FormField[]; report: SampleReport } {
  if (text.length > MAX_FILE_BYTES) throw new Error('檔案過大，請使用 2 MB 以下的樣本。');
  text = text.replace(/^\uFEFF/, '');
  let cell = ''; let row: string[] = []; let quoted = false; let closed = false; let rowCount = 0;
  let fields: FormField[] = []; const inferred: (FieldType | undefined)[] = [];
  let padded: boolean[] = []; let seen: Set<string>[] = []; let repeats: boolean[] = []; let filledRows = 0;
  function endCell() {
    row.push(cell); cell = ''; closed = false;
    if (row.length > 100) throw new Error('欄位不可超過 100 個。');
  }
  function endRow() {
    endCell();
    if (rowCount === 0) {
      const headers = row.map(v => v.trim());
      if (headers.some(v => !v || v.length > 100) || new Set(headers).size !== headers.length) throw new Error('第一列須為不重複且非空白的欄位名稱，每個名稱最多 100 字。');
      // Not required until the person says so (D227): a sample shows what some rows hold, not what every file must.
      padded = row.map((title, index) => title !== headers[index]);
      // The title as the file writes it is kept beside the name (D228): it is a column title, not a data value.
      fields = headers.map((name, index) => ({ id: `field-${index + 1}`, name, type: 'text', required: false, isKey: false, ...(padded[index] && sourceNameOk(row[index]) ? { sourceName: row[index] } : {}) }));
      seen = headers.map(() => new Set<string>()); repeats = headers.map(() => false);
    } else {
      if (row.length !== fields.length) throw new Error(`第 ${rowCount + 1} 列的欄位數與標題不一致。`);
      row.forEach((value, index) => {
        const trimmed = value.trim();
        if (!trimmed) return;
        if (seen[index].has(trimmed)) repeats[index] = true; else seen[index].add(trimmed);
        const type = inferType(trimmed); const previous = inferred[index];
        inferred[index] = previous === undefined || previous === type ? type
          : [previous, type].every(t => t === 'integer' || t === 'decimal') ? 'decimal' : 'text';
      });
    }
    if (rowCount > 0 && row.some(value => value.trim())) filledRows++;
    row = []; rowCount++;
    if (rowCount > 10001) throw new Error('樣本不可超過 10000 筆資料。');
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else { quoted = false; closed = true; }
      } else cell += char;
    } else if (char === separator) endCell();
    else if (char === '\n' || char === '\r') { endRow(); if (char === '\r' && text[i + 1] === '\n') i++; }
    else if (char === '"' && cell === '' && !closed) quoted = true;
    else {
      if (closed || char === '"') throw new Error('引號格式不正確，請檢查檔案。');
      cell += char;
    }
  }
  if (quoted) throw new Error('引號未結束，請檢查檔案。');
  if (cell || row.length || closed) endRow();
  if (!fields.length) throw new Error('檔案沒有欄位標題。');
  const names = (flags: boolean[]) => fields.filter((_, index) => flags[index]).map(field => field.id);
  return {
    fields: fields.map((field, index) => ({ ...field, type: inferred[index] ?? 'text' })),
    report: { rows: filledRows, paddedTitles: names(padded), repeated: names(repeats), empty: names(fields.map((_, index) => inferred[index] === undefined)) },
  };
}

// The report in the person's words, one sentence per thing to check. Long lists are cut and say how many there are.
export function sampleNotes(report: SampleReport, fields: FormField[]): string[] {
  // A field deleted since the sample was read is left out.
  const list = (ids: string[]) => { const names = fields.filter(f => ids.includes(f.id)).map(f => f.name); return names.length ? `${names.slice(0, 5).map(name => `「${name}」`).join('、')}${names.length > 5 ? ` 等 ${names.length} 個` : ''}` : ''; };
  const notes = [`型別依這份樣本的 ${report.rows} 筆資料推測，其他檔案的內容可能不同（例如這裡是整數、別的檔案帶小數），請逐欄確認。必填沒有預先勾選，請自行勾選。`];
  if (list(report.empty)) notes.push(`這些欄位在樣本中沒有任何值，型別先設為文字：${list(report.empty)}。`);
  // Told apart by what the field holds now. The report does not keep how the title was written, so a title the
  // person has since replaced by one without spaces is their decision and gets no note.
  const titleOf = (id: string) => fields.find(f => f.id === id)?.sourceName;
  const kept = report.paddedTitles.filter(id => { const title = titleOf(id); return title !== undefined && title !== title.trim(); });
  const lost = report.paddedTitles.filter(id => titleOf(id) === undefined);
  if (list(kept)) notes.push(`這些欄位在檔案裡的欄名前後有空白。欄位名稱已去掉空白，檔案裡的寫法記在「檔案中的欄名」，上傳資料時依那個寫法對應；如果之後的檔案寫法不同，請把那一格改成檔案裡的寫法：${list(kept)}。`);
  if (list(lost)) notes.push(`這些欄位在檔案裡的欄名前後有空白，欄位名稱已去掉空白，「檔案中的欄名」沒有記下檔案裡的寫法；之後上傳資料的檔案若保留空白，欄名會對不上：${list(lost)}。`);
  return notes;
}

export function formError(form: FormDraft): string {
  if (!form.name.trim()) return '請填寫表單名稱。';
  if (form.fields.some(f => !f.name.trim())) return '請填寫每個欄位的名稱。';
  if (new Set(form.fields.map(f => f.name.trim())).size !== form.fields.length) return '欄位名稱不能重複。';
  if (form.fields.some(f => f.sourceName !== undefined && !sourceNameOk(f.sourceName))) return `檔案中的欄名最多 ${MAX_SOURCE_NAME} 字，不可換行。`;
  // Two fields matched by one column of a file would both take its value.
  if (new Set(form.fields.map(sourceOf)).size !== form.fields.length) return '兩個欄位對應到檔案中的同一個欄名。';
  return layerError(form);
}

// The layer rules of the document (D255): the schema only knows the two values; these cross-field rules are checked here.
// Apart from formError so that the screen can show them where they do not move the table the person is working in.
// The wording follows the row of the field table ("識別欄位"), not the system's word for the same thing.
export function layerError(form: FormDraft): string {
  if (form.fields.some(f => f.layer === 'item' && f.isKey)) return '識別欄位必須是紀錄欄位，不能放在明細層。';
  if (form.fields.some(f => f.layer === 'item')) {
    const record = form.fields.filter(f => f.layer !== 'item');
    if (!record.length) return '欄位全部是明細欄位，須至少有一個紀錄欄位。';
    if (!record.some(f => f.isKey)) return '有明細欄位時，須至少有一個識別欄位是紀錄欄位，系統才能把同一個識別值的多列合成一筆紀錄。';
  }
  return '';
}

// reports[i] belongs to forms[i].
export interface UploadResult { forms: Omit<FormDraft, 'id'>[]; reports: SampleReport[]; failures: { file: string; message: string }[] }
// Each file is inferred independently; failures are reported per file, never skipped silently (D25).
// The form name defaults to the file name without extension; the page reminds users to de-identify it (D27).
export async function inferForms(files: File[], existingForms: number): Promise<UploadResult> {
  if (files.length > MAX_FILES) throw new Error(`一次最多選擇 ${MAX_FILES} 個檔案。`);
  if (files.reduce((total, file) => total + file.size, 0) > MAX_TOTAL_BYTES) throw new Error('所選檔案合計不可超過 20 MB。');
  if (existingForms + files.length > MAX_FORMS) throw new Error(`流程最多 ${MAX_FORMS} 張表單，目前已有 ${existingForms} 張。`);
  const result: UploadResult = { forms: [], reports: [], failures: [] };
  for (const file of files) {
    try {
      if (!/\.(csv|tsv)$/i.test(file.name)) throw new Error('請選擇 CSV 或 TSV 檔案。');
      if (file.size > MAX_FILE_BYTES) throw new Error('檔案不可超過 2 MB。');
      const { fields, report } = inferSample(await file.text(), /\.tsv$/i.test(file.name) ? '\t' : ',');
      result.reports.push(report);
      result.forms.push({ name: file.name.replace(/\.(csv|tsv)$/i, '').trim().slice(0, 100) || '未命名表單', fields });
    } catch (failure) {
      result.failures.push({ file: file.name, message: failure instanceof Error ? failure.message : '無法讀取檔案。' });
    }
  }
  return result;
}
