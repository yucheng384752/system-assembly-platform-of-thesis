import { describe, expect, it } from 'vitest';
import { checkFormSubset, MAX_DEPTH } from './subset.mjs';
import { declarationsOf } from './index';

// D264. Why: a form that passes this check must be drawable on the screen and must not need the user to read JSON, so each construct the screen
// cannot draw has to be refused when the Kit declares it (not found out when a line is being filled in), and each one it can draw has to pass.
// Fictional forms throughout (M01).
const words = (title: string) => ({ title, description: `${title}的說明` });
const rich = () => ({
  ...words('超規擋站'), type: 'object', additionalProperties: false, required: ['limit', 'unit'],
  properties: {
    limit: { ...words('上限'), type: 'number', minimum: 0, maximum: 1000, multipleOf: 0.5 },
    unit: { ...words('單位'), type: 'string', enum: ['kg', 'g'], 'x-enumLabels': { kg: '公斤', g: '公克' }, default: 'kg' },
    count: { ...words('次數'), type: 'integer', minimum: 1 },
    memo: { ...words('備註'), type: 'string', minLength: 1, maxLength: 80, pattern: '^[^<>]*$' },
    on: { ...words('啟用'), type: 'boolean', default: true },
    applies: { ...words('適用節點'), type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true },
    grades: { ...words('等級'), type: 'array', minItems: 1, maxItems: 5, uniqueItems: true, items: { type: 'string', enum: ['A', 'B'], 'x-enumLabels': { A: '甲級', B: '乙級' } } },
    rows: { ...words('規格列'), type: 'array', maxItems: 20, items: { $ref: '#/$defs/row' } },
    connection: { ...words('連線'), oneOf: [
      { ...words('直連'), type: 'object', required: ['mode'], properties: { mode: { const: 'direct' }, host_alias: { ...words('設備別名'), type: 'string' } } },
      { ...words('經代理'), type: 'object', required: ['mode'], properties: { mode: { const: 'proxy' }, secret_ref: { ...words('憑證引用'), type: 'string', maxLength: 200 } } },
    ] },
  },
  $defs: { row: { ...words('一列'), type: 'object', required: ['name'], properties: { name: { ...words('名稱'), type: 'string' }, max: { ...words('上限'), type: 'number' } } } },
});
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const edit = (change: (form: any) => void) => { const form = clone(rich()); change(form); return checkFormSubset(form); };

describe('值格式子集（D264）', () => {
  it('支援的構造全部放在一份裡，通過', () => {
    expect(checkFormSubset(rich())).toEqual([]);
  });

  it('被擋的構造各一筆：說出位置與原因', () => {
    const cases: [string, (form: any) => void, RegExp][] = [
      ['allOf', f => { f.properties.limit = { ...words('上限'), allOf: [{ type: 'number' }] }; }, /limit：.*allOf/],
      ['anyOf', f => { f.properties.limit = { ...words('上限'), anyOf: [{ type: 'number' }] }; }, /limit：.*anyOf/],
      ['not', f => { f.properties.memo.not = { const: 'x' }; }, /memo：.*not/],
      ['if/then', f => { f.if = { properties: {} }; f.then = {}; }, /（根）：.*if/],
      ['patternProperties', f => { f.patternProperties = { '^a': { type: 'string' } }; }, /patternProperties/],
      ['additionalProperties 為 schema', f => { f.additionalProperties = { type: 'string' }; }, /additionalProperties 只能省略或寫 false/],
      ['additionalProperties 為 true', f => { f.additionalProperties = true; }, /additionalProperties 只能省略或寫 false/],
      ['prefixItems', f => { f.properties.rows.prefixItems = []; }, /rows：.*prefixItems/],
      ['format', f => { f.properties.memo.format = 'email'; }, /memo：.*format.*pattern/],
      ['const 在判別欄位以外', f => { f.properties.on = { ...words('啟用'), type: 'boolean', const: true }; }, /on：.*const 只能用在 oneOf/],
      ['type 省略', f => { delete f.properties.count.type; }, /count：type 必須是/],
      ['type 為陣列', f => { f.properties.count.type = ['integer', 'null']; }, /count：type 必須是/],
      ['清單套清單', f => { f.properties.rows.items = { type: 'array', items: { type: 'string' } }; }, /rows\[\]：清單的元素不能再是清單/],
      ['外部 $ref', f => { f.properties.rows.items = { $ref: 'https://example.test/row.json' }; }, /\$ref 只能指向本檔/],
      ['$ref 找不到', f => { f.properties.rows.items = { $ref: '#/$defs/ghost' }; }, /找不到 #\/\$defs\/ghost/],
      ['object 沒有欄位', f => { f.properties.rows.items = { type: 'object' }; }, /object 必須有 properties/],
      ['array 沒有 items', f => { delete f.properties.rows.items; }, /array 必須有 items/],
      ['required 列了不存在的欄位', f => { f.required.push('ghost'); }, /required 只能列出 properties 裡有的欄位/],
      ['未用到的 $defs 裡的 anyOf', f => { f.$defs.spare = { type: 'string', anyOf: [] }; }, /\$defs\.spare：.*anyOf/],
    ];
    for (const [name, change, expected] of cases) expect(edit(change).join('\n'), name).toMatch(expected);
  });

  it('遞迴的值格式被擋（表單畫不出無限深的欄位）', () => {
    const tree = { ...words('樹'), type: 'object', properties: { kids: { ...words('子項'), type: 'array', items: { $ref: '#/$defs/node' } } }, $defs: { node: { ...words('節點'), type: 'object', properties: { kids: { ...words('子項'), type: 'array', items: { $ref: '#/$defs/node' } } } } } };
    expect(checkFormSubset(tree).join()).toMatch(/遞迴/);
  });

  it('物件巢狀超過上限被擋，剛好在上限通過', () => {
    const nest = (levels: number): object => levels === 1
      ? { ...words('底'), type: 'object', properties: { v: { ...words('值'), type: 'number' } } }
      : { ...words(`層${levels}`), type: 'object', properties: { inner: nest(levels - 1) } };
    expect(checkFormSubset(nest(MAX_DEPTH))).toEqual([]);
    expect(checkFormSubset(nest(MAX_DEPTH + 1)).join()).toMatch(/巢狀超過/);
  });

  it('每個欄位、根、oneOf 的每一支都要有 title 與 description（使用者看到的是業務語言）', () => {
    expect(edit(f => { delete f.title; }).join()).toMatch(/（根）：缺少 title/);
    expect(edit(f => { delete f.description; }).join()).toMatch(/（根）：缺少 description/);
    expect(edit(f => { delete f.properties.count.title; }).join()).toMatch(/count：缺少 title/);
    expect(edit(f => { f.properties.count.description = '  '; }).join()).toMatch(/count：缺少 description/);
    expect(edit(f => { delete f.properties.connection.oneOf[1].title; }).join()).toMatch(/oneOf\[1\]：缺少 title/);
    expect(edit(f => { delete f.$defs.row.properties.name.description; }).join()).toMatch(/rows\[\]\.name：缺少 description/);
    expect(edit(f => { f.properties.count.title = 'x'.repeat(41); }).join()).toMatch(/title 超過 40 字/);
  });

  it('enum 必須逐值給顯示名稱：缺、多、空白、型別不符都被擋', () => {
    expect(edit(f => { delete f.properties.unit['x-enumLabels']; }).join()).toMatch(/unit：缺少 x-enumLabels/);
    expect(edit(f => { delete f.properties.unit['x-enumLabels'].g; }).join()).toMatch(/缺少這些選項的名稱：g/);
    expect(edit(f => { f.properties.unit['x-enumLabels'].g = ' '; }).join()).toMatch(/缺少這些選項的名稱：g/);
    expect(edit(f => { f.properties.unit['x-enumLabels'].mg = '毫克'; }).join()).toMatch(/enum 沒有的選項：mg/);
    expect(edit(f => { f.properties.grades.items['x-enumLabels'] = { A: '甲級' }; }).join()).toMatch(/grades\[\]：.*B/);
    expect(edit(f => { f.properties.count['x-enumLabels'] = { 1: '一' }; }).join()).toMatch(/有 x-enumLabels 但沒有 enum/);
    expect(edit(f => { f.properties.unit.enum = ['kg', 'kg']; f.properties.unit['x-enumLabels'] = { kg: '公斤' }; }).join()).toMatch(/enum 有重複/);
    expect(edit(f => { f.properties.unit.enum = ['kg', 3]; }).join()).toMatch(/enum 必須是非空陣列/);
  });

  it('default 的型別與選項要與欄位一致', () => {
    expect(edit(f => { f.properties.unit.default = 'lb'; }).join()).toMatch(/default 不在 enum/);
    expect(edit(f => { f.properties.count.default = 1.5; }).join()).toMatch(/default 的型別與欄位不符/);
    expect(edit(f => { f.properties.on.default = 'yes'; }).join()).toMatch(/default 的型別與欄位不符/);
  });

  it('oneOf 必須有同一個 const 判別欄位，值不可重複，判別欄位要列在 required', () => {
    expect(edit(f => { f.properties.connection.oneOf[1].properties.mode.const = 'direct'; }).join()).toMatch(/值不可重複/);
    expect(edit(f => { delete f.properties.connection.oneOf[1].properties.mode; }).join()).toMatch(/同一個用 const 固定的判別欄位（現在有 0 個）/);
    expect(edit(f => { f.properties.connection.oneOf[1].required = []; }).join()).toMatch(/判別欄位「mode」必須列在 required/);
    expect(edit(f => { f.properties.connection.oneOf[1].properties.mode.const = 2; }).join()).toMatch(/同一種型別/);
    expect(edit(f => { f.properties.connection.oneOf = [f.properties.connection.oneOf[0]]; }).join()).toMatch(/至少要有兩支/);
    expect(edit(f => { f.properties.connection.oneOf[0].type = 'string'; }).join()).toMatch(/必須是 type: object/);
    expect(edit(f => { f.properties.connection.oneOf[0].properties.mode.enum = ['direct']; }).join()).toMatch(/判別欄位只能有 const/);
  });

  it('secret_ref 只能是單純的字串欄位，不帶 pattern（畫面統一檢查引用格式）', () => {
    expect(edit(f => { f.properties.connection.oneOf[1].properties.secret_ref.pattern = '.*'; }).join()).toMatch(/secret_ref 不可有「pattern」/);
    expect(edit(f => { f.properties.connection.oneOf[1].properties.secret_ref.type = 'number'; }).join()).toMatch(/secret_ref 必須是字串/);
  });

  it('declarationsOf 對子集外的值格式拋錯，並說出是哪個 Kit 的哪個樣板；子集內的照常編譯', () => {
    const bad = { ...rich(), allOf: [] };
    expect(() => declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => bad))
      .toThrow(/demo-flow-kit 的設定樣板「gate-rule」的值格式超出表單能畫的範圍.*allOf/);
    expect(declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => rich())).toHaveLength(1);
  });
});
