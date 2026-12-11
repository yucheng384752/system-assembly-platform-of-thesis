// Loads the declared data the generator reads: flow document, Recipe, Kit contracts, registry, action catalog and page list.
// Only reading (the two catalog source files through libs/kit-catalog/node.mjs, and the schemas) is shared with the assembler.
// Nothing is derived here, and the catalog merge rule is written again in kits.mjs.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { readCatalogSources, repository } from '../../../libs/kit-catalog/node.mjs';

/** @param {string} file */
export const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
/** @param {string | Uint8Array} data */
export const sha256 = data => createHash('sha256').update(data).digest('hex');

/** The contract bytes are hashed as read, so a change of one byte shows in the plan.
 * @param {string} kitsDir @param {string} kit */
function readContract(kitsDir, kit) {
  const bytes = readFileSync(path.join(kitsDir, kit, 'kit.contract.json'));
  return { kit, sha256: sha256(bytes), contract: JSON.parse(bytes.toString('utf8').replace(/^﻿/, '')) };
}

/**
 * @param {{flowFile: string, recipeFile: string, root?: string, kitsDir?: string}} options
 * @returns {{flowDoc: any, flowSha256: string, recipe: any, recipeSha256: string, actions: any[], registry: any[], pages: Record<string, any[]>,
 *   contracts: Map<string, {kit: string, sha256: string, contract: any}>, kitForms: Map<string, Map<string, string>>, suite: any, overlay: any}} */
export function loadInputs({ flowFile, recipeFile, root = repository, kitsDir = path.join(root, 'kits') }) {
  const flowBytes = readFileSync(flowFile);
  const recipeBytes = readFileSync(recipeFile);
  const registryDir = path.join(root, 'config/registry');
  const registry = readdirSync(registryDir).filter(name => name.endsWith('.json')).sort().map(name => readJson(path.join(registryDir, name)));
  const { suite, overlay } = readCatalogSources(kitsDir);
  /** @type {Map<string, {kit: string, sha256: string, contract: any}>} */
  const contracts = new Map();
  for (const entry of registry) {
    if (!contracts.has(entry.kitId)) contracts.set(entry.kitId, readContract(kitsDir, entry.kitId));
  }
  // The forms each Kit ships with (source tree of the Kit): a delivered form may not share a code with one of them.
  /** @type {Map<string, Map<string, string>>} */
  const kitForms = new Map();
  for (const kit of contracts.keys()) {
    const folder = path.join(kitsDir, kit, 'src/backend/app/form_definitions');
    if (!existsSync(folder)) continue;
    const shipped = new Map();
    for (const name of readdirSync(folder).filter(file => file.endsWith('.json')).sort()) {
      const form = readJson(path.join(folder, name));
      shipped.set(form.code, form.name);
    }
    kitForms.set(kit, shipped);
  }
  return {
    flowDoc: JSON.parse(flowBytes.toString('utf8').replace(/^﻿/, '')), flowSha256: sha256(flowBytes),
    recipe: JSON.parse(recipeBytes.toString('utf8').replace(/^﻿/, '')), recipeSha256: sha256(recipeBytes),
    actions: readJson(path.join(root, 'config/actions.json')).actions,
    registry, pages: readJson(path.join(root, 'config/kits/pages.json')).pages,
    contracts, kitForms, suite, overlay,
  };
}
