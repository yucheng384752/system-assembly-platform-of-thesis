import { sequenceEdges, type AovGraphDocument, type Graph, type GraphNode } from './workflowGraph';
import type { FormField } from './localData';
export function simulationFieldError(field: FormField, value: string): string {
  if (!value.trim()) return field.required ? `${field.name}為必填。` : '';
  const r = field.validation;
  if (field.type === 'integer' || field.type === 'decimal') {
    const n = Number(value);
    if (!Number.isFinite(n) || (field.type === 'integer' && !Number.isSafeInteger(n))) return `${field.name}需為有效${field.type === 'integer' ? '整數' : '數值'}。`;
    if ((r?.minimum !== undefined && n < r.minimum) || (r?.maximum !== undefined && n > r.maximum)) return `${field.name}超出表單規格。`;
  }
  if (field.type === 'text' && ((r?.maxLength !== undefined && value.length > r.maxLength) || (r?.allowedValues && !r.allowedValues.includes(value)))) return `${field.name}不符合文字規則。`;
  if (field.type === 'date') {
    const d = new Date(value); if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== value) return `${field.name}日期無效。`;
    if ((r?.minimumDate && value < r.minimumDate) || (r?.maximumDate && value > r.maximumDate)) return `${field.name}超出日期範圍。`;
  }
  if (field.type === 'boolean' && !['true', 'false'].includes(value)) return `${field.name}請選擇是或否。`;
  return '';
}
// contracts holds, per node and field, the form and field definition each value was typed against.
// outcomes holds what the person chose at a completed station that branches (D249): the practice run's own state, never written to the flow.
export type Outcome = 'pass' | 'concession' | 'fail';
export const outcomeNames: Record<Outcome, string> = { pass: '通過', concession: '特採放行', fail: '不通過' };
export interface SimulationSession { values: Record<string, Record<string, string>>; contracts: Record<string, Record<string, string>>; completed: string[]; active: string; signature: string; product: string; outcomes: Record<string, Outcome> }
export const emptySimulation: SimulationSession = { values: {}, contracts: {}, completed: [], active: '', signature: '', product: '', outcomes: {} };

/** True when the station's lines on are a pass/fail pair, so finishing it needs to say which. */
export const branchesAt = (graph: Graph, nodeId: string): boolean => sequenceEdges(graph).some(e => e.from === nodeId && e.condition !== undefined);

/**
 * What the outcomes chosen so far leave out. `deadLines` are the lines not taken (a concession goes the pass way, D249); `skipped` are the
 * stations only those lines led to, and everything inside the sub-flow of a skipped station. A station not connected from the start
 * either way is not called skipped.
 */
export function walkedStations(doc: AovGraphDocument, outcomes: Readonly<Record<string, Outcome>>): { deadLines: Set<string>; skipped: Set<string> } {
  const deadLines = new Set(doc.graphs.flatMap(g => sequenceEdges(g).filter(e => {
    const outcome = Object.hasOwn(outcomes, e.from) ? outcomes[e.from] : undefined;
    return outcome !== undefined && e.condition !== undefined && e.condition !== (outcome === 'fail' ? 'fail' : 'pass');
  }).map(e => e.id)));
  const skipped = new Set<string>();
  const reach = (graph: Graph, without: ReadonlySet<string>) => {
    const seen = new Set(graph.nodes.filter(n => n.kind === 'start').map(n => n.id));
    for (const id of seen) for (const e of sequenceEdges(graph)) if (e.from === id && !without.has(e.id)) seen.add(e.to);
    return seen;
  };
  for (const graph of doc.graphs) {
    const alive = reach(graph, deadLines);
    for (const id of reach(graph, new Set())) if (!alive.has(id)) skipped.add(id);
  }
  return { deadLines, skipped: withInside(doc, skipped) };
}

// A station takes its sub-flow with it, however deep (a Set is iterated over what is added to it, so this reaches every level).
function withInside(doc: AovGraphDocument, stations: Set<string>): Set<string> {
  for (const id of stations) {
    const child = doc.graphs.flatMap(g => g.nodes).find(n => n.id === id)?.childGraphId;
    for (const node of doc.graphs.find(g => g.id === child)?.nodes ?? []) stations.add(node.id);
  }
  return stations;
}

/** Everything that comes after a station: what its lines lead to in its graph, and all that is inside the sub-flows of those. The station itself is not in it. */
export function stationsAfter(doc: AovGraphDocument, graph: Graph, nodeId: string): Set<string> {
  const after = new Set([nodeId]);
  for (const id of after) for (const e of sequenceEdges(graph)) if (e.from === id) after.add(e.to);
  after.delete(nodeId);
  return withInside(doc, after);
}
/**
 * Everything that must be done again when a station's value or outcome changes (D263): what comes after it in its own graph, and, for a
 * station inside a sub-flow, what comes after the station holding that sub-flow, at every level up. Neither the station itself nor the
 * stations holding it are in it.
 */
export function staleAfter(doc: AovGraphDocument, graph: Graph, nodeId: string): Set<string> {
  const stale = stationsAfter(doc, graph, nodeId);
  for (const id of aboveStations(doc, graph)) stale.add(id);
  return stale;
}

/** What comes after the stations holding `graph`, level by level up to the top (a Set is iterated over what is added to it). */
export function aboveStations(doc: AovGraphDocument, graph: Graph): Set<string> {
  const above = new Set<string>(), inside = new Set([graph.id]);
  for (const child of inside) for (const holder of doc.graphs) for (const node of holder.nodes) {
    if (node.childGraphId !== child) continue;
    for (const id of stationsAfter(doc, holder, node.id)) above.add(id);
    inside.add(holder.id);
  }
  return above;
}
export const fieldContract = (formId: string, field: FormField) => JSON.stringify([formId, field]);
// Where a node's typed value lives. A node may hold several forms (D248) whose field ids can repeat, so every form but the first is
// qualified by its own id; the first keeps the plain field id, as before. If the forms are reordered the stored contract no longer
// matches and the value is dropped rather than moved to another form.
export const valueKey = (node: Pick<GraphNode, 'formIds'>, formId: string, fieldId: string) => node.formIds[0] === formId ? fieldId : `${formId}:${fieldId}`;
// Node, form and field ids are reused after a delete, so an id alone does not say the value still belongs to the same field:
// a value stays only while the node still uses the same form and that field's definition is unchanged.
export function keepMatchingValues(session: SimulationSession, graph: AovGraphDocument): Pick<SimulationSession, 'values' | 'contracts'> {
  const values: SimulationSession['values'] = {}, contracts: SimulationSession['contracts'] = {};
  for (const node of graph.graphs.flatMap(g => g.nodes)) {
    for (const form of node.formIds.flatMap(id => graph.forms.find(f => f.id === id) ?? [])) for (const field of form.fields) {
      const key = valueKey(node, form.id, field.id), contract = fieldContract(form.id, field), value = session.values[node.id]?.[key];
      if (value === undefined || session.contracts[node.id]?.[key] !== contract) continue;
      (values[node.id] ??= {})[key] = value; (contracts[node.id] ??= {})[key] = contract;
    }
  }
  return { values, contracts };
}
