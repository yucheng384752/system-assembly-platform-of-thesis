import { describe, expect, it } from 'vitest';
import { checkLineProfile, declarationsOf, type LineContext, type LineProfile } from './index';

// Fictional Kit and values throughout (M01): nothing here is a real line's setting.
const form = { type: 'object', additionalProperties: false, required: ['max'], properties: { max: { type: 'number' }, unit: { type: 'string' } } };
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
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => ({ type: 'object' }));
    const issues = checkLineProfile(profile([gate('inspect', { rules: [{ stations: ['a'] }] })]), context({ templates: wide }));
    expect(issues.map(i => i.code)).toEqual(['order-info']);
    expect(issues[0].message).toContain('rules[0].stations');
    expect(checkLineProfile(profile([gate('inspect', { sequence: 1 })]), context({ templates: wide })).map(i => i.code)).toEqual(['order-info']);
  });

  it('順序的各種寫法都擋：大小寫與分隔符不同、常見的同義名、以及不管叫什麼名字的節點列表', () => {
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => ({ type: 'object' }));
    const withValue = (value: Record<string, unknown>) => codes(profile([gate('inspect', value)]), context({ templates: wide }));
    for (const key of ['Stations', 'station_order', 'station-order', 'stationSequence', 'order', 'steps', 'next', 'seq', 'Route']) {
      expect(withValue({ [key]: ['a'] }), key).toEqual(['order-info']);
    }
    expect(withValue({ chain: ['open', 'inspect'] }), '中性的鍵名下列出兩個以上的節點').toEqual(['order-info']);
    expect(withValue({ chain: ['open'] }), '只指一個節點不是順序').toEqual([]);
    expect(withValue({ max: 5, orderNo: 'W-1' }), '字面相近但不是順序的欄位不誤擋').toEqual([]);
  });

  it('值格式用 format 這類宣告時嚴格度與 kit-check 相同：宣告時就丟出，不是執行時才被忽略', () => {
    expect(() => declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'a', scope: 'node', schemaRef: 'x.json' }] }, () => ({ type: 'string', format: 'no-such-format' }))).toThrow();
  });

  it('兩個樣板共用同一份帶 $id 的值格式時，宣告不會丟例外', () => {
    // two reads of the same file give two objects with the same $id, which is what one shared Ajv refuses
    const both = declarationsOf('demo-flow-kit', { settingTemplates: [
      { type: 'a', scope: 'node', schemaRef: 'x.json' }, { type: 'b', scope: 'line', schemaRef: 'x.json' }] }, () => ({ $id: 'https://example.test/x.schema.json', type: 'object' }));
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
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => ({ type: 'object' }));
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
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => ({ type: 'object' }));
    const verdict = (value: Record<string, unknown>) => codes(profile([gate('inspect', value)]), context({ templates: wide }));
    const blockedKeys = ['DBPassword', 'AWSSecret', 'XApiKey', 'dbpassword', 'adminpwd', 'authtoken', 'sharedsecret', 'privatekey', 'connectionstring',
      'password1', 'password_1', 'token1', 'passwords', 'apiKeys', 'api_keys', 'passwordValue', 'password_value', 'passwordHash', 'tokenValue', 'secretValue',
      'apiKeyValue', 'privateKeyPem', 'dsnString', 'dsn_url', 'credentialsJson', 'credential_file', 'connection', 'connections', 'dbConnection', 'db_connection',
      'connectionUrl', 'connectionInfo', 'pipeConnection', 'accessToken', 'db_password', 'connectionString', 'api-key', 'apiKey', 'clientSecret', 'password', 'dsn', 'pwd'];
    for (const key of blockedKeys) expect(verdict({ [key]: 'x' }), `欄位 ${key} 應被擋`).toEqual(['secret-value']);
    for (const key of ['tokenCount', 'connectionType', 'secretary', 'credentialLevel', 'keyboard', 'tokencount', 'passwordLength', 'max', 'unit', 'orderNo']) {
      expect(verdict({ [key]: 1 }), `欄位 ${key} 不應被擋`).toEqual([]);
    }
    const blockedText = ['PGPASSWORD=x', 'db_password=x', 'access_token=abcdef', 'x_api_key=abc', 'password=abc', 'Bearer abc.def', 'Bearer abcdef0123456789.xyz',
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
    const wide = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'node', schemaRef: 'x.json' }] }, () => ({ type: 'object' }));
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

describe('虛構範例檔', () => {
  it('config/lines/examples/demo-line.profile.json 符合格式，並通過對應的虛構 Kit 與流程的檢查', async () => {
    const { readFileSync } = await import('node:fs');
    const example = JSON.parse(readFileSync(new URL('../../config/lines/examples/demo-line.profile.json', import.meta.url), 'utf8'));
    const nodes = new Map([['n-inspect', { name: '檢驗', kits: ['demo-flow-kit'] }]]);
    expect(checkLineProfile(example, { templates, nodes, required: [], contentSha256: null, lineCode: 'DEMO-LINE' }).filter(i => i.severity !== 'notice')).toEqual([]);
  });
});
