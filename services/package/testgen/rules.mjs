// Step two of the generator: produce test cases for the items that items.mjs listed. Nothing here calls the assembler: the
// expectations are computed from the flow document, the Recipe, the Kit contracts, the registry and the page list, so a defect
// in the assembler cannot also be a defect in its own expectation. An item this file cannot make a case for gets none; it stays
// in the item list and the report shows it as an item without a case. `uncovered` holds only declarations that are not items.
import { implementers, listItems } from './items.mjs';
import { csvCases, expectedDefinition, expectedLink, uploadOutcomes } from './forms.mjs';
import { assemblyOrder } from './kits.mjs';
import { settingDeclarations } from './settings.mjs';

export const UNCOVERED_REASONS = /** @type {const} */ ({
  'action-params': '動作參數與子功能選項：組裝程式不讀，系統沒有對應行為，測不到',
  'ui-or-auth-effect': '畫面操作與授權效果：Composer 沒有身分機制，畫面操作由 Playwright 套件另測',
  'flow-v9-pending': '流程文件第 9 版起的產線、各產線子流程、通過條件與第 10 版的特採放行開關：等 D259 其餘段落實作後再決定要不要推導',
  'source-only-feature': '來源系統有、Kit 沒有的功能：流程上沒有節點，推導不出測試',
  'release-pipeline': '前端打包、映像、安裝與升級屬發行流程，不在整合測試產生器範圍',
  'setting-not-carried': '組裝程式與交付器不讀這項設定，系統沒有對應行為，只列出不產生案例',
  'refused-at-delivery': '交付器遇到這條宣告就拒絕產生交付包（D229），這份流程做不出交付包，沒有系統行為可測',
});

/** The request of the no-token cases (D261): nothing but the method and the path. */
const BARE_REQUEST = Object.freeze({ body: 'none', credentials: 'none' });
/** The status a bare request to a public route answers, by method. @type {Record<string, number>} */
const BARE_STATUS = { GET: 200, POST: 422 };

/** @typedef {import('./items.mjs').Item} Item */
/** @typedef {{id: string, item: string, origin: string, layer: 'static' | 'http', category: string, expect: Record<string, unknown>}} PlanCase */
/** @typedef {{declaration: string, reasonCode: keyof typeof UNCOVERED_REASONS, uncoveredReason: string}} Uncovered */

/** @param {string} code @param {string} declaration @returns {Uncovered} */
export const uncovered = (code, declaration) => ({ declaration, reasonCode: /** @type {any} */ (code), uncoveredReason: /** @type {Record<string, string>} */ (UNCOVERED_REASONS)[code] });

/** @param {any} inputs @param {import('./flow.mjs').Flow} flow
 * @returns {{items: Item[], cases: PlanCase[], uncovered: Uncovered[], roles: string[], contractKits: string[], deliverable: boolean}} */
export function derive(inputs, flow) {
  const { items, refused, linkKit, enabled, kitIds, expectedOrder, entries, chains, publics } = listItems(inputs, flow);
  const { contracts, registry } = inputs;
  const itemById = new Map(items.map(item => [item.id, item]));
  /** @type {PlanCase[]} */
  const cases = [];
  /** @param {string} itemId @param {string} id @param {Record<string, unknown>} expect */
  const add = (itemId, id, expect) => {
    const item = /** @type {Item} */ (itemById.get(itemId));
    cases.push({ id, item: itemId, origin: item.declaration, layer: 'static', category: item.category, expect });
  };

  for (const kit of kitIds) add(`kit:${kit}`, `kit-set:present:${kit}`, { kind: 'kit-present', kit });
  add('kit-set:exact', 'kit-set:exact', { kind: 'kit-set-exact', kits: [...enabled].sort() });
  for (const id of expectedOrder) add(`page:${id}`, `pages:present:${id}`, { kind: 'page-present', id });
  add('pages:set', 'pages:set', { kind: 'page-set', ids: [...expectedOrder].sort() });
  add('pages:order', 'pages:order', { kind: 'page-order', ids: expectedOrder });

  const roles = new Set();
  for (const { kit, entry } of entries) {
    for (const role of entry.defaultRoles) roles.add(role);
    const routes = entry.routes.map(/** @param {any} route */ route => ({ capability: route.capability, method: route.method, path: route.path }))
      .sort((a, b) => `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`));
    add(`entry:${entry.key}`, `entry-auth:directory:${entry.key}`,
      { kind: 'entry-directory', key: entry.key, kitId: kit, access: entry.access, defaultRoles: [...entry.defaultRoles].sort(), routes });
  }

  // D261: a declared public route is listed as public in the entry directory (static) and answers a bare request (HTTP): no body and
  // no credential at all (no token, no X-Mod-Webhook-Secret). The status follows the method, never the path: a GET answers 200; a POST
  // answers 422, because the body it requires is missing and that check runs before the handler, which is where a refusal for a
  // missing secret would come from; 422 rather than 401 or 403 shows that the token check let the request through. A public route
  // of another method gets no case and its item stays without one. For the contrast, one route of the same Kit's entry points that is not public must answer 401 without a
  // token: a GET first (no write happens if the check is missing), then one without path parameters, then by method and path.
  // A path parameter stays a pattern; the HTTP executor fills it in. A Kit with no such route gets no contrast case.
  /** @param {{method: string, path: string}} route */
  const rank = route => `${route.method === 'GET' ? 0 : 1}${route.path.includes('{') ? 1 : 0} ${route.method} ${route.path}`;
  const contrasted = new Set();
  for (const { kit, route } of publics) {
    const { capability, method, path } = route;
    add(`public:${capability}`, `entry-auth:public:${capability}`, { kind: 'public-path', kit, capability, method, path });
    const status = BARE_STATUS[method];
    if (status) {
      cases.push({ id: `entry-auth:public-no-token:${capability}`, item: `public:${capability}:no-token`, origin: /** @type {Item} */ (itemById.get(`public:${capability}:no-token`)).declaration,
        layer: 'http', category: 'entry-auth', expect: { kind: 'no-token', kit, method, path, request: BARE_REQUEST, status } });
    }
    if (contrasted.has(kit)) continue;
    contrasted.add(kit);
    const own = entries.filter(found => found.kit === kit).flatMap(found => found.entry.routes)
      .filter(/** @param {any} candidate */ candidate => !publics.some(other => other.route.method === candidate.method && other.route.path === candidate.path))
      .sort(/** @param {any} a @param {any} b */ (a, b) => (rank(a) < rank(b) ? -1 : 1));
    if (!own.length) continue;
    cases.push({ id: `entry-auth:token-required:${kit}`, item: `token-required:${kit}`, origin: /** @type {Item} */ (itemById.get(`token-required:${kit}`)).declaration,
      layer: 'http', category: 'entry-auth', expect: { kind: 'no-token', kit, method: own[0].method, path: own[0].path, request: BARE_REQUEST, status: 401 } });
  }

  // Action chain: action -> capability -> the one Kit that implements it -> a route of that Kit. Where the Kit exposes the route as
  // an entry point the case checks the entry directory; where the contract only provides it (public or login paths) the case checks
  // that the Kit is present and provides it. No unique implementer or no route at all: no case, the item stays without one.
  for (const { action, capability } of chains) {
    const found = implementers(registry, capability);
    const kit = found.length === 1 ? found[0] : null;
    if (!kit) continue;
    const contract = contracts.get(kit)?.contract ?? {};
    const entry = (contract.entryPoints ?? []).find(/** @param {any} candidate */ candidate => candidate.routes.some(/** @param {any} route */ route => route.capability === capability));
    const itemId = `chain:${action}:${capability}`;
    if (entry) {
      const route = entry.routes.find(/** @param {any} candidate */ candidate => candidate.capability === capability);
      add(itemId, `action-chain:${action}:${capability}`, { kind: 'action-chain', kit, entryKey: entry.key, capability, method: route.method, path: route.path });
      continue;
    }
    const provided = (contract.provides?.api ?? []).find(/** @param {any} candidate */ candidate => candidate.capability === capability);
    if (provided) add(itemId, `action-chain:${action}:${capability}`, { kind: 'capability-provided', kit, capability, method: provided.method, path: provided.path });
  }

  // Forms: the definition the system should carry (static), then the synthetic CSV files for the HTTP executor. Relations: the link.
  const notCovered = flow.unsupported.map(entry => uncovered(entry.reasonCode, entry.declaration));
  // The delivery builds a package for the whole flow document or not at all (D229): one refused declaration means no system,
  // so no form or relation case is made, whatever the other forms say.
  for (const { declaration, message } of refused) notCovered.push({ ...uncovered('refused-at-delivery', declaration), uncoveredReason: `${message}（D229：交付器拒絕產生交付包，整份流程做不出交付包）` });
  if (!refused.length) {
    // The failures of the upload route come from the registry's declaration (D262); a flow with no form needs none.
    const outcomes = flow.forms.length ? uploadOutcomes(registry) : null;
    for (const form of flow.forms) {
      add(`form:${form.id}`, `form:definition:${form.id}`, { kind: 'form-definition', code: form.id, definition: expectedDefinition(form) });
      for (const csv of csvCases(form, /** @type {NonNullable<typeof outcomes>} */ (outcomes))) {
        const item = /** @type {Item} */ (itemById.get(csv.item));
        cases.push({ id: csv.id, item: csv.item, origin: item.declaration, layer: 'http', category: 'form', expect: csv.expect });
      }
    }
    add('forms:set', 'forms:set', { kind: 'form-set', codes: flow.forms.map(form => form.id).sort() });
    // D256: without station-data-link-kit the system has nowhere to keep the relations; the package is still built and the link file is not there.
    for (const relation of flow.relations) {
      const link = /** @type {NonNullable<ReturnType<typeof expectedLink>>} */ (expectedLink(flow, relation));
      if (linkKit) add(`relation:${relation.id}`, `relation:link:${relation.id}`, { kind: 'relation-link', ...link });
      else add(`relation:${relation.id}`, `relation:absent:${relation.id}`, { kind: 'relation-absent', relationId: relation.id });
    }
    add('relations:set', 'relations:set', linkKit ? { kind: 'relation-set', ids: flow.relations.map(relation => relation.id).sort() } : { kind: 'relation-set', absent: true });
  }
  for (const declaration of settingDeclarations(inputs.recipe)) notCovered.push(uncovered('setting-not-carried', declaration));
  notCovered.push(uncovered('ui-or-auth-effect', 'boundary: Composer roles and screen operation'),
    uncovered('release-pipeline', 'boundary: frontend bundle, images, installation and upgrade'),
    uncovered('source-only-feature', 'boundary: functions of the source system with no flow node'));
  return { items, cases, uncovered: notCovered, roles: [...roles].sort(), contractKits: assemblyOrder(enabled), deliverable: !refused.length };
}
