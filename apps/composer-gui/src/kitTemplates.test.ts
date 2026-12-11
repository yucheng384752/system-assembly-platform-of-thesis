// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { KitFileMissing, declaredScopes, loadTemplates, type TemplateSource } from './kitTemplates';
import { kitTemplateSource } from './kitTemplatesVite';
import { kits as composerKits } from './catalog';

// D264/D265. Why: one Kit's unusable template must not break the page or vanish: it is named, and the others still load. Fictional Kit and forms (M01).
const t = (name: string) => ({ title: name, description: `${name}的說明` });
const good = { ...t('規格'), type: 'object', properties: { max: { ...t('上限'), type: 'number' } } };
const files: Record<string, unknown> = {
  'demo-flow-kit/settings/gate.json': good,
  'demo-flow-kit/settings/wide.json': { ...good, allOf: [{ type: 'object' }] },
  'demo-flow-kit/settings/broken.json': { ...t('壞的'), type: 'object', properties: { n: { ...t('n'), type: 'number', minimum: 'abc' } } },
};
const contracts: Record<string, { settingTemplates?: unknown }> = {
  'demo-flow-kit': { settingTemplates: [
    { type: 'gate-rule', scope: 'node', schemaRef: 'settings/gate.json' },
    { type: 'wide-rule', scope: 'line', schemaRef: 'settings/wide.json' },
    { type: 'broken-rule', scope: 'line', schemaRef: 'settings/broken.json' },
    { type: 'missing-rule', scope: 'line', schemaRef: 'settings/ghost.json' },
    { type: 'escape-rule', scope: 'line', schemaRef: '../other-kit/x.json' },
    { type: 'dot-rule', scope: 'line', schemaRef: './settings/gate.json' },
    { type: 'dotdot-rule', scope: 'line', schemaRef: 'settings/../settings/gate.json' },
    { type: 'outside-rule', scope: 'line', schemaRef: 'other/gate.json' },
    { type: 'bare-rule' },
  ] },
  'plain-kit': {},
  'odd-kit': { settingTemplates: 'x' },
};
const source: TemplateSource = {
  contract: kit => contracts[kit],
  form: async (kit, ref) => { if (!(`${kit}/${ref}` in files)) throw new KitFileMissing('不在'); return files[`${kit}/${ref}`]; },
};

describe('Kit 的設定樣板載入（D264、D265）', () => {
  it('能用的樣板載入並附上值格式；沒有契約或沒宣告樣板的 Kit 略過', async () => {
    const loaded = await loadTemplates(source, ['plain-kit', 'absent-kit', 'demo-flow-kit']);
    expect(loaded.templates.map(x => [x.declaration.kit, x.declaration.type, x.declaration.scope, x.schemaRef])).toEqual([['demo-flow-kit', 'gate-rule', 'node', 'settings/gate.json']]);
    expect(loaded.templates[0].form).toBe(good);
  });

  it('不能用的樣板逐一說出是哪個 Kit 的哪個樣板，使用者看到的訊息沒有技術字眼，細節給 Kit 開發者；其他樣板照常', async () => {
    const { problems } = await loadTemplates(source, ['demo-flow-kit']);
    expect(problems.map(p => [p.kit, p.template])).toEqual([['demo-flow-kit', 'wide-rule'], ['demo-flow-kit', 'broken-rule'], ['demo-flow-kit', 'missing-rule'], ['demo-flow-kit', 'escape-rule'], ['demo-flow-kit', 'dot-rule'], ['demo-flow-kit', 'dotdot-rule'], ['demo-flow-kit', 'outside-rule'], ['demo-flow-kit', 'bare-rule']]);
    for (const p of problems) {
      expect(p.message).toMatch(/^demo-flow-kit 的設定樣板「.+」的值格式不能使用，這種設定目前無法填寫。請通知這個 Kit 的開發者修正。$/);
      expect(p.message).not.toMatch(/allOf|json|schema|ajv/i);
      expect(p.detail.length).toBeGreaterThan(0);
    }
    expect(problems[0].detail.join()).toMatch(/allOf/);
    expect(problems[1].detail.join()).toMatch(/minimum/);
    expect(problems[2].detail.join()).toMatch(/找不到值格式 settings\/ghost\.json/);
    for (const i of [4, 5, 6]) expect(problems[i].detail.join()).toMatch(/寫法不被接受/);
    expect(problems.every(p => p.reason === 'kit')).toBe(true);
    expect(problems[3].detail.join()).toMatch(/寫法不被接受（要在 settings\/ 底下，不可含 \. 或 \.\. 片段）/);
  });

  it('契約的 settingTemplates 不是陣列時整個 Kit 的樣板標為不能用，不丟例外', async () => {
    const { templates, problems } = await loadTemplates(source, ['odd-kit']);
    expect(templates).toEqual([]);
    expect(problems.map(p => [p.kit, p.template, p.detail])).toEqual([['odd-kit', '（全部）', ['settingTemplates 不是陣列']]]);
  });

  it('檔案不在（Kit 的問題）與取檔失敗（環境的問題，請重新整理）分開說，其他樣板照常', async () => {
    const decl = { settingTemplates: [{ type: 'a', scope: 'line', schemaRef: 'settings/a.json' }, { type: 'b', scope: 'line', schemaRef: 'settings/b.json' }, { type: 'c', scope: 'line', schemaRef: 'settings/c.json' }] };
    const src: TemplateSource = { contract: () => decl, form: async (_k, ref) => { if (ref.endsWith('a.json')) throw new KitFileMissing('不在'); if (ref.endsWith('b.json')) throw new TypeError('Failed to fetch'); return good; } };
    const { templates, problems } = await loadTemplates(src, ['k-kit']);
    expect(templates.map(x => x.declaration.type)).toEqual(['c']);
    expect(problems.map(p => [p.template, p.reason])).toEqual([['a', 'kit'], ['b', 'environment']]);
    expect(problems[0].message).toMatch(/通知這個 Kit 的開發者/);
    expect(problems[1].message).toMatch(/重新整理/);
    expect(problems[1].message).not.toMatch(/Kit 的開發者/);
  });

  it('契約宣告的樣板（型別與範圍）與值格式能不能用無關：值格式壞了仍算宣告了', () => {
    expect(declaredScopes(source, ['demo-flow-kit', 'plain-kit', 'odd-kit']).map(d => [d.type, d.scope]).slice(0, 3)).toEqual([['gate-rule', 'node'], ['wide-rule', 'line'], ['broken-rule', 'line']]);
    expect(declaredScopes(source, ['odd-kit'])).toEqual([]);
  });

  // kits/ is read at build time and read-only. Today no Kit declares a template; whenever one does, it has to load without a problem.
  it('真實的 kits/：契約讀得到，已宣告的樣板（現在沒有）全部載得進來', async () => {
    expect(kitTemplateSource.contract('platform-core-kit')).toBeDefined();
    const loaded = await loadTemplates(kitTemplateSource, composerKits.map(k => k.id));
    expect(loaded.problems).toEqual([]);
  });
});
