import { Fragment, useEffect, useState } from 'react';
import type { Recipe } from '../../../libs/ui-runtime/types';
import { emptyProduction, productionErrors, sampleBatch } from '../../../libs/ui-runtime/production';
import { orderedNodes, sequenceEdges, type AovGraphDocument } from './workflowGraph';
import { simulationFieldError, emptySimulation, fieldContract, keepMatchingValues, valueKey, type SimulationSession } from './simulation';
import { productionBindings } from './ProductionPage';
import type { FormField } from './localData';
// A form with item fields is shown in two zones, as it is delivered (D255, D13): the record fields once, the item fields as the
// values of each row under the record. A form without item fields is shown as before, with no heading.
function fieldZones(fields: FormField[]): [string, FormField[]][] {
  if (!fields.some(f => f.layer === 'item')) return [['', fields]];
  return [['紀錄欄位', fields.filter(f => f.layer !== 'item')], ['明細欄位（每一列各填一次）', fields.filter(f => f.layer === 'item')]];
}
export function WorkflowSimulation({ graph, lineName = '', recipe, session, onChange }: { graph: AovGraphDocument; lineName?: string; recipe: Recipe; session: SimulationSession; onChange: (s: SimulationSession) => void }) {
  const [notice, setNotice] = useState('');
  const settings = recipe.productionSettings ?? emptyProduction;
  const signature = JSON.stringify([graph, settings]);
  useEffect(() => { if (session.signature !== signature) { const kept = keepMatchingValues(session, graph); const count = (v: SimulationSession['values']) => Object.values(v).flatMap(Object.keys).length; const dropped = count(kept.values) < count(session.values);
    onChange({ ...session, ...kept, signature, completed: [] }); setNotice(`流程或規格更新，完成狀態已重設。${dropped ? '欄位定義已改變的填寫內容已清除。' : ''}`); } }, [signature, session, onChange, graph]);
  const stages = orderedNodes(graph).filter(x => x.node.kind === 'node');
  const selected = stages.find(x => x.node.id === session.active) ?? stages[0];
  if (!selected) return <p>請先在畫布建立作業節點。</p>;
  const { node, graph: current } = selected;
  const forms = node.formIds.flatMap(id => graph.forms.find(f => f.id === id) ?? []);
  const product = settings.products.find(p => p.id === session.product) ?? settings.products[0];
  const format = settings.formats.find(f => f.id === (product?.formatId ?? settings.defaultFormatId));
  const values = session.values[node.id] ?? {};
  // Stations follow sequence lines only: a dataflow line neither makes a later station stale nor counts as a station to finish first.
  const sequence = sequenceEdges(current);
  const update = (formId: string, field: FormField, value: string) => { const id = valueKey(node, formId, field.id); const stale = new Set([node.id]); for (const id of stale) { sequence.filter(e => e.from === id).forEach(e => stale.add(e.to)); } onChange({ ...session, values: { ...session.values, [node.id]: { ...values, [id]: value } }, contracts: { ...session.contracts, [node.id]: { ...session.contracts[node.id], [id]: fieldContract(formId, field) } }, completed: session.completed.filter(id => !stale.has(id)) }); setNotice('輸入已更新，此站與後續作業需重新確認。'); };
  return <section aria-label="逐站模擬" className="workflow-simulation"><h3>逐站模擬</h3><p>讀取正式流程表單與驗證規則。僅演練填寫，不執行 AoV 或寫入生產資料。</p>{lineName && <p>模擬的是產線「{lineName}」的流程（在流程畫布切換）。</p>}
    {settings.products.length > 0 && <label>模擬產品<select value={product?.id ?? ''} onChange={e => { onChange({ ...session, product: e.target.value, completed: [], values: {}, contracts: {} }); setNotice('產品已切換，模擬資料已重設。'); }}>{settings.products.map((p, i) => <option key={i} value={p.id}>{p.name || '未命名產品'}</option>)}</select></label>}
    {format && <p>批號樣本：{sampleBatch(format.pattern, product?.id ?? 'PRODUCT')}</p>}
    <div className="simulation-tabs" aria-label="作業站">{stages.map(({ node: n, graph: g }, i) => <button key={n.id} aria-pressed={n.id === node.id} onClick={() => { onChange({ ...session, active: n.id }); setNotice(''); }}>{i + 1} {n.name}<small>{g.name} · {session.completed.includes(n.id) ? '已完成' : n.id === node.id ? '填寫中' : '待填寫'}</small></button>)}</div>
    <form noValidate onSubmit={e => {
      e.preventDefault(); const errors = [...productionErrors(settings), ...productionBindings(settings, graph), ...forms.flatMap(form => form.fields.map(f => simulationFieldError(f, values[valueKey(node, form.id, f.id)] ?? '')).filter(Boolean))];
      const prior = sequence.filter(edge => edge.to === node.id).map(edge => current.nodes.find(n => n.id === edge.from)).filter(n => n?.kind === 'node');
      if (prior.some(n => n && !session.completed.includes(n.id))) errors.unshift('請先完成此節點的前置作業；平行作業可各自填寫。');
      const productKey = valueKey(node, product?.formId ?? '', product?.fieldId ?? '');
      if (product && forms.some(f => f.id === product.formId) && values[productKey]?.trim()) { const n = Number(values[productKey]); if (product.lower === null || product.upper === null || !Number.isFinite(n) || n < product.lower || n > product.upper) errors.push(`檢驗值超出 ${product.lower} – ${product.upper} ${product.unit}。`); }
      if (errors.length) { setNotice(errors.join(' ')); return; }
      onChange({ ...session, completed: [...new Set([...session.completed, node.id])] }); setNotice(`${node.name}已完成填寫檢查。`);
    }}><h4>{node.name}</h4>{!forms.length ? <p>此節點尚無表單，可確認作業步驟；不模擬設備或外部服務。</p> : forms.map(form => <Fragment key={form.id}>{forms.length > 1 && <h5>{form.name || '（未命名表單）'}</h5>}{fieldZones(form.fields).map(([zone, list]) => <Fragment key={zone}>{zone && (forms.length > 1 ? <h6>{zone}</h6> : <h5>{zone}</h5>)}{list.map(f => <label key={f.id}>{f.name}{f.required ? '（必填）' : ''}{f.type === 'boolean' ? <select value={values[valueKey(node, form.id, f.id)] ?? ''} onChange={e => update(form.id, f, e.target.value)}><option value="">請選擇</option><option value="true">是</option><option value="false">否</option></select> : <input type={['integer', 'decimal'].includes(f.type) ? 'number' : f.type === 'date' ? 'date' : 'text'} step={f.type === 'integer' ? '1' : 'any'} value={values[valueKey(node, form.id, f.id)] ?? ''} onChange={e => update(form.id, f, e.target.value)} />}</label>)}</Fragment>)}</Fragment>)}
      <p role="status">{notice}</p><div className="actions"><button type="submit">完成此站</button><button type="button" onClick={() => { onChange({ ...emptySimulation, signature }); setNotice('模擬已重設。'); }}>重設模擬</button></div>
    </form></section>;
}
