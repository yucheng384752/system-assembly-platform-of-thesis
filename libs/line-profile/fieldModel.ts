import { ENUM_LABELS_KEYWORD, childPath, itemPath } from './rules.mjs';
import { checkFormSubset } from './subset.mjs';

// D264: the fields of a setting template's value form, as a tree the screen draws. The screen reads this tree and never the JSON Schema, so what it
// can draw is exactly what subset.mjs lets through. Labels and notes are the form's own title and description (business language, required by
// the subset); nothing here is made up from a property name.
interface Common { key: string; /** The path the value is at, in the form rules.mjs writes it (`rules[].max`). */ path: string; label: string; help: string; required: boolean }
export interface Choice { value: string | number; label: string }
export type Field = Common & (
  | { kind: 'text'; minLength?: number; maxLength?: number; pattern?: string; default?: string }
  | { kind: 'number'; integer: boolean; minimum?: number; maximum?: number; exclusiveMinimum?: number; exclusiveMaximum?: number; multipleOf?: number; default?: number }
  | { kind: 'boolean'; default?: boolean }
  | { kind: 'choice'; options: Choice[]; valueType: 'string' | 'number'; default?: string | number }
  /** A reference to something kept elsewhere (D259): the screen asks for its name only and applies the reference format itself. */
  | { kind: 'secretRef'; maxLength?: number }
  | { kind: 'group'; fields: Field[] }
  /** A set of the line's nodes (x-nodeList): no order, the screen offers only this line's nodes. */
  | { kind: 'nodes'; minItems?: number; maxItems?: number }
  | { kind: 'list'; item: Field; minItems?: number; maxItems?: number; uniqueItems: boolean }
  /** oneOf with a discriminator: the user picks a branch, and the fields of the branch follow. */
  | { kind: 'variant'; discriminator: string; branches: { value: string | number | boolean; label: string; help: string; fields: Field[] }[] }
);

type Node = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Precondition: a form that has passed declarationsOf (a valid schema, inside the part a screen can draw). The shape is checked again here and refused with a plain Error, so a form
 * that was not checked cannot yield a model that draws something other than what the form says. */
export function buildFieldModel(form: unknown): Field {
  const problems = checkFormSubset(form);
  if (problems.length) throw new Error(`值格式超出表單能畫的範圍：${problems.join('；')}`);
  const root = form as Node;
  const defs = (root.$defs ?? {}) as Record<string, Node>;
  const resolve = (node: Node): Node => {
    if (typeof node.$ref !== 'string') return node;
    const { $ref, ...own } = node;
    return resolve({ ...defs[$ref.slice('#/$defs/'.length).replace(/~1/g, '/').replace(/~0/g, '~')], ...own });
  };
  const fieldOf = (raw: Node, key: string, path: string, required: boolean): Field => {
    const node = resolve(raw);
    const common: Common = { key, path, label: text(node.title), help: text(node.description), required };
    if (node.oneOf !== undefined) return variant(node, common);
    switch (node.type) {
      case 'object': return { ...common, kind: 'group', fields: fieldsOf(node, path) };
      case 'array': {
        const items = resolve(node.items as Node);
        if (node['x-nodeList'] === true) return { ...common, kind: 'nodes', minItems: node.minItems as number | undefined, maxItems: node.maxItems as number | undefined };
        return { ...common, kind: 'list', item: fieldOf(items, '', itemPath(path), true), minItems: node.minItems as number | undefined, maxItems: node.maxItems as number | undefined, uniqueItems: node.uniqueItems === true };
      }
      case 'boolean': return { ...common, kind: 'boolean', default: node.default as boolean | undefined };
      case 'string':
      case 'number':
      case 'integer': {
        if (Array.isArray(node.enum)) {
          const labels = node[ENUM_LABELS_KEYWORD] as Record<string, string>;
          return { ...common, kind: 'choice', valueType: node.type === 'string' ? 'string' : 'number', default: node.default as string | number | undefined,
            options: (node.enum as (string | number)[]).map(value => ({ value, label: labels[String(value)] })) };
        }
        if (node.type === 'string') {
          if (key === 'secret_ref') return { ...common, kind: 'secretRef', maxLength: node.maxLength as number | undefined };
          return { ...common, kind: 'text', minLength: node.minLength as number | undefined, maxLength: node.maxLength as number | undefined, pattern: node.pattern as string | undefined, default: node.default as string | undefined };
        }
        return { ...common, kind: 'number', integer: node.type === 'integer', minimum: node.minimum as number | undefined, maximum: node.maximum as number | undefined,
          exclusiveMinimum: node.exclusiveMinimum as number | undefined, exclusiveMaximum: node.exclusiveMaximum as number | undefined, multipleOf: node.multipleOf as number | undefined, default: node.default as number | undefined };
      }
      default: throw new Error(`欄位 ${path || '（根）'} 的型別畫不出來`); // unreachable: the subset check above refuses it
    }
  };
  const fieldsOf = (node: Node, path: string, skip?: string): Field[] => {
    const required = new Set(Array.isArray(node.required) ? node.required as string[] : []);
    return Object.entries(node.properties as Record<string, Node>).filter(([name]) => name !== skip)
      .map(([name, child]) => fieldOf(child, name, childPath(path, name), required.has(name)));
  };
  const variant = (node: Node, common: Common): Field => {
    const branches = (node.oneOf as Node[]).map(resolve);
    const discriminator = Object.keys(branches[0].properties as object).find(name => branches.every(b => 'const' in (resolve((b.properties as Record<string, Node>)[name]))))!;
    return { ...common, kind: 'variant', discriminator, branches: branches.map(branch => ({
      value: resolve((branch.properties as Record<string, Node>)[discriminator]).const as string | number | boolean,
      label: text(branch.title), help: text(branch.description), fields: fieldsOf(branch, common.path, discriminator),
    })) };
  };
  return fieldOf(root.$defs === undefined ? root : (({ $defs, ...rest }) => (void $defs, rest))(root), '', '', true);
}
