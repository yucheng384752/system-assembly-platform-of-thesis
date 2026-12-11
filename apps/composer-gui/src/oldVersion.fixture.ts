// Test support: a canvas document as versions 5 and 6 wrote it, with one formId (or null) on every node and on every dataflow line.
// Version 7 holds a list (D248); a list of several forms cannot be written the old way, so only the first form is kept here and
// the tests that use this build their documents with at most one form per node.
type Loose = { graphs: { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] }[]; version: number };

// A document as version 8 wrote it: the same, with no lines, no per-line sub-flows and no conditions (D249, D259).
export function asVersion8<T>(document: T): T {
  const old = structuredClone(document) as unknown as { version: number; lines?: unknown; graphs: { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] }[] };
  delete old.lines;
  for (const graph of old.graphs) {
    for (const node of graph.nodes) delete node.childGraphByLine;
    for (const edge of graph.edges) delete edge.condition;
  }
  old.version = 8;
  return old as unknown as T;
}

// A document as version 7 wrote it: the same, with no field layer (D255). Fields are on the record when they say nothing.
export function asVersion7<T>(document: T): T {
  const old = asVersion8(document) as unknown as { version: number; forms: { fields: Record<string, unknown>[] }[] };
  for (const form of old.forms) for (const field of form.fields) delete field.layer;
  old.version = 7;
  return old as unknown as T;
}

export function asOldVersion<T>(document: T, version: 5 | 6): T {
  const old = asVersion8(structuredClone(document)) as unknown as Loose; // drop what versions 7, 8 and 9 added as well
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
