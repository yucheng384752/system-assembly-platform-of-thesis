import { useEffect, useId, useState } from 'react';
import { UNITS } from '../../../libs/aov-core';
import { reportLogics } from '../../../libs/aov-integration/canvasToProject';
import { reworkIssues } from '../../../libs/aov-integration/reworkCheck';
import {
  checkProjectDetails, MATERIAL_DIMENSIONS, orphanNodeIds, SINK_DIRECTIONS, type MaterialDimension, type MaterialType, type NodeBehavior, type Operation, type ProjectDetails, type SinkDirection,
} from '../../../libs/aov-integration/projectDetails';
import type { FormLibrary } from '../../../libs/aov-integration/formLibrary';
import type { FormRequirement } from '../../../libs/aov-integration/formRequirement';
import { Column } from './Column';
import { FormLibraryPanel } from './FormLibraryPanel';
import { Icon } from './Icons';
import { nodeNamesOf, type AovGraphDocument } from './workflowGraph';

const DIMENSION_LABEL: Record<MaterialDimension, string> = { count: '個數', mass: '質量', volume: '體積', length: '長度', area: '面積' };
const unitsOf = (dimension: MaterialDimension) => Object.entries(UNITS).filter(([, u]) => u.dim === dimension).map(([name]) => name);
type Kind = '' | NodeBehavior['kind'];

// The first message to show while the step cannot be confirmed: a half-filled setting, never a node that simply has none yet.
export const detailsIssuesOf = (details: ProjectDetails, graph: AovGraphDocument): { message: string }[] => {
  const own = checkProjectDetails(details, nodeNamesOf(graph));
  return own.length ? own : reworkIssues(graph, details); // the rework check reads the table, which has to be sound first
};
export const nodeDetailsError = (details: ProjectDetails, graph: AovGraphDocument) => detailsIssuesOf(details, graph)[0]?.message ?? '';

export function NodeDetailsStep({ graph, details, forms, onChange, onFormsChange }: {
  graph: AovGraphDocument; details: ProjectDetails; forms: FormLibrary; onChange: (next: ProjectDetails) => void; onFormsChange: (next: FormLibrary) => void;
}) {
  const issues = detailsIssuesOf(details, graph);
  const orphans = orphanNodeIds(details, new Set(graph.graphs.flatMap(g => g.nodes.map(n => n.id))));
  const reports = reportLogics(graph, details, forms);
  const used = new Set(Object.values(details.nodes).map(b => b.material));
  const usedForms = new Set(Object.values(details.nodes).flatMap(b => b.kind === 'fill' && b.form ? [b.form] : []));
  const usedOperations = new Set(Object.values(details.nodes).flatMap(b => b.kind === 'process' ? [b.operation] : []));
  // A key is what the nodes and the rework table point at: changing it carries the table along, so no row is left naming something that is gone.
  // A key that equals another entry's is never committed (KeyInput keeps it as text being typed), or the other entry's rows would be taken over.
  const setMaterial = (index: number, patch: Partial<MaterialType>) => {
    if (patch.key !== undefined && details.materials.some((m, i) => i !== index && m.key === patch.key)) return;
    const old = details.materials[index].key;
    onChange({ ...details, materials: details.materials.map((m, i) => i === index ? { ...m, ...patch } : m),
      rework: patch.key === undefined ? details.rework : details.rework.map(r => r.material === old ? { ...r, material: patch.key! } : r) });
  };
  const setOperation = (index: number, patch: Partial<Operation>) => {
    if (patch.key !== undefined && details.operations.some((o, i) => i !== index && o.key === patch.key)) return;
    const old = details.operations[index].key;
    onChange({ ...details, operations: details.operations.map((o, i) => i === index ? { ...o, ...patch } : o),
      rework: patch.key === undefined ? details.rework : details.rework.map(r => r.operation === old ? { ...r, operation: patch.key! } : r) });
  };
  const setCell = (material: string, operation: string, value: '' | 'yes' | 'no') => {
    const rest = details.rework.filter(r => !(r.material === material && r.operation === operation));
    onChange({ ...details, rework: value === '' ? rest : [...rest, { material, operation, reworkable: value === 'yes' }] });
  };
  const nextOperationKey = () => { let n = details.operations.length + 1; while (details.operations.some(o => o.key === `operation${n}`)) n++; return `operation${n}`; };
  const setNode = (id: string, behavior: NodeBehavior | undefined) => {
    const { [id]: _removed, ...rest } = details.nodes;
    onChange({ ...details, nodes: behavior ? { ...rest, [id]: behavior } : rest });
  };
  const changeKind = (id: string, kind: Kind) => {
    const current = details.nodes[id];
    const keep = { location: current && (current.kind === 'pick' || current.kind === 'sink') ? current.location : '', material: current?.material ?? '' };
    if (kind === '') setNode(id, undefined);
    else if (kind === 'fill') setNode(id, { kind, material: keep.material, form: '', requires: {} });
    else if (kind === 'process') setNode(id, { kind, material: keep.material, operation: current?.kind === 'process' ? current.operation : '' });
    else setNode(id, kind === 'pick' ? { kind, ...keep } : { kind, direction: current?.kind === 'sink' ? current.direction : '', ...keep });
  };
  const nextKey = () => { let n = details.materials.length + 1; while (details.materials.some(m => m.key === `material${n}`)) n++; return `material${n}`; };

  return <div className="columns production-columns">
    <Column id="materials" title="物料型別與表單" scroll lead="流程中流動的實體，例如原料與成品。每個節點要選擇它處理哪一種物料。">
      {details.materials.map((m, i) => {
        const inUse = used.has(m.key);
        return <fieldset key={i}><legend>物料型別 {i + 1}{m.name.trim() ? `：${m.name.trim()}` : ''}</legend>
          <label>名稱<input maxLength={60} value={m.name} onChange={e => setMaterial(i, { name: e.target.value })} /></label>
          <label>量綱<select value={m.dimension} onChange={e => { const dimension = e.target.value as MaterialDimension; setMaterial(i, { dimension, baseUnit: unitsOf(dimension)[0] }); }}>
            {MATERIAL_DIMENSIONS.map(d => <option key={d} value={d}>{DIMENSION_LABEL[d]}</option>)}</select></label>
          <label>計量單位<select value={m.baseUnit} onChange={e => setMaterial(i, { baseUnit: e.target.value })}>{unitsOf(m.dimension).map(u => <option key={u} value={u}>{u}</option>)}</select></label>
          <details><summary>進階</summary>
            <KeyInput value={m.key} taken={details.materials.filter((_, j) => j !== i).map(x => x.key)} readOnly={inUse} describedBy={inUse ? `material-${i}-locked` : undefined} onCommit={key => setMaterial(i, { key })} />
            {inUse && <p id={`material-${i}-locked`}>已有節點使用，不能更改識別碼。</p>}
          </details>
          <button disabled={inUse} aria-describedby={inUse ? `material-${i}-in-use` : undefined} onClick={() => onChange({ ...details, materials: details.materials.filter((_, j) => j !== i), rework: details.rework.filter(r => r.material !== m.key) })}>移除物料型別</button>
          {inUse && <p id={`material-${i}-in-use`}>已有節點使用，請先改掉節點的選擇再移除。</p>}
        </fieldset>;
      })}
      <button onClick={() => onChange({ ...details, materials: [...details.materials, { key: nextKey(), name: '', dimension: 'mass', baseUnit: 'kg' }] })}>新增物料型別</button>
      <fieldset><legend>加工操作</legend>
        <p>對物料做的加工，例如澆鑄、拉伸。節點設為「加工」時要選一項；是否能重工在下方對照表宣告。</p>
        {details.operations.map((o, i) => {
          const inUse = usedOperations.has(o.key);
          return <fieldset key={i}><legend>加工操作 {i + 1}{o.name.trim() ? `：${o.name.trim()}` : ''}</legend>
            <label>名稱<input maxLength={60} value={o.name} onChange={e => setOperation(i, { name: e.target.value })} /></label>
            <details><summary>進階</summary>
              <KeyInput value={o.key} taken={details.operations.filter((_, j) => j !== i).map(x => x.key)} readOnly={inUse} describedBy={inUse ? `operation-${i}-locked` : undefined} onCommit={key => setOperation(i, { key })} />
              {inUse && <p id={`operation-${i}-locked`}>已有節點使用，不能更改識別碼。</p>}
            </details>
            <button disabled={inUse} aria-describedby={inUse ? `operation-${i}-in-use` : undefined} onClick={() => onChange({ ...details, operations: details.operations.filter((_, j) => j !== i), rework: details.rework.filter(r => r.operation !== o.key) })}>移除加工操作</button>
            {inUse && <p id={`operation-${i}-in-use`}>已有節點使用，請先改掉節點的選擇再移除。</p>}
          </fieldset>;
        })}
        <button onClick={() => onChange({ ...details, operations: [...details.operations, { key: nextOperationKey(), name: '' }] })}>新增加工操作</button>
      </fieldset>
      {details.operations.length > 0 && details.materials.length > 0 && <fieldset><legend>可重工對照表</legend>
        <p>物料做過某項加工後，還能不能回鍋重做。每一格都要明確選擇；沒選的格子，只要連到回鍋入庫的流程上游用到它，就會被擋下。不可重工的物料只能報廢。</p>
        {details.materials.map(m => details.operations.map(o => {
          const rule = details.rework.find(r => r.material === m.key && r.operation === o.key);
          return <label key={`${m.key}/${o.key}`}>{m.name.trim() || m.key}做過「{o.name.trim() || o.key}」
            <select value={rule ? (rule.reworkable ? 'yes' : 'no') : ''} onChange={e => setCell(m.key, o.key, e.target.value as '' | 'yes' | 'no')}>
              <option value="">尚未宣告</option><option value="yes">可重工</option><option value="no">不可重工（只能報廢）</option></select></label>;
        }))}
      </fieldset>}
      <FormLibraryPanel forms={forms} materials={details.materials} usedFormIds={usedForms} onChange={onFormsChange} />
    </Column>

    <Column id="node-settings" title="節點的物料流" scroll lead="只列出流程最上層的節點。每個節點可設定為領料、加工、填單、入庫或出庫（入庫可選回鍋，出庫可選報廢）；未完成的設定會在右側「設定檢查」標示。">
      {!graph.factories.length && <p>請先在「流程畫布」建立工廠與生產邏輯。</p>}
      {graph.factories.map(factory => factory.logicGraphIds.map(graphId => graph.graphs.find(g => g.id === graphId)).map(logic => logic && <section key={logic.id} aria-label={`${factory.name.trim() || '（未命名工廠）'} / ${logic.name.trim() || '（未命名生產邏輯）'}`}>
        <h3>{factory.name.trim() || '（未命名工廠）'} / {logic.name.trim() || '（未命名生產邏輯）'}</h3>
        {!logic.nodes.some(n => n.kind === 'node') && <p>這個生產邏輯還沒有節點。</p>}
        {logic.nodes.filter(n => n.kind === 'node').map(node => {
          const behavior = details.nodes[node.id];
          const name = node.name.trim() || '（未命名節點）';
          return <fieldset key={node.id}><legend>{name}</legend>
            <label>物料流類別<select value={behavior?.kind ?? ''} onChange={e => changeKind(node.id, e.target.value as Kind)}>
              <option value="">尚未設定</option><option value="pick">領料</option><option value="fill">填單</option><option value="process">加工</option><option value="sink">入庫或出庫</option></select></label>
            {behavior?.kind === 'process' && !details.operations.length && <p>還沒有加工操作，請先到左側「加工操作」新增。</p>}
            {behavior?.kind === 'process' && <label>加工操作<select value={behavior.operation} onChange={e => setNode(node.id, { ...behavior, operation: e.target.value })}>
              <option value="">請選擇</option>{details.operations.map(o => <option key={o.key} value={o.key}>{o.name.trim() || o.key}</option>)}</select></label>}
            {behavior?.kind === 'sink' && <label>方向<select value={behavior.direction} onChange={e => setNode(node.id, { ...behavior, direction: e.target.value as SinkDirection | '' })}>
              <option value="">請選擇</option>{(Object.keys(SINK_DIRECTIONS) as SinkDirection[]).map(d => <option key={d} value={d}>{SINK_DIRECTIONS[d]}</option>)}</select></label>}
            {behavior && <>
              {(behavior.kind === 'pick' || behavior.kind === 'sink') && <label>倉位代碼<input maxLength={60} value={behavior.location} placeholder="例如 wh.raw" onChange={e => setNode(node.id, { ...behavior, location: e.target.value })} /></label>}
              <label>物料型別<select value={behavior.material} onChange={e => setNode(node.id, { ...behavior, material: e.target.value })}>
                <option value="">請選擇</option>{details.materials.map(m => <option key={m.key} value={m.key}>{m.name.trim() || m.key}</option>)}</select></label>
            </>}
            {behavior?.kind === 'fill' && <FillSettings behavior={behavior} forms={forms} onChange={next => setNode(node.id, next)} />}
          </fieldset>;
        })}
      </section>))}
    </Column>

    <Column id="details-status" title="設定檢查" scroll>
      <div role="status">
        {issues.length > 0 && <><p><Icon name="warning" />尚有未填完的設定：</p><ul>{issues.map((issue, i) => <li key={i}>{issue.message}</li>)}</ul></>}
        {issues.length === 0 && !reports.length && <p><Icon name="info" />建立生產邏輯與節點後，這裡會顯示每個生產邏輯是否可以轉成專案。</p>}
        {issues.length === 0 && reports.map(report => <div key={report.graphId}>
          <h3>{report.label}</h3>
          {report.ok ? <p><Icon name="check" />可以轉成專案。</p> : <><p><Icon name="warning" />尚不能轉成專案：</p><ul>{report.issues.map((issue, i) => <li key={i}>{issue.message}</li>)}</ul></>}
        </div>)}
      </div>
      {orphans.length > 0 && <p role="status"><Icon name="warning" />有 {orphans.length} 個設定對應的節點已不在目前的流程中（{orphans.join('、')}），轉成專案時不會用到。載入了別的流程的設定嗎？</p>}
      <p>設定會放進設定交付包；也可以到「輸出」的「進階」個別下載與載入。重新整理頁面會清空，請先下載。</p>
    </Column>
  </div>;
}

type FillBehavior = Extract<NodeBehavior, { kind: 'fill' }>;

// A fill node names its form and ticks the fields the flow depends on; each tick records the field's type and unit as they are now.
function FillSettings({ behavior, forms, onChange }: { behavior: FillBehavior; forms: FormLibrary; onChange: (next: FillBehavior) => void }) {
  const form = forms.forms.find(f => f.id === behavior.form);
  const toggle = (key: string, on: boolean) => {
    const { [key]: _removed, ...rest } = behavior.requires;
    const field = form?.fields[key];
    const requires: FormRequirement = on && field ? { ...rest, [key]: { type: field.type, ...(field.unit ? { unit: field.unit } : {}), ...(field.type === 'enum' ? { values: [...(field.values ?? [])] } : {}) } } : rest;
    onChange({ ...behavior, requires });
  };
  return <>
    <label>表單<select value={behavior.form} onChange={e => onChange({ ...behavior, form: e.target.value, requires: {} })}>
      <option value="">請選擇</option>{forms.forms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
    {behavior.form && !form && <p>表單庫裡找不到這張表單。</p>}
    {form && <fieldset><legend>流程會用到的欄位</legend>
      <p>勾選流程之後要引用的欄位；沒勾選的欄位修改時不影響流程。</p>
      {Object.entries(form.fields).map(([key, f]) => <label key={key} className="check-row"><input type="checkbox" checked={key in behavior.requires} onChange={e => toggle(key, e.target.checked)} />{f.label?.trim() || key}</label>)}
    </fieldset>}
  </>;
}

// A key typed on the way to another one can equal a key already in the list (deleting one character of operation12 gives operation1).
// The text is kept here while it is typed and only handed over once it is free, so the field never refuses a keystroke and says nothing.
// Invariant: the field shows what the settings hold, or the person is told why not. A draft is only ever dropped, never written by an
// outside change: when the other entries or this entry's own key change from outside (a row was removed, another file was loaded), the draft goes
// and the field shows the setting again, so a half-typed key cannot be carried into a different file's table.
// The note's space is always reserved and its element is a standing assertive live region (only the text changes; a standing role="alert" would put an empty alert in every table row): a line that comes and goes would
// move the buttons below it while the field loses focus so the first click misses, and an alert that appears together with its text may not be read out.
function KeyInput({ value, taken, readOnly, describedBy, onCommit }: { value: string; taken: string[]; readOnly: boolean; describedBy?: string; onCommit: (key: string) => void }) {
  const takenKey = taken.join(' ');
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState({ value, takenKey });
  // Adjusted while rendering, not in an effect: a row that takes over another row's value must not show one frame of the old text.
  if (seen.value !== value || seen.takenKey !== takenKey) { setSeen({ value, takenKey }); setDraft(value); }
  const clash = taken.includes(draft);
  const noteId = useId();
  const shown = draft === '' ? '（空白）' : `「${draft}」`;
  // The two entries already had the same key when they were loaded: nothing was typed here, so there is nothing to restore.
  const note = !clash ? '' : draft === value
    ? `這個識別碼${shown}與另一項重複（載入的檔案本身就有重複），請把其中一項改成別的。`
    : `已有另一個識別碼是${shown}，不能相同。離開這個欄位會還原成目前採用的「${value}」。`;
  return <>
    <label>識別碼（英文字母、數字與底線）<input maxLength={40} value={draft} readOnly={readOnly} aria-describedby={clash ? noteId : describedBy} aria-invalid={clash || undefined}
      onChange={e => { setDraft(e.target.value); if (!taken.includes(e.target.value)) onCommit(e.target.value); }}
      onBlur={() => { if (clash) setDraft(value); }} /></label>
    <p id={noteId} className="key-note" aria-live="assertive" aria-atomic="true">{note}</p>
  </>;
}
