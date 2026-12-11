// The settings of the Recipe that the assembler and the delivery do not read: the subfeatures a Kit was selected with, the
// options of a subfeature, the version metadata of the options, and the production settings. Whatever the Recipe declares of them
// is listed (reasonCode setting-not-carried) and no case is made: the system has no behaviour that follows them, and saying
// nothing would hide that a declared setting has no effect on the system (D260).

/** @param {unknown} value @returns {value is Record<string, any>} */
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

/** One declaration per declared entry, named by where it stands in the Recipe.
 * @param {any} recipe @returns {string[]} unique, in the order of the Recipe */
export function settingDeclarations(recipe) {
  /** @type {string[]} */
  const found = [];
  if (isObject(recipe?.selectedSubfeatures)) {
    for (const [kit, ids] of Object.entries(recipe.selectedSubfeatures)) {
      for (const id of Array.isArray(ids) ? ids : []) found.push(`recipe.selectedSubfeatures[${kit}::${String(id)}]`);
    }
  }
  if (isObject(recipe?.selectedSubfeatureOptions)) for (const key of Object.keys(recipe.selectedSubfeatureOptions)) found.push(`recipe.selectedSubfeatureOptions[${key}]`);
  if (isObject(recipe?.uiOverrides)) for (const key of Object.keys(recipe.uiOverrides)) found.push(`recipe.uiOverrides[${key}]`);
  const production = recipe?.productionSettings;
  if (isObject(production)) {
    for (const format of Array.isArray(production.formats) ? production.formats : []) found.push(`recipe.productionSettings.formats[${String(format?.id)}]`);
    for (const product of Array.isArray(production.products) ? production.products : []) found.push(`recipe.productionSettings.products[${String(product?.id)}]`);
    if (typeof production.defaultFormatId === 'string') found.push('recipe.productionSettings.defaultFormatId');
  }
  return [...new Set(found)];
}
