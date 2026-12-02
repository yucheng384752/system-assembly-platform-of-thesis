// PoC-2 (D245): the assembly variant whose backend loads Kit modules at start. It runs the formal assembler unchanged and
// then adds the module loader to the result, so the formal path (services/package/assemble-system.mjs) and every system
// package it builds stay exactly as they were. Not for delivery: no license, installer or self-check change goes with it.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleSystem } from '../../package/assemble-system.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
/** @param {Buffer | string} data */
const sha256 = data => createHash('sha256').update(data).digest('hex');

/** The anchor in the assembled main.py: modules are added after the base routers and inside both gates. */
export const ANCHOR = '# Inside the license gate: nothing is served while the on-site self-check fails';
export const LOADER_CALL = [
  '# PoC-2 (D245): Kit modules from the signed module list (/system/modules), after the base routers, inside the gates.',
  'from app import module_loader',
  'MODULES = module_loader.load_from_environment(app, [Depends(get_current_tenant)])',
  '',
].join('\n');

/** @param {string} main the assembled backend/app/main.py */
export function withLoader(main) {
  if (main.split(ANCHOR).length !== 2) throw new Error('組裝後的 main.py 找不到唯一的插入點，停止（樣板已變更？）');
  return main.replace(ANCHOR, `${LOADER_CALL}${ANCHOR}`);
}

/**
 * Assembles a base system with the formal assembler, then adds app/module_loader.py and the call in main.py, and records
 * both in system-manifest.json so the on-site package check still holds for the base files.
 * @param {string} output a new directory @param {{recipe: string}} options
 */
export async function assembleModular(output, { recipe }) {
  const manifest = await assembleSystem(output, { recipe });
  const mainPath = path.join(output, 'backend/app/main.py');
  const main = Buffer.from(withLoader(await readFile(mainPath, 'utf8')));
  const loader = await readFile(path.join(here, 'module_loader.py'));
  await writeFile(mainPath, main);
  await writeFile(path.join(output, 'backend/app/module_loader.py'), loader);
  const changed = new Map([['backend/app/main.py', main], ['backend/app/module_loader.py', loader]]);
  const files = manifest.files.filter(file => !changed.has(file.path));
  for (const [name, data] of changed) files.push({ path: name, sha256: sha256(data), bytes: data.length, role: 'backend-entry' });
  manifest.files = files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  manifest.notProvided = [...manifest.notProvided, 'PoC-2 (D245) modular backend: not a deliverable system package'];
  await writeFile(path.join(output, 'system-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , output, flag, recipe, ...extra] = process.argv;
    if (!output || flag !== '--recipe' || !recipe || extra.length) throw new Error('用法：node services/dll-poc/module/assemble-modular.mjs <新目錄> --recipe <檔案>');
    await assembleModular(path.resolve(output), { recipe });
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
