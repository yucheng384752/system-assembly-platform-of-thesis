import { describe, expect, it } from 'vitest';
import { checkLineProfile, declarationsOf, type LineContext, type LineProfile } from './index';
import { checkLineProfileWithNeeds, lineRequirements, type ActionNeeds, type FlowNode } from './requirements';

// D265. Why: the gap list is what stops a line from being delivered half-filled, so what a flow asks for must follow from its actions and the Kit's own scope
// (one value per node, or one per line), and an unmet ask must be said, not dropped. Fictional Kit, actions and values throughout (M01).
const t = (name: string) => ({ title: name, description: `${name}的說明` });
const form = { ...t('規格'), type: 'object', required: ['max'], properties: { max: { ...t('上限'), type: 'number' } } };
const contract = { settingTemplates: [{ type: 'gate-rule', scope: 'node' as const, schemaRef: 'a.json' }, { type: 'spec-table', scope: 'line' as const, schemaRef: 'b.json' }] };
const templates = declarationsOf('demo-flow-kit', contract, () => form);
const declared = templates.map(d => ({ kit: d.kit, type: d.type, scope: d.scope }));
const actions: ActionNeeds[] = [
  { id: 'inspect', requiresKits: [{ kitId: 'demo-flow-kit' }], requiresTemplates: [{ kitId: 'demo-flow-kit', type: 'gate-rule' }, { kitId: 'demo-flow-kit', type: 'spec-table' }] },
  { id: 'pack', requiresKits: [{ kitId: 'demo-flow-kit' }, { kitId: 'extra-kit' }] },
  { id: 'stray', requiresKits: [{ kitId: 'demo-flow-kit' }], requiresTemplates: [{ kitId: 'other-kit', type: 'gate-rule' }] },
  { id: 'ask', requiresKits: [{ kitId: 'demo-flow-kit' }], requiresTemplates: [{ kitId: 'demo-flow-kit', type: 'not-declared' }] },
];
const flow: FlowNode[] = [{ id: 'n1', name: '檢驗一', actionId: 'inspect' }, { id: 'n2', name: '檢驗二', actionId: 'inspect' }, { id: 'n3', name: '包裝', actionId: 'pack' }, { id: 'n4', name: '未選', actionId: null }, { id: 'n5', name: '不明', actionId: 'ghost' }];

describe('流程對設定組的要求（D265）', () => {
  const result = lineRequirements(flow, actions, declared);

  it('節點範圍的樣板每個用到動作的節點各一筆，整條產線範圍的只一筆（兩個節點用同一個動作也一樣）', () => {
    expect(result.required).toEqual([
      { kit: 'demo-flow-kit', template: 'gate-rule', nodeId: 'n1' }, { kit: 'demo-flow-kit', template: 'spec-table', nodeId: null }, { kit: 'demo-flow-kit', template: 'gate-rule', nodeId: 'n2' },
    ]);
  });

  it('節點的 Kit 來自動作目錄的 requiresKits；沒選動作或目錄不認得的動作沒有 Kit（不猜）', () => {
    expect(result.nodes.get('n3')).toEqual({ name: '包裝', kits: ['demo-flow-kit', 'extra-kit'] });
    expect(result.nodes.get('n4')).toStrictEqual({ name: '未選' });
    expect(result.nodes.get('n5')).toStrictEqual({ name: '不明' });
  });

  it('動作要求 Kit 沒宣告的樣板：列為辦不到的要求並指出動作與節點，不產生永遠補不上的缺口', () => {
    const asking = lineRequirements([{ id: 'a', name: '甲', actionId: 'ask' }, { id: 'b', name: '乙', actionId: 'ask' }], actions, declared);
    expect(asking.unmet).toEqual([{ reason: 'template-not-declared', actionId: 'ask', nodeIds: ['a', 'b'], kit: 'demo-flow-kit', template: 'not-declared' }]);
    expect(asking.required).toEqual([]);
  });

  it('節點選的動作不在目錄裡：說出來（動作與節點），不靜默略過；沒選動作的節點不算', () => {
    expect(result.unmet).toContainEqual({ reason: 'action-not-in-catalogue', actionId: 'ghost', nodeIds: ['n5'] });
    expect(result.unmet.some(u => u.nodeIds.includes('n4'))).toBe(false);
  });

  it('requiresTemplates 的 Kit 不在同一動作的 requiresKits：列入辦不到的要求，不產生需求', () => {
    const stray = lineRequirements([{ id: 's', name: '偏', actionId: 'stray' }], actions, [...declared, { kit: 'other-kit', type: 'gate-rule', scope: 'node' }]);
    expect(stray.unmet).toEqual([{ reason: 'kit-not-required', actionId: 'stray', nodeIds: ['s'], kit: 'other-kit', template: 'gate-rule' }]);
    expect(stray.required).toEqual([]);
  });

  it('動作沒有要求任何樣板就沒有缺口', () => {
    expect(lineRequirements([{ id: 'p', name: '包裝', actionId: 'pack' }], actions, declared).required).toEqual([]);
  });

  // The result is what checkLineProfile is handed: the gaps it reports are exactly what is still to be filled.
  const profile = (entries: LineProfile['entries']): LineProfile => ({ format: 'composer-line-profile', version: 1, lineCode: 'LINE-A', aovRef: { contentSha256: 'a'.repeat(64) }, revision: 1, effectiveFrom: '2026-12-09T00:00:00Z', entries });
  const context = (): LineContext => ({ templates, nodes: result.nodes, required: result.required, contentSha256: 'a'.repeat(64) });
  it('缺的值是缺口，補上就不是；沒選動作的節點不能填節點範圍的值', () => {
    const gaps = (entries: LineProfile['entries']) => checkLineProfile(profile(entries), context()).filter(i => i.code === 'gap').length;
    expect(gaps([])).toBe(3);
    expect(gaps([{ kit: 'demo-flow-kit', template: 'spec-table', nodeId: null, value: { max: 1 } }, { kit: 'demo-flow-kit', template: 'gate-rule', nodeId: 'n1', value: { max: 1 } }])).toBe(1);
    const blank = checkLineProfile(profile([{ kit: 'demo-flow-kit', template: 'gate-rule', nodeId: 'n4', value: { max: 1 } }]), context());
    expect(blank.map(i => i.code)).toContain('node-kit-unknown');
  });

  // Why: the delivery condition is "no error". An unmet need nobody looked at must not let a line go out, so the one check includes them.
  it('交付唯一依據：辦不到的要求併進檢查結果成為 error，與缺口一樣擋交付；全部滿足時沒有 error', () => {
    const ok = lineRequirements([{ id: 'a', name: '甲', actionId: 'pack' }], actions, declared);
    const okIssues = checkLineProfileWithNeeds(profile([]), { templates, nodes: ok.nodes, required: ok.required, contentSha256: 'a'.repeat(64) }, ok.unmet);
    expect(okIssues.filter(i => i.severity !== 'notice')).toEqual([]);
    const issues = checkLineProfileWithNeeds(profile([]), context(), result.unmet);
    const unmet = issues.filter(i => i.code === 'unmet-need');
    expect(unmet).toHaveLength(result.unmet.length);
    expect(unmet.every(i => i.severity === 'error')).toBe(true);
    expect(unmet.map(i => i.message).join('\n')).toMatch(/不在動作目錄.*節點 「不明」|節點 「不明」.*不在動作目錄/);
    expect(issues.some(i => i.code === 'gap')).toBe(true);
  });
});
