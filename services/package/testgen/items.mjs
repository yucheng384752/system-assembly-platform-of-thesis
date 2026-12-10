// Step one of the generator: list the spec items from the declared data, one by one, without asking whether an item can be
// tested. Whatever this lists is the denominator of the coverage gate; rules.mjs then produces cases, and an item it
// cannot produce a case for stays in the list as an item without a case. That keeps the gate from being circular.
import { behaviorsOf } from './forms.mjs';
import { flowRefusals } from './refusals.mjs';
import { assemblyOrder, closure, mergeCatalog, pageOrder } from './kits.mjs';

/** @typedef {{id: string, category: string, declaration: string, layer: 'static' | 'http'}} Item */

/** The Kits whose verified implementation of a capability is registered.
 * @param {any[]} registry @param {string} capability @returns {string[]} sorted, unique */
export function implementers(registry, capability) {
  const found = new Set();
  for (const entry of registry) {
    for (const cap of entry.capabilities ?? []) {
      if (cap.id === capability && cap.verified && cap.implementedBy) found.add(cap.implementedBy.kitId);
    }
  }
  return [...found].sort();
}

/** @param {any} inputs the result of loadInputs @param {import('./flow.mjs').Flow} flow */
export function listItems(inputs, flow) {
  const { recipe, registry, pages, contracts, suite, overlay } = inputs;
  const enabled = recipe.enabledKits;
  if (!Array.isArray(enabled) || !enabled.length || enabled.some(/** @param {unknown} kit */ kit => typeof kit !== 'string')) {
    throw new Error('Recipe 的 enabledKits 必須是非空的字串陣列');
  }
  /** @type {Item[]} */
  const items = [];
  const actionById = new Map(inputs.actions.map(/** @param {any} action */ action => [action.id, action]));

  // Kit set: what the Recipe selects, plus what the flow's actions need (action -> verified implementer, Kits the action names,
  // catalog-required Kits and dependencies). A needed Kit that the Recipe lacks is still an item.
  /** @type {Map<string, string>} */
  const seeds = new Map();
  for (const id of flow.actionIds) {
    const action = actionById.get(id);
    if (!action) throw new Error(`流程文件用到動作目錄沒有的動作：${id}`);
    for (const capability of action.requires ?? []) {
      const found = implementers(registry, capability);
      if (found.length === 1 && !seeds.has(found[0])) seeds.set(found[0], `action ${id} needs ${capability}`);
    }
    for (const required of action.requiresKits ?? []) if (!seeds.has(required.kitId)) seeds.set(required.kitId, `action ${id} requires ${required.kitId}`);
  }
  const needed = closure(mergeCatalog(suite, overlay), seeds);
  const kitIds = [...new Set([...enabled, ...needed.keys()])].sort();
  for (const kit of kitIds) {
    items.push({ id: `kit:${kit}`, category: 'kit-set', declaration: enabled.includes(kit) ? `recipe.enabledKits[${kit}]` : `${needed.get(kit)} (not in recipe.enabledKits)` });
  }
  items.push({ id: 'kit-set:exact', category: 'kit-set', declaration: 'recipe.enabledKits' });
  // What the delivery refuses: then there is no system, so there are no form or relation items to list.
  // Basis, stated because it differs from the delivery: whether the system keeps links between forms, and which forms the selected
  // Kits ship with, are read here from the Kit closure (the Recipe's Kits plus what the flow needs) and from the Kit source trees.
  // The delivery looks at the files of the assembled system instead (merge-delivery.mjs: form_link.py, app/form_definitions).
  // The two agree as long as the assembler copies a selected Kit's files whole; a system assembled otherwise would not be judged alike.
  /** @type {Map<string, string>} */
  const kitForms = new Map();
  for (const kit of kitIds) for (const [code, name] of inputs.kitForms?.get(kit) ?? []) kitForms.set(code, name);
  const linkKit = kitIds.includes('station-data-link-kit');
  const refused = flowRefusals(inputs.flowDoc, { kitForms, linkKit });

  // Pages: every page of the selected Kits, the set, and the order (always: the default order is a rule, not an accident).
  const navigation = Array.isArray(recipe.frontendNavigation) ? recipe.frontendNavigation.map(/** @param {any} entry */ entry => entry.tab) : [];
  const expectedOrder = pageOrder(pages, enabled, navigation);
  for (const id of expectedOrder) items.push({ id: `page:${id}`, category: 'pages', declaration: `pages.json[${id}]` });
  items.push({ id: 'pages:set', category: 'pages', declaration: 'pages.json for recipe.enabledKits' });
  items.push({ id: 'pages:order', category: 'pages', declaration: navigation.length ? 'recipe.frontendNavigation and the default page order' : 'the default page order' });

  // Entry points of the selected Kits' contracts.
  const entries = [];
  for (const kit of assemblyOrder(enabled)) {
    const contract = contracts.get(kit);
    if (!contract) throw new Error(`沒有這個 Kit 的契約：${kit}`);
    for (const entry of contract.contract.entryPoints ?? []) {
      entries.push({ kit, entry });
      items.push({ id: `entry:${entry.key}`, category: 'entry-auth', declaration: `${kit}.entryPoints[${entry.key}]` });
    }
  }

  // D261: the public routes the selected Kits declare (contract publicRoutes). Each is a static item (the entry directory lists the
  // path as public) and an HTTP item (called without a token it is not refused). A Kit with a public route also gets one HTTP item
  // for a route of its own that needs a token, so a system that drops the token check everywhere cannot pass on the public items.
  /** @type {{kit: string, route: {capability: string, method: string, path: string}}[]} */
  const publics = [];
  for (const kit of assemblyOrder(enabled)) {
    const routes = contracts.get(kit).contract.publicRoutes ?? [];
    for (const route of routes) {
      // The item ids carry the capability: two Kits declaring the same one would give two items with one id, so it is refused here.
      const twin = publics.find(other => other.route.capability === route.capability);
      if (twin) throw new Error(`公開路由的 capability 重複：${route.capability}（${twin.kit} 與 ${kit} 都宣告）`);
      publics.push({ kit, route });
      items.push({ id: `public:${route.capability}`, category: 'entry-auth', declaration: `${kit}.publicRoutes[${route.capability}]` });
      items.push({ id: `public:${route.capability}:no-token`, category: 'entry-auth', declaration: `${kit}.publicRoutes[${route.capability}] called without a token`, layer: 'http' });
    }
    if (routes.length) items.push({ id: `token-required:${kit}`, category: 'entry-auth', declaration: `${kit}.entryPoints: a route outside ${kit}.publicRoutes called without a token`, layer: 'http' });
  }

  // Action chain: every pair of an action in the flow and a capability it requires, resolvable or not.
  const chains = [];
  for (const id of flow.actionIds) {
    for (const capability of actionById.get(id).requires ?? []) {
      chains.push({ action: id, capability });
      items.push({ id: `chain:${id}:${capability}`, category: 'action-chain', declaration: `action ${id} requires ${capability}` });
    }
  }

  for (const form of refused.length ? [] : flow.forms) {
    items.push({ id: `form:${form.id}`, category: 'form', declaration: `forms[${form.id}]` });
    // The behaviours of the form: only an HTTP case (a synthetic file imported on a deployed system) can cover them.
    for (const behavior of behaviorsOf(form)) items.push({ id: `form:${form.id}:${behavior.key}`, category: 'form', declaration: behavior.declaration, layer: 'http' });
  }
  if (!refused.length) items.push({ id: 'forms:set', category: 'form', declaration: 'the forms of the flow document' });
  for (const relation of refused.length ? [] : flow.relations) items.push({ id: `relation:${relation.id}`, category: 'relation', declaration: `relations[${relation.id}]` });
  if (!refused.length) items.push({ id: 'relations:set', category: 'relation', declaration: 'the relations of the flow document' });

  return { items: items.map(item => ({ layer: 'static', ...item })), refused, linkKit, enabled, kitIds, expectedOrder, entries, chains, publics };
}
