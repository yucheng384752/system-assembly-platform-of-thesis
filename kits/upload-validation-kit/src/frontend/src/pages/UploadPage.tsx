import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { getApiKeyHeaderName, getApiKeyValue } from '../services/auth'
import '../styles/upload-import.css'
import { afterDetection, csvHeader, refusedRows, uploadableForms, writesWhole, type Hint, type ListedForm, type RowError } from './UploadPageForms'

// A form still on the older records: rows are judged one by one, the good ones are written, duplicates are skipped.
interface Preview { total: number; valid_count: number; duplicate_count: number; errors: RowError[]; preview_rows: Record<string, unknown>[] }
interface Result { total: number; imported: number; skipped: number; error_count: number; job_id: string | null }
// A published form (D209, D220): the file is written whole or not at all, so the check answers for the whole file.
interface WholeAnswer { total: number; imported_records: number; imported_items: number; stored_only?: { column: string; message: string }[] }
interface Refused { message: string; errors: RowError[] }

const authHeaders = (): HeadersInit => {
  const value = getApiKeyValue()
  return value ? { [getApiKeyHeaderName()]: value } : {}
}

/** Reads the reason the server gave for a failed call; never shows raw HTML or a stack trace. */
async function failure(response: Response): Promise<string> {
  if (response.status === 401) return '登入已逾時，請重新登入。'
  if (response.status === 403) return '您的角色沒有這項操作的權限，請洽管理者。'
  const body = await response.json().catch(() => null)
  return typeof body?.detail === 'string' ? body.detail : `操作失敗（${response.status}）`
}

// The column names of a file, from its beginning: the file itself is read by the server. Null when they cannot be told
// for certain (see csvHeader). A file that is not UTF-8 is refused by the decoder, as the server refuses it.
const SAMPLE = 262144
async function readHeader(file: File): Promise<string[] | null> {
  const partial = file.size > SAMPLE
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.slice(0, SAMPLE).arrayBuffer(), { stream: partial })
  return csvHeader(text, !partial)
}

// The text of each thing the page can say about what it made of a file.
const HINTS = {
  detected: 'uploadImport.detected', detectedOther: 'uploadImport.detectedOther', detectedSeveral: 'uploadImport.detectedSeveral',
  detectedNone: 'uploadImport.detectedNone', detectedMismatch: 'uploadImport.detectedMismatch',
  detectUnclear: 'uploadImport.detectUnclear', detectFailed: 'uploadImport.detectFailed',
} as const

/** CSV import into a generic form: checked first, nothing is written until the operator commits. */
export function UploadPage() {
  const { t } = useTranslation()
  const [forms, setForms] = useState<ListedForm[] | null>(null)
  const [code, setCode] = useState('')
  const [file, setFile] = useState<File | null>(null)
  // The scopes the caller may write the chosen published form into, and the one chosen. Null until the server has
  // answered, and again when it could not be asked: not knowing is never taken for "nothing to ask".
  const [scopes, setScopes] = useState<string[] | null>(null)
  const [scope, setScope] = useState('')
  // Kept apart from `error`: choosing a file clears that one, and this reason must stay while the scopes are unknown.
  const [scopeError, setScopeError] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [whole, setWhole] = useState<WholeAnswer | null>(null)
  const [refused, setRefused] = useState<Refused | null>(null)
  const [written, setWritten] = useState<WholeAnswer | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // D226: the page chooses the form from the column names of the file. `mine` is the form the person chose by hand
  // ('' when they chose none, which leaves the choice to the page); it is never replaced. While the names are being
  // read (`detecting`) nothing can be sent, so a check never goes to a form the page is about to replace.
  const [hint, setHint] = useState<Hint | { key: 'detectFailed' }>(null)
  const [detecting, setDetecting] = useState(false)
  const [round, setRound] = useState(0)
  const mine = useRef('')

  useEffect(() => {
    let live = true
    fetch('/api/forms', { headers: authHeaders() })
      .then(async (response) => {
        if (!response.ok) throw new Error(await failure(response))
        return response.json() as Promise<ListedForm[]>
      })
      .then((all) => { if (live) { setForms(uploadableForms(all)); setError('') } })
      .catch((e: unknown) => { if (live) { setForms([]); setError(String(e instanceof Error ? e.message : e)) } })
    return () => { live = false }
  }, [])

  const chosen = (forms ?? []).find((f) => f.code === code)
  const published = chosen ? writesWhole(chosen) : false

  // A record of a published form goes into one data scope of the caller. With one there is nothing to ask; with
  // several the person chooses, since the system will not guess (contract 3.4).
  useEffect(() => {
    setScopes(null)
    setScope('')
    setScopeError('')
    if (!code || !published) return
    let live = true
    fetch(`/api/forms/${encodeURIComponent(code)}/upload-scopes`, { headers: authHeaders() })
      .then(async (response) => {
        if (!response.ok) throw new Error(await failure(response))
        return response.json() as Promise<{ scopes: string[] }>
      })
      .then((body) => { if (live) setScopes(body.scopes) })
      .catch((e: unknown) => { if (live) setScopeError(t('uploadImport.scopesFailed', { reason: String(e instanceof Error ? e.message : e) })) })
    return () => { live = false }
  }, [code, published, t])

  useEffect(() => {
    if (!file || !forms) return
    let live = true
    readHeader(file).then((header) => {
      if (!live) return
      const next = afterDetection(header, forms, mine.current)
      if (!mine.current) setCode(next.code)
      setHint(next.hint)
      setDetecting(false)
    }).catch(() => { if (live) { setHint({ key: 'detectFailed' }); setDetecting(false) } })
    return () => { live = false }
  }, [file, forms, round])

  const clear = () => { setPreview(null); setResult(null); setWhole(null); setRefused(null); setWritten(null); setError('') }

  const runRows = async (step: 'preview' | 'commit', body: FormData) => {
    const response = await fetch(`/api/forms/${encodeURIComponent(code)}/import/${step}`, { method: 'POST', headers: authHeaders(), body })
    if (!response.ok) throw new Error(await failure(response))
    const data = await response.json()
    if (step === 'preview') setPreview(data as Preview)
    else setResult(data as Result)
  }

  // The check and the upload are one route, so they cannot disagree about a file: dry_run judges it and writes nothing.
  const runWhole = async (step: 'preview' | 'commit', body: FormData) => {
    if (scope) body.append('scope_code', scope)
    if (step === 'preview') body.append('dry_run', 'true')
    const response = await fetch(`/api/forms/${encodeURIComponent(code)}/upload`, { method: 'POST', headers: authHeaders(), body })
    if (response.ok) {
      const data = await response.json() as WholeAnswer
      if (step === 'preview') setWhole(data)
      else setWritten(data)
      return
    }
    const rows = response.status === 409 || response.status === 422 ? refusedRows(await response.clone().json().catch(() => null)) : null
    if (rows) setRefused(rows)
    else throw new Error(await failure(response))
  }

  // While a request is out nothing can be chosen (the fields are disabled) and nothing more can be sent, so an answer
  // always belongs to the form, file and scope still on the screen, and the import sends what was checked.
  const run = async (step: 'preview' | 'commit') => {
    if (!file || !code || busy || detecting) return
    setBusy(true)
    clear()
    try {
      const body = new FormData()
      body.append('file', file)
      await (published ? runWhole(step, body) : runRows(step, body))
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setBusy(false)
    }
  }

  const choose = (next: { code?: string; file?: File | null; scope?: string }) => {
    if (next.code !== undefined) {
      mine.current = next.code
      setCode(next.code)
      setHint(null)
      // Choosing "no form" hands the choice back to the page, for the file that is there.
      if (next.code === '' && file) { setDetecting(true); setRound((n) => n + 1) }
    }
    if (next.file !== undefined) {
      setFile(next.file)
      // A form the page chose rested on the file before this one, and goes with it.
      if (!mine.current) setCode('')
      setHint(null)
      setDetecting(Boolean(next.file))
    }
    if (next.scope !== undefined) setScope(next.scope)
    clear()
  }

  const askScope = published && scopes !== null && scopes.length > 1
  const noScope = published && scopes !== null && scopes.length === 0
  const ready = Boolean(file && code) && !detecting && (!published || (scopes !== null && scopes.length > 0 && (!askScope || scope !== '')))
  const submit = (event: FormEvent) => { event.preventDefault(); if (ready) void run('preview') }
  const columns = preview?.preview_rows[0] ? Object.keys(preview.preview_rows[0]) : []
  const rowList = (errors: RowError[]) => (
    <ul className="upload-import-errors">
      {errors.slice(0, 20).map((row) => <li key={row.row}>{t('uploadImport.rowError', { row: row.row })}{row.errors.join('；')}</li>)}
      {errors.length > 20 ? <li>{t('uploadImport.moreRows', { count: errors.length - 20 })}</li> : null}
    </ul>
  )

  return (
    <section className="upload-import" aria-labelledby="upload-import-title">
      <h2 id="upload-import-title">{t('uploadImport.title')}</h2>
      <p>{t('uploadImport.intro')}</p>
      {forms !== null && forms.length === 0 && !error ? <p role="status">{t('uploadImport.noForms')}</p> : null}
      <form onSubmit={submit} className="upload-import-form" aria-busy={busy}>
        <label>
          {t('uploadImport.form')}
          <select value={code} onChange={(e) => choose({ code: e.target.value })} disabled={busy} required>
            <option value="">{t('uploadImport.choose')}</option>
            {(forms ?? []).map((f) => <option key={f.code} value={f.code}>{f.name}（{f.code}）</option>)}
          </select>
        </label>
        {askScope ? (
          <label>
            {t('uploadImport.scope')}
            <select value={scope} onChange={(e) => choose({ scope: e.target.value })} disabled={busy} required>
              <option value="">{t('uploadImport.chooseScope')}</option>
              {(scopes ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        ) : null}
        <label>
          {t('uploadImport.file')}
          <input type="file" accept=".csv,text/csv" onChange={(e) => choose({ file: e.target.files?.[0] ?? null })} disabled={busy} required />
        </label>
        <button type="submit" className="btn-primary" disabled={busy || !ready}>{t('uploadImport.preview')}</button>
      </form>
      {/* Always there, so that a screen reader announces the text when it changes. */}
      <p className="upload-import-hint" role="status">
        {hint ? t(HINTS[hint.key], hint) : detecting ? t('uploadImport.detecting') : ''}
        {hint?.key === 'detectedSeveral' && hint.more > 0 ? t('uploadImport.detectedMore', { count: hint.more }) : ''}
      </p>
      {busy ? <p role="status">{t('uploadImport.working')}</p> : null}
      {noScope ? <p className="upload-import-error" role="alert">{t('uploadImport.noScope')}</p> : null}
      {scopeError ? <p className="upload-import-error" role="alert">{scopeError}</p> : null}
      {error ? <p className="upload-import-error" role="alert">{error}</p> : null}

      {preview ? (
        <div className="upload-import-result" role="status">
          <p>{t('uploadImport.summary', { total: preview.total, valid: preview.valid_count, duplicate: preview.duplicate_count, errors: preview.errors.length })}</p>
          {preview.errors.length ? rowList(preview.errors) : null}
          {columns.length ? (
            <div className="upload-import-table" tabIndex={0} role="region" aria-label={t('uploadImport.sample')}>
              <table>
                <thead><tr>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                <tbody>{preview.preview_rows.map((r, i) => <tr key={i}>{columns.map((c) => <td key={c}>{String(r[c] ?? '')}</td>)}</tr>)}</tbody>
              </table>
            </div>
          ) : null}
          <button type="button" className="btn-primary" disabled={busy || preview.valid_count === 0} onClick={() => void run('commit')}>
            {t('uploadImport.commit', { count: preview.valid_count })}
          </button>
          {preview.valid_count === 0 ? <p>{t('uploadImport.nothingToImport')}</p> : null}
        </div>
      ) : null}

      {whole ? (
        <div className="upload-import-result" role="status">
          <p>{t('uploadImport.wholeOk', { total: whole.total, records: whole.imported_records })}</p>
          {whole.stored_only?.length ? (
            <ul className="upload-import-kept">
              {whole.stored_only.map((kept) => <li key={kept.column}>{kept.column}：{kept.message}</li>)}
            </ul>
          ) : null}
          <button type="button" className="btn-primary" disabled={busy || whole.imported_records === 0} onClick={() => void run('commit')}>
            {t('uploadImport.commit', { count: whole.imported_records })}
          </button>
          {whole.imported_records === 0 ? <p>{t('uploadImport.emptyFile')}</p> : null}
        </div>
      ) : null}

      {refused ? (
        <div className="upload-import-result" role="alert">
          <p className="upload-import-error">{refused.message}</p>
          {rowList(refused.errors)}
          <p>{t('uploadImport.wholeRefused')}</p>
        </div>
      ) : null}

      {result ? (
        <p className="upload-import-result" role="status">
          {result.job_id ? t('uploadImport.queued', { id: result.job_id }) : t('uploadImport.done', { imported: result.imported, skipped: result.skipped, errors: result.error_count })}
        </p>
      ) : null}

      {written ? (
        <p className="upload-import-result" role="status">
          {t(written.imported_items ? 'uploadImport.doneWholeItems' : 'uploadImport.doneWhole', { records: written.imported_records, items: written.imported_items })}
        </p>
      ) : null}
    </section>
  )
}
