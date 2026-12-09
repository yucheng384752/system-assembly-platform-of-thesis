import Ajv2020 from 'ajv/dist/2020';
import { schemas } from '../ui-runtime/schema';

// D259: a line profile holds the values of one production line for the setting templates its Kits declare. It says nothing about order:
// the order of stations is read from the flow alone, so the same profile cannot disagree with the canvas about who comes first.
// Pure checks only. What a Kit declares, which nodes the line's flow has (after the line's own sub-flows are put in) and which values
// the chosen actions need are handed in by the caller; this module reads no file and reaches no server.
export interface LineProfileEntry { kit: string; template: string; nodeId: string | null; value: Record<string, unknown> }
export interface LineProfile {
  format: 'composer-line-profile'; version: 1; lineCode: string; aovRef: { contentSha256: string }; revision: number; effectiveFrom: string;
  editorRole?: string; entries: LineProfileEntry[];
}
/** One setting template a Kit declares, with the check of a value against its form. */
export interface TemplateDeclaration { kit: string; type: string; scope: 'line' | 'node'; check: (value: unknown) => string[] }
export interface LineNode { name: string; /** The Kit that implements the node's action, when it has one. */ kit?: string }
export interface LineContext {
  templates: readonly TemplateDeclaration[];
  /** The nodes of the line's flow, sub-flows of this line included, by node identifier. */
  nodes: ReadonlyMap<string, LineNode>;
  /** What the chosen actions need a value for: a missing one is a gap, never filled with a default. */
  required: readonly { kit: string; template: string; nodeId: string | null }[];
  /** The hash of the flow this profile is used with, when known. */
  contentSha256?: string;
}
export interface LineIssue { code: string; message: string; entry?: number }

/** Keys that would carry order. A value that has one is refused: order is the flow's, and a second copy would drift. */
export const ORDER_KEYS = ['stations', 'stationOrder', 'sequence'] as const;
const hasOrder = (value: unknown, path = ''): string | undefined => {
  if (Array.isArray(value)) return value.map((v, i) => hasOrder(v, `${path}[${i}]`)).find(Boolean);
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, inner] of Object.entries(value)) {
    if ((ORDER_KEYS as readonly string[]).includes(key)) return `${path}.${key}`.replace(/^\./, '');
    const deeper = hasOrder(inner, `${path}.${key}`);
    if (deeper) return deeper;
  }
  return undefined;
};

/** Builds the declarations of one Kit from its contract, compiling each value form with `readForm` (the Kit's own file, read by the caller). */
export function declarationsOf(kit: string, contract: { settingTemplates?: { type: string; scope: 'line' | 'node'; schemaRef: string }[] }, readForm: (schemaRef: string) => unknown): TemplateDeclaration[] {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  return (contract.settingTemplates ?? []).map(template => {
    const validate = ajv.compile(readForm(template.schemaRef) as object);
    return { kit, type: template.type, scope: template.scope, check: value => validate(value) ? [] : [ajv.errorsText(validate.errors, { separator: '；' })] };
  });
}

export function checkLineProfile(raw: unknown, context: LineContext): LineIssue[] {
  if (!schemas.lineProfile(raw)) return (schemas.lineProfile.errors ?? []).map(e => ({ code: 'profile-shape', message: `產線設定組格式不符：${e.instancePath || '（根）'} ${e.message ?? ''}` }));
  const profile = raw as unknown as LineProfile;
  const issues: LineIssue[] = [];
  const declared = new Map(context.templates.map(t => [`${t.kit}\u0000${t.type}`, t]));
  const seen = new Set<string>();
  const nodeLabel = (id: string) => `節點「${context.nodes.get(id)?.name.trim() || id}」`;
  if (context.contentSha256 && profile.aovRef.contentSha256 !== context.contentSha256) {
    issues.push({ code: 'aov-ref-mismatch', message: '這份設定組是針對另一版流程做的（流程的雜湊不同），請對照現在的流程重新確認後再使用。' });
  }
  profile.entries.forEach((entry, index) => {
    const add = (code: string, message: string) => issues.push({ code, message: `第 ${index + 1} 筆設定（${entry.kit} 的 ${entry.template}）：${message}`, entry: index });
    const template = declared.get(`${entry.kit}\u0000${entry.template}`);
    if (!template) { add('template-undeclared', `${entry.kit} 沒有宣告這種設定樣板。`); return; }
    const key = `${entry.kit}\u0000${entry.template}\u0000${entry.nodeId ?? ''}`;
    if (seen.has(key)) add('entry-duplicate', '同一個節點同一種樣板出現了兩筆，無法決定用哪一筆。');
    seen.add(key);
    if (template.scope === 'node' && entry.nodeId === null) add('scope-node', '這種樣板要指定節點。');
    if (template.scope === 'line' && entry.nodeId !== null) add('scope-line', '這種樣板是整條產線一份，不可指定節點。');
    if (entry.nodeId !== null) {
      const node = context.nodes.get(entry.nodeId);
      if (!node) add('node-missing', `找不到節點「${entry.nodeId}」，它不在這條產線的流程裡。`);
      else if (node.kit && node.kit !== entry.kit) add('node-kit', `${nodeLabel(entry.nodeId)}的動作由 ${node.kit} 實作，不是 ${entry.kit}。`);
    }
    const orderPath = hasOrder(entry.value);
    if (orderPath) add('order-info', `值裡有站別順序的欄位（${orderPath}）。順序只讀流程，設定組不可帶順序。`);
    for (const message of template.check(entry.value)) add('value-invalid', `值不符合樣板格式：${message}`);
  });
  for (const need of context.required) {
    if (!seen.has(`${need.kit}\u0000${need.template}\u0000${need.nodeId ?? ''}`)) {
      issues.push({ code: 'gap', message: `缺少設定：${need.kit} 的 ${need.template}${need.nodeId === null ? '（整條產線）' : `，${nodeLabel(need.nodeId)}`}。不會自動補預設值。` });
    }
  }
  return issues;
}
