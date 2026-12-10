// The generator's own reading of the Kit catalog: the baseline list with the overlay applied. Written apart from
// libs/kit-catalog on purpose, so that a defect in the shared merge rule cannot also be a defect in the expectation.
// Rules (config/kits/overlay.json): a replaced Kit leaves the catalog and anything that depended on it depends on its
// replacement; extraDependencies add dependencies; overlay.add Kits join the catalog. Duplicates are dropped.

/** @param {any} suite the baseline list (kits/form-analysis.kit-manifest.json) @param {any} overlay
 * @returns {Map<string, {required: boolean, dependencies: string[]}>} */
export function mergeCatalog(suite, overlay) {
  const replaced = overlay.replacements ?? {};
  const extra = overlay.extraDependencies ?? {};
  /** @type {Map<string, {required: boolean, dependencies: string[]}>} */
  const catalog = new Map();
  for (const kit of [...suite.kits.filter(/** @param {any} entry */ entry => !(entry.id in replaced)), ...(overlay.add ?? [])]) {
    const dependencies = [...(kit.dependencies ?? []).map(/** @param {string} id */ id => replaced[id] ?? id), ...(extra[kit.id] ?? [])];
    catalog.set(kit.id, { required: kit.required === true, dependencies: [...new Set(dependencies)] });
  }
  return catalog;
}

/** The Kits a selection needs: the seeds, every catalog Kit marked required, and the dependencies of all of them.
 * @param {Map<string, {required: boolean, dependencies: string[]}>} catalog @param {Map<string, string>} seeds Kit to the reason it is needed
 * @returns {Map<string, string>} Kit to reason, the seeds first */
export function closure(catalog, seeds) {
  const needed = new Map(seeds);
  for (const [id, entry] of catalog) if (entry.required && !needed.has(id)) needed.set(id, 'catalog marks it required');
  for (const [id] of needed) {
    for (const dependency of catalog.get(id)?.dependencies ?? []) if (!needed.has(dependency)) needed.set(dependency, `dependency of ${id}`);
  }
  return needed;
}

/** The assembler takes the selected Kits in the order of their folder names, whatever order the Recipe lists them in.
 * @param {string[]} kits */
export const assemblyOrder = kits => [...kits].sort((a, b) => (a < b ? -1 : 1));

/** Tab order: the pages the Recipe's frontendNavigation names come first in its order; the others follow in default order,
 * which is the Kits by folder name and, inside a Kit, the order of config/kits/pages.json.
 * @param {Record<string, {id: string}[]>} pages @param {string[]} selected @param {string[]} navigation tab ids @returns {string[]} */
export function pageOrder(pages, selected, navigation) {
  const normal = assemblyOrder(selected).flatMap(kit => (pages[kit] ?? []).map(page => page.id));
  return [...navigation, ...normal.filter(id => !navigation.includes(id))];
}
