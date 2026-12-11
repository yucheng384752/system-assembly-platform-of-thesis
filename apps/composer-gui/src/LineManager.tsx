import { useState, type RefObject } from 'react';
import { Modal } from './Modal';
import { addLine, lineNameProblem, newLineProblem, removeLine, renameLine } from './lineEditing';
import { writeRefusal } from './canvasEditing';
import { describeEndpoint } from './workflow';
import { integrityErrors, type AovGraphDocument, type AovLine } from './workflowGraph';

// D259: the production lines of the flow. A drawer over the page (D239). Every refusal says why; a removal lists what goes with it first.
export function LineManager({ value, onChange, returnFocusTo, onClose }: {
  value: AovGraphDocument; onChange: (next: AovGraphDocument) => boolean; returnFocusTo: RefObject<HTMLElement | null>; onClose: () => void;
}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const [removing, setRemoving] = useState('');
  const lines = value.lines ?? [];
  // The canvas says why it refused on the page behind this drawer, so the drawer says it too.
  const write = (next: AovGraphDocument) => {
    if (onChange(next)) { setProblem(''); return true; }
    setProblem(integrityErrors(next)[0] ?? writeRefusal(value, next) ?? '這次修改沒有寫入。');
    return false;
  };
  const add = () => {
    const found = newLineProblem(value, code.trim(), name);
    if (found) { setProblem(found); return; }
    if (write(addLine(value, { code: code.trim(), name }))) { setCode(''); setName(''); }
  };
  const removal = removing ? removeLine(value, removing) : undefined;
  return <Modal side title="產線" closeLabel="關閉產線" returnFocusTo={returnFocusTo} onClose={onClose}>
    <p>同一份流程給多條產線用：主流程共用，只有不同的地方在節點細項替那條產線建立專用子流程。</p>
    {lines.length ? <ul className="line-list">{lines.map(line => <li key={line.code}>
      <p>代碼 {line.code}</p>
      <LineName value={value} line={line} onChange={write} />
      {removing === line.code && removal ? <section role="region" aria-label="確認刪除產線"><h4>刪除「{line.name}」會一併刪除</h4>
        {removal.graphs.length + removal.nodes.length + removal.forms.length + removal.relations.length ? <ul>{removal.graphs.map(g => <li key={g.id}>子流程：{g.name}</li>)}{removal.nodes.map(n => <li key={n.id}>節點：{n.name}</li>)}{removal.forms.map(f => <li key={f.id}>表單：{f.name}</li>)}{removal.relations.map(r => <li key={r.id}>關聯：{describeEndpoint(value, r.from)}至{describeEndpoint(value, r.to)}</li>)}</ul> : <p>這條產線沒有專用的子流程，只移除產線本身。</p>}
        <div className="actions"><button className="danger" onClick={() => { if (write(removal.value)) setRemoving(''); }}>確認刪除</button><button onClick={() => setRemoving('')}>取消</button></div>
      </section> : <button className="danger" onClick={() => setRemoving(line.code)}>刪除產線：{line.name}</button>}
    </li>)}</ul> : <p>目前沒有產線，所有人走同一份流程。</p>}
    <fieldset><legend>新增產線</legend>
      <label>產線代碼（英文字母、數字、連字號；建立後不能改）<input value={code} maxLength={50} onChange={e => { setCode(e.target.value); setProblem(''); }} /></label>
      <label>產線名稱<input value={name} maxLength={100} onChange={e => { setName(e.target.value); setProblem(''); }} /></label>
      <button onClick={add}>新增產線</button>
    </fieldset>
    <p role={problem ? 'alert' : undefined}>{problem}</p>
  </Modal>;
}

// A name is written as soon as it is usable; while it is not, the reason is shown and leaving the field brings back the stored one.
function LineName({ value, line, onChange }: { value: AovGraphDocument; line: AovLine; onChange: (next: AovGraphDocument) => boolean }) {
  const [draft, setDraft] = useState(line.name);
  const problem = draft === line.name ? '' : lineNameProblem(value, draft, line.code);
  return <>
    <label>名稱<input value={draft} maxLength={100} aria-invalid={problem ? true : undefined} onChange={e => {
      setDraft(e.target.value);
      if (!lineNameProblem(value, e.target.value, line.code)) onChange(renameLine(value, line.code, e.target.value));
    }} onBlur={() => setDraft(line.name)} /></label>
    <p aria-live="assertive">{problem}</p>
  </>;
}
