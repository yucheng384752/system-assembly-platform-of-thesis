// Test support: a canvas document as versions 5 and 6 wrote it, with one formId (or null) on every node and on every dataflow line.
// Version 7 holds a list (D248); a list of several forms cannot be written the old way, so only the first form is kept here and
// the tests that use this build their documents with at most one form per node.
type Loose = { graphs: { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] }[]; version: number };

export function asOldVersion<T>(document: T, version: 5 | 6): T {
  const old = structuredClone(document) as unknown as Loose;
  for (const graph of old.graphs) {
    for (const node of graph.nodes) {
      const formIds = node.formIds as string[];
      node.formId = formIds[0] ?? null;
      delete node.formIds;
    }
    for (const edge of graph.edges) {
      if (edge.formIds === undefined) continue;
      const formIds = edge.formIds as string[];
      edge.formId = formIds[0] ?? null;
      delete edge.formIds;
    }
  }
  old.version = version;
  return old as unknown as T;
}
