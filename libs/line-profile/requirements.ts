import type { LineContext, LineNode } from './index';

// D265: what a line's flow asks of its profile. From the nodes of one line (its own sub-flows put in) and the action catalogue it says which Kits implement
// each node, and which setting values the chosen actions need: a missing one is a gap, never filled with a default. Pure; reads nothing.
export interface FlowNode { id: string; name: string; actionId: string | null }
/** The part of an action the line needs: which Kits implement it and which templates it needs (config/actions.json). */
export interface ActionNeeds { id: string; requiresKits?: readonly { kitId: string }[]; requiresTemplates?: readonly { kitId: string; type: string }[] }
/** What a Kit declares of one template: only its scope is needed here. */
export interface DeclaredScope { kit: string; type: string; scope: 'line' | 'node' }
/** A need that cannot be met: the catalogue asks for a template its Kit does not declare, so no value could ever be given. */
export interface UnmetNeed { actionId: string; nodeIds: string[]; kit: string; template: string }

export function lineRequirements(nodes: readonly FlowNode[], actions: readonly ActionNeeds[], declared: readonly DeclaredScope[]): { nodes: Map<string, LineNode>; required: LineContext['required']; unmet: UnmetNeed[] } {
  const byAction = new Map(actions.map(a => [a.id, a]));
  const scopeOf = new Map(declared.map(d => [`${d.kit}\u0000${d.type}`, d.scope]));
  const out = new Map<string, LineNode>();
  const required = new Map<string, LineContext['required'][number]>();
  const unmet = new Map<string, UnmetNeed>();
  for (const node of nodes) {
    const action = node.actionId === null ? undefined : byAction.get(node.actionId);
    // A node without a chosen action, or one the catalogue does not know, has no Kits: a setting for it is refused (node-kit-unknown), not guessed.
    out.set(node.id, { name: node.name, ...(action?.requiresKits?.length ? { kits: action.requiresKits.map(k => k.kitId) } : {}) });
    for (const need of action?.requiresTemplates ?? []) {
      const scope = scopeOf.get(`${need.kitId}\u0000${need.type}`);
      if (scope === undefined) {
        const key = `${action!.id}\u0000${need.kitId}\u0000${need.type}`;
        const entry = unmet.get(key) ?? { actionId: action!.id, nodeIds: [], kit: need.kitId, template: need.type };
        entry.nodeIds.push(node.id); unmet.set(key, entry);
        continue;
      }
      const nodeId = scope === 'node' ? node.id : null;
      required.set(`${need.kitId}\u0000${need.type}\u0000${nodeId ?? ''}`, { kit: need.kitId, template: need.type, nodeId });
    }
  }
  return { nodes: out, required: [...required.values()], unmet: [...unmet.values()] };
}
