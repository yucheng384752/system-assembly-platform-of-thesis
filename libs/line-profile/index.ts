import Ajv2020 from 'ajv/dist/2020';
import { schemas } from '../ui-runtime/schema';
import { checkFormSubset } from './subset.mjs';
import { ORDER_NAMES, SECRET_ADVICE, SECRET_TEXT, childPath, collectFields, generalPath, isOrderKey, itemPath, registerFormKeywords, secretKeyName, valuesAt } from './rules.mjs';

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
export interface TemplateDeclaration {
  kit: string; type: string; scope: 'line' | 'node'; check: (value: unknown) => string[];
  /** Fields the value form marks "x-nodeList": a set of the line's nodes, not an order (`rules[].nodes`). */
  nodeListPaths: readonly string[];
}
/** `kits` are the Kits that provide the node's action (the action catalogue's requiresKits). Absent or empty means it is not known, which blocks a node setting: it cannot be said the action belongs to the Kit. */
export interface LineNode { name: string; kits?: readonly string[] }
export interface LineContext {
  templates: readonly TemplateDeclaration[];
  /** The nodes of the line's flow, sub-flows of this line included, by node identifier. */
  nodes: ReadonlyMap<string, LineNode>;
  /** What the chosen actions need a value for: a missing one is a gap, never filled with a default. */
  required: readonly { kit: string; template: string; nodeId: string | null }[];
  /** The hash of the flow this profile is used with. `null` says it is not known, and the result then carries a notice that the profile was not matched to the flow. */
  contentSha256: string | null;
  /** The line this profile is used for, when known: a profile of another line is refused. */
  lineCode?: string;
}
export interface LineIssue { code: string; message: string; entry?: number; /** A notice does not refuse the profile. */ severity?: 'error' | 'notice' }

/** Names that would carry order, in the one spelling they are compared in (rules.mjs). */
export const ORDER_KEYS: readonly string[] = ORDER_NAMES;

/** Order in a value: an order-named property at any depth, or a list that names two or more of the line's nodes (a list of nodes is an order whatever it is called).
 * Fields the value form marks as a node list are not read as order by their content; their names still are. An enum is no exception: a value that lists two nodes is a list of nodes. */
const hasOrder = (value: unknown, nodeIds: ReadonlySet<string>, exempt: ReadonlySet<string>, path = ''): string | undefined => {
  if (Array.isArray(value)) {
    const named = new Set(value.filter((v): v is string => typeof v === 'string' && nodeIds.has(v)));
    if (named.size >= 2 && !exempt.has(generalPath(path))) return `${path || '（根）'}（列出了流程中的多個節點。若這是適用的節點清單，請 Kit 在值格式的這個欄位加上 "x-nodeList": true；若不是，請改欄位內容）`;
    return value.map((v, i) => hasOrder(v, nodeIds, exempt, itemPath(path, i))).find(Boolean);
  }
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, inner] of Object.entries(value)) {
    if (isOrderKey(key)) return childPath(path, key);
    const deeper = hasOrder(inner, nodeIds, exempt, childPath(path, key));
    if (deeper) return deeper;
  }
  return undefined;
};

// A profile is kept in the repository and shipped in a package: no credential or connection string, only a reference (D259, security baseline).
// `secret_ref` is the one allowed key and must hold a plain reference. Names are judged by their last word, not a substring (rules.mjs).
const secretAt = (value: unknown, path = ''): string | undefined => {
  if (typeof value === 'string') return SECRET_TEXT.test(value) ? (path || '（根）') : undefined;
  if (Array.isArray(value)) return value.map((v, i) => secretAt(v, `${path}[${i}]`)).find(Boolean);
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, inner] of Object.entries(value)) {
    const at = childPath(path, key);
    if (key === 'secret_ref') { if (typeof inner !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/.test(inner)) return at; continue; }
    if (secretKeyName(key)) return at;
    const deeper = secretAt(inner, at);
    if (deeper) return deeper;
  }
  return undefined;
};

const validTimestamp = (text: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(text);
  if (!m) return false;
  if (m[7] !== undefined && (Number(m[7]) > 23 || Number(m[8]) > 59)) return false;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && h < 24 && mi < 60 && se < 60;
};

/** A setting template whose value form cannot be used: it is not a valid schema, or it is outside the part a screen can draw (subset.mjs), or its node-list marks do
 * not mean what they say. `message` is for the user; `problems` are for the Kit's developer (the screen puts them where they can be opened). */
export class TemplateFormError extends Error {
  constructor(readonly kit: string, readonly template: string, readonly reason: 'not-a-schema' | 'outside-subset' | 'node-list-marks', readonly problems: readonly string[]) {
    super(`${kit} 的設定樣板「${template}」的值格式不能使用，這種設定目前無法填寫。請通知這個 Kit 的開發者修正。`);
    this.name = 'TemplateFormError';
  }
}

/** Builds the declarations of one Kit from its contract, compiling each value form with `readForm` (the Kit's own file, read by the caller).
 * Throws TemplateFormError for a form that cannot be used, naming the Kit and the template; the caller shows that and goes on without the template. */
export function declarationsOf(kit: string, contract: { settingTemplates?: { type: string; scope: 'line' | 'node'; schemaRef: string }[] }, readForm: (schemaRef: string) => unknown): TemplateDeclaration[] {
  return (contract.settingTemplates ?? []).map(template => {
    // One Ajv per template: two templates may share a value form that carries an $id, and one Ajv refuses the same $id twice.
    const ajv = registerFormKeywords(new Ajv2020({ allErrors: true })); // the same options as kit-check, so a form is valid when declared exactly when it is valid when used
    const form = readForm(template.schemaRef) as object;
    let validate: ReturnType<typeof ajv.compile>;
    // First it has to be a schema at all (a number for `minimum`, a pattern that parses): the shape check below reads a form it can trust to be one.
    try { validate = ajv.compile(form); } catch (error) { throw new TemplateFormError(kit, template.type, 'not-a-schema', [error instanceof Error ? error.message : String(error)]); }
    // A form the screen cannot draw is refused here too (kit-check refuses it when the Kit is checked).
    const outside = checkFormSubset(form);
    if (outside.length) throw new TemplateFormError(kit, template.type, 'outside-subset', outside);
    const fields = collectFields(form);
    // The same two faults kit-check refuses: a Kit that got past it some other way must not be used with marks that do not mean what they say.
    const marks = [
      ...fields.inconsistent.map(path => `欄位 ${path} 在 oneOf／anyOf 的各支裡有的標了 x-nodeList 有的沒標，各支必須一致`),
      ...fields.stray.map(pointer => `x-nodeList 標記（${pointer}）放在讀不到的位置，沒有作用`),
    ];
    if (marks.length) throw new TemplateFormError(kit, template.type, 'node-list-marks', marks);
    return { kit, type: template.type, scope: template.scope, nodeListPaths: fields.nodeList.map(f => f.path), check: value => validate(value) ? [] : [ajv.errorsText(validate.errors, { separator: '；' })] };
  });
}

export function checkLineProfile(raw: unknown, context: LineContext): LineIssue[] {
  if (!schemas.lineProfile(raw)) return (schemas.lineProfile.errors ?? []).map(e => ({ code: 'profile-shape', message: `產線設定組格式不符：${e.instancePath || '（根）'} ${e.message ?? ''}` }));
  const profile = raw as unknown as LineProfile;
  const issues: LineIssue[] = [];
  const nodeIds = new Set(context.nodes.keys());
  const declared = new Map(context.templates.map(t => [`${t.kit}\u0000${t.type}`, t]));
  const seen = new Set<string>();
  const nodeLabel = (id: string) => `節點「${context.nodes.get(id)?.name.trim() || id}」`;
  if (context.lineCode !== undefined && profile.lineCode !== context.lineCode) {
    issues.push({ code: 'line-code-mismatch', message: `這份設定組是產線「${profile.lineCode}」的，不能用在產線「${context.lineCode}」。` });
  }
  if (!validTimestamp(profile.effectiveFrom)) issues.push({ code: 'effective-from-invalid', message: `生效時間「${profile.effectiveFrom}」不是存在的日期與時間。` });
  if (context.contentSha256 == null) {
    issues.push({ code: 'aov-ref-unchecked', severity: 'notice', message: '沒有現在的流程雜湊可比對，無法確認這份設定組是針對現在這版流程做的。' });
  } else if (profile.aovRef.contentSha256 !== context.contentSha256) {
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
      else if (!node.kits?.length) add('node-kit-unknown', `${nodeLabel(entry.nodeId)}還沒有選動作，或動作目錄沒有指出由哪個 Kit 實作，不能確認它屬於 ${entry.kit}。`);
      else if (!node.kits.includes(entry.kit)) add('node-kit', `${nodeLabel(entry.nodeId)}的動作由 ${node.kits.join('、')} 實作，不是 ${entry.kit}。`);
    }
    const secretPath = secretAt(entry.value);
    if (secretPath) add('secret-value', `值裡有疑似連線字串、憑證或秘密值欄位（${secretPath}）。設定組不放秘密值，${SECRET_ADVICE}`);
    const orderPath = hasOrder(entry.value, nodeIds, new Set(template.nodeListPaths));
    if (orderPath) add('order-info', `值裡有站別順序的欄位（${orderPath}）。順序只讀流程，設定組不可帶順序。若這個欄位不是順序，請 Kit 把值格式裡的欄位改成別的名稱。`);
    for (const path of template.nodeListPaths) for (const { at, value } of valuesAt(entry.value, path)) {
      if (!Array.isArray(value)) continue; // the value form says what it must be
      const listed = new Set<unknown>();
      for (const id of value) {
        if (typeof id === 'string' && !nodeIds.has(id)) add('node-list-missing', `適用節點清單（${at}）裡的「${id}」不在這條產線的流程裡。`);
        if (listed.has(id)) add('node-list-duplicate', `適用節點清單（${at}）裡的「${typeof id === 'string' ? context.nodes.get(id)?.name.trim() || id : String(id)}」出現了兩次。`);
        listed.add(id);
      }
    }
    for (const message of template.check(entry.value)) add('value-invalid', `值不符合樣板格式：${message}`);
  });
  for (const need of context.required) {
    if (!seen.has(`${need.kit}\u0000${need.template}\u0000${need.nodeId ?? ''}`)) {
      issues.push({ code: 'gap', message: `缺少設定：${need.kit} 的 ${need.template}${need.nodeId === null ? '（整條產線）' : `，${nodeLabel(need.nodeId)}`}。不會自動補預設值。` });
    }
  }
  return issues;
}
