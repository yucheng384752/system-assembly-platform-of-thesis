// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

// D264. Why: a fault in this program must not be told to a Kit's developer as the Kit's fault, and must not stop the other templates from loading.
vi.mock('../../../libs/line-profile', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../libs/line-profile')>();
  return { ...actual, declarationsOf: (kit: string, contract: { settingTemplates: { type: string }[] }, ...rest: unknown[]) => {
    if (contract.settingTemplates[0].type === 'boom') throw new TypeError('內部錯誤');
    return (actual.declarationsOf as (...a: unknown[]) => unknown)(kit, contract, ...rest);
  } };
});
const { loadTemplates } = await import('./kitTemplates');

describe('程式錯誤不被當成 Kit 的錯', () => {
  it('declarationsOf 丟出非 Kit 的錯誤：記一筆 program，訊息不指向 Kit 開發者，console.error 留下紀錄，其他樣板照常', async () => {
    const t = (n: string) => ({ title: n, description: `${n}的說明` });
    const good = { ...t('規格'), type: 'object', properties: { max: { ...t('上限'), type: 'number' } } };
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const source = { contract: () => ({ settingTemplates: [{ type: 'boom', scope: 'line', schemaRef: 'settings/a.json' }, { type: 'fine', scope: 'line', schemaRef: 'settings/b.json' }] }), form: async () => good };
    const { templates, problems } = await loadTemplates(source, ['k-kit']);
    expect(templates.map(x => x.declaration.type)).toEqual(['fine']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kit: 'k-kit', template: 'boom', reason: 'program' });
    expect(problems[0].message).toMatch(/程式內部錯誤，不是 Kit 的問題/);
    expect(problems[0].message).not.toMatch(/通知這個 Kit 的開發者/);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
