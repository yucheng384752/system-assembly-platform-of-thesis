import { removeGraphs } from './canvasEditing';
import { MAX_FORMS } from './localData';
import { resolveLine } from './lines';
import { nextId } from './workflow';
import { childGraphIdsOf, integrityErrors, MAX_GRAPHS, newGraphParts, type AovGraphDocument, type AovLine, type Graph } from './workflowGraph';

// Editing the production lines of a document (D259). Every function takes the document itself, never one line's resolved flow:
// that copy has lost the other lines (see losesLineData). A removal leaves an emptied `lines` or childGraphByLine behind rather than
// a missing one, so it is told apart from such a loss; the export writes neither.

export const MAX_LINES = 20;
// The most relations a document may hold (schemas/aov.schema.json, relations.maxItems).
const MAX_RELATIONS = 1225;
const LINE_CODE = /^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/;

/** Why a new line's code and name cannot be used; '' when they can. */
export function newLineProblem(doc: AovGraphDocument, code: string, name: string): string {
  const lines = doc.lines ?? [];
  if (lines.length >= MAX_LINES) return `最多 ${MAX_LINES} 條產線。`;
  if (!LINE_CODE.test(code) || code.length > 50) return '產線代碼只能用英文字母、數字與連字號（不可開頭、結尾或連用連字號），最多 50 字。';
  if (lines.some(l => l.code.toLowerCase() === code.toLowerCase())) return `已經有代碼是「${code}」的產線（代碼不分大小寫）。`;
  return lineNameProblem(doc, name);
}
/** Why a name cannot be given to the line `code` (or to a new line); '' when it can. */
export function lineNameProblem(doc: AovGraphDocument, name: string, code?: string): string {
  const wanted = name.trim();
  if (!wanted) return '請填產線名稱。';
  if (wanted.length > 100) return '產線名稱最多 100 字。';
  if ((doc.lines ?? []).some(l => l.code !== code && l.name.trim() === wanted)) return `已經有叫「${wanted}」的產線。`;
  return '';
}

export const addLine = (doc: AovGraphDocument, line: AovLine): AovGraphDocument => ({ ...doc, lines: [...(doc.lines ?? []), { code: line.code, name: line.name.trim() }] });
export const renameLine = (doc: AovGraphDocument, code: string, name: string): AovGraphDocument =>
  ({ ...doc, lines: (doc.lines ?? []).map(l => l.code === code ? { ...l, name: name.trim().slice(0, 100) } : l) });

// The nodes stop naming a sub-flow for this line, then those sub-flows go with everything below them.
function dropSubflows(doc: AovGraphDocument, code: string, nodeId?: string) {
  const dropped: string[] = [];
  const graphs = doc.graphs.map(g => ({ ...g, nodes: g.nodes.map(n => {
    if ((nodeId && n.id !== nodeId) || !n.childGraphByLine || !Object.hasOwn(n.childGraphByLine, code)) return n;
    const { [code]: gone, ...rest } = n.childGraphByLine;
    dropped.push(gone);
    return { ...n, childGraphByLine: rest };
  }) }));
  return removeGraphs({ ...doc, graphs }, dropped);
}

/** Removing a line, with what goes with it (the same shape as the other removals, so the person is shown it first). */
export function removeLine(doc: AovGraphDocument, code: string) {
  const removal = dropSubflows(doc, code);
  return { ...removal, value: { ...removal.value, lines: (doc.lines ?? []).filter(l => l.code !== code) } };
}
/** The node goes back to the default sub-flow on this line; the line's own sub-flow is removed. */
export const removeLineSubflow = (doc: AovGraphDocument, nodeId: string, code: string) => dropSubflows(doc, code, nodeId);

/**
 * Gives a node its own sub-flow on one line, as a copy of what the line walks now (the default sub-flow), so the person changes only what differs.
 * Copied nodes, lines and forms get new identifiers (a form belongs to one node); relations that touch a copied form are copied with it.
 * A node without a default sub-flow gets an empty one. Material settings of the node details step are keyed by node and are not copied.
 * A deeper sub-flow the line already had of its own is not copied again: it moves to the copy, which is where the line walks from now on.
 */
export function addLineSubflow(doc: AovGraphDocument, nodeId: string, code: string): { value: AovGraphDocument; graphId: string } | { problem: string } {
  const line = doc.lines?.find(l => l.code === code);
  const node = doc.graphs.flatMap(g => g.nodes).find(n => n.id === nodeId);
  if (!line || !node || node.kind !== 'node') return { problem: '找不到這個節點或產線。' };
  if (node.childGraphByLine && Object.hasOwn(node.childGraphByLine, code)) return { problem: '這條產線已經有專用的子流程。' };
  if (!lineWalks(doc, nodeId, code)) return { problem: `「${line.name}」走不到這個節點（上層已用專用子流程），不用在這裡建立。` };
  const clip = (text: string) => text.slice(0, 100);
  const graphs: Graph[] = [], layout = { ...doc.layout }, forms = [...doc.forms], relations = [...doc.relations];
  const taken = {
    graphs: doc.graphs.map(g => ({ id: g.id })), nodes: doc.graphs.flatMap(g => g.nodes.map(n => ({ id: n.id }))), edges: doc.graphs.flatMap(g => g.edges.map(e => ({ id: e.id }))),
  };
  const fresh = (prefix: string, list: { id: string }[]) => { const id = nextId(prefix, list); list.push({ id }); return id; };
  const formCopies = new Map<string, string>();
  const moved = new Set<string>(); // nodes of the default flow whose own sub-flow for this line moves to their copy
  const copy = (sourceId: string): string => {
    const source = doc.graphs.find(g => g.id === sourceId)!;
    const id = fresh('graph', taken.graphs);
    const nodeCopies = new Map(source.nodes.map(n => [n.id, fresh('node', taken.nodes)] as const));
    const copiedNodes = source.nodes.map(({ childGraphByLine, ...n }) => {
      const own = childGraphByLine && Object.hasOwn(childGraphByLine, code) ? childGraphByLine[code] : undefined;
      if (own) moved.add(n.id);
      const formIds = n.formIds.map(formId => {
        const form = doc.forms.find(f => f.id === formId)!;
        const formCopy = nextId('form', forms);
        forms.push({ id: formCopy, name: clip(`${form.name}（${line.name}）`), fields: structuredClone(form.fields) });
        formCopies.set(formId, formCopy);
        return formCopy;
      });
      return { ...n, id: nodeCopies.get(n.id)!, params: { ...n.params }, formIds, childGraphId: own ?? (n.childGraphId ? copy(n.childGraphId) : null) };
    });
    graphs.push({ id, name: clip(`${source.name}（${line.name}）`), nodes: copiedNodes,
      edges: source.edges.map(e => ({ ...e, id: fresh('edge', taken.edges), from: nodeCopies.get(e.from)!, to: nodeCopies.get(e.to)!, ...(e.formIds ? { formIds: [...e.formIds] } : {}) })) });
    if (doc.layout[sourceId]) layout[id] = Object.fromEntries(Object.entries(doc.layout[sourceId]).flatMap(([from, at]) => nodeCopies.has(from) ? [[nodeCopies.get(from)!, { ...at }]] : []));
    return id;
  };
  let graphId: string;
  if (node.childGraphId) graphId = copy(node.childGraphId);
  else {
    graphId = fresh('graph', taken.graphs);
    const parts = newGraphParts(graphId, clip(`${node.name}（${line.name}）`) || '子流程');
    graphs.push(parts.graph); layout[graphId] = parts.layout;
  }
  if (doc.graphs.length + graphs.length > MAX_GRAPHS) return { problem: `流程最多 ${MAX_GRAPHS} 張圖，沒有空間再複製。` };
  if (forms.length > MAX_FORMS) return { problem: `流程最多 ${MAX_FORMS} 張表單，目前已有 ${doc.forms.length} 張，複製會再增加 ${forms.length - doc.forms.length} 張。` };
  // Counted before any is made: finding a free identifier for each is slow when there are very many.
  const touching = doc.relations.filter(r => formCopies.has(r.from.formId) || formCopies.has(r.to.formId)).length;
  if (doc.relations.length + touching > MAX_RELATIONS) return { problem: `流程最多 ${MAX_RELATIONS} 條表單關聯，目前已有 ${doc.relations.length} 條，複製會再增加 ${touching} 條。` };
  for (const relation of doc.relations) {
    const from = formCopies.get(relation.from.formId), to = formCopies.get(relation.to.formId);
    if (!from && !to) continue;
    relations.push({ ...relation, id: nextId('rel', relations), from: { ...relation.from, formId: from ?? relation.from.formId }, to: { ...relation.to, formId: to ?? relation.to.formId } });
  }
  const value: AovGraphDocument = {
    ...doc, layout, forms, relations,
    graphs: [...doc.graphs.map(g => ({ ...g, nodes: g.nodes.map(n => {
      if (n.id === nodeId) return { ...n, childGraphByLine: { ...n.childGraphByLine, [code]: graphId } };
      if (!moved.has(n.id)) return n;
      const { [code]: _moved, ...rest } = n.childGraphByLine!;
      return { ...n, childGraphByLine: rest };
    }) })), ...graphs],
  };
  // Dataflow lines in the sub-flows only this line walks (the copies, the ones moved to them and its others) pass the copied forms:
  // the line no longer has the originals. Graphs every line walks keep naming the originals.
  const repointed: AovGraphDocument = { ...value, graphs: value.graphs.map(g => lineOwnerOf(value, g.id) !== code ? g : {
    ...g, edges: g.edges.map(e => e.formIds ? { ...e, formIds: e.formIds.map(f => formCopies.get(f) ?? f) } : e) }) };
  const [problem] = integrityErrors(repointed);
  return problem ? { problem } : { value: repointed, graphId };
}

/** True when the line's flow reaches the node: not when something above it already uses a sub-flow of its own for that line. */
export const lineWalks = (doc: AovGraphDocument, nodeId: string, code: string): boolean =>
  resolveLine(doc, code).graphs.some(g => g.nodes.some(n => n.id === nodeId));

/** The line whose own sub-flow the graph is (or is below); undefined for a graph every line walks. Its nodes cannot name another line's sub-flow. */
export function lineOwnerOf(doc: AovGraphDocument, graphId: string): string | undefined {
  const owners = new Map<string, string>();
  const queue = doc.graphs.flatMap(g => g.nodes.flatMap(n => Object.entries(n.childGraphByLine ?? {}).map(([code, id]) => [id, code] as const)));
  for (let i = 0; i < queue.length; i++) {
    const [id, code] = queue[i];
    if (owners.has(id)) continue;
    owners.set(id, code);
    queue.push(...(doc.graphs.find(g => g.id === id)?.nodes.flatMap(childGraphIdsOf) ?? []).map(child => [child, code] as const));
  }
  return owners.get(graphId);
}
