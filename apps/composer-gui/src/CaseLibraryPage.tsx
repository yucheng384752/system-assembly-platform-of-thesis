import { useEffect, useRef, useState, type ReactNode } from 'react';
import { actionCatalog } from './workflow';
import { downloadJson } from './fileTransfer';
import { caseStoreClient, type CaseStoreClient, type CaseResult, type FlowCase, type VersionSummary, type FlowVersion, type Lifecycle, type Usage } from './caseStoreClient';
import { actionName, isOffline, Problems, validText, type Failure } from './CaseProblems';
import { Modal } from './Modal';
import { CaseRetirement } from './CaseRetirement';
import { CanvasIssues, CanvasLosses, CanvasVersionFields, canvasVersionContent, emptyVersionFields, versionSourceReady, type CanvasSource } from './CanvasVersionFields';

function CaseVersions({ caseId, client, onOffline, canvas, retired = false, onRetired, onSaved, children }: {
  caseId: string; client: CaseStoreClient; onOffline: (failure?: Failure) => void; canvas?: CanvasSource; retired?: boolean; onRetired?: () => void; onSaved?: () => void; children?: ReactNode;
}) {
  const [versions, setVersions] = useState<VersionSummary[]>([]);
  const [selected, setSelected] = useState<FlowVersion>();
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [failure, setFailure] = useState<Failure>();
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState<File>();
  const [reason, setReason] = useState('');
  const [author, setAuthor] = useState('');
  // D230: with a canvas at hand the version can be made from it; the file stays as the other source.
  const [source, setSource] = useState<'canvas' | 'file'>('canvas');
  const [fields, setFields] = useState(emptyVersionFields);
  const [issues, setIssues] = useState<string[]>([]);
  const [losses, setLosses] = useState<string[]>([]);
  const fromCanvas = canvas !== undefined && source === 'canvas';
  const sourceReady = fromCanvas ? versionSourceReady(canvas, fields) : Boolean(file);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  function failed(result: Failure) { setFailure(result); if (isOffline(result)) onOffline(result); }
  useEffect(() => {
    let current = true;
    setLoaded(false); setSelected(undefined); setFailure(undefined); setNotice('');
    void client.listVersions(caseId).then(result => {
      if (!current) return;
      if (result.ok) { setVersions(result.value); setLoaded(true); } else failed(result);
    });
    return () => { current = false; };
  }, [caseId, client, reload]);
  const latest = versions.reduce<number | null>((n, v) => Math.max(n ?? 0, v.version), null);
  const conflict = failure?.errors.some(e => e.code === 'E-VERSION-CONFLICT');
  async function readVersion(n: number) {
    setBusy(true); setFailure(undefined); setSelected(undefined); setNotice('正在讀取版本。');
    const result = await client.getVersion(caseId, n);
    if (!alive.current) return;
    setBusy(false); setNotice('');
    if (result.ok) setSelected(result.value); else failed(result);
  }
  async function save() {
    if (!sourceReady || !loaded || conflict || !validText(reason, 2000) || !validText(author, 100) || busy) return;
    setBusy(true); setFailure(undefined); setIssues([]); setLosses([]); setNotice('正在驗證並保存。');
    try {
      let content: string;
      let lost: string[] = [];
      if (fromCanvas) {
        // Nothing is sent while the canvas cannot make a complete bundle: every reason is listed instead.
        const made = await canvasVersionContent(canvas, fields);
        if (!alive.current) return;
        if (!made.ok) { setNotice(''); setIssues(made.issues); return; }
        content = made.text; lost = made.bundle.migrationReport.map(item => item.summary);
      } else {
        if (!file) return;
        if (file.size > 10000000 || !/\.json$/i.test(file.name)) {
          setNotice(''); setFailure({ ok: false, errors: [{ code: 'E-BAD-CONTENT', message: '請選擇不超過 10 MB 的整合包 JSON 檔。' }] }); return;
        }
        content = (await file.text()).replace(/^\uFEFF/, '');
        if (!alive.current) return;
      }
      const result = await client.saveVersion(caseId, { expectedParent: latest, content, changeReason: reason, author });
      if (!alive.current) return;
      setNotice('');
      if (result.ok) { setVersions([...versions, result.value]); setSelected(result.value); setNotice(`已保存版本 ${result.value.version}。`); setLosses(lost); onSaved?.(); }
      else {
        failed(result);
        // Retired by someone else while this page was open: the list is read again so the page shows it and offers the way back.
        if (result.errors.some(e => e.code === 'E-CASE-RETIRED')) onRetired?.();
      }
    } catch { if (alive.current) { setNotice(''); setFailure({ ok: false, errors: [{ code: 'E-BAD-CONTENT', message: fromCanvas ? '無法由目前畫布產生版本內容，請確認流程後再試。' : '無法讀取選擇的檔案，請重新選擇。' }] }); } }
    finally { if (alive.current) setBusy(false); }
  }
  return <section className="column case-versions" aria-label="案例版本">
    <h2>版本時間軸</h2><p>已保存的版本不能修改，要改請保存新版本。</p>
    {!loaded && !failure && <p role="status">正在載入版本。</p>}
    {loaded && versions.length === 0 && <p role="status">此案例尚無版本。</p>}
    <ol className="case-timeline">{[...versions].sort((a, b) => b.version - a.version).map(v => <li key={v.version}>
      <button disabled={busy} aria-current={selected?.version === v.version ? 'true' : undefined} onClick={() => void readVersion(v.version)}>版本 {v.version}</button>
      {v.version === latest && <span className="badge">目前最新</span>}
      <p><time dateTime={v.created_at}>{v.created_at}</time>　作者：{v.author}</p><p>修改原因：{v.change_reason}</p>
    </li>)}</ol>
    <h2>保存新版本</h2><p>{canvas ? '可以直接保存目前畫布上的流程，或選擇既有的整合包檔。' : '請選擇既有整合包檔。'}</p>
    <form onSubmit={e => { e.preventDefault(); void save(); }}>
      {canvas && <fieldset className="canvas-view-switch" role="radiogroup" aria-label="版本內容的來源" disabled={busy}><legend>版本內容的來源</legend>
        {([['canvas', '目前畫布上的流程'], ['file', '整合包檔']] as const).map(([id, label]) => <label key={id}><input type="radio" name="case-source" checked={source === id} onChange={() => { setSource(id); setIssues([]); setLosses([]); setNotice(''); }} />{label}</label>)}
      </fieldset>}
      {fromCanvas ? <CanvasVersionFields canvas={canvas} value={fields} disabled={busy} onChange={next => { setFields(next); setIssues([]); }} /> : <>
        <input className="file-input" id="case-bundle" type="file" accept=".json,application/json" disabled={busy} onChange={e => { setFile(e.target.files?.[0]); setNotice(''); }} />
        <label className="file-button" htmlFor="case-bundle">選擇整合包檔</label><p>{file?.name ?? '尚未選擇檔案'}</p></>}
      <label>修改原因（必填，1 至 2000 字）<textarea value={reason} disabled={busy} onChange={e => setReason(e.target.value)} /></label>
      <label>作者（必填，1 至 100 字）<input value={author} disabled={busy} aria-describedby="case-author-note" onChange={e => setAuthor(e.target.value)} /></label>
      <p id="case-author-note">作者自填，無法驗證身分。</p>
      <button className="primary" disabled={retired || busy || !loaded || conflict || !sourceReady || !validText(reason, 2000) || !validText(author, 100)} aria-describedby={retired ? 'case-retired-note' : undefined}>保存新版本</button>
      {retired && <p id="case-retired-note">此案例已淘汰，還原後才能保存新版本。</p>}
    </form>
    <p>只檢查整合包與流程規則，未重跑瀏覽器內的互動模擬及正式執行環境。</p>
    {notice && <p role="status">{notice}</p>}<CanvasLosses losses={losses} /><CanvasIssues issues={issues} /><Problems failure={failure} />
    {failure && <button disabled={busy} onClick={() => setReload(n => n + 1)}>重新載入</button>}
    <button disabled={!selected || busy || Boolean(conflict)} onClick={() => {
      if (!selected) return;
      try { downloadJson(selected.content, `case-version-${selected.version}.json`); setNotice(`已下載版本 ${selected.version}。`); }
      catch { setNotice(''); setFailure({ ok: false, errors: [{ code: 'E-DOWNLOAD', message: '下載失敗，請重試。' }] }); }
    }}>下載此版本</button>
    {selected && <details><summary>進階：版本內容與驗證報告</summary><dl><dt>版本識別</dt><dd>{selected.case_id} / {selected.version}</dd><dt>內容雜湊</dt><dd>{selected.content_hash}</dd></dl><pre>{selected.verified_report}</pre><pre>{selected.content}</pre></details>}
    {children}
  </section>;
}

type ManagementTarget = { nodeId: string; combo?: never } | { combo: string[]; nodeId?: never };
type Pending = { target: ManagementTarget; operation: 'deprecate' | 'reactivate'; usage?: Usage[] };
function LifecycleManagement({ client, lifecycle, cases, onRefresh, onOffline }: {
  client: CaseStoreClient; lifecycle: Lifecycle; cases: FlowCase[]; onRefresh: () => Promise<void>; onOffline: () => void;
}) {
  const [pending, setPending] = useState<Pending>();
  const [reason, setReason] = useState('');
  const [keep, setKeep] = useState('');
  const [drop, setDrop] = useState('');
  const [mergeReason, setMergeReason] = useState('');
  const [sequence, setSequence] = useState<string[]>([]);
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [notice, setNotice] = useState('');
  const state = (id: string) => lifecycle.nodes.find(n => n.node_id === id)?.state ?? 'active';
  const [show, setShow] = useState<'all' | 'active' | 'deprecated' | 'merged'>('all');
  const listed = actionCatalog.actions.filter(a => show === 'all' || state(a.id) === show);
  function failed(result: Failure) { setFailure(result); if (isOffline(result)) onOffline(); }
  // The button that asked: it is disabled while the references are looked up, which drops the focus, so the drawer cannot
  // find it by itself when it closes.
  const asker = useRef<HTMLElement | null>(null);
  // Where the focus goes when that button is gone after the change (the list is filtered by state, so the row may leave it).
  const filter = useRef<HTMLSelectElement>(null);
  useEffect(() => { if (!pending && asker.current && !asker.current.isConnected) { asker.current = null; filter.current?.focus(); } }, [pending]);
  async function begin(target: ManagementTarget, operation: Pending['operation'], from: HTMLElement) {
    asker.current = from;
    setReason(''); setFailure(undefined); setNotice(''); setPending({ target, operation });
    if (operation !== 'deprecate') return;
    setBusy(true);
    const result = await client.usage(target);
    setBusy(false);
    if (result.ok) setPending({ target, operation, usage: result.value }); else { setPending(undefined); failed(result); }
  }
  async function finish(work: () => Promise<CaseResult<null>>) {
    if (busy) return;
    setBusy(true); setFailure(undefined); setNotice('');
    const result = await work();
    // The drawer closes only once the list is read again and the buttons are usable: closed earlier, the focus was sent back
    // to a button that was still disabled, which does nothing, and the person lost their place in the list.
    if (result.ok) { await onRefresh(); setPending(undefined); setReason(''); setKeep(''); setDrop(''); setMergeReason(''); setNotice('已更新現況。'); }
    else failed(result);
    setBusy(false);
  }
  const pendingName = pending && (pending.target.nodeId !== undefined ? actionName(pending.target.nodeId) : pending.target.combo.map(actionName).join(' → '));
  const referencedCases = new Set(pending?.usage?.map(u => u.case_id));
  const referencedVersions = new Set(pending?.usage?.map(u => JSON.stringify([u.case_id, u.version])));
  const retiredCombos = lifecycle.combos.filter(c => c.state === 'deprecated');
  return <section className="column case-management" aria-label="工具節點與組合管理">
    <h2>工具節點管理</h2>
    <label>顯示的節點現況<select ref={filter} value={show} onChange={e => setShow(e.target.value as typeof show)}><option value="all">全部</option><option value="active">使用中</option><option value="deprecated">已淘汰</option><option value="merged">已合併</option></select></label>
    {listed.length === 0 && <p role="status">沒有這個現況的節點。</p>}
    <ul className="case-tools">{listed.map(action => {
      const current = lifecycle.nodes.find(n => n.node_id === action.id);
      return <li key={action.id}><h3>{action.name}</h3><p className="badge">{current?.state === 'merged' ? `已合併為${actionName(current.replaced_by ?? '')}` : current?.state === 'deprecated' ? '已淘汰' : '使用中'}</p>
        {current && <p>原因：{current.reason}</p>}
        {current?.state !== 'merged' && <button disabled={busy} className={current?.state === 'deprecated' ? undefined : 'danger'} onClick={e => void begin({ nodeId: action.id }, current?.state === 'deprecated' ? 'reactivate' : 'deprecate', e.currentTarget)}>{current?.state === 'deprecated' ? '重新啟用' : '淘汰'}<span className="visually-hidden">：{action.name}</span></button>}
      </li>;
    })}</ul>
    <h3>合併節點</h3><form onSubmit={e => { e.preventDefault(); if (keep && drop && keep !== drop && state(keep) === 'active' && state(drop) !== 'merged' && validText(mergeReason, 2000)) void finish(() => client.merge(keep, drop, mergeReason)); }}>
      <label>保留的節點<select value={keep} disabled={busy} onChange={e => setKeep(e.target.value)}><option value="">請選擇</option>{actionCatalog.actions.filter(a => state(a.id) === 'active').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label>併入的節點<select value={drop} disabled={busy} onChange={e => setDrop(e.target.value)}><option value="">請選擇</option>{actionCatalog.actions.filter(a => state(a.id) !== 'merged' && a.id !== keep).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label>兩者差異與合併原因<textarea value={mergeReason} disabled={busy} onChange={e => setMergeReason(e.target.value)} /></label><p>請填 1 至 2000 字。合併後只能使用保留方，既有版本不變。</p>
      <button disabled={busy || !keep || !drop || keep === drop || state(keep) !== 'active' || state(drop) === 'merged' || !validText(mergeReason, 2000)}>合併節點</button>
    </form>
    <h2>組合管理</h2><p>依序加入至少兩個節點，只比對直接相連的節點。</p>
    <label>下一個節點<select value={next} disabled={busy} onChange={e => setNext(e.target.value)}><option value="">請選擇</option>{actionCatalog.actions.filter(a => state(a.id) !== 'merged').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
    <div className="actions"><button disabled={busy || !next} onClick={() => { setSequence([...sequence, next]); setPending(undefined); }}>加入組合末端</button><button disabled={busy || sequence.length === 0} onClick={() => { setSequence([]); setPending(undefined); }}>清空組合</button></div>
    <ol aria-label="組合順序">{sequence.map((id, i) => <li key={i}>{actionName(id)}</li>)}</ol>
    <button className="danger" disabled={busy || sequence.length < 2} onClick={e => void begin({ combo: sequence }, 'deprecate', e.currentTarget)}>淘汰此組合</button>
    <h3>已淘汰的組合</h3>{retiredCombos.length === 0 && <p role="status">尚無已淘汰的組合。</p>}
    <ul>{retiredCombos.map(c => <li key={JSON.stringify(c.combo)}><p>{c.combo.map(actionName).join(' → ')}（已淘汰）</p><p>原因：{c.reason}</p><button disabled={busy} onClick={e => void begin({ combo: c.combo }, 'reactivate', e.currentTarget)}>重新啟用組合<span className="visually-hidden">：{c.combo.map(actionName).join(' → ')}</span></button></li>)}</ul>
    {/* The list has one row per tool: asked at the end of it, the question was out of sight. It is asked in a drawer over the page (D239). */}
    {pending && <Modal side title="確認現況變更" closeLabel="關閉" returnFocusTo={asker} onClose={() => { if (!busy) setPending(undefined); }}><section className="note case-confirm" aria-label="確認現況變更"><h3>{pending.operation === 'deprecate' ? '淘汰' : '重新啟用'}：{pendingName}</h3>
      {pending.operation === 'deprecate' && (pending.usage ? <><p role="status">仍有 {referencedCases.size} 個案例、{referencedVersions.size} 個版本引用。</p><ul>{[...referencedCases].map(id => <li key={id}>{cases.find(c => c.case_id === id)?.name ?? '未列於清單的案例'}：版本 {[...new Set(pending.usage?.filter(u => u.case_id === id).map(u => u.version))].join('、')}</li>)}</ul></> : <p role="status">正在查詢引用。</p>)}
      <label>變更原因（必填，1 至 2000 字）<textarea value={reason} disabled={busy} onChange={e => setReason(e.target.value)} /></label>
      <div className="actions"><button className={pending.operation === 'deprecate' ? 'danger' : undefined} disabled={busy || !validText(reason, 2000) || (pending.operation === 'deprecate' && !pending.usage)} onClick={() => {
        if (!validText(reason, 2000) || (pending.operation === 'deprecate' && !pending.usage)) return;
        void finish(() => pending.target.nodeId !== undefined ? client.setNode(pending.target.nodeId, pending.operation, reason) : client.setCombo(pending.target.combo, pending.operation, reason));
      }}>確認{pending.operation === 'deprecate' ? '淘汰' : '重新啟用'}</button><button disabled={busy} onClick={() => setPending(undefined)}>取消</button></div>
      <Problems failure={failure} />
    </section></Modal>}
    {busy && <p role="status">正在處理現況。</p>}{notice && <p role="status">{notice}</p>}{!pending && <Problems failure={failure} />}
  </section>;
}

export function CaseLibraryPage({ client = caseStoreClient, onLifecycle, canvas }: { client?: CaseStoreClient; onLifecycle?: (value: Lifecycle | undefined) => void; canvas?: CanvasSource }) {
  const [cases, setCases] = useState<FlowCase[]>([]);
  const [lifecycle, setLifecycle] = useState<Lifecycle>();
  const [status, setStatus] = useState<'loading' | 'offline' | 'ready'>('loading');
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [showRetired, setShowRetired] = useState(false);
  const [notice, setNotice] = useState('');
  // A retired case (D233) is out of the list unless asked for; the search looks among the cases that are listed.
  const wanted = query.trim().toLocaleLowerCase();
  const retiredCount = cases.filter(c => c.state === 'retired').length;
  const listed = cases.filter(c => showRetired || c.state === 'active');
  const shown = listed.filter(c => c.name.toLocaleLowerCase().includes(wanted));
  const current = cases.find(c => c.case_id === selected);
  // failure: what a part of the page was answered with, so the offline view can tell a stopped service from one it cannot read.
  function offline(reason?: Failure) { if (reason) setFailure(reason); setStatus('offline'); onLifecycle?.(undefined); }
  useEffect(() => {
    let current = true;
    setStatus('loading'); setFailure(undefined);
    void Promise.all([client.listCases(), client.lifecycle()]).then(([list, life]) => {
      if (!current) return;
      if (!list.ok || !life.ok) { setFailure(!list.ok ? list : !life.ok ? life : undefined); offline(); return; }
      setCases(list.value); setLifecycle(life.value); onLifecycle?.(life.value);
      // The case that was open stays open (a case just retired is still shown, with the way back); otherwise the first active one.
      setSelected(previous => list.value.some(c => c.case_id === previous) ? previous : list.value.find(c => c.state === 'active')?.case_id ?? ''); setStatus('ready');
    });
    return () => { current = false; };
  }, [client, reload, onLifecycle]);
  async function refreshLifecycle() {
    const result = await client.lifecycle();
    if (result.ok) { setLifecycle(result.value); onLifecycle?.(result.value); }
    else { setFailure(result); offline(); }
  }
  async function create() {
    if (busy || !validText(name, 300)) return;
    setBusy(true); setFailure(undefined);
    const result = await client.createCase(name);
    setBusy(false);
    if (result.ok) { setCases([...cases, result.value]); setSelected(result.value.case_id); setName(''); setQuery(''); setNotice(''); }
    else { setFailure(result); if (isOffline(result)) offline(); }
  }
  return <main id="main-content" tabIndex={-1} className="case-library"><div className="page-head"><h1>案例庫</h1></div><p className="lead">保存流程的歷次版本與修改原因，管理工具節點及組合。</p>
    {status === 'loading' ? <p role="status">正在載入案例庫。</p> : status === 'offline' ? <section className="column" role="alert">{failure?.errors.some(e => e.code === 'E-RESPONSE')
      // Something answered, but not in the shape this page reads: no service behind the address, or a service of another
      // version (an older one does not send the state of a case, D233). Starting it again is not enough for the second.
      ? <><p>案例庫服務尚未啟動，或服務的版本與這個畫面不符。目前只能瀏覽既有流程，無法保存版本。</p><p>請聯絡管理人員啟動案例庫；若已啟動，請更新後重新啟動再重試。</p></>
      : <><p>案例庫服務尚未啟動，目前只能瀏覽既有流程，無法保存版本。</p><p>請聯絡管理人員啟動案例庫後重試。</p></>}<details><summary>進階：啟動方式</summary><p>在專案根目錄執行：</p><pre>npm.cmd run case-store</pre>{failure && <pre>{JSON.stringify(failure.errors, null, 2)}</pre>}</details><button onClick={() => setReload(n => n + 1)}>重新連線</button></section> : <>
      <div className="case-columns"><section className="column" aria-label="案例清單"><h2>建立案例</h2><form onSubmit={e => { e.preventDefault(); void create(); }}><label>案例名稱<input value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label><button disabled={busy || !validText(name, 300)}>建立案例</button></form>
        {busy && <p role="status">正在建立案例。</p>}<Problems failure={failure} />
        <h2>案例清單</h2>{cases.length === 0 && <p role="status">尚無案例，請先建立案例。</p>}
        {cases.length > 0 && listed.length === 0 && <p role="status">所有案例都已淘汰。勾選下方選項可以查看與還原。</p>}
        {listed.length > 0 && <label>搜尋案例名稱<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>}
        {retiredCount > 0 && <label><input type="checkbox" checked={showRetired} onChange={e => setShowRetired(e.target.checked)} />顯示已淘汰的案例（{retiredCount} 個）</label>}
        {wanted && <p role="status">{shown.length ? `符合 ${shown.length} 個，共 ${listed.length} 個案例。` : `沒有名稱符合的案例，共 ${listed.length} 個案例。`}</p>}
        <ul className="case-list">{shown.map(c => <li key={c.case_id}><button aria-current={selected === c.case_id ? 'true' : undefined} onClick={() => { setSelected(c.case_id); setNotice(''); }}>{c.name}{c.state === 'retired' ? '（已淘汰）' : ''}</button></li>)}</ul>
        {notice && <p role="status">{notice}</p>}
      </section>{current ? <CaseVersions key={selected} caseId={selected} client={client} onOffline={offline} canvas={canvas} retired={current.state === 'retired'} onSaved={() => setNotice('')} onRetired={() => { setNotice(`案例「${current.name}」已被其他人淘汰，這次沒有保存；還原後才能保存新版本。`); setReload(n => n + 1); }}>
        <CaseRetirement key={`${current.case_id}-${current.state}`} item={current} client={client} onOffline={offline} onChanged={text => { setNotice(text); setReload(n => n + 1); }} />
      </CaseVersions> : <section className="column"><p role="status">{cases.length ? '請從清單選擇案例。' : '建立案例後即可保存版本。'}</p></section>}</div>
      {lifecycle && <LifecycleManagement client={client} lifecycle={lifecycle} cases={cases} onRefresh={refreshLifecycle} onOffline={offline} />}
    </>}
  </main>;
}
