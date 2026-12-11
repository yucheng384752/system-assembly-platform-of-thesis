import { Fragment, useEffect, useState } from 'react';
import type { Recipe } from '../../../libs/ui-runtime/types';
import { emptyProduction, productionErrors, sampleBatch } from '../../../libs/ui-runtime/production';
import { orderedNodes, sequenceEdges, type AovGraphDocument } from './workflowGraph';
import { simulationFieldError, emptySimulation, fieldContract, keepMatchingValues, valueKey, branchesAt, outcomeNames, staleAfter, walkedStations, type Outcome, type SimulationSession } from './simulation';
import { productionBindings } from './ProductionPage';
import type { FormField } from './localData';
// A form with item fields is shown in two zones, as it is delivered (D255, D13): the record fields once, the item fields as the
// values of each row under the record. A form without item fields is shown as before, with no heading.
function fieldZones(fields: FormField[]): [string, FormField[]][] {
  if (!fields.some(f => f.layer === 'item')) return [['', fields]];
  return [['紀錄欄位', fields.filter(f => f.layer !== 'item')], ['明細欄位（每一列各填一次）', fields.filter(f => f.layer === 'item')]];
}
export function WorkflowSimulation({ graph, whole = graph, lineName = '', recipe, session, onChange }: { graph: AovGraphDocument; whole?: AovGraphDocument; lineName?: string; recipe: Recipe; session: SimulationSession; onChange: (s: SimulationSession) => void }) {
  const [notice, setNotice] = useState('');
  const settings = recipe.productionSettings ?? emptyProduction;
  // A product bound to a form of another line's flow does not apply here (D259). One bound to a form the whole flow lacks is still an error.
  const elsewhere = (formId: string) => !graph.forms.some(f => f.id === formId) && whole.forms.some(f => f.id === formId);
  const applicable = { ...settings, products: settings.products.filter(p => !elsewhere(p.formId)) };
  const signature = JSON.stringify([graph, settings]);
  useEffect(() => { if (session.signature !== signature) { const kept = keepMatchingValues(session, graph); const count = (v: SimulationSession['values']) => Object.values(v).flatMap(Object.keys).length; const dropped = count(kept.values) < count(session.values);
    // A concession chosen at a station that no longer allows one is named, so it does not just disappear with the rest (D263).
    const closed = graph.graphs.flatMap(g => g.nodes).filter(n => session.outcomes[n.id] === 'concession' && !n.allowConcession).map(n => `「${n.name}」`);
    onChange({ ...session, ...kept, signature, completed: [], outcomes: {} }); setNotice(`流程或規格更新，完成狀態已重設。${dropped ? '欄位定義已改變的填寫內容已清除。' : ''}${closed.length ? `${closed.join('、')}已不允許特採放行，原本選的特採放行已清除。` : ''}`); } }, [signature, session, onChange, graph]);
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
  const { deadLines, skipped } = walkedStations(graph, session.outcomes);
  const branching = branchesAt(current, node.id);
  const without = (outcomes: SimulationSession['outcomes'], ids: ReadonlySet<string>) => Object.fromEntries(Object.entries(outcomes).filter(([id]) => !ids.has(id)));
  const update = (formId: string, field: FormField, value: string) => { const id = valueKey(node, formId, field.id); const stale = new Set([node.id, ...staleAfter(graph, current, node.id)]); onChange({ ...session, values: { ...session.values, [node.id]: { ...values, [id]: value } }, contracts: { ...session.contracts, [node.id]: { ...session.contracts[node.id], [id]: fieldContract(formId, field) } }, completed: session.completed.filter(id => !stale.has(id)), outcomes: without(session.outcomes, stale) }); setNotice('輸入已更新，此站與後續作業需重新確認。'); };
  // Finishing a station checks what was filled in first; an outcome is accepted only for a station that passes those checks (D249).
  const finish = (outcome: Outcome | null) => {
    const errors = [...productionErrors(settings), ...productionBindings(applicable, graph), ...forms.flatMap(form => form.fields.map(f => simulationFieldError(f, values[valueKey(node, form.id, f.id)] ?? '')).filter(Boolean))];
    if (skipped.has(node.id)) { setNotice('依目前選的處置結果，這一站走不到。要走這一站，請回到分支的那一站改處置。'); return; }
    const prior = sequence.filter(edge => edge.to === node.id && !deadLines.has(edge.id) && !skipped.has(edge.from)).map(edge => current.nodes.find(n => n.id === edge.from)).filter(n => n?.kind === 'node');
    if (prior.some(n => n && !session.completed.includes(n.id))) errors.unshift('請先完成此節點的前置作業；平行作業可各自填寫。');
    const productKey = valueKey(node, product?.formId ?? '', product?.fieldId ?? '');
    if (product && forms.some(f => f.id === product.formId) && values[productKey]?.trim()) { const n = Number(values[productKey]); if (product.lower === null || product.upper === null || !Number.isFinite(n) || n < product.lower || n > product.upper) errors.push(`檢驗值超出 ${product.lower} – ${product.upper} ${product.unit}。`); }
    if (errors.length) { setNotice(errors.join(' ')); return; }
    if (!outcome) { onChange({ ...session, completed: [...new Set([...session.completed, node.id])] }); setNotice(`${node.name}已完成填寫檢查。`); return; }
    const before = Object.hasOwn(session.outcomes, node.id) ? session.outcomes[node.id] : undefined;
    // Passing and releasing by concession go the same way, so swapping one for the other leaves what is already done (D263).
    if (before && before !== outcome && before !== 'fail' && outcome !== 'fail') {
      onChange({ ...session, outcomes: { ...session.outcomes, [node.id]: outcome } });
      setNotice(`${node.name}${outcome === 'concession' ? '已改為特採' : '已改回通過'}，走的路線相同，已完成的站不用重做。`); return;
    }
    // Any other change of outcome, the first one included, undoes what came after the station, on both sides, and above its sub-flow
    // (D263): stations may be finished in any order, so what is above may already be done when the first outcome is chosen.
    const changed = before !== outcome;
    const later = staleAfter(graph, current, node.id);
    const outcomes = { ...without(session.outcomes, later), [node.id]: outcome };
    onChange({ ...session, completed: [...new Set([...session.completed.filter(id => !changed || !later.has(id)), node.id])], outcomes: changed ? outcomes : session.outcomes });
    const next = sequence.filter(x => x.from === node.id && x.condition === (outcome === 'fail' ? 'fail' : 'pass')).map(x => current.nodes.find(n => n.id === x.to)?.name ?? '').join('、');
    setNotice(`${node.name}已完成，處置：${outcomeNames[outcome]}，接下來走「${next}」。`);
  };
  return <section aria-label="逐站模擬" className="workflow-simulation"><h3>逐站模擬</h3><p>讀取正式流程表單與驗證規則。僅演練填寫，不執行 AoV 或寫入生產資料。</p>{lineName && <p>模擬的是產線「{lineName}」的流程（在流程畫布切換）。</p>}
    {settings.products.length > 0 && <label>模擬產品<select value={product?.id ?? ''} onChange={e => { onChange({ ...session, product: e.target.value, completed: [], values: {}, contracts: {}, outcomes: {} }); setNotice('產品已切換，模擬資料已重設。'); }}>{settings.products.map((p, i) => <option key={i} value={p.id}>{p.name || '未命名產品'}</option>)}</select></label>}
    {product && elsewhere(product.formId) && <p>「{product.name}」的檢驗欄位不在這條產線的流程裡，這次演練不檢查它的上下限。</p>}
    {format && <p>批號樣本：{sampleBatch(format.pattern, product?.id ?? 'PRODUCT')}</p>}
    <div className="simulation-tabs" aria-label="作業站">{stages.map(({ node: n, graph: g }, i) => <button key={n.id} aria-pressed={n.id === node.id} onClick={() => { onChange({ ...session, active: n.id }); setNotice(''); }}>{i + 1} {n.name}<small>{g.name} · {skipped.has(n.id) ? '未走到' : session.completed.includes(n.id) ? `已完成${Object.hasOwn(session.outcomes, n.id) ? `（${outcomeNames[session.outcomes[n.id]]}）` : ''}` : n.id === node.id ? '填寫中' : '待填寫'}</small></button>)}</div>
    <form noValidate onSubmit={e => {
      e.preventDefault();
      // Pressing Enter must not pick an outcome for the person: at a branch only the outcome buttons finish the station.
      if (branching) setNotice('這一站之後分兩邊走，請按下面的按鈕說明本站的處置。'); else finish(null);
    }}><h4>{node.name}</h4>{!forms.length ? <p>此節點尚無表單，可確認作業步驟；不模擬設備或外部服務。</p> : forms.map(form => <Fragment key={form.id}>{forms.length > 1 && <h5>{form.name || '（未命名表單）'}</h5>}{fieldZones(form.fields).map(([zone, list]) => <Fragment key={zone}>{zone && (forms.length > 1 ? <h6>{zone}</h6> : <h5>{zone}</h5>)}{list.map(f => <label key={f.id}>{f.name}{f.required ? '（必填）' : ''}{f.type === 'boolean' ? <select value={values[valueKey(node, form.id, f.id)] ?? ''} onChange={e => update(form.id, f, e.target.value)}><option value="">請選擇</option><option value="true">是</option><option value="false">否</option></select> : <input type={['integer', 'decimal'].includes(f.type) ? 'number' : f.type === 'date' ? 'date' : 'text'} step={f.type === 'integer' ? '1' : 'any'} value={values[valueKey(node, form.id, f.id)] ?? ''} onChange={e => update(form.id, f, e.target.value)} />}</label>)}</Fragment>)}</Fragment>)}
      <p role="status">{notice}</p><div className="actions">{branching ? (Object.keys(outcomeNames) as Outcome[]).filter(o => o !== 'concession' || node.allowConcession).map(o => <button key={o} type="button" onClick={() => finish(o)}>完成此站：{outcomeNames[o]}</button>) : <button type="submit">完成此站</button>}<button type="button" onClick={() => { onChange({ ...emptySimulation, signature }); setNotice('模擬已重設。'); }}>重設模擬</button></div>
    </form></section>;
}
