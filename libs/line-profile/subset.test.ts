import { describe, expect, it } from 'vitest';
import { checkFormSubset, MAX_DEPTH } from './subset.mjs';
import { declarationsOf, TemplateFormError } from './index';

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
      ['required 列了不存在的欄位', f => { f.required.push('ghost'); }, /required 必須是不重複的陣列，而且只能列出 properties 裡有的欄位/],
      ['沒有被引用的 $defs', f => { f.$defs.spare = { type: 'string' }; }, /\$defs\.spare：沒有被引用的定義/],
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
    expect(checkFormSubset(nest(MAX_DEPTH + 1)).join()).toMatch(/巢狀（含清單）超過 4 層/);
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

  it('declarationsOf 對子集外的值格式拋出有型別的錯誤：說出是哪個 Kit 的哪個樣板，原因放在 problems；子集內的照常編譯', () => {
    const bad = { ...rich(), allOf: [{ type: 'object' }] };
    try { declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => bad); expect.unreachable(); }
    catch (error) {
      expect(error).toBeInstanceOf(TemplateFormError);
      const e = error as TemplateFormError;
      expect([e.kit, e.template, e.reason]).toEqual(['demo-flow-kit', 'gate-rule', 'outside-subset']);
      expect(e.problems.join()).toMatch(/allOf/);
      expect(e.message).toBe('demo-flow-kit 的設定樣板「gate-rule」的值格式不能使用，這種設定目前無法填寫。請通知這個 Kit 的開發者修正。');
      expect(e.message).not.toMatch(/allOf|json|schema/i); // the words the user reads carry no technical detail
    }
    expect(declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => rich())).toHaveLength(1);
  });

  it('$ref 旁邊只准 title 與 description：其他關鍵字與被引用的定義同時成立，表單畫不出來（覆蓋合併會讓值永遠不合格）', () => {
    const viaRef = (sibling: object, def: object) => checkFormSubset({ ...words('根'), type: 'object', properties: { n: { ...words('n'), $ref: '#/$defs/d', ...sibling } }, $defs: { d: def } });
    expect(viaRef({ minimum: 0 }, { type: 'number', minimum: 10 }).join()).toMatch(/\$ref 旁邊只能有 title 與 description，不能有「minimum」/);
    expect(viaRef({ enum: ['c'], 'x-enumLabels': { c: 'C' } }, { type: 'string', enum: ['a'], 'x-enumLabels': { a: 'A' } }).join()).toMatch(/不能有「enum」/);
    expect(viaRef({ type: 'string' }, { type: 'number' }).join()).toMatch(/不能有「type」/);
    expect(viaRef({}, { type: 'number' })).toEqual([]);
    expect(viaRef({ title: '另一個名稱' }, { type: 'number' })).toEqual([]);
  });

  it('oneOf 各支與 object 用同一份檢查：required 列了不存在的欄位、不是陣列、重複，都被擋', () => {
    const branched = (extra: object) => checkFormSubset({ ...words('根'), type: 'object', properties: { v: { ...words('v'), oneOf: [
      { ...words('甲'), type: 'object', required: ['k'], additionalProperties: false, properties: { k: { const: 'a' } }, ...extra }, { ...words('乙'), type: 'object', required: ['k'], properties: { k: { const: 'b' } } }] } } }).join();
    expect(branched({ required: ['k', 'ghost'] })).toMatch(/required 必須是不重複的陣列/);
    expect(branched({ required: 'k' })).toMatch(/required 必須是不重複的陣列/);
    expect(branched({ required: ['k', 'k'] })).toMatch(/required 必須是不重複的陣列/);
    expect(branched({ additionalProperties: { type: 'string' } })).toMatch(/additionalProperties 只能省略或寫 false/);
    expect(branched({ not: {} })).toMatch(/不支援的關鍵字「not」/);
    expect(branched({})).toBe('');
  });

  it('欄位寫成 null 或不是物件時不丟例外，而是指出位置', () => {
    const odd = (properties: object) => checkFormSubset({ ...words('根'), type: 'object', properties });
    expect(odd({ a: null }).join()).toMatch(/a：欄位必須是 JSON Schema 物件/);
    expect(odd({ a: 'x' }).join()).toMatch(/a：欄位必須是 JSON Schema 物件/);
    const branchOdd = checkFormSubset({ ...words('根'), type: 'object', properties: { v: { ...words('v'), oneOf: [
      { ...words('甲'), type: 'object', properties: { k: null } }, { ...words('乙'), type: 'object', required: ['k'], properties: { k: { const: 'b' } } }] } } });
    expect(branchOdd.join()).toMatch(/判別欄位/);
    expect(() => checkFormSubset({ ...words('根'), type: 'object', properties: { v: { ...words('v'), oneOf: [null, 5] } } })).not.toThrow();
    expect(() => declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'x', scope: 'line', schemaRef: 'x.json' }] }, () => ({ ...words('根'), type: 'object', properties: { a: null } }))).toThrow(TemplateFormError);
  });

  it('不是有效 JSON Schema 的值格式（minimum 給字串、壞的 pattern、x-nodeList 給字串）在宣告時以 not-a-schema 拒絕，帶 Kit 與樣板名', () => {
    const bad: Record<string, object> = {
      minimum: { ...words('根'), type: 'object', properties: { n: { ...words('n'), type: 'number', minimum: 'abc' } } },
      pattern: { ...words('根'), type: 'object', properties: { s: { ...words('s'), type: 'string', pattern: '(' } } },
      nodeList: { ...words('根'), type: 'object', properties: { l: { ...words('l'), type: 'array', items: { type: 'string' }, 'x-nodeList': 'yes' } } },
    };
    for (const [name, form] of Object.entries(bad)) {
      try { declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => form); expect.unreachable(name); }
      catch (error) { expect(error, name).toBeInstanceOf(TemplateFormError); expect([(error as TemplateFormError).kit, (error as TemplateFormError).template, (error as TemplateFormError).reason], name).toEqual(['demo-flow-kit', 'gate-rule', 'not-a-schema']); }
    }
  });

  it('適用節點清單的元素必須是字串；x-nodeList 必須是 true 或 false', () => {
    const mark = (list: object) => checkFormSubset({ ...words('根'), type: 'object', properties: { n: { ...words('n'), type: 'array', ...list } } }).join();
    expect(mark({ items: { type: 'integer' }, 'x-nodeList': true })).toMatch(/適用節點清單的元素必須是字串/);
    expect(mark({ items: { type: 'string' }, 'x-nodeList': 'yes' })).toMatch(/x-nodeList 必須是 true 或 false/);
    expect(mark({ items: { type: 'integer' }, 'x-nodeList': false })).toBe('');
    expect(mark({ items: { type: 'string' }, 'x-nodeList': true })).toBe('');
  });

  it('object 與 array 不可有 default；純量的 default 照舊檢查', () => {
    expect(edit(f => { f.properties.rows.default = []; }).join()).toMatch(/rows：不支援的關鍵字「default」：只有文字、數字、選項、是非的欄位可以有預設值/);
    expect(edit(f => { f.$defs.row.default = {}; }).join()).toMatch(/rows\[\]：不支援的關鍵字「default」/);
    expect(edit(f => { f.properties.connection.default = {}; }).join()).toMatch(/connection：不支援的關鍵字「default」/);
    expect(edit(f => { f.properties.memo.default = 'x'; })).toEqual([]);
  });

  it('oneOf 的欄位 type 只能省略或 object；整數 enum 的元素必須是整數', () => {
    expect(edit(f => { f.properties.connection.type = 'object'; })).toEqual([]);
    expect(edit(f => { f.properties.connection.type = 'string'; }).join()).toMatch(/oneOf 的欄位 type 只能省略或寫 object/);
    const ints = (values: number[]) => edit(f => { f.properties.count = { ...words('次數'), type: 'integer', enum: values, 'x-enumLabels': Object.fromEntries(values.map(v => [String(v), `第${v}`])) }; }).join();
    expect(ints([1, 2])).toBe('');
    expect(ints([1.5])).toMatch(/enum 必須是非空陣列，元素的型別要與 type 一致/);
    expect(edit(f => { f.properties.size = { ...words('尺寸'), type: 'number', enum: [1.5, 2], 'x-enumLabels': { '1.5': '一點五', 2: '二' } }; })).toEqual([]);
  });

  it('沒有被引用的 $defs 一律被擋（藏在裡面的構造沒有人檢查）', () => {
    const spare = (def: object) => edit(f => { f.$defs.spare = def; }).join();
    expect(spare({ type: 'object', properties: { y: { type: 'string', anyOf: [{ format: 'email' }] } } })).toMatch(/\$defs\.spare：沒有被引用的定義/);
    expect(spare({ oneOf: [{ allOf: [] }], if: {} })).toMatch(/沒有被引用/);
    expect(spare({ $ref: '#/$defs/row', not: {} })).toMatch(/沒有被引用/);
    expect(spare({ type: 'array', items: { type: 'string' }, 'x-nodeList': true })).toMatch(/沒有被引用/);
  });

  // The depth counts every level a value can be nested in, a list included: an object, a list of objects and a choice of way each add one.
  const lvl = (inner: object): object => ({ ...words('層'), type: 'object', properties: { i: inner } });
  const leaf = { ...words('值'), type: 'string' };
  const branch = (kind: string, extra: object = {}) => ({ ...words(`支${kind}`), type: 'object', required: ['k'], properties: { k: { const: kind }, ...extra } });
  it('深度：清單算一層；oneOf 的各支底下的欄位也算一層；超過一層就被擋，剛好不擋', () => {
    const arr = (levels: number): object => (levels === 0 ? lvl(leaf) : lvl({ ...words('清單'), type: 'array', items: arr(levels - 1) }));
    expect(checkFormSubset(arr(1))).toEqual([]);
    expect(checkFormSubset(lvl(lvl(lvl({ ...words('清單'), type: 'array', items: lvl(leaf) })))).join()).toMatch(/巢狀（含清單）超過 4 層/);
    expect(checkFormSubset(lvl(lvl({ ...words('清單'), type: 'array', items: lvl(leaf) })))).toEqual([]);
    expect(checkFormSubset(lvl(lvl(lvl({ ...words('做法'), oneOf: [branch('a', { o: lvl(leaf) }), branch('b')] })))).join()).toMatch(/巢狀（含清單）超過 4 層/);
    expect(checkFormSubset(lvl(lvl({ ...words('做法'), oneOf: [branch('a', { o: lvl(leaf) }), branch('b')] })))).toEqual([]);
    expect(checkFormSubset(lvl(lvl(lvl(lvl({ ...words('做法'), oneOf: [branch('a'), branch('b')] }))))).join()).toMatch(/巢狀（含清單）超過 4 層/);
    expect(checkFormSubset(lvl(lvl(lvl({ ...words('做法'), oneOf: [branch('a'), branch('b')] }))))).toEqual([]);
    expect(checkFormSubset({ ...words('根'), oneOf: [branch('a', { o: lvl(lvl(lvl(lvl(leaf)))) }), branch('b')] }).join()).toMatch(/巢狀（含清單）超過 4 層/);
  });

  it('間接的環（A 到 B 再回 A）、經 oneOf 的環與別名的環都被擋，不會無窮遞迴', () => {
    const def = (name: string, body: object) => ({ [name]: body });
    const indirect = checkFormSubset({ ...words('根'), type: 'object', properties: { a: { ...words('a'), $ref: '#/$defs/A' } }, $defs: {
      ...def('A', { ...words('A'), type: 'object', properties: { b: { ...words('b'), $ref: '#/$defs/B' } } }), ...def('B', { ...words('B'), type: 'object', properties: { a: { ...words('a'), $ref: '#/$defs/A' } } }) } });
    expect(indirect.join()).toMatch(/繞回了自己（遞迴）/);
    const viaOneOf = checkFormSubset({ ...words('根'), type: 'object', properties: { a: { ...words('a'), $ref: '#/$defs/A' } }, $defs: { A: { ...words('A'), oneOf: [branch('x', { n: { ...words('n'), $ref: '#/$defs/A' } }), branch('y')] } } });
    expect(viaOneOf.join()).toMatch(/繞回了自己（遞迴）/);
    const alias = checkFormSubset({ ...words('根'), type: 'object', properties: { a: { ...words('a'), $ref: '#/$defs/A' } }, $defs: { A: { $ref: '#/$defs/B' }, B: { $ref: '#/$defs/A' } } });
    expect(alias.join()).toMatch(/繞回了自己（遞迴）/);
  });

  it('secret_ref 在物件裡與在 oneOf 的支裡，都走同一個規則（只准單純字串）', () => {
    const inObject = (field: object) => checkFormSubset({ ...words('根'), type: 'object', properties: { secret_ref: { ...words('引用'), ...field } } }).join();
    expect(inObject({ type: 'string', maxLength: 50 })).toBe('');
    expect(inObject({ type: 'string', pattern: '.*' })).toMatch(/secret_ref：secret_ref 不可有「pattern」/);
    expect(inObject({ type: 'string', enum: ['a'] })).toMatch(/secret_ref 不可有「enum」/);
    expect(inObject({ type: 'number' })).toMatch(/secret_ref 必須是字串/);
    expect(checkFormSubset({ ...words('根'), type: 'object', properties: { v: { ...words('v'), oneOf: [branch('a', { secret_ref: { ...words('引用'), type: 'string', pattern: 'x' } }), branch('b')] } } }).join()).toMatch(/oneOf\[0\]\.secret_ref：secret_ref 不可有「pattern」/);
  });

  it('oneOf 各支與判別欄位：型別不同、缺 title、判別欄位不在 required 都被擋，各支的欄位照 object 的規則檢查', () => {
    const v = (...branches: object[]) => checkFormSubset({ ...words('根'), type: 'object', properties: { v: { ...words('v'), oneOf: branches } } }).join();
    expect(v(branch('a', { n: { type: 'string' } }), branch('b'))).toMatch(/oneOf\[0\]\.n：缺少 title/);
    expect(v(branch('a', { n: { ...words('n'), type: 'string', anyOf: [] } }), branch('b'))).toMatch(/oneOf\[0\]\.n：不支援的關鍵字「anyOf」/);
    expect(v(branch('a'), { ...branch('b'), additionalProperties: true })).toMatch(/oneOf\[1\]：additionalProperties 只能省略或寫 false/);
  });
});
