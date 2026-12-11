import { describe, expect, it } from 'vitest';
import { buildFieldModel, type Field } from './fieldModel';
import { checkLineProfile, declarationsOf, type LineContext } from './index';

// D264. Why: the screen draws only this tree, so (1) it must carry the form's own words, never a property name, and (2) a value the screen
// builds from it must be one the system accepts. Fictional forms throughout (M01).
const words = (title: string) => ({ title, description: `${title}的說明` });
const form = {
  ...words('超規擋站'), type: 'object', additionalProperties: false, required: ['limit'],
  properties: {
    limit: { ...words('上限'), type: 'number', minimum: 1, maximum: 10, default: 5 },
    unit: { ...words('單位'), type: 'string', enum: ['kg', 'g'], 'x-enumLabels': { kg: '公斤', g: '公克' } },
    on: { ...words('啟用'), type: 'boolean' },
    applies: { ...words('適用節點'), type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true },
    rows: { ...words('規格列'), type: 'array', minItems: 1, items: { $ref: '#/$defs/row' } },
    connection: { ...words('連線'), oneOf: [
      { ...words('直連'), type: 'object', required: ['mode', 'alias'], properties: { mode: { const: 'direct' }, alias: { ...words('設備別名'), type: 'string', minLength: 1 } } },
      { ...words('經代理'), type: 'object', required: ['mode', 'secret_ref'], properties: { mode: { const: 'proxy' }, secret_ref: { ...words('憑證引用'), type: 'string' } } },
    ] },
  },
  $defs: { row: { ...words('一列'), type: 'object', required: ['name'], properties: { name: { ...words('名稱'), type: 'string', minLength: 1 }, max: { ...words('上限'), type: 'integer' } } } },
};
const names = (fields: Field[]) => fields.map(f => `${f.key}:${f.kind}`);

describe('值格式到欄位模型（D264）', () => {
  const model = buildFieldModel(form);

  it('每種構造對應到一種欄位，標籤與說明用值格式自己的 title 與 description', () => {
    expect(model.kind).toBe('group');
    if (model.kind !== 'group') return;
    expect(names(model.fields)).toEqual(['limit:number', 'unit:choice', 'on:boolean', 'applies:nodes', 'rows:list', 'connection:variant']);
    expect(model.label).toBe('超規擋站');
    const [limit, unit, , applies, rows, connection] = model.fields;
    expect(limit).toMatchObject({ label: '上限', help: '上限的說明', required: true, minimum: 1, maximum: 10, default: 5, integer: false, path: 'limit' });
    expect(unit).toMatchObject({ required: false, valueType: 'string', options: [{ value: 'kg', label: '公斤' }, { value: 'g', label: '公克' }] });
    expect(applies).toMatchObject({ kind: 'nodes', label: '適用節點' });
    expect(rows).toMatchObject({ kind: 'list', minItems: 1, item: { kind: 'group', path: 'rows[]' } });
    expect(rows.kind === 'list' && names((rows.item as Extract<Field, { kind: 'group' }>).fields)).toEqual(['name:text', 'max:number']);
    expect(connection.kind === 'variant' && connection.discriminator).toBe('mode');
    expect(connection.kind === 'variant' && connection.branches.map(b => [b.value, b.label, names(b.fields)])).toEqual([['direct', '直連', ['alias:text']], ['proxy', '經代理', ['secret_ref:secretRef']]]);
  });

  it('限制原樣帶進欄位：下限、倍數、格式、長度、不重複、筆數，畫面與檢查讀的是同一份', () => {
    const m = buildFieldModel({ ...words('根'), type: 'object', properties: {
      n: { ...words('n'), type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 100, multipleOf: 0.5 },
      s: { ...words('s'), type: 'string', minLength: 1, maxLength: 9, pattern: '^[a-z]+$', default: 'ab' },
      l: { ...words('l'), type: 'array', minItems: 1, maxItems: 3, uniqueItems: true, items: { type: 'string' } },
      u: { ...words('u'), type: 'array', items: { type: 'string' } },
      k: { ...words('k'), type: 'array', minItems: 2, maxItems: 4, uniqueItems: true, items: { type: 'string' }, 'x-nodeList': true },
      r: { ...words('r'), type: 'object', required: ['x'], properties: { x: { ...words('x'), type: 'integer', minimum: 1, maximum: 2 } } },
      secret_ref: { ...words('引用'), type: 'string', maxLength: 40 },
    } });
    if (m.kind !== 'group') throw new Error('group expected');
    const [n, s, l, u, k, r, ref] = m.fields;
    expect(n).toMatchObject({ kind: 'number', integer: false, exclusiveMinimum: 0, exclusiveMaximum: 100, multipleOf: 0.5, minimum: undefined });
    expect(s).toMatchObject({ kind: 'text', minLength: 1, maxLength: 9, pattern: '^[a-z]+$', default: 'ab' });
    expect(l).toMatchObject({ kind: 'list', minItems: 1, maxItems: 3, uniqueItems: true });
    expect(u).toMatchObject({ kind: 'list', uniqueItems: false });
    expect(k).toMatchObject({ kind: 'nodes', minItems: 2, maxItems: 4 });
    expect(r.kind === 'group' && r.fields[0]).toMatchObject({ kind: 'number', integer: true, minimum: 1, maximum: 2, required: true, path: 'r.x' });
    expect(ref).toMatchObject({ kind: 'secretRef', maxLength: 40 });
  });

  it('子集外的值格式不產生模型：畫不出來的格式不可能上線', () => {
    expect(() => buildFieldModel({ ...form, allOf: [] })).toThrow(/超出表單能畫的範圍/);
  });

  // The system's own checks, not a re-statement of them: a value the screen builds from the model has to pass declarationsOf and checkLineProfile.
  const sample = (field: Field): unknown => {
    switch (field.kind) {
      case 'text': return field.default ?? 'x'.repeat(field.minLength ?? 1);
      case 'number': return field.default ?? field.minimum ?? 1;
      case 'boolean': return field.default ?? false;
      case 'choice': return field.default ?? field.options[0].value;
      case 'secretRef': return 'vault/line-a-proxy';
      case 'nodes': return ['open'];
      case 'list': return Array.from({ length: field.minItems ?? 0 }, () => sample(field.item));
      case 'group': return Object.fromEntries(field.fields.filter(f => f.required || f.kind !== 'variant').map(f => [f.key, sample(f)]));
      case 'variant': { const b = field.branches[0]; return { [field.discriminator]: b.value, ...Object.fromEntries(b.fields.map(f => [f.key, sample(f)])) }; }
    }
  };
  it('模型產生的值會通過系統自己的檢查（declarationsOf 與 checkLineProfile）', () => {
    const templates = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'line', schemaRef: 'x.json' }] }, () => form);
    const context: LineContext = { templates, nodes: new Map([['open', { name: '開單', kits: ['demo-flow-kit'] }]]), required: [{ kit: 'demo-flow-kit', template: 'gate-rule', nodeId: null }], contentSha256: 'a'.repeat(64) };
    const value = sample(model) as Record<string, unknown>;
    const profile = { format: 'composer-line-profile', version: 1, lineCode: 'LINE-A', aovRef: { contentSha256: 'a'.repeat(64) }, revision: 1, effectiveFrom: '2026-12-09T00:00:00Z', entries: [{ kit: 'demo-flow-kit', template: 'gate-rule', nodeId: null, value }] };
    expect(checkLineProfile(profile, context)).toEqual([]);
    // The same value with the one required field taken away is refused: the pass above is not because nothing is checked.
    const { limit, ...rest } = value; void limit;
    expect(checkLineProfile({ ...profile, entries: [{ ...profile.entries[0], value: rest }] }, context).map(i => i.code)).toEqual(['value-invalid']);
  });
});
