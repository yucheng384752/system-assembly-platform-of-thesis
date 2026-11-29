import { useEffect, useRef, useState } from 'react';
import type { CaseStoreClient, FlowCase } from './caseStoreClient';
import { isOffline, Problems, validText, type Failure } from './CaseProblems';

// D233: a case is never deleted (the version history is append-only, D177). Retiring takes it out of the everyday list
// and stops new versions; its versions stay readable, and it can be restored. Both need a reason, which is kept.
export function CaseRetirement({ item, client, onChanged, onOffline }: {
  item: FlowCase; client: CaseStoreClient; onChanged: (notice: string) => void; onOffline: (failure?: Failure) => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const retired = item.state === 'retired';
  // The answer can come after another case was opened: it must not redraw the page that person is now working on.
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function submit() {
    if (busy || !validText(reason, 2000)) return;
    setBusy(true); setFailure(undefined);
    const result = await (retired ? client.restoreCase(item.case_id, reason) : client.retireCase(item.case_id, reason));
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) { setReason(''); onChanged(retired ? `已還原案例「${item.name}」。` : `已淘汰案例「${item.name}」，版本仍保留，可以還原。`); }
    // Someone else retired or restored it first: what this form shows is no longer the case's state, so it is read again.
    else if (result.errors.some(e => e.code === 'E-CASE-STATE')) onChanged(`案例「${item.name}」的狀態已被其他人變更，已重新讀取。`);
    else { setFailure(result); if (isOffline(result)) onOffline(result); }
  }
  return <section aria-label={retired ? '還原案例' : '淘汰案例'}>
    <h2>{retired ? '還原案例' : '淘汰案例'}</h2>
    {retired
      ? <p role="status">此案例已淘汰（{item.state_at ?? '時間不明'}）：{item.state_reason ?? ''}。版本仍可讀取與下載；還原後才能保存新版本。</p>
      : <p>淘汰後案例不再出現在清單，也不能保存新版本。案例與版本都不會刪除，之後可以還原。</p>}
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <label>{retired ? '還原原因' : '淘汰原因'}（必填，1 至 2000 字）<textarea value={reason} disabled={busy} onChange={e => setReason(e.target.value)} /></label>
      <button className={retired ? undefined : 'danger'} disabled={busy || !validText(reason, 2000)}>{retired ? '還原此案例' : '淘汰此案例'}</button>
    </form>
    {busy && <p role="status">{retired ? '正在還原案例。' : '正在淘汰案例。'}</p>}<Problems failure={failure} />
  </section>;
}
