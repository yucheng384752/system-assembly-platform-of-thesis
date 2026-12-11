import { graphPlaces, type AovGraphDocument } from './workflowGraph';

// Production lines of one flow document (D259). The document holds the shared main flow once; a node may name a different sub-flow for a line
// (childGraphByLine). Everything that reads the flow of ONE line (order, reachability, the Gantt chart, the step-by-step simulation, the Kits it
// needs, the conversion to a project) is handed resolveLine's result, so none of them has to know about lines.

/** The line codes the document declares; empty for a single-line document, which is every document written before version 9. */
export const lineCodesOf = (doc: Pick<AovGraphDocument, 'lines'>): string[] => (doc.lines ?? []).map(l => l.code);

/** True when some node uses a sub-flow of its own on some line, so the flow is not the same for every line. */
export const hasLineSubflows = (doc: AovGraphDocument): boolean => doc.graphs.some(g => g.nodes.some(n => Object.keys(n.childGraphByLine ?? {}).length > 0));

/**
 * The document of one production line: each node's sub-flow is the one the line names, or the default when the line names none.
 * The result is an ordinary single-line document (no `lines`, no per-line sub-flows): the sub-flows only other lines use are left out,
 * together with the forms their nodes own and the relations and dataflow lines that named those forms, so the result passes the same
 * checks as any document. The line code must be one the document declares.
 */
export function resolveLine(doc: AovGraphDocument, lineCode: string): AovGraphDocument {
  if (!lineCodesOf(doc).includes(lineCode)) throw new Error(`流程沒有宣告產線「${lineCode}」。`);
  const swapped: AovGraphDocument = {
    ...doc,
    graphs: doc.graphs.map(g => ({
      ...g,
      // hasOwn: a line may be called constructor or toString, which every object already answers to.
      nodes: g.nodes.map(({ childGraphByLine, ...n }) => ({ ...n, childGraphId: childGraphByLine && Object.hasOwn(childGraphByLine, lineCode) ? childGraphByLine[lineCode] : n.childGraphId })),
    })),
  };
  delete swapped.lines;
  const kept = new Set(graphPlaces(swapped).keys());
  const graphs = swapped.graphs.filter(g => kept.has(g.id));
  const droppedForms = new Set(swapped.graphs.filter(g => !kept.has(g.id)).flatMap(g => g.nodes.flatMap(n => n.formIds)));
  const forms = swapped.forms.filter(f => !droppedForms.has(f.id));
  return {
    ...swapped,
    graphs: graphs.map(g => ({ ...g, edges: g.edges.map(e => e.formIds ? { ...e, formIds: e.formIds.filter(id => !droppedForms.has(id)) } : e) })),
    layout: Object.fromEntries(Object.entries(swapped.layout).filter(([graphId]) => kept.has(graphId))),
    forms,
    relations: swapped.relations.filter(r => !droppedForms.has(r.from.formId) && !droppedForms.has(r.to.formId)),
  };
}

/** The working nodes of ONE line, sub-flows of that line put in, with start and end left out: what lineRequirements (libs/line-profile) is handed. The line code must be
 * one the document declares (a document without lines is read as it is, under no code). */
export function lineFlowNodes(doc: AovGraphDocument, lineCode: string | null): { id: string; name: string; actionId: string | null }[] {
  const one = lineCode === null ? doc : resolveLine(doc, lineCode);
  return one.graphs.flatMap(g => g.nodes).filter(n => n.kind === 'node').map(n => ({ id: n.id, name: n.name, actionId: n.actionId }));
}
