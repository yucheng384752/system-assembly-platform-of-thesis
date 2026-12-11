import { describe, expect, it } from 'vitest';
import { buildFieldModel } from './fieldModel';
import { fieldErrors, initialValue, pruneValue, referenceBlocked, textBlocked } from './fieldValue';
import { declarationsOf } from './index';

// D264. Why: the screen tells the user what is wrong in the user's words, but the system's own check (the Ajv value form, then checkLineProfile) is
// what decides. So the messages must be about the same values the system refuses, and the reference format must be the one the profile check applies.
// Fictional forms throughout (M01).
const words = (title: string) => ({ title, description: `${title}的說明` });
const form = {
  ...words('超規擋站'), type: 'object', additionalProperties: false, required: ['limit', 'unit', 'connection'],
  properties: {
    limit: { ...words('上限'), type: 'number', minimum: 1, maximum: 10, multipleOf: 0.5 },
    count: { ...words('次數'), type: 'integer', exclusiveMinimum: 0 },
    unit: { ...words('單位'), type: 'string', enum: ['kg', 'g'], 'x-enumLabels': { kg: '公斤', g: '公克' }, default: 'kg' },
    memo: { ...words('備註'), type: 'string', minLength: 2, maxLength: 5, pattern: '^[a-z]+$' },
    on: { ...words('啟用'), type: 'boolean' },
    rows: { ...words('規格列'), type: 'array', minItems: 1, maxItems: 2, uniqueItems: true, items: { ...words('一列'), type: 'object', required: ['name'], properties: { name: { ...words('名稱'), type: 'string', minLength: 1 } } } },
    connection: { ...words('連線'), oneOf: [
      { ...words('直連'), type: 'object', required: ['mode', 'alias'], properties: { mode: { const: 'direct' }, alias: { ...words('設備別名'), type: 'string', minLength: 1 } } },
      { ...words('經代理'), type: 'object', required: ['mode', 'secret_ref'], properties: { mode: { const: 'proxy' }, secret_ref: { ...words('憑證引用'), type: 'string', maxLength: 30 } } },
    ] },
  },
};
const model = buildFieldModel(form);
const declared = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'line', schemaRef: 'x.json' }] }, () => form);
const ok = { limit: 2.5, unit: 'kg', connection: { mode: 'direct', alias: 'a1' } };

describe('欄位值的檢查（D264）', () => {
  it('與系統的值格式檢查對同一批值給出同樣的結論（有問題或沒問題）', () => {
    const cases: [string, unknown][] = [
      ['合法', ok], ['全填', { ...ok, count: 3, memo: 'abc', on: true, rows: [{ name: 'a' }] }],
      ['缺必填', { unit: 'kg', connection: ok.connection }], ['缺連線', { limit: 2, unit: 'kg' }],
      ['超過上限', { ...ok, limit: 11 }], ['低於下限', { ...ok, limit: 0.5 }], ['不是倍數', { ...ok, limit: 2.3 }],
      ['整數欄位給小數', { ...ok, count: 1.5 }], ['排除下限', { ...ok, count: 0 }],
      ['選項外', { ...ok, unit: 'lb' }], ['備註太短', { ...ok, memo: 'a' }], ['備註太長', { ...ok, memo: 'abcdef' }], ['備註格式', { ...ok, memo: 'AB1' }],
      ['型別錯', { ...ok, on: 'yes' }], ['列為空', { ...ok, rows: [] }], ['列太多', { ...ok, rows: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] }],
      ['列重複', { ...ok, rows: [{ name: 'a' }, { name: 'a' }] }], ['列內缺欄位', { ...ok, rows: [{}] }],
      ['判別值不明', { ...ok, connection: { mode: 'other' } }], ['直連缺別名', { ...ok, connection: { mode: 'direct' } }],
      ['代理的引用合法', { ...ok, connection: { mode: 'proxy', secret_ref: 'vault/line-a' } }], ['代理的引用太長', { ...ok, connection: { mode: 'proxy', secret_ref: 'v'.repeat(31) } }],
    ];
    for (const [name, value] of cases) expect(fieldErrors(model, value).length > 0, name).toBe(declared[0].check(value).length > 0);
  });

  it('訊息用欄位自己的名稱，不出現路徑、關鍵字或函式庫的字樣', () => {
    const bad = { limit: 11, count: 1.5, unit: 'lb', memo: 'AB1', on: 'x', rows: [{}, {}], connection: { mode: 'direct' } };
    const messages = fieldErrors(model, bad).map(i => i.message);
    expect(messages.length).toBeGreaterThan(6);
    for (const message of messages) expect(message, message).not.toMatch(/ajv|json|schema|instancePath|must |should |\/|\$|\[\d/i);
    expect(messages).toContain('「上限」不可大於 10。');
    expect(messages).toContain('「規格列」第 1 項的「名稱」必填。');
  });

  it('問題的位置用具體路徑（rows[1].name），與畫面給每個控制項的路徑一致', () => {
    expect(fieldErrors(model, { ...ok, rows: [{ name: 'a' }, {}] }).map(i => i.path)).toEqual(['rows[1].name']);
  });

  it('節點清單只能選這條產線的節點；沒給節點集合時不判斷', () => {
    const nodes = buildFieldModel({ ...words('適用'), type: 'object', properties: { applies: { ...words('適用節點'), type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true } } });
    expect(fieldErrors(nodes, { applies: ['open', 'ghost'] }, new Set(['open']))[0].message).toBe('「適用節點」選了不在這條產線的節點。');
    expect(fieldErrors(nodes, { applies: ['open', 'ghost'] })).toEqual([]);
    expect(fieldErrors(nodes, { applies: ['open', 'open'] })[0].message).toBe('「適用節點」有節點選了兩次。');
  });

  it('新項目只從表單自己宣告的預設值開始，其他欄位留空（缺值是缺口，不補預設）', () => {
    expect(initialValue(model)).toEqual({ unit: 'kg' });
  });

  it('疑似秘密值的文字被擋：連線字串、密碼、金鑰、Bearer；一般文字不擋', () => {
    for (const text of ['postgres://u:p@host/db', 'password=abc', 'Bearer abc123def456', '-----BEGIN PRIVATE KEY-----']) expect(textBlocked(text), text).not.toBe('');
    for (const text of ['', '公斤', 'line-a', 'a@b 的備註']) expect(textBlocked(text), text).toBe('');
  });

  // The reference format is one thing, exported from rules.mjs and used by both the profile check and the form: nothing to keep in step, so only the form's wording is tested here.
  it('引用欄位只收單純的引用名稱', () => {
    expect(referenceBlocked('has space')).not.toBe('');
    expect(referenceBlocked('password=x')).not.toBe('');
    expect(referenceBlocked('vault/line-a')).toBe('');
    expect(referenceBlocked('')).toBe('');
  });

  it('初始值只給必填的子群組 {}，選填的群組不給（否則清不掉）', () => {
    const f = buildFieldModel({ ...words('根'), type: 'object', properties: {
      must: { ...words('必填組'), type: 'object', required: ['a'], properties: { a: { ...words('a'), type: 'string' } } },
      opt: { ...words('選填組'), type: 'object', properties: { b: { ...words('b'), type: 'string' } } },
    }, required: ['must'] });
    expect(initialValue(f)).toEqual({ must: {} });
  });

  // The screen's checks have to say what the system's own would: compared with the value form's own check on the values where the two could differ.
  describe('與值格式自己的檢查對照', () => {
    const wrap = (props: object, extra: object = {}) => ({ ...words('根'), type: 'object', properties: props, ...extra });
    const both = (f: object, value: unknown) => {
      const d = declarationsOf('k-kit', { settingTemplates: [{ type: 't', scope: 'line', schemaRef: 'x' }] }, () => f);
      return { screen: fieldErrors(buildFieldModel(f), value).length > 0, system: d[0].check(value).length > 0 };
    };
    const astral = '\u{20000}';
    it.each([
      ['擴充區字元算一個字（下限）', wrap({ s: { ...words('s'), type: 'string', minLength: 2 } }), { s: astral }],
      ['擴充區字元算一個字（上限）', wrap({ s: { ...words('s'), type: 'string', maxLength: 2 } }), { s: astral + astral }],
      ['multipleOf 的浮點數', wrap({ n: { ...words('n'), type: 'number', multipleOf: 0.1 } }), { n: 0.3 }],
      ['multipleOf 的大數', wrap({ n: { ...words('n'), type: 'number', multipleOf: 1 } }), { n: 1e21 }],
      ['uniqueItems 的深度比較', wrap({ r: { ...words('r'), type: 'array', uniqueItems: true, items: { type: 'object', properties: { a: { ...words('a'), type: 'string' } } } } }), { r: [{ a: 'x' }, { a: 'x' }] }],
      ['uniqueItems 的 undefined 屬性', wrap({ r: { ...words('r'), type: 'array', uniqueItems: true, items: { type: 'object', properties: { a: { ...words('a'), type: 'string' } } } } }), { r: [{ a: undefined }, {}] }],
    ])('%s', (_name, f, value) => { const r = both(f, value); expect(r.screen).toBe(r.system); });

    it('多餘的鍵與沒選的那一支的欄位：系統會拒絕，畫面的做法是剪掉並明講，剪掉之後兩邊都通過', () => {
      const f = wrap({ s: { ...words('s'), type: 'string' } }, { additionalProperties: false });
      const dirty = { s: 'a', old: 1 };
      expect(both(f, dirty).system).toBe(true);
      const { value, removed } = pruneValue(buildFieldModel(f), dirty);
      expect(removed).toEqual(['「old」']);
      expect(both(f, value)).toEqual({ screen: false, system: false });
    });
  });

  it('pruneValue 剪掉樣板不認得的鍵與沒選的那一支的欄位，並說出剪了什麼', () => {
    const f = buildFieldModel(form);
    const { value, removed } = pruneValue(f, { limit: 2, legacy: 1, connection: { mode: 'direct', alias: 'a', secret_ref: 'x' } });
    expect(value).toEqual({ limit: 2, connection: { mode: 'direct', alias: 'a' } });
    expect(removed).toEqual(['「legacy」', '連線的「secret_ref」']);
    expect(pruneValue(f, { limit: 2 }).removed).toEqual([]);
  });
});
