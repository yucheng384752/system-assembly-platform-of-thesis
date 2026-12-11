import { describe, expect, it } from 'vitest';
import { collectFields } from './rules.mjs';
import { checkLineProfile, declarationsOf, TemplateFormError, type LineContext, type LineProfile } from './index';

// Fictional Kit and values throughout (M01): nothing here is a real line's setting.
// Every value form here is inside the part of JSON Schema a screen can draw (D264), because declarationsOf refuses any other.
const t = (name: string) => ({ title: name, description: `${name}的說明` });
const form = { ...t('規格'), type: 'object', additionalProperties: false, required: ['max'], properties: { max: { ...t('上限'), type: 'number' }, unit: { ...t('單位'), type: 'string' } } };
/** An open object: any value is accepted, so the tests of the rules around it (order, secrets) can say what they like. */
const wideForm = { ...t('樣板'), type: 'object', properties: { any: { ...t('任意'), type: 'string' } } };
/** A declaration made by hand from a form, for the rules that read a form below the part a screen can draw (collectFields still reads all of JSON Schema). */
const declFrom = (schema: object) => [{ kit: 'demo-flow-kit', type: 'scope-rule', scope: 'line' as const, check: () => [], nodeListPaths: collectFields(schema).nodeList.map(f => f.path) }];
const templates = declarationsOf('demo-flow-kit', { settingTemplates: [
  { type: 'gate-rule', scope: 'node', schemaRef: 'templates/gate-rule.schema.json' },
  { type: 'spec-table', scope: 'line', schemaRef: 'templates/gate-rule.schema.json' },
] }, () => form);
const context = (over: Partial<LineContext> = {}): LineContext => ({
  templates, nodes: new Map([['open', { name: '開單', kits: ['demo-flow-kit'] }], ['inspect', { name: '檢驗', kits: ['demo-flow-kit', 'extra-kit'] }], ['other', { name: '別的', kits: ['other-kit'] }], ['blank', { name: '未選動作' }]]),
  required: [], contentSha256: 'a'.repeat(64), ...over,
});
const profile = (entries: LineProfile['entries'], patch: Partial<LineProfile> = {}): LineProfile => ({
  format: 'composer-line-profile', version: 1, lineCode: 'LINE-A', aovRef: { contentSha256: 'a'.repeat(64) }, revision: 1, effectiveFrom: '2026-12-09T00:00:00Z', entries, ...patch });
const gate = (nodeId: string | null, value: Record<string, unknown> = { max: 5 }, template = 'gate-rule') => ({ kit: 'demo-flow-kit', template, nodeId, value });
const codes = (p: unknown, c = context()) => checkLineProfile(p, c).map(i => i.code);

describe('產線設定組（D259）', () => {
  it('合法的設定組通過；沒有任何設定也通過', () => {
    expect(codes(profile([gate('inspect'), gate(null, { max: 1 }, 'spec-table')]))).toEqual([]);
    expect(codes(profile([]))).toEqual([]);
  });

  it('格式不符整份拒絕：多餘欄位（含想帶進來的順序）、壞的雜湊、缺欄位', () => {
    expect(codes({ ...profile([]), stations: ['open', 'inspect'] })).toEqual(['profile-shape']);
    expect(codes(profile([], { aovRef: { contentSha256: 'xyz' } }))).toEqual(['profile-shape']);
    expect(codes({ format: 'composer-line-profile' })).toContain('profile-shape');
    expect(codes(profile([{ ...gate('inspect'), extra: 1 } as never]))).toEqual(['profile-shape']);
  });

  it('每一筆都要是該 Kit 宣告過的樣板，值要符合樣板格式，多餘欄位拒絕', () => {
    expect(codes(profile([{ ...gate('inspect'), template: 'nope' }]))).toEqual(['template-undeclared']);
    expect(codes(profile([{ ...gate('inspect'), kit: 'other-kit' }]))).toEqual(['template-undeclared']);
    expect(codes(profile([gate('inspect', { max: 'high' })]))).toEqual(['value-invalid']);
    expect(codes(profile([gate('inspect', { max: 5, surprise: true })]))).toEqual(['value-invalid']);
  });

  it('範圍：節點樣板要指定節點，整條產線的樣板不可指定節點；節點要在流程裡且動作由該 Kit 實作', () => {
    expect(codes(profile([gate(null)]))).toEqual(['scope-node']);
    expect(codes(profile([gate('inspect', { max: 1 }, 'spec-table')]))).toEqual(['scope-line']);
    expect(codes(profile([gate('ghost')]))).toEqual(['node-missing']);
    expect(codes(profile([gate('other')]))).toEqual(['node-kit']);
    // A node whose Kit is not known cannot be said to belong to the entry's Kit: it is refused, not skipped.
    expect(codes(profile([gate('blank')]))).toEqual(['node-kit-unknown']);
    expect(codes(profile([gate('inspect')]))).toEqual([]); // an action provided by several Kits matches any of them
  });

  it('同一節點同一樣板兩筆被指出，不由順序決定用哪一筆', () => {
    expect(codes(profile([gate('inspect'), gate('inspect', { max: 9 })]))).toEqual(['entry-duplicate']);
    expect(codes(profile([gate('inspect'), gate('open')]))).toEqual([]);
  });

  it('設定組不帶站別順序：值的任何一層有順序欄位都拒絕，指出位置', () => {
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => wideForm);
    const issues = checkLineProfile(profile([gate('inspect', { rules: [{ stations: ['a'] }] })]), context({ templates: wide }));
    expect(issues.map(i => i.code)).toEqual(['order-info']);
    expect(issues[0].message).toContain('rules[0].stations');
    expect(checkLineProfile(profile([gate('inspect', { sequence: 1 })]), context({ templates: wide })).map(i => i.code)).toEqual(['order-info']);
  });

  it('順序的各種寫法都擋：大小寫與分隔符不同、常見的同義名、以及不管叫什麼名字的節點列表', () => {
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => wideForm);
    const withValue = (value: Record<string, unknown>) => codes(profile([gate('inspect', value)]), context({ templates: wide }));
    for (const key of ['Stations', 'station_order', 'station-order', 'stationSequence', 'order', 'steps', 'next', 'seq', 'Route']) {
      expect(withValue({ [key]: ['a'] }), key).toEqual(['order-info']);
    }
    expect(withValue({ chain: ['open', 'inspect'] }), '中性的鍵名下列出兩個以上的節點').toEqual(['order-info']);
    expect(withValue({ chain: ['open'] }), '只指一個節點不是順序').toEqual([]);
    expect(withValue({ max: 5, orderNo: 'W-1' }), '字面相近但不是順序的欄位不誤擋').toEqual([]);
  });

  it('值格式用 format 這類宣告時嚴格度與 kit-check 相同：宣告時就丟出，不是執行時才被忽略', () => {
    expect(() => declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'a', scope: 'node', schemaRef: 'x.json' }] }, () => ({ ...t('日期'), type: 'object', properties: { at: { ...t('時間'), type: 'string', format: 'no-such-format' } } }))).toThrow(TemplateFormError);
  });

  it('兩個樣板共用同一份帶 $id 的值格式時，宣告不會丟例外', () => {
    // two reads of the same file give two objects with the same $id, which is what one shared Ajv refuses
    const both = declarationsOf('demo-flow-kit', { settingTemplates: [
      { type: 'a', scope: 'node', schemaRef: 'x.json' }, { type: 'b', scope: 'line', schemaRef: 'x.json' }] }, () => ({ $id: 'https://example.test/x.schema.json', ...wideForm }));
    expect(both).toHaveLength(2);
    expect(both.every(t => t.check({}).length === 0)).toBe(true);
  });

  it('需要的值沒有就是缺口，不補預設值；有了就不是缺口', () => {
    const required = [{ kit: 'demo-flow-kit', template: 'gate-rule', nodeId: 'inspect' }, { kit: 'demo-flow-kit', template: 'spec-table', nodeId: null }];
    const issues = checkLineProfile(profile([gate('inspect')]), context({ required }));
    expect(issues.map(i => i.code)).toEqual(['gap']);
    expect(issues[0].message).toContain('spec-table');
    expect(issues[0].message).toContain('不會自動補預設值');
    expect(checkLineProfile(profile([gate('inspect'), gate(null, { max: 1 }, 'spec-table')]), context({ required }))).toEqual([]);
  });

  it('設定組是針對另一版流程做的時要說：流程雜湊不同；沒有雜湊可比對時也要說', () => {
    expect(codes(profile([]), context({ contentSha256: 'b'.repeat(64) }))).toEqual(['aov-ref-mismatch']);
    expect(codes(profile([]), context({ contentSha256: 'a'.repeat(64) }))).toEqual([]);
    expect(codes(profile([]), context({ contentSha256: undefined as unknown as null }))).toEqual(['aov-ref-unchecked']); // left out by a JS caller: not a mismatch
    const unchecked = checkLineProfile(profile([]), context({ contentSha256: null }));
    expect(unchecked.map(i => [i.code, i.severity])).toEqual([['aov-ref-unchecked', 'notice']]);
  });

  it('設定組是別條產線的、生效時間不是存在的日期，都被指出', () => {
    expect(codes(profile([]), context({ lineCode: 'LINE-A' }))).toEqual([]);
    expect(codes(profile([]), context({ lineCode: 'LINE-B' }))).toEqual(['line-code-mismatch']);
    expect(codes(profile([], { effectiveFrom: '2026-99-99T00:00:00Z' }))).toEqual(['effective-from-invalid']);
    expect(codes(profile([], { effectiveFrom: '2026-02-30T00:00:00Z' }))).toEqual(['effective-from-invalid']);
    expect(codes(profile([], { effectiveFrom: '2026-02-28T24:00:00Z' }))).toEqual(['effective-from-invalid']);
    expect(codes(profile([], { effectiveFrom: '2026-02-28T00:00:00+99:99' }))).toEqual(['effective-from-invalid']);
    expect(codes(profile([], { effectiveFrom: '2026-02-28T00:00:00+08:00' }))).toEqual([]);
  });

  it('設定值不可放秘密值或連線字串：欄位名、值的樣子兩種都擋，只有乾淨的 secret_ref 引用可以', () => {
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => wideForm);
    const withValue = (value: Record<string, unknown>) => codes(profile([gate('inspect', value)]), context({ templates: wide }));
    expect(withValue({ password: 'x' })).toEqual(['secret-value']);
    expect(withValue({ db: 'postgres://user:pw@host/x' })).toEqual(['secret-value']);
    expect(withValue({ header: 'Bearer abcdef0123456789.xyz' })).toEqual(['secret-value']);
    expect(withValue({ nested: [{ apiKey: 'k' }] })).toEqual(['secret-value']);
    expect(withValue({ secret_ref: 'plant-a/db-main' })).toEqual([]);
    expect(withValue({ secret_ref: 'postgres://user:pw@host/x' })).toEqual(['secret-value']);
    expect(withValue({ secret_ref: { inline: 1 } })).toEqual(['secret-value']);
    expect(withValue({ max: 5 })).toEqual([]);
  });

  it('秘密值檢查：欄位名表（擋與不擋）、值表（擋與不擋），擋下時說明出路', () => {
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => wideForm);
    const verdict = (value: Record<string, unknown>) => codes(profile([gate('inspect', value)]), context({ templates: wide }));
    const blockedKeys = ['DBPassword', 'AWSSecret', 'XApiKey', 'dbpassword', 'adminpwd', 'authtoken', 'sharedsecret', 'privatekey', 'connectionstring',
      'password1', 'password_1', 'token1', 'passwords', 'apiKeys', 'api_keys', 'passwordValue', 'password_value', 'passwordHash', 'tokenValue', 'secretValue',
      'apiKeyValue', 'privateKeyPem', 'passwordvalue', 'accessKey', 'passwordtext', 'tokenstr', 'passwordx', 'passwordname', 'mypasswordvalue', 'dbpasswordvalue', 'myapikeyvalue', 'connectionStr', 'connectionText', 'connectionData', 'connectionSettings', 'connectionOptions', 'connectionHost', 'connectionurl', 'connectionstr', 'passwordTypeValue', 'tokenNameValue', 'dsnString', 'dsn_url', 'credentialsJson', 'credential_file', 'connection', 'connections', 'dbConnection', 'db_connection',
      'connectionUrl', 'connectionInfo', 'pipeConnection', 'accessToken', 'db_password', 'connectionString', 'api-key', 'apiKey', 'clientSecret', 'password', 'dsn', 'pwd'];
    for (const key of blockedKeys) expect(verdict({ [key]: 'x' }), `欄位 ${key} 應被擋`).toEqual(['secret-value']);
    for (const key of ['tokenCount', 'connectionType', 'secretary', 'credentialLevel', 'keyboard', 'tokencount', 'passwordLength', 'tokenExpiry', 'tokenizer', 'connectionCount', 'max', 'unit', 'orderNo']) {
      expect(verdict({ [key]: 1 }), `欄位 ${key} 不應被擋`).toEqual([]);
    }
    const blockedText = ['PGPASSWORD=x', 'db_password=x', 'access_token=abcdef', 'x_api_key=abc', 'password=abc', 'Bearer abc.def', 'Bearer abcdef0123456789.xyz', 'Bearer abcdefghijkl', 'secret=abc', 'passwd=abc', 'access_key=abc', '-----BEGIN CERTIFICATE-----',
      'redis://:pw@cache:6379', 'postgres://user:pw@host/x', 'postgres://user:p/w@host/x', '-----BEGIN RSA PRIVATE KEY-----'];
    for (const text of blockedText) expect(verdict({ note: text }), `值 ${text} 應被擋`).toEqual(['secret-value']);
    for (const text of ['https://example.test/docs?a=b@c', 'https://host:8080/p@x', 'Bearer ring size 5', 'max_tokens=100', 'token_count=5', '一般說明文字']) {
      expect(verdict({ note: text }), `值 ${text} 不應被擋`).toEqual([]);
    }
    const [issue] = checkLineProfile(profile([gate('inspect', { password: 'x' })]), context({ templates: wide }));
    expect(issue.message).toContain('Kit 把欄位改成別的名稱');
    expect(issue.message).toContain('secret_ref');
  });

  it('順序訊息的路徑不以點開頭，並說明不是順序時怎麼辦', () => {
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => wideForm);
    const [issue] = checkLineProfile(profile([gate('inspect', { rules: [{ stations: ['a'] }] })]), context({ templates: wide }));
    expect(issue.message).toContain('（rules[0].stations）');
    expect(issue.message).toContain('改成別的名稱');
  });

  it('修改權限是角色鍵，格式不對被拒；沒寫也可以（對應由部署決定）', () => {
    expect(codes(profile([], { editorRole: 'line-profile-editor' }))).toEqual([]);
    expect(codes(profile([], { editorRole: 'Line Editor' }))).toEqual(['profile-shape']);
  });

  it('訊息用節點名稱，不只顯示識別碼', () => {
    const [issue] = checkLineProfile(profile([gate('other')]), context());
    expect(issue.message).toContain('別的');
  });
});

describe('適用節點清單（D259 3.3.1）', () => {
  const form = { ...t('適用範圍'), type: 'object', additionalProperties: false, properties: {
    appliesTo: { ...t('適用節點'), type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true },
    rules: { ...t('規則'), type: 'array', items: { type: 'object', properties: { nodes: { ...t('規則的節點'), type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true } } } },
    pick: { ...t('選項'), type: 'array', items: { type: 'string', enum: ['open', 'inspect', 'extra-option'], 'x-enumLabels': { open: '開', inspect: '檢', 'extra-option': '額外' } } },
    free: { ...t('自由'), type: 'array', items: { type: 'string' } },
  } };
  const decl = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'scope-rule', scope: 'line', schemaRef: 'x.json' }] }, () => form);
  const check = (value: Record<string, unknown>) => checkLineProfile(profile([{ kit: 'demo-flow-kit', template: 'scope-rule', nodeId: null, value }]), context({ templates: decl }));
  const codesOf = (value: Record<string, unknown>) => check(value).map(i => i.code);

  it('標記的欄位可以列多個節點：直接在欄位上與在陣列項目裡都可以，先後沒有意義', () => {
    expect(codesOf({ appliesTo: ['open', 'inspect'] })).toEqual([]);
    expect(codesOf({ appliesTo: ['inspect', 'open'] })).toEqual([]);
    expect(codesOf({ rules: [{ nodes: ['open', 'inspect'] }, { nodes: ['other'] }] })).toEqual([]);
  });

  it('空陣列允許：不適用任何節點（要不要至少一個由值格式的 minItems 決定）', () => {
    expect(codesOf({ appliesTo: [] })).toEqual([]);
  });

  it('標記的欄位裡有不存在的節點、重複的節點，被指出並說出名稱與位置', () => {
    const missing = check({ appliesTo: ['open', 'ghost'] });
    expect(missing.map(i => i.code)).toEqual(['node-list-missing']);
    expect(missing[0].message).toContain('appliesTo');
    expect(missing[0].message).toContain('ghost');
    const nested = check({ rules: [{ nodes: ['open'] }, { nodes: ['open', 'nowhere'] }] });
    expect(nested[0].message).toContain('rules[1].nodes');
    const repeated = check({ appliesTo: ['open', 'open'] });
    expect(repeated.map(i => i.code).sort(), '值格式的 uniqueItems 與業務語言的訊息各報一次').toEqual(['node-list-duplicate', 'value-invalid']);
    expect(repeated.find(i => i.code === 'node-list-duplicate')!.message).toContain('開單');
  });

  it('沒有標記的欄位照舊擋，訊息指出標記的出路；enum 也不例外：值列出兩個以上節點就是順序（審查 F1）', () => {
    const issues = check({ free: ['open', 'inspect'] });
    expect(issues.map(i => i.code)).toEqual(['order-info']);
    expect(issues[0].message).toContain('x-nodeList');
    expect(codesOf({ pick: ['open', 'inspect'] }), 'enum 選項與節點同名，值選到兩個').toEqual(['order-info']);
    expect(codesOf({ pick: ['inspect', 'open', 'extra-option'] })).toEqual(['order-info']);
    expect(codesOf({ pick: ['open'] }), '只選到一個與節點同名的選項不是順序').toEqual([]);
    expect(codesOf({ pick: ['open', 'extra-option'] }), '另一個不是節點').toEqual([]);
  });

  it('標記的欄位名若是順序用名，名稱檢查照舊擋（標記只放過內容，不放過名稱）', () => {
    const named = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'scope-rule', scope: 'line', schemaRef: 'x.json' }] },
      () => ({ ...t('範圍'), type: 'object', properties: { stations: { ...t('站'), type: 'array', items: { type: 'string' }, 'x-nodeList': true } } }));
    const issues = checkLineProfile(profile([{ kit: 'demo-flow-kit', template: 'scope-rule', nodeId: null, value: { stations: ['open'] } }]), context({ templates: named }));
    expect(issues.map(i => i.code)).toEqual(['order-info']);
  });

  it('標記只認路徑：含點的屬性名與巢狀路徑不混為一談（審查 F2）', () => {
    const dotted = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'scope-rule', scope: 'line', schemaRef: 'x.json' }] },
      () => ({ ...t('範圍'), type: 'object', properties: {
        'a.b': { ...t('含點'), type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true },
        a: { ...t('巢狀'), type: 'object', properties: { b: { ...t('b'), type: 'array', items: { type: 'string' } } } },
      } }));
    const run = (value: Record<string, unknown>) => checkLineProfile(profile([{ kit: 'demo-flow-kit', template: 'scope-rule', nodeId: null, value }]), context({ templates: dotted })).map(i => i.code);
    expect(run({ 'a.b': ['open', 'inspect'] })).toEqual([]);
    expect(run({ a: { b: ['open', 'inspect'] } }), '巢狀 a 底下的 b 沒有標記').toEqual(['order-info']);
  });

  it('標記經本地 $ref 到達時，declarationsOf 認得；經 allOf、anyOf、oneOf 到達時，collectFields 認得（審查 F4；拿掉任一種跟隨，這裡就失敗）', () => {
    const list = { type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true };
    const viaRef = { ...t('範圍'), type: 'object', properties: { applies: { ...t('適用'), $ref: '#/$defs/list' } }, $defs: { list } };
    const d = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'scope-rule', scope: 'line', schemaRef: 'x.json' }] }, () => viaRef);
    expect(checkLineProfile(profile([{ kit: 'demo-flow-kit', template: 'scope-rule', nodeId: null, value: { applies: ['open', 'inspect'] } }]), context({ templates: d })).map(i => i.code)).toEqual([]);
    // allOf, anyOf and a oneOf without a discriminator are outside what a screen can draw, so declarationsOf refuses them; the rule that follows a mark through them is still tested here.
    const forms: Record<string, object> = {
      allOf: { type: 'object', allOf: [{ properties: { applies: list } }] },
      anyOf: { type: 'object', anyOf: [{ properties: { applies: list } }, { properties: { applies: list } }] },
      oneOf: { type: 'object', oneOf: [{ properties: { applies: list } }] },
    };
    for (const [name, schema] of Object.entries(forms)) expect([...new Set(collectFields(schema).nodeList.map(f => f.path))], name).toEqual(['applies']);
  });

  it('遞迴與互相引用的本地 $ref 不會無限遞迴，標記照樣認得；子集外的格式在使用時被拒，並有型別的錯誤（審查 G1、G2）', () => {
    const list = { type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true };
    const tree = { type: 'object', properties: { tree: { $ref: '#/$defs/t' } }, $defs: { t: { type: 'object', properties: { applies: list, kids: { type: 'array', items: { $ref: '#/$defs/t' } } } } } };
    const mutual = { type: 'object', properties: { a: { $ref: '#/$defs/a' } }, $defs: { a: { type: 'object', properties: { applies: list, b: { $ref: '#/$defs/b' } } }, b: { type: 'object', properties: { a: { $ref: '#/$defs/a' } } } } };
    for (const [name, schema, value] of [['tree', tree, { tree: { applies: ['open', 'inspect'], kids: [] } }], ['mutual', mutual, { a: { applies: ['open', 'inspect'] } }]] as const) {
      const d = declFrom(schema);
      expect(d[0].nodeListPaths.length, name).toBeGreaterThan(0);
      expect(checkLineProfile(profile([{ kit: 'demo-flow-kit', template: 'scope-rule', nodeId: null, value }]), context({ templates: d as never })).map(i => i.code), name).toEqual([]);
      // A form that comes back to itself cannot be drawn, so it is refused when it is declared.
      expect(() => declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'scope-rule', scope: 'line', schemaRef: 'x.json' }] }, () => schema), name).toThrow(TemplateFormError);
    }
    // The walk stops where a form meets a ref it is already inside, so a mark one level deeper than that is not seen: refused, never let through.
    expect(checkLineProfile(profile([{ kit: 'demo-flow-kit', template: 'scope-rule', nodeId: null, value: { tree: { kids: [{ applies: ['open', 'inspect'] }] } } }]), context({ templates: declFrom(tree) as never })).map(i => i.code)).toEqual(['order-info']);
    const list2 = { type: 'array', items: { type: 'string' } };
    const split = { type: 'object', oneOf: [{ properties: { applies: list } }, { properties: { applies: list2 } }] };
    const stray = { type: 'object', if: { properties: { applies: list } }, then: {} };
    expect(collectFields(split).inconsistent).toEqual(['applies']);
    expect(collectFields(stray).stray.length).toBeGreaterThan(0);
  });

  it('子集內的 oneOf 各支對同一欄位有的標有的沒標，declarationsOf 拒絕（各支必須一致）', () => {
    const branch = (kind: string, marked: boolean) => ({ ...t(kind), type: 'object', required: ['k'], properties: { k: { const: kind }, applies: { ...t('適用'), type: 'array', items: { type: 'string' }, uniqueItems: true, ...(marked ? { 'x-nodeList': true } : {}) } } });
    const split = { ...t('範圍'), type: 'object', properties: { v: { ...t('做法'), oneOf: [branch('a', true), branch('b', false)] } } };
    try { declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'scope-rule', scope: 'line', schemaRef: 'x.json' }] }, () => split); expect.unreachable(); }
    catch (error) { expect(error).toBeInstanceOf(TemplateFormError); expect((error as TemplateFormError).reason).toBe('node-list-marks'); expect((error as TemplateFormError).problems.join()).toMatch(/x-nodeList/); }
  });

  it('屬性剛好叫 x-nodeList、或 default／enum／const 的資料裡帶 x-nodeList，不算放錯位置（審查 G3、G4）', () => {
    const forms = [
      { type: 'object', properties: { 'x-nodeList': true } },
      { type: 'object', properties: { mode: { type: 'string', default: 'a', examples: [{ 'x-nodeList': true }] }, other: { default: { 'x-nodeList': true } } } },
      { type: 'object', properties: { m: { enum: [{ 'x-nodeList': true }] } } },
    ];
    for (const schema of forms) expect(collectFields(schema).stray).toEqual([]);
  });

  it('關鍵字要註冊：值格式帶 x-nodeList 時 declarationsOf 能編譯（沒註冊 Ajv 嚴格模式會丟例外）', () => {
    expect(() => declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'a', scope: 'line', schemaRef: 'x.json' }] }, () => form)).not.toThrow();
  });
});

describe('虛構範例檔', () => {
  it('config/lines/examples/demo-line.profile.json 符合格式，並通過對應的虛構 Kit 與流程的檢查', async () => {
    const { readFileSync } = await import('node:fs');
    const example = JSON.parse(readFileSync(new URL('../../config/lines/examples/demo-line.profile.json', import.meta.url), 'utf8'));
    const nodes = new Map([['n-inspect', { name: '檢驗', kits: ['demo-flow-kit'] }]]);
    expect(checkLineProfile(example, { templates, nodes, required: [], contentSha256: null, lineCode: 'DEMO-LINE' }).filter(i => i.severity !== 'notice')).toEqual([]);
  });
});
