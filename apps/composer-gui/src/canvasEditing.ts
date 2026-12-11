import { actionCatalog, nextId } from './workflow';
import { childGraphIdsOf, graphDepths, isSequence, MAX_DEPTH, MAX_FACTORIES, MAX_GRAPHS, MAX_LOGICS, newGraphParts, sequenceEdges, type AovGraphDocument, type GraphEdge, type GraphNode, type Position } from './workflowGraph';

const allEdges = (doc: AovGraphDocument) => doc.graphs.flatMap(g => g.edges);
const clip = (name: string) => name.trim().slice(0, 100);

// A new node is not connected to anything (D84): lines exist only where the user draws them. Without a chosen position it
// is placed on a free spot in a row below the start and end.
export function addCanvasNode(doc: AovGraphDocument, graphId: string, actionId: string | null, position?: Position): AovGraphDocument {
  const graph = doc.graphs.find(g => g.id === graphId)!;
  const action = actionCatalog.actions.find(a => a.id === actionId);
  const id = nextId('node', doc.graphs.flatMap(g => g.nodes));
  const node: GraphNode = { id, kind: 'node', name: action?.name ?? '業務節點', when: '', owner: '', actionId,
    params: Object.fromEntries(action?.parameters.filter(p => p.default !== undefined).map(p => [p.id, p.default!]) ?? []), formIds: [], childGraphId: null };
  const count = graph.nodes.filter(n => n.kind === 'node').length;
  const placed = position ?? { x: 100 * (count % 6), y: 120 + 120 * Math.floor(count / 6) };
  return { ...doc, graphs: doc.graphs.map(g => g.id === graphId ? { ...g, nodes: [...g.nodes, node] } : g),
    layout: { ...doc.layout, [graphId]: { ...doc.layout[graphId], [id]: placed } } };
}

export function patchCanvasNode(doc: AovGraphDocument, nodeId: string, patch: Partial<GraphNode>): AovGraphDocument {
  return { ...doc, graphs: doc.graphs.map(g => ({ ...g, nodes: g.nodes.map(n => n.id === nodeId && n.kind === 'node' ? { ...n, ...patch } : n) })) };
}

// A node's outgoing lines carry no condition or exactly one 'pass' and one 'fail' (D249). When a removal or a move leaves a node with only part of
// that pair, the lone condition means nothing, so it is cleared: the line stays, as an ordinary one, and the person chooses the branch again.
function settleConditions(doc: AovGraphDocument): AovGraphDocument {
  return dropStrayConcessions({ ...doc, graphs: doc.graphs.map(g => {
    const broken = new Set(g.nodes.filter(n => {
      const out = sequenceEdges(g).filter(e => e.from === n.id);
      return out.some(e => e.condition !== undefined) && out.map(e => e.condition).sort().join() !== 'fail,pass';
    }).map(n => n.id));
    if (!broken.size) return g;
    return { ...g, edges: g.edges.map(e => { if (e.condition === undefined || !broken.has(e.from)) return e; const { condition: _cleared, ...ordinary } = e; return ordinary; }) };
  }) });
}

// D263: a node that no longer branches no longer allows a concession.
function dropStrayConcessions(doc: AovGraphDocument): AovGraphDocument {
  return { ...doc, graphs: doc.graphs.map(g => {
    const branching = new Set(sequenceEdges(g).filter(e => e.condition !== undefined).map(e => e.from));
    if (!g.nodes.some(n => n.allowConcession && !branching.has(n.id))) return g;
    return { ...g, nodes: g.nodes.map(n => { if (!n.allowConcession || branching.has(n.id)) return n; const { allowConcession: _off, ...rest } = n; return rest; }) };
  }) };
}

/** The names of the nodes that are still there after an edit but no longer allow a concession (D263), so the person can be told. */
export function droppedConcessions(before: AovGraphDocument, after: AovGraphDocument): string[] {
  const had = new Set(before.graphs.flatMap(g => g.nodes.filter(n => n.allowConcession).map(n => n.id)));
  return after.graphs.flatMap(g => g.nodes.filter(n => had.has(n.id) && !n.allowConcession).map(n => n.name.trim() || '（未命名節點）'));
}

/** Turns a node's concession on or off (D263). It is kept only while the node branches. */
export function setConcession(doc: AovGraphDocument, nodeId: string, allow: boolean): AovGraphDocument {
  return dropStrayConcessions({ ...doc, graphs: doc.graphs.map(g => ({ ...g, nodes: g.nodes.map(n => {
    if (n.id !== nodeId) return n;
    const { allowConcession: _old, ...rest } = n;
    return allow ? { ...rest, allowConcession: true as const } : rest;
  }) })) });
}

/** The lines that are still there after an edit but have lost their pass/fail condition, as "from→to" in node names. The screen does not show conditions yet, so the person is told. */
export function clearedConditions(before: AovGraphDocument, after: AovGraphDocument): string[] {
  const had = new Set(before.graphs.flatMap(g => g.edges.filter(e => e.condition !== undefined).map(e => e.id)));
  return after.graphs.flatMap(g => g.edges.filter(e => had.has(e.id) && e.condition === undefined).map(e =>
    [e.from, e.to].map(id => g.nodes.find(n => n.id === id)?.name.trim() || '（未命名節點）').join('→')));
}

/** Makes `passEdgeId` the way on when the node passes and its other outgoing line the way when it does not; '' removes the condition from both (D249). */
export function setBranch(doc: AovGraphDocument, nodeId: string, passEdgeId: string): AovGraphDocument {
  return dropStrayConcessions({ ...doc, graphs: doc.graphs.map(g => ({ ...g, edges: g.edges.map(e => {
    if (e.from !== nodeId || !isSequence(e)) return e;
    const { condition: _old, ...plain } = e;
    return passEdgeId === '' ? plain : { ...plain, condition: e.id === passEdgeId ? 'pass' as const : 'fail' as const };
  }) })) });
}

/**
 * True when `after` has lost the production-line data of `before`: the shape of a document computed from one line's resolved flow (resolveLine
 * drops `lines`, every childGraphByLine and the other lines' sub-flows). Writing such a document would destroy the other lines, so the canvas
 * refuses it even if something let an edit through while a line was on screen. Any editing of a line's flow must start from the document itself.
 * A deliberate removal keeps the keys: an emptied `lines` or childGraphByLine, not a missing one.
 */
export function losesLineData(before: AovGraphDocument, after: AovGraphDocument): boolean {
  if (before.lines?.length && after.lines === undefined) return true;
  const now = new Map(after.graphs.flatMap(g => g.nodes.map(n => [n.id, n] as const)));
  return before.graphs.some(g => g.nodes.some(n => n.childGraphByLine !== undefined && now.has(n.id) && now.get(n.id)!.childGraphByLine === undefined));
}

/**
 * Why the canvas will not write `after` over `before`; undefined when it will. `readOnly` is the reason while a line's flow is on screen.
 * The second reason stands on its own: it holds even if an edit got through while a line was shown.
 */
export function writeRefusal(before: AovGraphDocument, after: AovGraphDocument, readOnly?: string): string | undefined {
  if (readOnly) return readOnly;
  return losesLineData(before, after) ? '這次修改會讓產線與各產線的子流程消失，沒有寫入。請切回「預設流程」再改。' : undefined;
}

// One pair of nodes may have a sequence line and a dataflow line (D208): adding or removing one kind never touches the other.
// A new dataflow line starts without a chosen form.
export function connectCanvasNodes(doc: AovGraphDocument, graphId: string, from: string, to: string, connected: boolean, kind?: GraphEdge['kind']): AovGraphDocument {
  const edge: GraphEdge = { id: nextId('edge', allEdges(doc)), from, to, ...(kind ? { kind, formIds: [] } : {}) };
  const next = { ...doc, graphs: doc.graphs.map(g => g.id !== graphId ? g : { ...g,
    edges: connected ? [...g.edges, edge] : g.edges.filter(e => e.from !== from || e.to !== to || e.kind !== kind) }) };
  return connected ? next : settleConditions(next);
}

// Replace atomically so the canvas can reject invalid connections without losing the original edge. Only the ends change:
// the line keeps its id, its kind and, for a dataflow line, its form.
export function reconnectCanvasEdge(doc: AovGraphDocument, graphId: string, edgeId: string, from: string, to: string): AovGraphDocument {
  return settleConditions({ ...doc, graphs: doc.graphs.map(g => g.id !== graphId ? g : { ...g,
    edges: g.edges.map(e => e.id === edgeId ? { ...e, from, to } : e) }) });
}

// Transfer time lives on a sequence line; clearing it (undefined) removes the key so an unfilled value is never read as 0.
// A dataflow line moves no material, so it never takes a transfer time.
export function setEdgeTransfer(doc: AovGraphDocument, edgeId: string, transferMin: number | undefined): AovGraphDocument {
  return { ...doc, graphs: doc.graphs.map(g => ({ ...g, edges: g.edges.map(e => {
    if (e.id !== edgeId || !isSequence(e)) return e;
    const { transferMin: _old, ...rest } = e;
    return transferMin === undefined ? rest : { ...rest, transferMin };
  }) })) };
}

// Which forms a dataflow line passes; an empty list means not chosen yet. A sequence line passes no form, so it is left alone.
export function setEdgeForms(doc: AovGraphDocument, edgeId: string, formIds: string[]): AovGraphDocument {
  return { ...doc, graphs: doc.graphs.map(g => ({ ...g, edges: g.edges.map(e => e.id === edgeId && !isSequence(e) ? { ...e, formIds: [...new Set(formIds)] } : e) })) };
}
// When forms go away, the dataflow lines that passed them stay and only lose those forms (none left means "not chosen yet"), so no line names a missing form.
export function clearEdgeForms(doc: AovGraphDocument, formIds: Set<string>): AovGraphDocument {
  return { ...doc, graphs: doc.graphs.map(g => ({ ...g, edges: g.edges.map(e => e.formIds?.some(id => formIds.has(id)) ? { ...e, formIds: e.formIds.filter(id => !formIds.has(id)) } : e) })) };
}

// A sub-flow of a node: its own start and end are created with it (D80).
export function addChildGraph(doc: AovGraphDocument, nodeId: string): AovGraphDocument {
  const parent = doc.graphs.find(g => g.nodes.some(n => n.id === nodeId));
  const node = parent?.nodes.find(n => n.id === nodeId);
  if (!parent || !node || node.kind !== 'node' || node.childGraphId || doc.graphs.length >= MAX_GRAPHS || (graphDepths(doc).get(parent.id) ?? MAX_DEPTH) >= MAX_DEPTH) return doc;
  const id = nextId('graph', doc.graphs);
  const parts = newGraphParts(id, clip(`${node.name}的子流程`) || '子流程');
  const patched = patchCanvasNode(doc, nodeId, { childGraphId: id });
  return { ...patched, graphs: [...patched.graphs, parts.graph], layout: { ...doc.layout, [id]: parts.layout } };
}

export function addFactory(doc: AovGraphDocument, name: string): { value: AovGraphDocument; factoryId: string } | undefined {
  if (doc.factories.length >= MAX_FACTORIES) return undefined;
  const factoryId = nextId('factory', doc.factories);
  return { value: { ...doc, factories: [...doc.factories, { id: factoryId, name: clip(name), logicGraphIds: [] }] }, factoryId };
}
export function addLogic(doc: AovGraphDocument, factoryId: string, name: string): { value: AovGraphDocument; graphId: string } | undefined {
  const factory = doc.factories.find(f => f.id === factoryId);
  if (!factory || factory.logicGraphIds.length >= MAX_LOGICS || doc.graphs.length >= MAX_GRAPHS) return undefined;
  const graphId = nextId('graph', doc.graphs);
  const parts = newGraphParts(graphId, clip(name) || `生產邏輯 ${factory.logicGraphIds.length + 1}`);
  return { graphId, value: { ...doc, graphs: [...doc.graphs, parts.graph], layout: { ...doc.layout, [graphId]: parts.layout },
    factories: doc.factories.map(f => f.id === factoryId ? { ...f, logicGraphIds: [...f.logicGraphIds, graphId] } : f) } };
}
export const renameFactory = (doc: AovGraphDocument, factoryId: string, name: string): AovGraphDocument =>
  ({ ...doc, factories: doc.factories.map(f => f.id === factoryId ? { ...f, name: name.slice(0, 100) } : f) });
export const renameGraph = (doc: AovGraphDocument, graphId: string, name: string): AovGraphDocument =>
  ({ ...doc, graphs: doc.graphs.map(g => g.id === graphId ? { ...g, name: name.slice(0, 100) } : g) });

// The graphs below some roots, the roots included.
function withDescendants(doc: AovGraphDocument, rootIds: string[]): Set<string> {
  const found = new Set<string>();
  const queue = [...rootIds];
  for (let i = 0; i < queue.length; i++) {
    if (found.has(queue[i])) continue;
    found.add(queue[i]);
    for (const node of doc.graphs.find(g => g.id === queue[i])?.nodes ?? []) queue.push(...childGraphIdsOf(node));
  }
  return found;
}
// Preview and commit use the same projection: everything that goes with what is removed (sub-flows, their nodes, the forms
// those nodes own, the relations touching those forms, positions and the factory's list entry).
function removal(doc: AovGraphDocument, graphIds: Set<string>, nodeIds: Set<string>, factoryIds = new Set<string>()) {
  const removedNodes = doc.graphs.flatMap(g => g.nodes.filter(n => graphIds.has(g.id) || nodeIds.has(n.id)));
  const gone = new Set(removedNodes.map(n => n.id));
  const formIds = new Set(removedNodes.flatMap(n => n.formIds));
  const relations = doc.relations.filter(r => formIds.has(r.from.formId) || formIds.has(r.to.formId));
  const value: AovGraphDocument = settleConditions(clearEdgeForms({ ...doc,
    factories: doc.factories.filter(f => !factoryIds.has(f.id)).map(f => ({ ...f, logicGraphIds: f.logicGraphIds.filter(id => !graphIds.has(id)) })),
    graphs: doc.graphs.filter(g => !graphIds.has(g.id)).map(g => ({ ...g, nodes: g.nodes.filter(n => !gone.has(n.id)), edges: g.edges.filter(e => !gone.has(e.from) && !gone.has(e.to)) })),
    layout: Object.fromEntries(Object.entries(doc.layout).filter(([id]) => !graphIds.has(id)).map(([id, positions]) => [id, Object.fromEntries(Object.entries(positions).filter(([n]) => !gone.has(n)))])),
    forms: doc.forms.filter(f => !formIds.has(f.id)), relations: doc.relations.filter(r => !relations.includes(r)),
  }, formIds));
  // Start and end nodes are bookkeeping, not something the user made, so the preview lists only real nodes.
  return { value, nodes: removedNodes.filter(n => n.kind === 'node'), graphs: doc.graphs.filter(g => graphIds.has(g.id)), forms: doc.forms.filter(f => formIds.has(f.id)), relations };
}

/** Removes sub-flows (and what is below them) that nothing refers to any more. */
export const removeGraphs = (doc: AovGraphDocument, graphIds: string[]) => removal(doc, withDescendants(doc, graphIds), new Set());

// Deleting a node removes its own lines and nothing else; the user redraws what should still connect (D84).
export function deleteCanvasNode(doc: AovGraphDocument, nodeId: string) {
  const node = doc.graphs.flatMap(g => g.nodes).find(n => n.id === nodeId);
  if (!node || node.kind !== 'node') return { value: doc, nodes: [], graphs: [], forms: [], relations: [] };
  return removal(doc, withDescendants(doc, childGraphIdsOf(node)), new Set([nodeId]));
}
export function deleteLogic(doc: AovGraphDocument, graphId: string) {
  return removal(doc, withDescendants(doc, [graphId]), new Set());
}
export function deleteFactory(doc: AovGraphDocument, factoryId: string) {
  const factory = doc.factories.find(f => f.id === factoryId);
  return removal(doc, withDescendants(doc, factory?.logicGraphIds ?? []), new Set(), new Set([factoryId]));
}
