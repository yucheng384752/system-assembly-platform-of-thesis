import type { AovGraphDocument, GraphNode } from './workflowGraph';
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
export interface SimulationSession { values: Record<string, Record<string, string>>; contracts: Record<string, Record<string, string>>; completed: string[]; active: string; signature: string; product: string }
export const emptySimulation: SimulationSession = { values: {}, contracts: {}, completed: [], active: '', signature: '', product: '' };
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
