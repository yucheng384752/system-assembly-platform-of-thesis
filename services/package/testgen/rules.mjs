// Derives the spec items and the test cases from declared data. Nothing here calls the assembler: the expectations are
// computed from the flow document, the Recipe, the Kit contracts, the registry and the page list, so a defect in the
// assembler cannot also be a defect in its own expectation.
import { catalogKits, effectiveDependencies, requiredKitIds } from '../../../libs/kit-catalog/node.mjs';

export const UNCOVERED_REASONS = /** @type {const} */ ({
  'action-params': '動作參數與子功能選項：組裝程式不讀，系統沒有對應行為，測不到',
  'ui-or-auth-effect': '畫面操作與授權效果：Composer 沒有身分機制，畫面操作由 Playwright 套件另測',
  'flow-v9-pending': '流程文件第 9 版的產線、各產線子流程與通過條件：等 D259 其餘段落實作後再決定要不要推導',
  'source-only-feature': '來源系統有、Kit 沒有或宣告不全的功能：流程上沒有節點，推導不出測試',
  'release-pipeline': '前端打包、映像、安裝與升級屬發行流程，不在整合測試產生器範圍',
});

/** @typedef {{id: string, category: string, declaration: string}} Item */
/** @typedef {{id: string, item: string, origin: string, layer: 'static' | 'http', category: string, expect: Record<string, unknown>}} PlanCase */
/** @typedef {{declaration: string, reasonCode: keyof typeof UNCOVERED_REASONS, uncoveredReason: string}} Uncovered */

/** The Kits that implement a capability, counting only verified implementations (a declaration alone proves nothing).
 * @param {any[]} registry @param {string} capability */
function implementers(registry, capability) {
  const found = new Set();
  for (const entry of registry) {
    for (const cap of entry.capabilities ?? []) {
      if (cap.id === capability && cap.verified && cap.implementedBy) found.add(cap.implementedBy.kitId);
    }
  }
  return [...found].sort();
}

/** @param {string} code @param {string} declaration @returns {Uncovered} */
export const uncovered = (code, declaration) => ({ declaration, reasonCode: /** @type {any} */ (code), uncoveredReason: /** @type {Record<string, string>} */ (UNCOVERED_REASONS)[code] });

/** @param {any} inputs @param {import('./flow.mjs').Flow} flow
 * @returns {{items: Item[], cases: PlanCase[], uncovered: Uncovered[], roles: string[], contractKits: string[]}} */
export function derive(inputs, flow) {
  const { recipe, registry, pages, contracts, suite, overlay } = inputs;
  const enabled = recipe.enabledKits;
  if (!Array.isArray(enabled) || !enabled.length || enabled.some(/** @param {unknown} kit */ kit => typeof kit !== 'string')) {
    throw new Error('Recipe 的 enabledKits 必須是非空的字串陣列');
  }
  /** @type {Item[]} */
  const items = [];
  /** @type {PlanCase[]} */
  const cases = [];
  /** @type {Uncovered[]} */
  const notCovered = [];
  /** @param {Item} item @param {Omit<PlanCase, 'item' | 'category'>} testCase */
  const add = (item, testCase) => { items.push(item); cases.push({ ...testCase, item: item.id, category: item.category }); };

  // Kit set. Derivation: action -> required capability -> verified implementer, plus the Kits an action names, plus dependencies.
  /** @type {Map<string, string>} */
  const derived = new Map();
  const actionById = new Map(inputs.actions.map(/** @param {any} action */ action => [action.id, action]));
  for (const id of flow.actionIds) {
    const action = actionById.get(id);
    if (!action) throw new Error(`流程文件用到動作目錄沒有的動作：${id}`);
    for (const capability of action.requires ?? []) {
      const found = implementers(registry, capability);
      if (found.length === 1 && !derived.has(found[0])) derived.set(found[0], `action ${id} needs ${capability}`);
    }
    for (const required of action.requiresKits ?? []) if (!derived.has(required.kitId)) derived.set(required.kitId, `action ${id} requires ${required.kitId}`);
  }
  const catalog = new Map(catalogKits(suite, overlay).map(/** @param {any} entry */ entry => [entry.id, entry]));
  for (const kit of requiredKitIds(suite, overlay)) if (!derived.has(kit)) derived.set(kit, 'catalog marks it required');
  for (const [kit] of derived) {
    const entry = catalog.get(kit);
    if (!entry) continue;
    for (const dependency of effectiveDependencies(entry, overlay)) if (!derived.has(dependency)) derived.set(dependency, `dependency of ${kit}`);
  }
  const kitIds = [...new Set([...enabled, ...derived.keys()])].sort();
  for (const kit of kitIds) {
    const origin = enabled.includes(kit) ? `recipe.enabledKits[${kit}]` : `${derived.get(kit)} (not in recipe.enabledKits)`;
    add({ id: `kit:${kit}`, category: 'kit-set', declaration: origin }, { id: `kit-set:present:${kit}`, origin, layer: 'static', expect: { kind: 'kit-present', kit } });
  }
  add({ id: 'kit-set:exact', category: 'kit-set', declaration: 'recipe.enabledKits' },
    { id: 'kit-set:exact', origin: 'recipe.enabledKits', layer: 'static', expect: { kind: 'kit-set-exact', kits: [...enabled].sort() } });

  // Pages: the pages of the enabled Kits. A set is checked always; an order only where the Recipe declares one (frontendNavigation).
  const expectedPages = enabled.flatMap(/** @param {string} kit */ kit => (pages[kit] ?? []).map(/** @param {any} page */ page => page.id));
  for (const id of expectedPages) {
    add({ id: `page:${id}`, category: 'pages', declaration: `pages.json[${id}]` }, { id: `pages:present:${id}`, origin: `pages.json[${id}]`, layer: 'static', expect: { kind: 'page-present', id } });
  }
  add({ id: 'pages:set', category: 'pages', declaration: 'pages.json for recipe.enabledKits' },
    { id: 'pages:set', origin: 'pages.json for recipe.enabledKits', layer: 'static', expect: { kind: 'page-set', ids: [...expectedPages].sort() } });
  const navigation = Array.isArray(recipe.frontendNavigation) ? recipe.frontendNavigation.map(/** @param {any} entry */ entry => entry.tab) : [];
  if (navigation.length) {
    add({ id: 'pages:order', category: 'pages', declaration: 'recipe.frontendNavigation' },
      { id: 'pages:order', origin: 'recipe.frontendNavigation', layer: 'static', expect: { kind: 'page-order-prefix', ids: navigation } });
  }

  // Entry points and their default roles, per enabled Kit's contract. A Kit with no entry point contributes none.
  const roles = new Set();
  const contractKits = [];
  for (const kit of [...enabled].sort()) {
    const contract = contracts.get(kit);
    if (!contract) throw new Error(`沒有這個 Kit 的契約：${kit}`);
    contractKits.push(kit);
    for (const entry of contract.contract.entryPoints ?? []) {
      for (const role of entry.defaultRoles) roles.add(role);
      const routes = entry.routes.map(/** @param {any} route */ route => ({ capability: route.capability, method: route.method, path: route.path }))
        .sort((a, b) => `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`));
      const origin = `${kit}.entryPoints[${entry.key}]`;
      add({ id: `entry:${entry.key}`, category: 'entry-auth', declaration: origin },
        { id: `entry-auth:directory:${entry.key}`, origin, layer: 'static',
          expect: { kind: 'entry-directory', key: entry.key, kitId: kit, access: entry.access, defaultRoles: [...entry.defaultRoles].sort(), routes } });
    }
  }

  // Action chain: action -> capability -> implementing Kit -> an entry point route of that Kit.
  for (const id of flow.actionIds) {
    for (const capability of actionById.get(id).requires ?? []) {
      const declaration = `action ${id} requires ${capability}`;
      const found = implementers(registry, capability);
      const kit = found.length === 1 ? found[0] : null;
      const entry = kit ? (contracts.get(kit)?.contract.entryPoints ?? []).find(/** @param {any} candidate */ candidate => candidate.routes.some(/** @param {any} route */ route => route.capability === capability)) : null;
      if (!kit || !entry) {
        notCovered.push(uncovered('source-only-feature', `${declaration}: ${kit ? `${kit} 的入口沒有 ${capability} 這條路由` : found.length ? '登錄資料有多個實作者' : '登錄資料沒有已證實的實作者'}`));
        continue;
      }
      const route = entry.routes.find(/** @param {any} candidate */ candidate => candidate.capability === capability);
      add({ id: `chain:${id}:${capability}`, category: 'action-chain', declaration },
        { id: `action-chain:${id}:${capability}`, origin: declaration, layer: 'static',
          expect: { kind: 'action-chain', kit, entryKey: entry.key, capability, method: route.method, path: route.path } });
    }
  }

  for (const entry of flow.unsupported) notCovered.push(uncovered(entry.reasonCode, entry.declaration));
  notCovered.push(uncovered('ui-or-auth-effect', 'boundary: Composer roles and screen operation'),
    uncovered('release-pipeline', 'boundary: frontend bundle, images, installation and upgrade'),
    uncovered('source-only-feature', 'boundary: functions of the source system with no flow node'));
  return { items, cases, uncovered: notCovered, roles: [...roles].sort(), contractKits };
}
