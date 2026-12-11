import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fieldTypes, formError, inferForms, layerError, MAX_FORMS, MAX_SOURCE_NAME, sampleNotes, type FieldType, type FieldValidation, type FormDraft, type FormField, type SampleReport } from './localData';
import { describeEndpoint, nextId } from './workflow';
import { validationError, type AovGraphDocument, type GraphNode } from './workflowGraph';
import { clearEdgeForms, patchCanvasNode } from './canvasEditing';
import { Icon } from './Icons';
import { Modal } from './Modal';
import { exampleHints } from './exampleHints';
import { useExampleHints } from './ExampleHintSettings';
import { useInspectionBindings } from './InspectionBindings';

interface SampleHeld { formId: string; report: SampleReport }

// A node holds its forms in the order they are filled in (D248); each one is edited in its own block, and one more can be added below.
export function NodeForm({ value, node, onChange }: { value: AovGraphDocument; node: GraphNode; onChange: (next: AovGraphDocument) => boolean }) {
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState<SampleHeld | null>(null);
  const latest = useRef(value); latest.current = value;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const forms = node.formIds.flatMap(id => value.forms.find(f => f.id === id) ?? []);
  function create(draft: Omit<FormDraft, 'id'>) {
    const doc = latest.current;
    const owner = doc.graphs.flatMap(g => g.nodes).find(n => n.id === node.id);
    if (!owner || doc.forms.length >= MAX_FORMS) { setError('節點已變更或表單數量已達上限，未加入樣本。'); return ''; }
    const id = nextId('form', doc.forms);
    onChange({ ...patchCanvasNode(doc, node.id, { formIds: [...owner.formIds, id] }), forms: [...doc.forms, { ...draft, id }] });
    return id;
  }
  // The fill order is the stored order: moving a form only swaps it with its neighbour.
  const move = (id: string, delta: -1 | 1) => {
    const from = node.formIds.indexOf(id), to = from + delta;
    if (from < 0 || to < 0 || to >= node.formIds.length) return;
    const next = [...node.formIds]; [next[from], next[to]] = [next[to], next[from]];
    onChange(patchCanvasNode(value, node.id, { formIds: next }));
  };
  return <section aria-labelledby="node-form-title"><h3 id="node-form-title">標準表單</h3>
    <p id="sample-privacy">請使用已去識別化的樣本。表單名稱取自檔名，請確認已去識別化；原始資料列不保留、不上傳。勿輸入個資或秘密值。</p>
    {forms.map((form, index) => <FormEditor key={form.id} value={value} node={node} form={form} index={index} count={forms.length}
      sample={sample} setSample={setSample} onChange={onChange} onMove={move} />)}
    <fieldset disabled={busy || value.forms.length >= MAX_FORMS}><legend className={forms.length ? undefined : 'visually-hidden'}>{forms.length ? '新增另一張表單（排在最後填寫）' : '建立標準表單'}</legend>
      <input id="node-sample" className="file-input" type="file" accept=".csv,text/csv" aria-describedby="sample-privacy node-sample-limits" onChange={async e => {
        const files = Array.from(e.target.files ?? []); e.target.value = ''; if (!files.length) return;
        if (files.length !== 1) { setError('每次只能上傳一個樣本檔。'); return; }
        setBusy(true); setError('');
        try {
          const result = await inferForms(files, latest.current.forms.length);
          if (!mounted.current) return;
          if (result.failures.length) setError(result.failures.map(f => `${f.file}：${f.message}`).join(' '));
          else if (result.forms[0]) { const id = create(result.forms[0]); if (id) setSample({ formId: id, report: result.reports[0] }); setNotice('已推測欄位，原始資料列已捨棄。'); }
        } catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : '無法讀取樣本。'); }
        finally { if (mounted.current) setBusy(false); }
      }} /><label htmlFor="node-sample" className="file-button">選擇標準 CSV 樣本</label>
      <p id="node-sample-limits">單檔 2 MB 以下、最多 100 欄、10000 筆；整份流程最多 50 張表單。</p>
      <button onClick={() => create({ name: `新表單 ${value.forms.length + 1}`, fields: [] })}>新增空白表單</button>
    </fieldset>
    <p role={error ? 'alert' : undefined}>{error}</p><p role="status">{notice}</p>
  </section>;
}

function FormEditor({ value, node, form, index, count, sample, setSample, onChange, onMove }: {
  value: AovGraphDocument; node: GraphNode; form: FormDraft; index: number; count: number; sample: SampleHeld | null;
  setSample: (update: (held: SampleHeld | null) => SampleHeld | null) => void; onChange: (next: AovGraphDocument) => boolean; onMove: (id: string, delta: -1 | 1) => void;
}) {
  const hints = useExampleHints();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const focus = useRef('');
  // Ids are unique per form: two forms of one node may both have a "field-1". The first form keeps the plain ids.
  const at = (id: string) => index ? `${id}-${form.id}` : id;
  const fieldId = (id: string, part: string) => `${index ? `${form.id}-` : ''}${id}-${part}`;
  useLayoutEffect(() => { if (focus.current) { const input = document.getElementById(focus.current); input?.focus(); if (input instanceof HTMLInputElement) input.select(); focus.current = ''; } }, [value]);
  // Nothing left to show full screen once the last field is gone.
  useEffect(() => { if (expanded && !form.fields.length) setExpanded(false); }, [expanded, form.fields.length]);
  const changeForm = (next: FormDraft) => onChange({ ...value, forms: value.forms.map(f => f.id === next.id ? next : f) });
  // A field a relation uses stays in the record layer (D255): the relation compares records, and an item field has no value of its own for the record.
  // The field the person tried to set to item and was refused. What is shown is worked out from the document each time, so it goes
  // when the relation is removed, and it never stands in for another message of the form.
  const [refused, setRefused] = useState('');
  const bindings = useInspectionBindings();
  const bindingOf = (id: string) => bindings.find(b => b.formId === form.id && b.fieldId === id);
  const usedByRelation = (id: string) => value.relations.some(r => [r.from, r.to].some(end => end.formId === form.id && end.fieldId === id));
  const refusedField = form.fields.find(f => f.id === refused && f.layer !== 'item' && usedByRelation(f.id));
  const refusedBinding = form.fields.find(f => f.id === refused && f.layer !== 'item' && bindingOf(f.id));
  const setLayer = (f: FormField, item: boolean) => {
    // A field a relation or a product's inspection spec uses stays in the record layer (D255); the message says which, and goes with its cause.
    if (item && (usedByRelation(f.id) || bindingOf(f.id))) { setRefused(f.id); return; }
    setRefused('');
    changeForm({ ...form, fields: form.fields.map(x => { if (x.id !== f.id) return x; const { layer: _layer, ...rest } = x; return item ? { ...rest, layer: 'item', isKey: false } : rest; }) });
  };
  // Operating any other setting of the form puts the refusal away: it was about the change just refused, not about what is done next.
  const field = (id: string, patch: Partial<FormField>) => { setRefused(''); return changeForm({ ...form, fields: form.fields.map(f => f.id === id ? { ...f, ...patch } : f) }); };
  // Product inspection specs bound to what is being deleted: they would be left pointing at nothing, or at whatever field takes the id next.
  const removedBindings = bindings.filter(b => b.formId === form.id && (deleting === 'form' || b.fieldId === deleting));
  const removedRelations = value.relations.filter(r => [r.from, r.to].some(end => end.formId === form.id && (deleting === 'form' || end.fieldId === deleting)));
  // Shown wherever the fields are being edited, the full-screen dialog included: a warning behind a dialog is not read.
  const renderNotes = (form: FormDraft) => sample?.formId === form.id && <SampleNotes form={form} report={sample.report} />;
  const renderTable = (form: FormDraft) => <div className="field-table-wrap" role="region" aria-label="欄位設定" tabIndex={0}>
  {/* Laid out like the CSV: one column per field with its name on top, one row per setting (D87). */}
  <table className="field-table">
    <caption className="visually-hidden">每一欄是一個欄位，每一列是欄位的一項設定</caption>
    <thead><tr><th scope="col"><span className="visually-hidden">設定項目</span></th>{form.fields.map((f, i) => <th scope="col" key={f.id}>
      <label className="field-no" htmlFor={fieldId(f.id, 'name')}>欄位 {i + 1}</label>
      <input id={fieldId(f.id, 'name')} placeholder={hints ? exampleHints.field : undefined} aria-label={`欄位 ${i + 1} 名稱`} maxLength={100} value={f.name} onChange={e => field(f.id, { name: e.target.value })} />
    </th>)}</tr></thead>
    <tbody>
      <tr><th scope="row">型別</th>{form.fields.map((f, i) => <td key={f.id}>
        <select id={fieldId(f.id, 'type')} aria-label={`欄位 ${i + 1} 型別`} value={f.type} onChange={e => field(f.id, { type: e.target.value as FieldType, validation: undefined })}>{Object.entries(fieldTypes).map(([type, name]) => <option key={type} value={type}>{name}</option>)}</select>
      </td>)}</tr>
      <tr><th scope="row">必填</th>{form.fields.map((f, i) => <td key={f.id} className="check-cell"><input type="checkbox" aria-label={`欄位 ${i + 1} 必填`} checked={f.required} onChange={e => field(f.id, { required: e.target.checked })} /></td>)}</tr>
      <tr><th scope="row">識別欄位</th>{form.fields.map((f, i) => <td key={f.id} className="check-cell"><input type="checkbox" aria-label={`欄位 ${i + 1} 識別欄位`} checked={f.isKey} disabled={f.layer === 'item'} onChange={e => field(f.id, { isKey: e.target.checked })} /></td>)}</tr>
      {/* Record or item (D255): an item field is one of the rows under a record, so it cannot identify the record. */}
      <tr><th scope="row">層</th>{form.fields.map((f, i) => <td key={f.id}>
        <select aria-label={`欄位 ${i + 1} 層`} value={f.layer ?? 'record'} onChange={e => setLayer(f, e.target.value === 'item')}><option value="record">紀錄</option><option value="item">明細</option></select>
      </td>)}</tr>
      {/* Empty means the files use the field name. Not trimmed: the spaces are the reason to write one (D228). */}
      <tr><th scope="row">檔案中的欄名</th>{form.fields.map((f, i) => <td key={f.id}>
        <input aria-label={`欄位 ${i + 1} 檔案中的欄名`} placeholder="與欄位名稱相同" maxLength={MAX_SOURCE_NAME} value={f.sourceName ?? ''} onChange={e => field(f.id, { sourceName: e.target.value === '' ? undefined : e.target.value })} />
        {f.sourceName !== undefined && f.sourceName !== f.sourceName.trim() && <small>前後含空白</small>}
      </td>)}</tr>
      <tr><th scope="row">驗證</th>{form.fields.map(f => <td key={f.id}><FieldRules field={f} idPrefix={index ? `${form.id}-` : ''} onChange={validation => field(f.id, { validation })} /></td>)}</tr>
      <tr><th scope="row">操作</th>{form.fields.map((f, i) => <td key={f.id}><button className="danger" aria-label={`刪除欄位 ${i + 1}`} onClick={() => setDeleting(f.id)}>刪除</button></td>)}</tr>
    </tbody>
  </table>
</div>;
  // Below the buttons the person works with, so that none of these messages moves the table or those buttons (D239). They are here and not
  // above the table because the full-screen dialog shows the table and these buttons, and a message outside it would not be seen there.
  const renderActions = (form: FormDraft) => <><div className="actions"><button id={at('node-add-field')} disabled={form.fields.length >= 100} onClick={() => {
  const id = nextId('field', form.fields); focus.current = fieldId(id, 'name');
  changeForm({ ...form, fields: [...form.fields, { id, name: `新欄位 ${form.fields.length + 1}`, type: 'text', required: false, isKey: false }] });
}}>新增欄位</button><button className="danger" onClick={() => setDeleting('form')}>刪除此表單</button></div><div className="layer-messages">{refusedBinding && <p role="status">欄位「{refusedBinding.name}」已被產品「{bindingOf(refusedBinding.id)?.product || '（未命名）'}」的檢驗規格綁定，明細欄位不能綁定；請先到「參數設定」改綁其他欄位。</p>}{refusedField && <p role="status">欄位「{refusedField.name}」已被表單關聯使用，關聯只能用紀錄欄位，不能設為明細；請先移除使用它的關聯。</p>}{layerError(form) && <p role="status">{layerError(form)}</p>}{form.fields.some(f => f.layer === 'item') && <p role="note">這張表單有明細欄位：同一個識別欄位值的多列會合成一筆紀錄，明細欄位是每一列自己的值。發布後不能增減明細，請先確認這張表單同一個鍵是否會有多列。</p>}</div></>;
  const renderConfirm = (form: FormDraft) => <section aria-label="確認刪除表單內容"><h3>確認刪除</h3><p>{deleting === 'form' ? `表單「${form.name}」與全部欄位` : `欄位「${form.fields.find(f => f.id === deleting)?.name}」`}</p>
  <ul>{removedRelations.map(r => <li key={r.id}>關聯：{describeEndpoint(value, r.from)}至{describeEndpoint(value, r.to)}</li>)}{removedBindings.map((b, i) => <li key={`${b.formId}-${b.fieldId}-${b.productId}-${i}`}>產品檢驗規格：產品「{b.product || '（未命名）'}」的檢驗欄位會失效，請到「參數設定」重新指定</li>)}</ul>
  <button className="danger" onClick={() => {
    // A dataflow line that passed the deleted form stays, without it (D208, D248); a node keeps its other forms and their order.
    const next = deleting === 'form' ? { ...clearEdgeForms(patchCanvasNode(value, node.id, { formIds: node.formIds.filter(id => id !== form.id) }), new Set([form.id])), forms: value.forms.filter(f => f.id !== form.id) } : { ...value, forms: value.forms.map(f => f.id === form.id ? { ...f, fields: f.fields.filter(x => x.id !== deleting) } : f) };
    if (onChange({ ...next, relations: value.relations.filter(r => !removedRelations.includes(r)) })) {
      // Ids are used again by the next form or field: what the sample said about the deleted one must not pass to it.
      const gone = deleting;
      setSample(held => !held || gone === 'form' ? (held?.formId === form.id ? null : held) : held.formId !== form.id ? held : { ...held, report: { ...held.report, paddedTitles: held.report.paddedTitles.filter(id => id !== gone), repeated: held.report.repeated.filter(id => id !== gone), empty: held.report.empty.filter(id => id !== gone) } });
      setDeleting(null); focus.current = at('node-add-field');
    }
  }}>確認刪除表單內容</button><button onClick={() => setDeleting(null)}>取消刪除表單內容</button>
</section>;
  return <section aria-label={count > 1 ? `第 ${index + 1} 張表單` : undefined}>
    {count > 1 && <div className="actions"><h4>第 {index + 1} 張表單（共 {count} 張，依序填寫）</h4>
      <button aria-label={`第 ${index + 1} 張表單提前填寫`} disabled={index === 0} onClick={() => onMove(form.id, -1)}>提前</button>
      <button aria-label={`第 ${index + 1} 張表單延後填寫`} disabled={index === count - 1} onClick={() => onMove(form.id, 1)}>延後</button></div>}
    <label htmlFor={at('node-form-name')}>表單名稱</label><input id={at('node-form-name')} placeholder={hints ? exampleHints.form : undefined} maxLength={100} value={form.name} onChange={e => changeForm({ ...form, name: e.target.value })} />
    <p role="status">{!form.fields.length ? '尚未建立欄位。' : formError(form) === layerError(form) ? '' : formError(form)}</p>
    {form.fields.length > 0 && <div className="actions"><button ref={openButton} aria-haspopup="dialog" aria-expanded={expanded} onClick={() => setExpanded(true)}><Icon name="expand" />展開全螢幕</button></div>}
    {!expanded && <>{renderNotes(form)}{renderTable(form)}{renderActions(form)}{deleting && renderConfirm(form)}</>}
    {expanded && form.fields.length > 0 && <Modal title="欄位設定" onClose={() => setExpanded(false)} returnFocusTo={openButton}>{renderNotes(form)}{renderTable(form)}{renderActions(form)}{deleting && renderConfirm(form)}</Modal>}
  </section>;
}

// What the sample said, for as long as this panel stays open: it is not part of the flow document and is gone
// after a reload, like the rows it was read from (D227).
function SampleNotes({ form, report }: { form: FormDraft; report: SampleReport }) {
  const keys = form.fields.filter(f => f.isKey);
  const weak = keys.filter(f => report.repeated.includes(f.id));
  return <section aria-labelledby="sample-notes-title"><h4 id="sample-notes-title">樣本提醒</h4>
    <ul>{sampleNotes(report, form.fields).map(note => <li key={note}>{note}</li>)}
      {weak.length > 0 && weak.length === keys.length && <li>識別欄位{weak.map(f => `「${f.name}」`).join('、')}在樣本中有重複的值。如果一筆紀錄要靠另一個欄位一起才分得出來（例如同一批號下的每一卷），請把那個欄位也勾為識別欄位{form.fields.some(f => f.layer === 'item') ? '。' : '；如果同一個鍵下的多列是同一筆紀錄的明細（例如一卷一列），請把那些欄位的「層」設為明細，並先確認，因為發布後不能增減明細。'}</li>}
    </ul></section>;
}

function FieldRules({ field, idPrefix, onChange }: { field: FormField; idPrefix: string; onChange: (rules: FieldValidation) => void }) {
  const rules = field.validation ?? {};
  const [inputError, setInputError] = useState('');
  const keys: (keyof FieldValidation)[] = field.type === 'date' ? ['minimumDate', 'maximumDate'] : field.type === 'text' ? ['maxLength', 'allowedValues'] : field.type === 'boolean' ? [] : ['minimum', 'maximum'];
  const labels = { minimum: '最小值', maximum: '最大值', minimumDate: '最早日期', maximumDate: '最晚日期', maxLength: '最大長度', allowedValues: '允許值（每行一項）' };
  const update = (key: keyof FieldValidation, text: string) => {
    const next = { ...rules };
    if (!text) delete next[key];
    else if (key === 'allowedValues') {
      const values = text.split('\n');
      if (values.length > 100 || values.some(v => v.length > 100)) { setInputError('允許值最多 100 項，每項最多 100 字。'); return; }
      next.allowedValues = [...new Set(values.filter(Boolean))];
      if (!next.allowedValues.length) delete next.allowedValues;
    } else if (key === 'minimumDate' || key === 'maximumDate') next[key] = text;
    else {
      const number = Number(text);
      if (!Number.isFinite(number) || (key === 'maxLength' && (!Number.isInteger(number) || number < 1 || number > 10000))) { setInputError('最大長度須為 1 至 10000 的整數。'); return; }
      next[key] = number;
    }
    setInputError(''); onChange(next);
  };
  const count = Object.keys(rules).length; const problem = Boolean(inputError || validationError(field));
  return <details><summary>{problem ? '請檢查' : count ? `${count} 項規則` : '未設定'}</summary>{keys.length ? keys.map(key => <div key={key}>
    <label htmlFor={`${idPrefix}${field.id}-${key}`}>{labels[key]}</label>
    {key === 'allowedValues' ? <textarea id={`${idPrefix}${field.id}-${key}`} defaultValue={rules.allowedValues?.join('\n') ?? ''} onBlur={e => update(key, e.target.value)} />
      : <input id={`${idPrefix}${field.id}-${key}`} type={key.endsWith('Date') ? 'text' : 'number'} placeholder={key.endsWith('Date') ? 'YYYY-MM-DD' : undefined} step={field.type === 'integer' || key === 'maxLength' ? 1 : 'any'} min={key === 'maxLength' ? 1 : undefined} max={key === 'maxLength' ? 10000 : undefined} value={rules[key] ?? ''} onChange={e => update(key, e.target.value)} />}
  </div>) : <p>是／否欄位無額外驗證規則。</p>}<p role="status">{inputError || validationError(field)}</p></details>;
}
