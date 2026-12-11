// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { loadTemplates, type TemplateSource } from './kitTemplates';
import { kitTemplateSource } from './kitTemplatesVite';
import { kits as composerKits } from './catalog';

// D264/D265. Why: one Kit's unusable template must not break the page or vanish: it is named, and the others still load. Fictional Kit and forms (M01).
const t = (name: string) => ({ title: name, description: `${name}的說明` });
const good = { ...t('規格'), type: 'object', properties: { max: { ...t('上限'), type: 'number' } } };
const files: Record<string, unknown> = {
  'demo-flow-kit/templates/gate.json': good,
  'demo-flow-kit/templates/wide.json': { ...good, allOf: [{ type: 'object' }] },
  'demo-flow-kit/templates/broken.json': { ...t('壞的'), type: 'object', properties: { n: { ...t('n'), type: 'number', minimum: 'abc' } } },
};
const contracts: Record<string, { settingTemplates?: unknown }> = {
  'demo-flow-kit': { settingTemplates: [
    { type: 'gate-rule', scope: 'node', schemaRef: 'templates/gate.json' },
    { type: 'wide-rule', scope: 'line', schemaRef: 'templates/wide.json' },
    { type: 'broken-rule', scope: 'line', schemaRef: 'templates/broken.json' },
    { type: 'missing-rule', scope: 'line', schemaRef: 'templates/ghost.json' },
    { type: 'escape-rule', scope: 'line', schemaRef: '../other-kit/x.json' },
    { type: 'bare-rule' },
  ] },
  'plain-kit': {},
  'odd-kit': { settingTemplates: 'x' },
};
const source: TemplateSource = {
  contract: kit => contracts[kit],
  form: async (kit, ref) => { if (!(`${kit}/${ref}` in files)) throw new Error('找不到檔案'); return files[`${kit}/${ref}`]; },
};

describe('Kit 的設定樣板載入（D264、D265）', () => {
  it('能用的樣板載入並附上值格式；沒有契約或沒宣告樣板的 Kit 略過', async () => {
    const loaded = await loadTemplates(source, ['plain-kit', 'absent-kit', 'demo-flow-kit']);
    expect(loaded.templates.map(x => [x.declaration.kit, x.declaration.type, x.declaration.scope, x.schemaRef])).toEqual([['demo-flow-kit', 'gate-rule', 'node', 'templates/gate.json']]);
    expect(loaded.templates[0].form).toBe(good);
  });

  it('不能用的樣板逐一說出是哪個 Kit 的哪個樣板，使用者看到的訊息沒有技術字眼，細節給 Kit 開發者；其他樣板照常', async () => {
    const { problems } = await loadTemplates(source, ['demo-flow-kit']);
    expect(problems.map(p => [p.kit, p.template])).toEqual([['demo-flow-kit', 'wide-rule'], ['demo-flow-kit', 'broken-rule'], ['demo-flow-kit', 'missing-rule'], ['demo-flow-kit', 'escape-rule'], ['demo-flow-kit', 'bare-rule']]);
    for (const p of problems) {
      expect(p.message).toMatch(/^demo-flow-kit 的設定樣板「.+」的值格式不能使用，這種設定目前無法填寫。請通知這個 Kit 的開發者修正。$/);
      expect(p.message).not.toMatch(/allOf|json|schema|ajv/i);
      expect(p.detail.length).toBeGreaterThan(0);
    }
    expect(problems[0].detail.join()).toMatch(/allOf/);
    expect(problems[1].detail.join()).toMatch(/minimum/);
    expect(problems[2].detail.join()).toMatch(/讀不到值格式 templates\/ghost\.json/);
    expect(problems[3].detail.join()).toMatch(/不在這個 Kit 的資料夾內/);
  });

  it('契約的 settingTemplates 不是陣列時整個 Kit 的樣板標為不能用，不丟例外', async () => {
    const { templates, problems } = await loadTemplates(source, ['odd-kit']);
    expect(templates).toEqual([]);
    expect(problems.map(p => [p.kit, p.template, p.detail])).toEqual([['odd-kit', '（全部）', ['settingTemplates 不是陣列']]]);
  });

  it('讀不到值格式是 Kit 的問題：說出 Kit 與樣板，不丟例外', async () => {
    const boom: TemplateSource = { contract: () => ({ settingTemplates: [{ type: 'a', scope: 'line', schemaRef: 'a.json' }] }), form: async () => { throw new Error('x'); } };
    const { problems } = await loadTemplates(boom, ['k-kit']);
    expect(problems.map(p => [p.kit, p.template])).toEqual([['k-kit', 'a']]);
  });

  // kits/ is read at build time and read-only. Today no Kit declares a template; whenever one does, it has to load without a problem.
  it('真實的 kits/：契約讀得到，已宣告的樣板（現在沒有）全部載得進來', async () => {
    expect(kitTemplateSource.contract('platform-core-kit')).toBeDefined();
    const loaded = await loadTemplates(kitTemplateSource, composerKits.map(k => k.id));
    expect(loaded.problems).toEqual([]);
  });
});
