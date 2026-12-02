import { useEffect, useRef, useState } from 'react';
import { caseStoreClient, type CaseStoreClient, type FlowCase } from './caseStoreClient';
import { isOffline, Problems, validText, type Failure } from './CaseProblems';
import { CanvasIssues, CanvasLosses, CanvasVersionFields, canvasVersionContent, emptyVersionFields, versionSourceReady, type CanvasSource } from './CanvasVersionFields';

// D230: the standalone canvas saves what is on it as a new version of a case. The page does not talk to the case library
// until the person opens this panel, and when the library cannot be reached it says so and saves nothing.
function SavePanel({ canvas, client }: { canvas: CanvasSource; client: CaseStoreClient }) {
  const [status, setStatus] = useState<'loading' | 'offline' | 'ready'>('loading');
  const [cases, setCases] = useState<FlowCase[]>([]);
  const [caseId, setCaseId] = useState('');
  // undefined: not read yet; null: the case has no version.
  const [latest, setLatest] = useState<number | null>();
  const [reload, setReload] = useState(0);
  const [fields, setFields] = useState(emptyVersionFields);
  const [reason, setReason] = useState('');
  const [author, setAuthor] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [issues, setIssues] = useState<string[]>([]);
  const [losses, setLosses] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  function failed(result: Failure) { setFailure(result); if (isOffline(result)) setStatus('offline'); }
  useEffect(() => {
    let current = true;
    setStatus('loading'); setFailure(undefined);
    void client.listCases().then(result => {
      if (!current) return;
      if (result.ok) {
        setCases(result.value); setStatus('ready');
        // A case chosen before the reload may have been retired meanwhile: it is no longer among the options, so it is no longer chosen.
        setCaseId(chosen => result.value.some(c => c.case_id === chosen && c.state === 'active') ? chosen : '');
      } else { setFailure(result); setStatus('offline'); }
    });
    return () => { current = false; };
  }, [client, reload]);
  useEffect(() => {
    let current = true;
    setLatest(undefined);
    if (!caseId || status !== 'ready') return;
    void client.listVersions(caseId).then(result => {
      if (!current) return;
      if (result.ok) setLatest(result.value.reduce<number | null>((n, v) => Math.max(n ?? 0, v.version), null)); else failed(result);
    });
    return () => { current = false; };
  }, [client, caseId, status, reload]);
  const conflict = failure?.errors.some(e => e.code === 'E-VERSION-CONFLICT');
  const ready = latest !== undefined && !conflict && versionSourceReady(canvas, fields) && validText(reason, 2000) && validText(author, 100);
  async function save() {
    if (!ready || busy || latest === undefined) return;
    const target = caseId;
    setBusy(true); setFailure(undefined); setIssues([]); setLosses([]); setNotice('正在驗證並保存。');
    try {
      // Nothing is sent while the canvas cannot make a complete bundle: every reason is listed instead.
      const made = await canvasVersionContent(canvas, fields);
      if (!alive.current) return;
      if (!made.ok) { setNotice(''); setIssues(made.issues); return; }
      const result = await client.saveVersion(target, { expectedParent: latest, content: made.text, changeReason: reason, author });
      if (!alive.current) return;
      setNotice('');
      if (result.ok) { setLatest(result.value.version); setNotice(`已保存版本 ${result.value.version}。`); setLosses(made.bundle.migrationReport.map(item => item.summary)); }
      else failed(result);
    } catch { if (alive.current) { setNotice(''); setIssues(['無法由目前畫布產生版本內容，請確認流程後再試。']); } }
    finally { if (alive.current) setBusy(false); }
  }
  if (status === 'loading') return <p role="status">正在連到案例庫。</p>;
  if (status === 'offline') return <div role="alert"><p>案例庫服務尚未啟動，無法保存版本；畫布上的流程沒有變動。</p><p>請聯絡管理人員啟動案例庫後重試。</p>
    <details><summary>進階：啟動方式</summary><p>在專案根目錄執行：</p><pre>npm.cmd run case-store</pre>{failure && <pre>{JSON.stringify(failure.errors, null, 2)}</pre>}</details>
    <button onClick={() => setReload(n => n + 1)}>重新連線</button></div>;
  // A retired case takes no new version (D233): it is not offered here; restoring it is done on the case library page.
  const open = cases.filter(c => c.state === 'active');
  if (!cases.length) return <p role="status">案例庫裡還沒有案例，請先到 Composer 的「案例庫」建立案例。</p>;
  if (!open.length) return <p role="status">案例庫裡的案例都已淘汰，請先到 Composer 的「案例庫」還原案例或建立新案例。</p>;
  return <form onSubmit={e => { e.preventDefault(); void save(); }}>
    <label>案例<select value={caseId} disabled={busy} onChange={e => { setCaseId(e.target.value); setFailure(undefined); setNotice(''); setLosses([]); }}>
      <option value="">請選擇</option>{open.map(c => <option key={c.case_id} value={c.case_id}>{c.name}</option>)}</select></label>
    {open.length < cases.length && <p>已淘汰的案例（{cases.length - open.length} 個）不在清單內，還原後才能保存新版本。</p>}
    {caseId && latest !== undefined && <p role="status">{latest === null ? '此案例尚無版本，保存後是版本 1。' : `此案例目前最新是版本 ${latest}，保存後是版本 ${latest + 1}。`}</p>}
    <CanvasVersionFields canvas={canvas} value={fields} disabled={busy} onChange={next => { setFields(next); setIssues([]); }} />
    <label>修改原因（必填，1 至 2000 字）<textarea value={reason} disabled={busy} onChange={e => setReason(e.target.value)} /></label>
    <label>作者（必填，1 至 100 字）<input value={author} disabled={busy} aria-describedby="canvas-case-author-note" onChange={e => setAuthor(e.target.value)} /></label>
    <p id="canvas-case-author-note">作者自填，無法驗證身分。</p>
    <button className="primary" disabled={busy || !ready}>保存為新版本</button>
    <p>只檢查整合包與流程規則，未重跑瀏覽器內的互動模擬及正式執行環境。已保存的版本不能修改。</p>
    {notice && <p role="status">{notice}</p>}<CanvasLosses losses={losses} /><CanvasIssues issues={issues} /><Problems failure={failure} />
    {failure && <button type="button" disabled={busy} onClick={() => setReload(n => n + 1)}>重新載入</button>}
  </form>;
}

export function CanvasCaseSave({ canvas, client = caseStoreClient }: { canvas: CanvasSource; client?: CaseStoreClient }) {
  const [open, setOpen] = useState(false);
  return <section className="project-file-section canvas-case-save" aria-label="保存到案例庫">
    <h2>保存到案例庫</h2>
    <p>把目前畫布上的流程保存為某個案例的新版本；展開後才會連到案例庫。</p>
    <button aria-expanded={open} aria-controls="canvas-case-save" onClick={() => setOpen(!open)}>保存到案例庫</button>
    <div id="canvas-case-save" hidden={!open}>{open && <SavePanel canvas={canvas} client={client} />}</div>
  </section>;
}
