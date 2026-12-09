import { describe, expect, it } from 'vitest';
import { checkLineProfile, declarationsOf, type LineContext, type LineProfile } from './index';

// Fictional Kit and values throughout (M01): nothing here is a real line's setting.
const form = { type: 'object', additionalProperties: false, required: ['max'], properties: { max: { type: 'number' }, unit: { type: 'string' } } };
const templates = declarationsOf('demo-flow-kit', { settingTemplates: [
  { type: 'gate-rule', scope: 'node', schemaRef: 'templates/gate-rule.schema.json' },
  { type: 'spec-table', scope: 'line', schemaRef: 'templates/gate-rule.schema.json' },
] }, () => form);
const context = (over: Partial<LineContext> = {}): LineContext => ({
  templates, nodes: new Map([['open', { name: '開單', kit: 'demo-flow-kit' }], ['inspect', { name: '檢驗', kit: 'demo-flow-kit' }], ['other', { name: '別的', kit: 'other-kit' }]]),
  required: [], ...over,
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

  it('需要的值沒有就是缺口，不補預設值；有了就不是缺口', () => {
    const required = [{ kit: 'demo-flow-kit', template: 'gate-rule', nodeId: 'inspect' }, { kit: 'demo-flow-kit', template: 'spec-table', nodeId: null }];
    const issues = checkLineProfile(profile([gate('inspect')]), context({ required }));
    expect(issues.map(i => i.code)).toEqual(['gap']);
    expect(issues[0].message).toContain('spec-table');
    expect(issues[0].message).toContain('不會自動補預設值');
    expect(checkLineProfile(profile([gate('inspect'), gate(null, { max: 1 }, 'spec-table')]), context({ required }))).toEqual([]);
  });

  it('設定組是針對另一版流程做的時要說：流程雜湊不同', () => {
    expect(codes(profile([]), context({ contentSha256: 'b'.repeat(64) }))).toEqual(['aov-ref-mismatch']);
    expect(codes(profile([]), context({ contentSha256: 'a'.repeat(64) }))).toEqual([]);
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
    const nodes = new Map([['n-inspect', { name: '檢驗', kit: 'demo-flow-kit' }]]);
    expect(checkLineProfile(example, { templates, nodes, required: [] })).toEqual([]);
  });
});
