import { isSequence, type AovGraphDocument, type Graph } from '../../apps/composer-gui/src/workflowGraph';
import type { ProjectDetails } from './projectDetails';

// D249: after an irreversible process, material can only be scrapped. The canvas has no line back; rework is a stock-in into a rework
// warehouse (sink direction 'rework'), so the rule is on the lines that lead into such a node: every process that can have happened to
// the material before it must be declared reworkable for that material, cell by cell. A cell not declared is as wrong as one declared
// not reworkable (no default, so a forgotten cell cannot let an irreversible process through).
export interface ReworkIssue { message: string; edgeId: string; nodeId: string }

const nameOf = (node: { id: string; name: string }) => node.name.trim() || '（未命名節點）';

/** Ids of the nodes that can come before `target` on sequence lines of one graph, `target` included. */
function before(graph: Graph, target: string): Set<string> {
  const seen = new Set([target]);
  const queue = [target];
  for (let i = 0; i < queue.length; i++) for (const edge of graph.edges) {
    if (isSequence(edge) && edge.to === queue[i] && !seen.has(edge.from)) { seen.add(edge.from); queue.push(edge.from); }
  }
  return seen;
}

/** The node itself, and for a node with a sub-flow, every node inside it, however deep (D249: the whole sub-flow counts). */
function withInside(doc: AovGraphDocument, graph: Graph, ids: Set<string>): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  const visit = (g: Graph, only?: Set<string>) => {
    for (const node of g.nodes) {
      if (only && !only.has(node.id)) continue;
      out.push(node);
      const child = node.childGraphId ? doc.graphs.find(x => x.id === node.childGraphId) : undefined;
      if (child) visit(child);
    }
  };
  visit(graph, ids);
  return out;
}

export function reworkIssues(doc: AovGraphDocument, details: ProjectDetails): ReworkIssue[] {
  const issues: ReworkIssue[] = [];
  const cell = (material: string, operation: string) => details.rework.find(r => r.material === material && r.operation === operation);
  for (const graph of doc.graphs) for (const edge of graph.edges) {
    if (!isSequence(edge)) continue;
    const target = graph.nodes.find(n => n.id === edge.to);
    const sink = target && details.nodes[target.id];
    if (!target || sink?.kind !== 'sink' || sink.direction !== 'rework') continue;
    for (const node of withInside(doc, graph, before(graph, edge.from))) {
      const behavior = details.nodes[node.id];
      if (behavior?.kind !== 'process' || behavior.material !== sink.material) continue;
      const rule = cell(behavior.material, behavior.operation);
      const where = `節點「${nameOf(node)}」的加工（${behavior.operation}）`;
      const ahead = `連到回鍋入庫節點「${nameOf(target)}」`;
      if (!rule) issues.push({ edgeId: edge.id, nodeId: node.id, message: `${where}尚未在可重工對照表宣告，不能${ahead}；請宣告，或改為報廢。` });
      else if (!rule.reworkable) issues.push({ edgeId: edge.id, nodeId: node.id, message: `${where}不可重工，不能${ahead}；請改為報廢。` });
    }
  }
  return issues;
}
