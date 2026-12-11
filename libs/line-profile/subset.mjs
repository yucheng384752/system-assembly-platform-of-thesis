// D264: the part of JSON Schema a setting template's value form may use, so that Composer can draw a form from it. One plain function with no
// dependency, so kit-check (Node) and the profile check (browser) judge by the same rule. The rule is a whitelist: a keyword that is not named
// here is refused, so a form that passes can always be drawn. Every field also has to carry a title and a description in business language
// (the screen shows them), and every enum has to name each value (x-enumLabels), so the screen never shows a code or a property name.
// This check judges the shape of the form only. That the form is a valid schema at all (a number for `minimum`, a regular expression that parses)
// is what compiling it says, and declarationsOf compiles first.
import { childPath, ENUM_LABELS_KEYWORD, itemPath } from './rules.mjs';

export const MAX_DEPTH = 4;
export const TITLE_MAX = 40;
export const DESCRIPTION_MAX = 300;

const COMMON = ['title', 'description'];
const BY_TYPE = {
  string: ['type', 'minLength', 'maxLength', 'pattern', 'enum', ENUM_LABELS_KEYWORD, 'default'],
  number: ['type', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'enum', ENUM_LABELS_KEYWORD, 'default'],
  integer: ['type', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'enum', ENUM_LABELS_KEYWORD, 'default'],
  boolean: ['type', 'default'],
  object: ['type', 'properties', 'required', 'additionalProperties'],
  array: ['type', 'items', 'minItems', 'maxItems', 'uniqueItems', 'x-nodeList'],
};
/** Why a keyword is not supported, said to the Kit author. The ones not listed get the general sentence. */
const REASONS = {
  allOf: '請把欄位直接寫在同一個物件裡', anyOf: '請改用有 const 判別欄位的 oneOf', not: '表單無法表達「不是」',
  if: '表單無法依其他欄位的值改變欄位', then: '表單無法依其他欄位的值改變欄位', else: '表單無法依其他欄位的值改變欄位',
  dependentSchemas: '表單無法依其他欄位的值改變欄位', dependentRequired: '表單無法依其他欄位的值改變必填', patternProperties: '表單無法畫出名稱不固定的欄位',
  prefixItems: '陣列的每個元素必須同一種格式', contains: '表單無法表達「至少有一個符合」', propertyNames: '表單無法畫出名稱不固定的欄位',
  unevaluatedProperties: '請用 additionalProperties: false', unevaluatedItems: '陣列的每個元素必須同一種格式', format: '請改用 pattern',
  const: 'const 只能用在 oneOf 各支的判別欄位', additionalItems: '陣列的每個元素必須同一種格式', minProperties: '請改用 required', maxProperties: '請改用 required',
  default: '只有文字、數字、選項、是非的欄位可以有預設值，物件與清單不行',
};
const REF = /^#\/\$defs\/[^/]+$/;
const GENERAL = '。表單只畫得出文字、數字、是非、選項、物件、清單、依判別欄位切換的 oneOf';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const primitive = value => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/** Problems with a value form, in the words a Kit author needs (empty when the form is inside the supported part). Each message names the place.
 * @param {unknown} form @returns {string[]} */
export function checkFormSubset(form) {
  const problems = [];
  const seen = new Set();
  const say = (path, text) => { const message = `${path === '' ? '（根）' : path}：${text}`; if (!seen.has(message)) { seen.add(message); problems.push(message); } };
  if (!isObject(form)) return ['（根）：值格式必須是 JSON Schema 物件'];
  const defs = isObject(form.$defs) ? form.$defs : {};
  if (form.$defs !== undefined && !isObject(form.$defs)) say('$defs', '必須是物件');
  const reached = new Set();

  // A reference is followed to its target. Next to a $ref only the words may stand: any other keyword there would hold together with the target's own, and a
  // form is drawn from one reading of a field, not from two that have to agree. `chain` stops a loop.
  const resolve = (node, path, chain) => {
    if (!isObject(node) || node.$ref === undefined) return { node, chain };
    if (typeof node.$ref !== 'string' || !REF.test(node.$ref)) { say(path, `$ref 只能指向本檔 $defs 裡的項目（#/$defs/名稱），不能是「${String(node.$ref)}」`); return { node: undefined, chain }; }
    for (const key of Object.keys(node)) if (key !== '$ref' && !COMMON.includes(key)) say(path, `$ref 旁邊只能有 title 與 description，不能有「${key}」（寫在被引用的定義裡）`);
    if (chain.includes(node.$ref)) { say(path, `${node.$ref} 繞回了自己（遞迴）。表單無法畫出無限深的欄位，請把值格式改成有限層數`); return { node: undefined, chain }; }
    const name = node.$ref.slice('#/$defs/'.length).replace(/~1/g, '/').replace(/~0/g, '~');
    if (!Object.hasOwn(defs, name)) { say(path, `找不到 ${node.$ref}`); return { node: undefined, chain }; }
    if (!isObject(defs[name])) { say(path, `${node.$ref} 必須是 JSON Schema 物件`); return { node: undefined, chain }; }
    reached.add(name);
    return resolve({ ...defs[name], ...Object.fromEntries(COMMON.filter(k => node[k] !== undefined).map(k => [k, node[k]])) }, path, [...chain, node.$ref]);
  };

  const words = (path, node, needed) => {
    const { title, description } = node;
    if (needed || title !== undefined) {
      if (typeof title !== 'string' || !title.trim()) say(path, '缺少 title（使用者看到的欄位名稱，要寫業務語言）');
      else if (title.length > TITLE_MAX) say(path, `title 超過 ${TITLE_MAX} 字`);
    }
    if (needed || description !== undefined) {
      if (typeof description !== 'string' || !description.trim()) say(path, '缺少 description（欄位的說明，要寫業務語言）');
      else if (description.length > DESCRIPTION_MAX) say(path, `description 超過 ${DESCRIPTION_MAX} 字`);
    }
  };

  const keywordsOf = (path, node, allowed) => {
    for (const key of Object.keys(node)) {
      if (allowed.includes(key) || COMMON.includes(key)) continue;
      say(path, `不支援的關鍵字「${key}」${REASONS[key] ? `：${REASONS[key]}` : GENERAL}`);
    }
  };

  const defaultOf = (path, node) => {
    if (node.default === undefined) return;
    const kind = node.type === 'integer' ? 'number' : node.type;
    if (typeof node.default !== kind || (node.type === 'integer' && !Number.isInteger(node.default))) say(path, 'default 的型別與欄位不符');
    else if (Array.isArray(node.enum) && !node.enum.includes(node.default)) say(path, 'default 不在 enum 的選項裡');
  };

  const enumOf = (path, node) => {
    if (node.enum === undefined) { if (node[ENUM_LABELS_KEYWORD] !== undefined) say(path, '有 x-enumLabels 但沒有 enum'); return; }
    const fits = v => (node.type === 'string' ? typeof v === 'string' : node.type === 'integer' ? Number.isInteger(v) : typeof v === 'number' && Number.isFinite(v));
    if (!Array.isArray(node.enum) || !node.enum.length || !node.enum.every(fits)) {
      say(path, 'enum 必須是非空陣列，元素的型別要與 type 一致（字串、整數或數字）'); return;
    }
    if (new Set(node.enum).size !== node.enum.length) say(path, 'enum 有重複的值');
    const labels = node[ENUM_LABELS_KEYWORD];
    if (!isObject(labels)) { say(path, `缺少 ${ENUM_LABELS_KEYWORD}：每個選項都要有給使用者看的名稱（{ "值": "名稱" }），代碼不直接顯示`); return; }
    const missing = node.enum.filter(v => !Object.hasOwn(labels, String(v)) || typeof labels[String(v)] !== 'string' || !labels[String(v)].trim());
    if (missing.length) say(path, `${ENUM_LABELS_KEYWORD} 缺少這些選項的名稱：${missing.map(String).join('、')}`);
    const extra = Object.keys(labels).filter(k => !node.enum.some(v => String(v) === k));
    if (extra.length) say(path, `${ENUM_LABELS_KEYWORD} 有 enum 沒有的選項：${extra.join('、')}`);
    for (const [k, label] of Object.entries(labels)) if (typeof label === 'string' && label.length > TITLE_MAX) say(path, `選項「${k}」的名稱超過 ${TITLE_MAX} 字`);
  };

  /** The body every object has, a branch of a oneOf included: its keywords, its properties and which of them are required. Returns the properties, or undefined when there are none to read. */
  const body = (node, path) => {
    keywordsOf(path, node, BY_TYPE.object);
    if (node.additionalProperties !== undefined && node.additionalProperties !== false) say(path, 'additionalProperties 只能省略或寫 false（表單不能讓使用者加上任意名稱的欄位）');
    const properties = node.properties;
    if (!isObject(properties) || !Object.keys(properties).length) { say(path, 'object 必須有 properties（至少一個欄位）'); return undefined; }
    if (node.required !== undefined && (!Array.isArray(node.required) || node.required.some(name => typeof name !== 'string' || !Object.hasOwn(properties, name)) || new Set(node.required).size !== node.required.length)) {
      say(path, 'required 必須是不重複的陣列，而且只能列出 properties 裡有的欄位');
    }
    return properties;
  };

  /** The fields of an object, one level down. `skip` is the discriminator of a oneOf branch, which is not drawn. */
  const fields = (properties, path, chain, depth, skip) => {
    for (const [name, child] of Object.entries(properties)) {
      if (name === skip) continue;
      const at = childPath(path, name);
      if (!isObject(child)) { say(at, '欄位必須是 JSON Schema 物件'); continue; }
      if (name === 'secret_ref') secretRef(child, at, chain); else walk(child, at, chain, depth + 1, true);
    }
  };

  /** @param {boolean} titled a field of its own: it is drawn with a label and a note. */
  const walk = (raw, path, chain, depth, titled) => {
    const { node, chain: next } = resolve(raw, path, chain);
    if (node === undefined) return;
    if (!isObject(node)) { say(path, '必須是 JSON Schema 物件'); return; }
    if (path !== '' || titled) words(path, node, titled);
    if (node.oneOf !== undefined) { variant(node, path, next, depth); return; }
    if (typeof node.type !== 'string' || !Object.hasOwn(BY_TYPE, node.type)) {
      for (const key of Object.keys(node)) if (REASONS[key]) say(path, `不支援的關鍵字「${key}」：${REASONS[key]}`);
      say(path, `type 必須是 ${Object.keys(BY_TYPE).join('、')} 其中一個（不能省略，也不能是陣列或 null）`); return;
    }
    if (node.type === 'object') {
      if (depth > MAX_DEPTH) { say(path, `巢狀（含清單）超過 ${MAX_DEPTH} 層，請把值格式攤平`); return; }
      const properties = body(node, path);
      if (properties) fields(properties, path, next, depth);
      return;
    }
    keywordsOf(path, node, BY_TYPE[node.type]);
    if (node.type === 'array') { list(node, path, next, depth); return; }
    defaultOf(path, node);
    if (node.type !== 'boolean') enumOf(path, node);
  };

  const list = (node, path, chain, depth) => {
    if (!isObject(node.items)) { say(path, 'array 必須有 items（單一格式，元素不可各不相同）'); return; }
    const inner = resolve(node.items, itemPath(path), chain);
    if (inner.node?.type === 'array') say(itemPath(path), '清單的元素不能再是清單');
    if (node['x-nodeList'] !== undefined) {
      if (typeof node['x-nodeList'] !== 'boolean') say(path, 'x-nodeList 必須是 true 或 false');
      else if (node['x-nodeList'] && inner.node?.type !== 'string') say(path, '適用節點清單的元素必須是字串（節點識別碼）');
    }
    if (inner.node !== undefined) walk(node.items, itemPath(path), chain, depth + 1, false);
  };

  // The one place a reference to a secret lives. The screen applies the reference format itself, so the form adds no pattern of its own.
  const secretRef = (raw, path, chain) => {
    const { node } = resolve(raw, path, chain);
    if (node === undefined) return;
    if (!isObject(node) || node.type !== 'string') { say(path, 'secret_ref 必須是字串（外部保管處的引用名稱，不是秘密值本身）'); return; }
    for (const key of Object.keys(node)) if (!['type', 'title', 'description', 'maxLength'].includes(key)) say(path, `secret_ref 不可有「${key}」（畫面統一檢查引用格式）`);
    words(path, node, true);
  };

  const variant = (node, path, chain, depth) => {
    if (depth > MAX_DEPTH) { say(path, `巢狀（含清單）超過 ${MAX_DEPTH} 層，請把值格式攤平`); return; }
    keywordsOf(path, node, ['oneOf', 'type']);
    if (node.type !== undefined && node.type !== 'object') say(path, 'oneOf 的欄位 type 只能省略或寫 object');
    if (!Array.isArray(node.oneOf) || node.oneOf.length < 2) { say(path, 'oneOf 至少要有兩支'); return; }
    const at = i => `${path === '' ? '' : `${path}.`}oneOf[${i}]`;
    const resolved = node.oneOf.map((branch, i) => ({ ...resolve(branch, at(i), chain), at: at(i) }));
    // The discriminator: the one property every branch fixes with a const, to a value no other branch uses.
    const ok = resolved.filter(r => isObject(r.node) && isObject(r.node.properties));
    const fixed = (r, key) => isObject(r.node.properties[key]) && Object.hasOwn(r.node.properties[key], 'const');
    const common = ok.length ? Object.keys(ok[0].node.properties).filter(key => ok.every(r => fixed(r, key))) : [];
    let key;
    if (ok.length === node.oneOf.length) {
      if (common.length !== 1) say(path, `oneOf 的每一支必須有同一個用 const 固定的判別欄位（現在有 ${common.length} 個）`);
      else {
        key = common[0];
        const values = ok.map(r => r.node.properties[key].const);
        if (!values.every(primitive) || new Set(values.map(v => typeof v)).size > 1) say(path, `判別欄位「${key}」的 const 必須是同一種型別的字串、數字或是非`);
        if (new Set(values).size !== values.length) say(path, `判別欄位「${key}」在各支的值不可重複`);
      }
    }
    resolved.forEach(({ node: branch, chain: inner, at: place }) => {
      if (!isObject(branch)) { if (branch !== undefined) say(place, '必須是 JSON Schema 物件'); return; }
      words(place, branch, true);
      if (branch.type !== 'object') { say(place, 'oneOf 的每一支必須是 type: object'); return; }
      const properties = body(branch, place);
      if (!properties) return;
      if (key !== undefined && !(Array.isArray(branch.required) && branch.required.includes(key))) say(place, `判別欄位「${key}」必須列在 required`);
      if (key !== undefined && isObject(properties[key])) {
        const extra = Object.keys(properties[key]).filter(k => !['const', 'title', 'description'].includes(k));
        if (extra.length) say(`${place}.${key}`, `判別欄位只能有 const（與選用的 title、description），不可有「${extra.join('、')}」`);
      }
      fields(properties, place, inner, depth, key);
    });
  };

  // $defs, $schema and $id belong to the root alone: they are taken off before the root is read, and stay refused anywhere else because keywordsOf does not list them.
  const { $schema, $id, $defs, ...root } = form;
  void $schema; void $id; void $defs;
  if (root.oneOf === undefined && root.type !== 'object') say('', 'type 必須是 object（一份樣板的值是一個物件）');
  walk(root, '', [], 1, true);
  // A definition nobody refers to is not read, so it could hide anything: it has no reason to be there.
  for (const name of Object.keys(defs)) if (!reached.has(name)) say(`$defs.${name}`, '沒有被引用的定義，請刪掉');
  return problems;
}
