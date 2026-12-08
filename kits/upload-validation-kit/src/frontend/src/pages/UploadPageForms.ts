// The rules of the upload page that need no screen. No JSX and no imports, so they can be tested on their own
// (services/package/tests/upload-page-forms.test.mjs).

// A form as the form list returns it, the part the upload page reads. `in_use` is the version an upload is checked
// against and records are written to; null for a form with drafts only (D218, contract 14). `published_version` is
// set when the form has been published into a table of its own (D209).
export interface ListedForm { code: string; name: string; schema_version: number | null; published_version?: number | null; in_use: FormColumns | null }

export interface RowError { row: number; errors: string[] }

// Only a form an upload can go to: one with a version in use. A form with drafts only has a schema version too, so
// listing by schema version offered it, and the server refused the upload only after a file was chosen and sent.
export function uploadableForms<T extends Pick<ListedForm, 'in_use'>>(forms: T[]): T[] {
  return forms.filter((form) => form.in_use !== null)
}

// A published form takes a file whole or not at all, through the common data entry; a form still on the older records
// is imported row by row. The page must send each to its own route: the row-by-row routes refuse a published form.
export function writesWhole(form: Pick<ListedForm, 'published_version'>): boolean {
  return form.published_version != null
}

// The rows a published form refused a file for, from the body of a 409 or 422. Null when the body is anything else
// (a plain reason, such as a missing required column), which the page then shows as it shows any refusal.
export function refusedRows(body: unknown): { message: string; errors: RowError[] } | null {
  const detail = (body as { detail?: unknown } | null)?.detail
  if (!detail || typeof detail !== 'object') return null
  const { message, errors } = detail as { message?: unknown; errors?: unknown }
  if (!Array.isArray(errors)) return null
  const rows = errors.filter((e): e is RowError => typeof e?.row === 'number' && Array.isArray(e?.errors))
  if (rows.length !== errors.length) return null
  return { message: typeof message === 'string' ? message : '', errors: rows }
}

// D226: which form a file is for, told from its column names, so the person does not have to find the form in a list.

// A field of the version in use, the part that says which column of a file it reads.
export interface FormField { fieldKey?: string; name?: string; sourceName?: string | null; required?: boolean; is_key?: boolean; disabled?: boolean }
export interface FormColumns { fields?: FormField[] | null; item_fields?: FormField[] | null; unique_key_fields?: string[] | null }

// The column names of a CSV text: its first record, as the server's reader names the columns. Quoted names may hold
// commas, line breaks and doubled quotes; empty lines before the record are skipped; names are kept as written, since
// the server compares them exactly.
// Null when the names cannot be told for certain, and then nothing may be chosen from them:
// - the text ends before the record does and is only the beginning of the file (`whole` false), or a quote never closes;
// - a name is empty or appears twice. The server's reader renames such columns ("Unnamed: 1", "a.1"), so the names
//   read here would not be the ones it compares, and a form could look like the only fit when another one is.
export function csvHeader(text: string, whole = true): string[] | null {
  const names: string[] = []
  let cell = ''
  let quoted = false
  let ended = false
  let i = text.charCodeAt(0) === 0xFEFF ? 1 : 0
  while (text[i] === '\n' || text[i] === '\r') i += 1
  for (; i < text.length; i += 1) {
    const ch = text[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (text[i + 1] === '"') { cell += '"'; i += 1 }
      else quoted = false
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === ',') { names.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') { ended = true; break }
    else cell += ch
  }
  names.push(cell)
  if (quoted || (!ended && !whole)) return null
  if (names.length === 1 && names[0] === '') return []
  if (names.includes('') || new Set(names).size !== names.length) return null
  return names
}

// The columns a form reads from a file and the ones a file must have. A field switched off is not read. The column is
// the field's own column name, else the name of the field, else its key.
// Required here: the fields marked required, the key fields, and the fields a record is identified by. This is stricter
// than the server, which on some paths takes a row without a key; a form is not offered on a guess that it would.
function columnsOf(form: FormColumns | null): { all: string[]; required: string[] } {
  const fields = [...(form?.fields ?? []), ...(form?.item_fields ?? [])].filter((field) => !field.disabled)
  const column = (field: FormField) => field.sourceName || field.name || field.fieldKey || ''
  const unique = new Set(form?.unique_key_fields ?? [])
  const needed = (field: FormField) => field.required || field.is_key || (field.fieldKey !== undefined && unique.has(field.fieldKey))
  return {
    all: [...new Set(fields.map(column).filter(Boolean))],
    required: [...new Set(fields.filter(needed).map(column).filter(Boolean))],
  }
}

// The names of a file's columns as the upload of a published form compares them with that form: the same rule as
// file_columns on the server (platform-core-kit, form_data/rows.py), so the page never offers a form on a reading the
// server will not make. A name that differs from a column the form reads only by spaces around it is that column;
// a name the form already reads is not changed, and a name is not changed onto one the file also has.
// The characters Python's str.strip() removes, which is what the server uses. Not String.prototype.trim(): that one
// also removes U+FEFF and leaves U+001C to U+001F and U+0085, so the two would read some headers differently.
const SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'
const EDGE_SPACE = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'g')

// The column names the server takes as the form's own when it reads a file into a published form: of every field that
// is not switched off, its column name, else its key (never its display name, which columnsOf falls back to).
function serverColumns(form: FormColumns | null): Set<string> {
  const fields = [...(form?.fields ?? []), ...(form?.item_fields ?? [])].filter((field) => !field.disabled)
  return new Set(fields.map((field) => field.sourceName || field.fieldKey || '').filter(Boolean))
}

export function fileColumns(header: string[], known: Set<string>): Set<string> {
  const taken = new Set(header)
  const out = new Set<string>()
  for (const name of header) {
    const bare = name.replace(EDGE_SPACE, '')
    if (!known.has(name) && bare !== name && known.has(bare) && !taken.has(bare)) { taken.add(bare); out.add(bare) }
    else out.add(name)
  }
  return out
}

// The forms a file could be for, the likeliest first, and the one to choose when there is no doubt.
// A form fits when the file has every column the form requires and at least one column the form reads. Among those,
// the form that reads more of the file's columns comes first, then the one with fewer columns the file lacks.
// `best` is set only when one form is ahead of all the others; `tied` are the forms that share the lead, which the page
// asks about instead of guessing. This only chooses the entry in the list: the server checks a file against the form it
// is sent to, and cannot know that another form was meant.
export function detectForm<T extends { in_use: FormColumns | null; published_version?: number | null }>(header: string[], forms: T[]): { best: T | null; tied: T[]; fits: T[] } {
  const scored = forms.map((form) => {
    const { all, required } = columnsOf(form.in_use)
    // Only the upload of a published form reads a spaced name as the form's column; the older import compares exactly.
    const present = form.published_version != null ? fileColumns(header, serverColumns(form.in_use)) : new Set(header)
    const read = all.filter((name) => present.has(name)).length
    return { form, read, absent: all.length - read, fits: read > 0 && required.every((name) => present.has(name)) }
  }).filter((entry) => entry.fits).sort((a, b) => b.read - a.read || a.absent - b.absent)
  const tied = scored.filter((entry) => entry.read === scored[0].read && entry.absent === scored[0].absent).map((entry) => entry.form)
  return { best: tied.length === 1 ? tied[0] : null, tied, fits: scored.map((entry) => entry.form) }
}

// What the page does once the column names of a file are known. `mine` is the form the person chose by hand ('' when
// they chose none): it is never replaced, only remarked on. Otherwise the page chooses `code` ('' for none).
// `header` null: the names could not be told for certain, so nothing is chosen from them.
export type Hint = { key: 'detected' | 'detectedOther'; form: string } | { key: 'detectedSeveral'; forms: string; more: number }
  | { key: 'detectedNone' | 'detectedMismatch' | 'detectUnclear' } | null
export function afterDetection<T extends { code: string; name: string; in_use: FormColumns | null }>(
  header: string[] | null, forms: T[], mine: string): { code: string; hint: Hint } {
  const named = (form: T) => `${form.name}（${form.code}）`
  if (header === null) return { code: mine, hint: { key: 'detectUnclear' } }
  const { best, tied, fits } = detectForm(header, forms)
  if (mine) {
    if (best && best.code !== mine) return { code: mine, hint: { key: 'detectedOther', form: named(best) } }
    return { code: mine, hint: fits.some((form) => form.code === mine) ? null : { key: 'detectedMismatch' } }
  }
  if (best) return { code: best.code, hint: { key: 'detected', form: named(best) } }
  if (tied.length) return { code: '', hint: { key: 'detectedSeveral', forms: tied.slice(0, 5).map(named).join('、'), more: Math.max(0, tied.length - 5) } }
  return { code: '', hint: { key: 'detectedNone' } }
}
