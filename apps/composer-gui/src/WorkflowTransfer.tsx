import { useEffect, useRef, useState } from 'react';
import { integrityErrors, type AovGraphDocument } from './workflowGraph';
import { importAnyFile, type importAny } from './importAny';
import { readJsonFile } from './fileTransfer';
import { Modal } from './Modal';
import { MAX_BUNDLE_BYTES } from '../../../libs/aov-integration';
import type { ProjectDetails } from '../../../libs/aov-integration/projectDetails';
import type { FormLibrary } from '../../../libs/aov-integration/formLibrary';

// onChange without `extra`: the file carried a flow only. The caller then drops the node settings it holds
// (withoutNodeSettings) and says how many it holds through `nodeSettings`, so the person is told they are gone.
export function WorkflowTransfer({ onChange, nodeSettings = 0 }: {
  onChange: (doc: AovGraphDocument, extra?: { details: ProjectDetails; forms: FormLibrary }) => void; nodeSettings?: number;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(''); const [error, setError] = useState(''); const [notices, setNotices] = useState<string[]>([]); const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const toggle = useRef<HTMLButtonElement>(null);
  // A chosen file is read before it is installed; settings made meanwhile are dropped too, so the count is read then.
  const held = useRef(nodeSettings); held.current = nodeSettings;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  function failed(failure: unknown) { setError(failure instanceof Error ? failure.message : '流程匯入失敗，原流程已保留。'); setNotices([]); }
  function install(input: string, result: ReturnType<typeof importAny>, bundle: boolean) {
    const errors = integrityErrors(result.value);
    if (errors.length) throw new Error(`${errors.join(' ')}原流程已保留。`);
    if (result.details && result.forms) onChange(result.value, { details: result.details, forms: result.forms });
    else onChange(result.value);
    const version: unknown = JSON.parse(input.replace(/^﻿/, '')).version;
    const legacy = !bundle && !result.details && !(typeof version === 'number' && version >= 5); // version 5 and later are already canvases (D248, D255 added 7 and 8); a bundle carries one of them
    const dropped = !result.details && held.current > 0
      ? [`節點細項裡原本 ${held.current} 個節點的物料流設定已清除：設定是依節點對應的，不能沿用到匯入的流程，請重新設定。物料型別與表單庫保留。`] : [];
    setNotices(['流程匯入成功，已替換流程、表單與關聯。', ...(legacy ? ['舊版流程已轉換為畫布，請確認節點與表單設定。'] : []), ...dropped, ...result.notices]); setError('');
  }
  // Answers at once for every file but a bundle from the case library, whose checksums are verified first (D230).
  function accept(input: string): void | Promise<void> {
    try {
      const result = importAnyFile(input);
      if (!(result instanceof Promise)) return install(input, result, false);
      setBusy(true);
      return result.then(value => { if (mounted.current) install(input, value, true); })
        .catch((failure: unknown) => { if (mounted.current) failed(failure); })
        .finally(() => { if (mounted.current) setBusy(false); });
    } catch (failure) { failed(failure); }
  }
  // Opens in a drawer over the page (D239); what was typed and the result of the last import are kept while it is closed.
  return <><button ref={toggle} aria-haspopup="dialog" aria-expanded={open} aria-controls="workflow-transfer" onClick={() => setOpen(!open)}>匯入流程規格</button>
    {open && <Modal side title="匯入流程規格" closeLabel="關閉匯入" returnFocusTo={toggle} onClose={() => setOpen(false)}><div id="workflow-transfer" className="transfer-panel"><p>匯入成功會替換目前流程、表單及關聯；失敗時保留原流程。只帶流程的檔案匯入後，節點細項裡各節點的物料流設定會清除，物料型別與表單庫保留。</p>
    <fieldset disabled={busy}><legend className="visually-hidden">流程規格檔</legend>
      <input id="workflow-file" className="file-input" type="file" accept=".json,application/json" onChange={async e => {
        const file = e.target.files?.[0]; e.target.value = ''; if (!file) return; setBusy(true);
        try { const input = await readJsonFile(file, MAX_BUNDLE_BYTES); if (mounted.current) await accept(input); }
        catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : '無法讀取流程規格。'); }
        finally { if (mounted.current) setBusy(false); }
      }} /><label htmlFor="workflow-file" className="file-button">選擇流程規格檔</label>
      <details><summary>進階：貼上流程 JSON</summary><label htmlFor="workflow-json">流程 JSON</label><textarea id="workflow-json" value={text} onChange={e => setText(e.target.value)} /><button onClick={() => void accept(text)}>匯入流程 JSON</button></details>
    </fieldset><p role={error ? 'alert' : undefined}>{error}</p><ul role="status">{notices.map((notice, i) => <li key={i}>{notice}</li>)}</ul>
  </div></Modal>}</>;
}
