import { childGraphIdsOf, isSequence, type AovGraphDocument, type Graph, type GraphNode } from '../../apps/composer-gui/src/workflowGraph';
import type { ProjectDetails } from './projectDetails';

// D249: after an irreversible process, material can only be scrapped. The canvas has no line back; rework is a stock-in into a rework
// warehouse (sink direction 'rework'), so the rule is on the lines that lead into such a node: every process that can have happened to
// the material before it must be declared reworkable for that material, cell by cell. A cell not declared is as wrong as one declared
// not reworkable (no default, so a forgotten cell cannot let an irreversible process through).
// "Before it" reaches outside the graph the stock-in is in: when that graph is the sub-flow of a node, what came before that node counts too.
// A node may use another sub-flow on some production line (D259): every one of them is read, so a step that only one line does still counts. That
// is on the strict side: the rule is checked once for the document, not per line.
export interface ReworkIssue { message: string; edgeId: string; nodeId: string }

const nameOf = (node: Pick<GraphNode, 'name'>) => node.name.trim() || '（未命名節點）';

/** Nodes that can come before `target` on sequence lines of one graph (a dataflow line says which form's data passes, not who is first), `target` included. */
function before(graph: Graph, target: string): Set<string> {
  const seen = new Set([target]);
  const queue = [target];
  for (let i = 0; i < queue.length; i++) for (const edge of graph.edges) {
    if (isSequence(edge) && edge.to === queue[i] && !seen.has(edge.from)) { seen.add(edge.from); queue.push(edge.from); }
  }
  return seen;
}

/** The nodes themselves and, for a node with a sub-flow, every node inside it, however deep. A sub-flow met twice is read once (a document that loops is reported by the integrity check, not here). */
function withInside(doc: AovGraphDocument, nodes: GraphNode[], visited: Set<string> = new Set()): GraphNode[] {
  const out: GraphNode[] = [];
  for (const node of nodes) {
    out.push(node);
    for (const id of childGraphIdsOf(node)) {
      const child = visited.has(id) ? undefined : doc.graphs.find(g => g.id === id);
      if (child) { visited.add(child.id); out.push(...withInside(doc, child.nodes, visited)); }
    }
  }
  return out;
}

/** Every node that can have been worked on before the line `edge` of `graph`: inside the graph, then (graph being a sub-flow) before the node that holds it, and so on up. */
function upstream(doc: AovGraphDocument, graph: Graph, fromId: string): GraphNode[] {
  const out: GraphNode[] = [];
  const climbed = new Set<string>();
  let current: Graph | undefined = graph;
  let from = fromId;
  const inside = new Set<string>(); // the sub-flow nodes on the way up are met through their parent node's inside
  while (current && !climbed.has(current.id)) {
    climbed.add(current.id);
    const ids = before(current, from);
    const held = current.nodes.filter(n => ids.has(n.id) && !inside.has(n.id));
    out.push(...withInside(doc, held));
    const parent: Graph | undefined = doc.graphs.find(g => g.nodes.some(n => childGraphIdsOf(n).includes(current!.id)));
    const holder = parent?.nodes.find(n => childGraphIdsOf(n).includes(current!.id));
    if (!parent || !holder) break;
    // The holder node is the sub-flow itself: what sits before it counts, the holder (whose inside is the graph just read) is added only up to what was read.
    inside.add(holder.id);
    current = parent;
    from = holder.id;
  }
  return out;
}

export function reworkIssues(doc: AovGraphDocument, details: ProjectDetails): ReworkIssue[] {
  const issues: ReworkIssue[] = [];
  const materialName = (key: string) => details.materials.find(m => m.key === key)?.name.trim() || key;
  const operationName = (key: string) => details.operations.find(o => o.key === key)?.name.trim() || key;
  for (const graph of doc.graphs) for (const edge of graph.edges) {
    if (!isSequence(edge)) continue;
    const target = graph.nodes.find(n => n.id === edge.to);
    const sink = target && details.nodes[target.id];
    if (!target || sink?.kind !== 'sink' || sink.direction !== 'rework') continue;
    const seen = new Set<string>();
    for (const node of upstream(doc, graph, edge.from)) {
      const behavior = details.nodes[node.id];
      if (seen.has(node.id) || behavior?.kind !== 'process' || behavior.material !== sink.material) continue;
      seen.add(node.id);
      const rule = details.rework.find(r => r.material === behavior.material && r.operation === behavior.operation);
      const where = `節點「${nameOf(node)}」的加工「${operationName(behavior.operation)}」（物料「${materialName(behavior.material)}」）`;
      const ahead = `連到回鍋入庫節點「${nameOf(target)}」`;
      if (!rule) issues.push({ edgeId: edge.id, nodeId: node.id, message: `${where}尚未在可重工對照表宣告，不能${ahead}；請宣告，或改為報廢。` });
      else if (!rule.reworkable) issues.push({ edgeId: edge.id, nodeId: node.id, message: `${where}不可重工，不能${ahead}；請改為報廢。` });
    }
  }
  return issues;
}
