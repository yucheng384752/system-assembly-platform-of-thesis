import { SECRET_REF, SECRET_TEXT, childPath, itemPath } from './rules.mjs';
import type { Field } from './fieldModel';

// D264: what the form does with a value, kept apart from the drawing so it can be tested without a screen. Messages are the words a user reads: they
// name the field by its own label and never carry a path, a keyword or a library's error text.

export interface FieldIssue { /** The concrete path of the field (`rows[1].name`), the same one the screen gives each control. */ path: string; message: string }

/** Said at once when typed text looks like a connection string, a password or a key. The text is not kept: a profile ends up in a repository and in a package. */
export const SECRET_TEXT_MESSAGE = '這裡不能填連線字串、密碼或憑證，所以沒有保存。需要連線時，請在「引用」欄位填外部保管處的名稱。';
/** The message for text typed into a text field, or '' when it may be kept. */
export const textBlocked = (text: string): string => (SECRET_TEXT.test(text) ? SECRET_TEXT_MESSAGE : '');
/** The message for a reference, or '' when it is a plain reference. Anything else is not kept either: it may be a secret typed into the wrong box. */
export const referenceBlocked = (text: string): string => (text === '' || SECRET_REF.test(text) ? '' : '引用名稱只能用英文字母、數字、「.」、「_」、「/」、「-」，且不能是密碼或連線字串，所以沒有保存。');

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The value a new entry starts from: only what the form itself declares as a default, and an empty object for each required group (so a required field inside it
 * is reported as missing rather than the whole group). No other field is filled in, so a missing value stays a gap. An optional group is there only when it holds a default. */
export function initialValue(field: Field): unknown {
  switch (field.kind) {
    case 'text': case 'number': case 'boolean': case 'choice': return field.default;
    case 'group': {
      const out: Obj = {};
      for (const child of field.fields) {
        const v = initialValue(child);
        if (v !== undefined && (child.kind !== 'group' || child.required || Object.keys(v as Obj).length)) out[child.key] = v;
      }
      return out;
    }
    default: return undefined;
  }
}

/** Deep equality the way the value form's own check reads it (an object with an undefined property is not the same as one without it). */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
    const ka = Object.keys(a); const kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && same((a as Obj)[k], (b as Obj)[k]));
  }
  return a !== a && b !== b;
};
/** Text length in code points, which is what the value form's own check counts (an extended character is one, not two). */
const length = (text: string): number => [...text].length;

/** Content a value carries that the template does not know: a key no field has, or a field of the branch that is no longer chosen. The form never writes any, but a value
 * that was loaded may (a template that changed), and it would be refused by a form that closes its objects. Returns the value without it and what was left out, in words. */
export function pruneValue(field: Field, value: unknown): { value: unknown; removed: string[] } {
  const removed: string[] = [];
  const walk = (f: Field, v: unknown, where: string): unknown => {
    const name = f.key === '' ? where : `${where}${f.label}的`;
    if (f.kind === 'group' && isObj(v)) {
      const out: Obj = {};
      for (const [key, inner] of Object.entries(v)) {
        const child = f.fields.find(c => c.key === key);
        if (child) out[key] = walk(child, inner, name); else removed.push(`${name}「${key}」`);
      }
      return out;
    }
    if (f.kind === 'variant' && isObj(v)) {
      const branch = f.branches.find(b => b.value === v[f.discriminator]);
      if (!branch) return v;
      const out: Obj = { [f.discriminator]: v[f.discriminator] };
      for (const [key, inner] of Object.entries(v)) {
        if (key === f.discriminator) continue;
        const child = branch.fields.find(c => c.key === key);
        if (child) out[key] = walk(child, inner, name); else removed.push(`${name}「${key}」`);
      }
      return out;
    }
    if (f.kind === 'list' && Array.isArray(v)) return v.map((item, i) => walk(f.item, item, `${name}第 ${i + 1} 項的`));
    return v;
  };
  return { value: walk(field, value, ''), removed };
}


/** Problems with a value, field by field. `nodeIds` are the nodes the line has: a node list may only name those (absent: not checked here). */
export function fieldErrors(field: Field, value: unknown, nodeIds?: ReadonlySet<string>): FieldIssue[] {
  const out: FieldIssue[] = [];
  const add = (path: string, message: string) => out.push({ path, message });
  const walk = (f: Field, v: unknown, path: string, where: string): void => {
    const name = `${where}「${f.label}」`;
    if (v === undefined) { if (f.required) add(path, `${name}必填。`); return; }
    switch (f.kind) {
      case 'text': {
        if (typeof v !== 'string') { add(path, `${name}要填文字。`); return; }
        if (textBlocked(v)) add(path, textBlocked(v));
        if (f.minLength !== undefined && length(v) < f.minLength) add(path, `${name}至少要 ${f.minLength} 個字。`);
        if (f.maxLength !== undefined && length(v) > f.maxLength) add(path, `${name}最多 ${f.maxLength} 個字。`);
        if (f.pattern !== undefined && !new RegExp(f.pattern, 'u').test(v)) add(path, `${name}的格式不符，請看欄位說明。`);
        return;
      }
      case 'number': {
        if (typeof v !== 'number' || !Number.isFinite(v)) { add(path, `${name}要填數字。`); return; }
        if (f.integer && !Number.isInteger(v)) add(path, `${name}要是整數。`);
        if (f.minimum !== undefined && v < f.minimum) add(path, `${name}不可小於 ${f.minimum}。`);
        if (f.maximum !== undefined && v > f.maximum) add(path, `${name}不可大於 ${f.maximum}。`);
        if (f.exclusiveMinimum !== undefined && v <= f.exclusiveMinimum) add(path, `${name}要大於 ${f.exclusiveMinimum}。`);
        if (f.exclusiveMaximum !== undefined && v >= f.exclusiveMaximum) add(path, `${name}要小於 ${f.exclusiveMaximum}。`);
        if (f.multipleOf !== undefined && v / f.multipleOf !== parseInt(String(v / f.multipleOf), 10)) add(path, `${name}要是 ${f.multipleOf} 的倍數。`);
        return;
      }
      case 'boolean': if (typeof v !== 'boolean') add(path, `${name}要選是或否。`); return;
      case 'choice': if (!f.options.some(o => o.value === v)) add(path, `${name}請從選項中選一個。`); return;
      case 'secretRef': {
        if (typeof v !== 'string') { add(path, `${name}要填文字。`); return; }
        if (referenceBlocked(v) || v === '') add(path, referenceBlocked(v) || `${name}必填。`);
        if (f.maxLength !== undefined && length(v) > f.maxLength) add(path, `${name}最多 ${f.maxLength} 個字。`);
        return;
      }
      case 'nodes': {
        if (!Array.isArray(v) || v.some(id => typeof id !== 'string')) { add(path, `${name}要從這條產線的節點中選。`); return; }
        if (f.minItems !== undefined && v.length < f.minItems) add(path, `${name}至少要選 ${f.minItems} 個節點。`);
        if (f.maxItems !== undefined && v.length > f.maxItems) add(path, `${name}最多選 ${f.maxItems} 個節點。`);
        if (new Set(v).size !== v.length) add(path, `${name}有節點選了兩次。`);
        if (nodeIds && v.some(id => !nodeIds.has(id as string))) add(path, `${name}選了不在這條產線的節點。`);
        return;
      }
      case 'list': {
        if (!Array.isArray(v)) { add(path, `${name}要是一份清單。`); return; }
        if (f.minItems !== undefined && v.length < f.minItems) add(path, `${name}至少要有 ${f.minItems} 項。`);
        if (f.maxItems !== undefined && v.length > f.maxItems) add(path, `${name}最多 ${f.maxItems} 項。`);
        if (f.uniqueItems && v.some((a, i) => v.findIndex(b => same(a, b)) !== i)) add(path, `${name}有重複的項目。`);
        v.forEach((item, i) => walk(f.item, item, itemPath(path, i), `${name}第 ${i + 1} 項的`));
        return;
      }
      case 'group': {
        if (!isObj(v)) { add(path, `${name}的內容不完整。`); return; }
        for (const child of f.fields) walk(child, v[child.key], childPath(path, child.key), f.key === '' ? where : `${name}的`);
        return;
      }
      case 'variant': {
        const chosen = isObj(v) ? f.branches.find(b => b.value === v[f.discriminator]) : undefined;
        if (!isObj(v) || !chosen) { add(path, `${name}請選一種做法。`); return; }
        for (const child of chosen.fields) walk(child, v[child.key], childPath(path, child.key), `${name}的`);
        return;
      }
    }
  };
  walk(field, value, '', '');
  return out;
}
