import { checkLineProfile, type LineContext, type LineIssue, type LineNode } from './index';

// D265: what a line's flow asks of its profile. From the working nodes of one line (its own sub-flows put in, start and end left out: the caller does that, see
// lineFlowNodes in apps/composer-gui/src/lines.ts) and the action catalogue it says which Kits implement each node, and which setting values the chosen actions
// need: a missing one is a gap, never filled with a default. Pure; reads nothing.
export interface FlowNode { id: string; name: string; actionId: string | null }
/** The part of an action the line needs: which Kits implement it and which templates it needs (config/actions.json). */
export interface ActionNeeds { id: string; requiresKits?: readonly { kitId: string }[]; requiresTemplates?: readonly { kitId: string; type: string }[] }
/** What a Kit's contract declares of one template: only its scope is needed here. This is read from the contract, not from the loaded value forms: a template whose
 * value form cannot be used is still declared, and is reported by the loader (TemplateProblem), not here, so one fault is not told in two ways. */
export interface DeclaredScope { kit: string; type: string; scope: 'line' | 'node' }
/** A need that cannot be met, so nothing could ever fill it:
 * - `action-not-in-catalogue`: a node names an action the catalogue does not have (no Kit, no needs are known for it);
 * - `kit-not-required`: the action's requiresTemplates names a Kit its requiresKits does not list;
 * - `template-not-declared`: the Kit's contract does not declare the template. */
export interface UnmetNeed { reason: 'action-not-in-catalogue' | 'kit-not-required' | 'template-not-declared'; actionId: string; nodeIds: string[]; kit?: string; template?: string }

export function lineRequirements(nodes: readonly FlowNode[], actions: readonly ActionNeeds[], declared: readonly DeclaredScope[]): { nodes: Map<string, LineNode>; required: LineContext['required']; unmet: UnmetNeed[] } {
  const byAction = new Map(actions.map(a => [a.id, a]));
  const scopeOf = new Map(declared.map(d => [`${d.kit}\u0000${d.type}`, d.scope]));
  const out = new Map<string, LineNode>();
  const required = new Map<string, LineContext['required'][number]>();
  const unmet = new Map<string, UnmetNeed>();
  const addUnmet = (need: UnmetNeed, nodeId: string) => {
    const key = `${need.reason}\u0000${need.actionId}\u0000${need.kit ?? ''}\u0000${need.template ?? ''}`;
    const entry = unmet.get(key) ?? need;
    entry.nodeIds.push(nodeId); unmet.set(key, entry);
  };
  for (const node of nodes) {
    const action = node.actionId === null ? undefined : byAction.get(node.actionId);
    // A node without a chosen action has no Kits: a setting for it is refused (node-kit-unknown), not guessed. One whose action the catalogue lacks is said, not skipped.
    out.set(node.id, { name: node.name, ...(action?.requiresKits?.length ? { kits: action.requiresKits.map(k => k.kitId) } : {}) });
    if (node.actionId !== null && !action) { addUnmet({ reason: 'action-not-in-catalogue', actionId: node.actionId, nodeIds: [] }, node.id); continue; }
    for (const need of action?.requiresTemplates ?? []) {
      if (!(action!.requiresKits ?? []).some(k => k.kitId === need.kitId)) { addUnmet({ reason: 'kit-not-required', actionId: action!.id, nodeIds: [], kit: need.kitId, template: need.type }, node.id); continue; }
      const scope = scopeOf.get(`${need.kitId}\u0000${need.type}`);
      if (scope === undefined) { addUnmet({ reason: 'template-not-declared', actionId: action!.id, nodeIds: [], kit: need.kitId, template: need.type }, node.id); continue; }
      const nodeId = scope === 'node' ? node.id : null;
      required.set(`${need.kitId}\u0000${need.type}\u0000${nodeId ?? ''}`, { kit: need.kitId, template: need.type, nodeId });
    }
  }
  return { nodes: out, required: [...required.values()], unmet: [...unmet.values()] };
}

const unmetMessage = (u: UnmetNeed, nodes: ReadonlyMap<string, LineNode>): string => {
  const where = u.nodeIds.map(id => `「${nodes.get(id)?.name.trim() || id}」`).join('、');
  if (u.reason === 'action-not-in-catalogue') return `節點 ${where} 選的動作（${u.actionId}）不在動作目錄裡，不知道它需要哪些設定，這條產線不能交付。`;
  if (u.reason === 'kit-not-required') return `動作「${u.actionId}」要求 ${u.kit} 的設定樣板「${u.template}」，但這個 Kit 不在它的實作 Kit 裡（節點 ${where}），這條產線不能交付。`;
  return `動作「${u.actionId}」（節點 ${where}）需要 ${u.kit} 的設定樣板「${u.template}」，但這個 Kit 沒有宣告它，這條產線不能交付。`;
};

/** The one check a line's profile is delivered on: what checkLineProfile finds, with every unmet need added as an error, so "no error" is the single condition.
 * Use this, not checkLineProfile and `unmet` apart (an `unmet` nobody looked at would let a line go out half-filled). */
export function checkLineProfileWithNeeds(raw: unknown, context: LineContext, unmet: readonly UnmetNeed[]): LineIssue[] {
  return [...checkLineProfile(raw, context), ...unmet.map(u => ({ code: 'unmet-need', severity: 'error' as const, message: unmetMessage(u, context.nodes) }))];
}
