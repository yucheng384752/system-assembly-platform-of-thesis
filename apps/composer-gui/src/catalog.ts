import rawManifest from '../../../kits/form-analysis.kit-manifest.json?raw';
import overlay from '../../../config/kits/overlay.json';
import flowData from '../../../config/flows.json';
import { validateSchema } from '../../../libs/ui-runtime/schema';
import type { Kit } from '../../../libs/ui-runtime/types';

interface ManifestKit extends Omit<Kit, 'version' | 'subfeatures'> {
  version?: string; required?: boolean;
  subfeatures?: (Omit<Kit['subfeatures'][number], 'options'> & { options?: Kit['subfeatures'][number]['options'] })[];
}
export interface Flow { id: string; name: string; description: string; kits: string[]; required?: boolean; requiresFlows?: string[]; subflows: { id: string; name: string; description: string }[]; pages: string[] }
export const flows: Flow[] = flowData;
export function parseManifest(text: string): { kits: ManifestKit[] } {
  const value = JSON.parse(text.replace(/^\uFEFF/, ''));
  validateSchema('kit', value);
  return value;
}
export function loadKits(text: string): Kit[] {
  const manifest = parseManifest(text);
  const replacements: Record<string, string> = overlay.replacements;
  // Dependencies the baseline manifest omits but the assembled frontend needs.
  const extraDependencies: Record<string, string[]> = overlay.extraDependencies;
  const presentation: Record<string, { displayName: string; businessCapability: string }> = overlay.presentation;
  const result = [...manifest.kits.filter(k => !Object.hasOwn(replacements, k.id)), ...overlay.add].map(k => ({
    ...k, ...presentation[k.id], version: k.version ?? overlay.version,
    dependencies: [...new Set([...k.dependencies.map(id => replacements[id] ?? id), ...(extraDependencies[k.id] ?? [])])],
    subfeatures: (k.subfeatures ?? []).map(s => ({ ...s, defaultSelected: s.defaultSelected ?? false,
      // Baseline business options without UI targets remain in the readonly manifest.
      options: (s.options ?? []).filter(o => o.target),
    })),
  }));
  validateSchema('kit', { manifestVersion: '0.1.0', name: 'composer', kits: result });
  expand(result, result.map(k => k.id), k => k.dependencies);
  return result;
}

function expand<T extends { id: string; required?: boolean }>(items: T[], requested: string[], dependencies: (item: T) => string[]): string[] {
  const byId = new Map(items.map(item => [item.id, item]));
  if (byId.size !== items.length) throw new Error('定義含重複識別碼');
  const done = new Set<string>();
  function visit(id: string, path: string[]) {
    if (path.includes(id)) throw new Error(`相依循環：${[...path, id].join(' → ')}`);
    if (done.has(id)) return;
    const item = byId.get(id);
    if (!item) throw new Error(`缺少相依：${[...path, id].join(' → ')}`);
    dependencies(item).forEach(next => visit(next, [...path, id]));
    done.add(id);
  }
  [...items.filter(i => i.required).map(i => i.id), ...requested].forEach(id => visit(id, []));
  return [...done];
}
export function selectKits(kits: Kit[], requestedFlows: string[], manual: string[] = [], availableFlows: Flow[] = flows, derived: string[] = []) {
  const selectedFlows = expand(availableFlows, requestedFlows, f => f.requiresFlows ?? []);
  const roots = [...derived, ...manual, ...selectedFlows.flatMap(id => availableFlows.find(f => f.id === id)!.kits)];
  const enabledKits = expand(kits, roots, k => k.dependencies);
  return { enabledKits, selectedFlows };
}
/** Why a Kit is selected without being chosen: it is required, or these selected Kits depend on it (D217). */
export function includedBecause(items: Kit[], enabledKits: string[], id: string): { required: boolean; neededBy: string[] } {
  return { required: !!items.find(k => k.id === id)?.required,
    neededBy: items.filter(k => k.id !== id && enabledKits.includes(k.id) && k.dependencies.includes(id)).map(k => k.id) };
}
/** Before a Kit is added by hand: which Kits come along, and which already selected Kits it uses (D217). */
export function addingKit(items: Kit[], id: string, selection: { requested: string[]; manual: string[]; derived: string[]; enabledKits: string[] }, availableFlows: Flow[] = flows) {
  const after = selectKits(items, selection.requested, [...new Set([...selection.manual, id])], availableFlows, selection.derived).enabledKits;
  return { alongWith: after.filter(k => k !== id && !selection.enabledKits.includes(k)),
    uses: (items.find(k => k.id === id)?.dependencies ?? []).filter(k => selection.enabledKits.includes(k)) };
}
export const kits = loadKits(rawManifest);
