import { endpoint, findCycle, nextId, type FormEndpoint, type FormRelation } from './workflow';
import { fieldTypes, type FormDraft } from './localData';
import { hasLineSubflows, lineCodesOf, resolveLine } from './lines';
import { formFactories, nodeOfForm, orderedNodes, type AovGraphDocument, type GraphNode } from './workflowGraph';

type Workflow = AovGraphDocument;

export interface Candidate { from: FormEndpoint; to: FormEndpoint }
const key = (name: string) => name.replace(/\s/g, '');
// D81: only forms of one factory can be related; a form no node owns belongs to no factory.
const sameFactory = (doc: Workflow) => { const of = formFactories(doc); return (a: string, b: string) => of.has(a) && of.get(a) === of.get(b); };
const linked = (doc: Workflow, a: string, b: string) => doc.relations.some(r =>
  (r.from.formId === a && r.to.formId === b) || (r.from.formId === b && r.to.formId === a));

// D259: forms of different lines never meet, and the order is a line's order, so a document with per-line sub-flows is read once per line
// (and once with the default sub-flows, for forms no line uses any more).
const readingsOf = (doc: Workflow): Workflow[] => [...lineCodesOf(doc).map(code => resolveLine(doc, code)), { ...doc, graphs: doc.graphs.map(g => ({ ...g, nodes: g.nodes.map(({ childGraphByLine: _perLine, ...n }) => n) })) }];
const placedForms = (reading: Workflow) => new Set(orderedNodes(reading).flatMap(x => x.node.formIds));

// D19: same name ignoring whitespace, same type, and at least one side marked isKey. Deterministic, never auto-applied.
// Direction follows workflow order (the earlier node is upstream); pairs already linked or that would close a cycle are skipped (D22).
export function inferCandidates(doc: Workflow): Candidate[] {
  if (!hasLineSubflows(doc)) return candidatesOf(doc, doc);
  const found = new Map<string, Candidate>();
  for (const reading of readingsOf(doc)) {
    const placed = placedForms(reading);
    for (const candidate of candidatesOf(reading, doc)) {
      if (!placed.has(candidate.from.formId) || !placed.has(candidate.to.formId)) continue;
      const pair = [`${candidate.from.formId}.${candidate.from.fieldId}`, `${candidate.to.formId}.${candidate.to.fieldId}`].sort().join('|');
      if (!found.has(pair)) found.set(pair, candidate);
    }
  }
  return [...found.values()];
}
// Candidates read from one flow; `whole` is the full document, whose relations decide what is already linked or would close a cycle.
function candidatesOf(doc: Workflow, whole: Workflow): Candidate[] {
  const owners = orderedNodes(doc).map(x => x.node);
  const order = (form: FormDraft) => {
    const step = nodeOfForm(doc, form.id);
    // Forms of one node follow that node's fill order (formIds); a form no node owns keeps library order.
    return [step ? owners.findIndex(n => n.id === step.id) : owners.length, step ? step.formIds.indexOf(form.id) : doc.forms.indexOf(form)];
  };
  const sorted = [...doc.forms].sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1]);
  const result: Candidate[] = [];
  const together = sameFactory(doc);
  sorted.forEach((upstream, index) => sorted.slice(index + 1).forEach(downstream => {
    if (!together(upstream.id, downstream.id) || linked(whole, upstream.id, downstream.id) || findCycle(whole, { from: upstream.id, to: downstream.id })) return;
    for (const a of upstream.fields) for (const b of downstream.fields) {
      if (a.layer !== 'item' && b.layer !== 'item' && key(a.name) && key(a.name) === key(b.name) && a.type === b.type && (a.isKey || b.isKey)) {
        result.push({ from: { formId: upstream.id, fieldId: a.id }, to: { formId: downstream.id, fieldId: b.id } });
      }
    }
  }));
  return result;
}
// Why an identifier field found no partner. Only identifier fields are explained (any other shared column would be noise),
// and only two deterministic cases: same name but different type, or a similar name that D19 does not match.
// Hints never create candidates; the user fixes the forms and the candidate appears (D19, A21).
export function explainMissedCandidates(doc: Workflow): string[] {
  const candidatePairs = new Set(inferCandidates(doc).flatMap(c => [`${c.from.formId}|${c.to.formId}`, `${c.to.formId}|${c.from.formId}`]));
  const similar = (a: string, b: string) => {
    const [short, long] = [key(a), key(b)].sort((x, y) => x.length - y.length);
    return short.length >= 2 && short !== long && long.includes(short);
  };
  const seen = new Set<string>();
  const reasons: string[] = [];
  const together = sameFactory(doc);
  // Forms that no one reading holds are never filled in on the same line: renaming them would not make a candidate appear, so no hint is given.
  const placed = hasLineSubflows(doc) ? readingsOf(doc).map(placedForms) : undefined;
  const meet = (a: string, b: string) => !placed || placed.some(forms => forms.has(a) && forms.has(b));
  doc.forms.forEach((a, index) => doc.forms.slice(index + 1).forEach(b => {
    if (!together(a.id, b.id) || !meet(a.id, b.id) || linked(doc, a.id, b.id) || candidatePairs.has(`${a.id}|${b.id}`)) return;
    for (const [own, other] of [[a, b], [b, a]] as const) for (const field of own.fields.filter(f => f.isKey)) {
      const same = other.fields.find(f => key(f.name) === key(field.name));
      const near = same ? undefined : other.fields.find(f => similar(f.name, field.name));
      const partner = same ?? near;
      if (!partner) continue;
      const pair = [`${own.id}:${field.id}`, `${other.id}:${partner.id}`].sort().join('|');
      if (seen.has(pair)) continue;
      seen.add(pair);
      const typeNames = `${fieldTypes[field.type]}與${fieldTypes[partner.type]}`;
      if (same && same.type !== field.type) {
        reasons.push(`「${own.name}」的「${field.name}」是${fieldTypes[field.type]}，「${other.name}」的「${same.name}」是${fieldTypes[same.type]}，型別不同，無法相連。請到「表單」把兩邊改成相同型別。`);
      } else if (near) {
        reasons.push(`「${own.name}」的識別欄位「${field.name}」在「${other.name}」沒有名稱相同的欄位；「${near.name}」名稱相近。若它們是同一個編號，請到「表單」把名稱改成一致${near.type !== field.type ? `，並把型別改成相同（目前是${typeNames}）` : ''}。`);
      }
    }
  }));
  return reasons;
}
export function addRelation<T extends Workflow>(doc: T, candidate: Candidate, origin: FormRelation['origin']): T {
  return { ...doc, relations: [...doc.relations, { id: nextId('rel', doc.relations), kind: 'shared-key', from: { ...candidate.from }, to: { ...candidate.to }, origin, confirmed: true }] };
}

export interface TraceLink { form: FormDraft; node?: GraphNode; via: string }
export interface Trace { form: FormDraft; node?: GraphNode; upstream: TraceLink[]; downstream: TraceLink[] }
// A23: for a record of this form, which node fills it, which role owns it, and which forms it links to through confirmed relations.
export function traceForm(doc: Workflow, formId: string): Trace | undefined {
  const form = doc.forms.find(f => f.id === formId);
  if (!form) return undefined;
  const link = (relation: FormRelation, other: FormEndpoint, own: FormEndpoint): TraceLink[] => {
    const target = endpoint(doc, other); const self = endpoint(doc, own);
    return target.form && target.field && self.field ? [{ form: target.form, node: nodeOfForm(doc, target.form.id), via: self.field.name === target.field.name ? self.field.name : `${self.field.name} ＝ ${target.field.name}` }] : [];
  };
  return {
    form, node: nodeOfForm(doc, formId),
    upstream: doc.relations.filter(r => r.to.formId === formId).flatMap(r => link(r, r.from, r.to)),
    downstream: doc.relations.filter(r => r.from.formId === formId).flatMap(r => link(r, r.to, r.from)),
  };
}
