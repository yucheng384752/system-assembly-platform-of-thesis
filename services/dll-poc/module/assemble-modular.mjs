// PoC-2 (D245): the assembly variant whose backend loads Kit modules at start. It runs the formal assembler unchanged and
// then adds the module loader to the result, so the formal path (services/package/assemble-system.mjs) and every system
// package it builds stay exactly as they were. Not for delivery: no license, installer or self-check change goes with it.
// --measure-selfcheck adds the measurement-only self-check stand-in (selfcheck_modules.py); see that file. D182 is unchanged.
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

/** Measurement only: the three places of main.py the self-check stand-in changes. Each must be found exactly once. */
export const MEASURE = [
  ['    configure_entry_permission(app, directory_path=PERMISSIONS / "entry_points.json",',
    '    # MEASUREMENT ONLY (D245): the shipped directory plus the loaded modules\' entry points (selfcheck_modules.py).\n' +
    '    configure_entry_permission(app, directory_path=selfcheck_modules.directory_file(PERMISSIONS / "entry_points.json", MODULES),'],
  ['    findings = selfcheck.static_findings(manifest, app, app.state.ep_directory)',
    '    # MEASUREMENT ONLY (D245): base and module contracts together, plus the modules\' own findings (selfcheck_modules.py).\n' +
    '    manifest, kits_root = selfcheck_modules.with_modules(manifest, MODULES)\n' +
    '    findings = selfcheck.static_findings(manifest, app, app.state.ep_directory, kits_root=kits_root) + selfcheck_modules.findings(MODULES)'],
  [LOADER_CALL, `${LOADER_CALL}from app import selfcheck_modules  # MEASUREMENT ONLY (D245)\n`],
];

/** @param {string} text @param {string} anchor @param {string} replacement */
function once(text, anchor, replacement) {
  if (text.split(anchor).length !== 2) throw new Error(`組裝後的 main.py 找不到唯一的插入點，停止（樣板已變更？）：${anchor.split('\n')[0]}`);
  return text.replace(anchor, () => replacement);
}

/** @param {string} main the assembled backend/app/main.py @param {{measure?: boolean}} [options] */
export function withLoader(main, { measure = false } = {}) {
  let text = once(main, ANCHOR, `${LOADER_CALL}${ANCHOR}`);
  if (measure) for (const [anchor, replacement] of MEASURE) text = once(text, anchor, replacement);
  return text;
}

/**
 * Assembles a base system with the formal assembler, then adds app/module_loader.py and the call in main.py (and, for the
 * measurement, app/selfcheck_modules.py), and records them in system-manifest.json so the on-site package check still holds.
 * @param {string} output a new directory @param {{recipe: string, measure?: boolean}} options
 */
export async function assembleModular(output, { recipe, measure = false }) {
  const manifest = await assembleSystem(output, { recipe });
  const mainPath = path.join(output, 'backend/app/main.py');
  const changed = new Map([
    ['backend/app/main.py', Buffer.from(withLoader(await readFile(mainPath, 'utf8'), { measure }))],
    ['backend/app/module_loader.py', await readFile(path.join(here, 'module_loader.py'))],
    ...(measure ? [['backend/app/selfcheck_modules.py', await readFile(path.join(here, 'selfcheck_modules.py'))]] : []),
  ]);
  for (const [name, data] of changed) await writeFile(path.join(output, name), data);
  const files = manifest.files.filter(file => !changed.has(file.path));
  for (const [name, data] of changed) files.push({ path: name, sha256: sha256(data), bytes: data.length, role: 'backend-entry' });
  manifest.files = files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  manifest.notProvided = [...manifest.notProvided, 'PoC-2 (D245) modular backend: not a deliverable system package',
    ...(measure ? ['MEASUREMENT ONLY (D245): self-check stand-in for modules (selfcheck_modules.py); D182 unchanged'] : [])];
  await writeFile(path.join(output, 'system-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , output, flag, recipe, ...extra] = process.argv;
    const measure = extra.length === 1 && extra[0] === '--measure-selfcheck';
    if (!output || flag !== '--recipe' || !recipe || (extra.length && !measure)) {
      throw new Error('用法：node services/dll-poc/module/assemble-modular.mjs <新目錄> --recipe <檔案> [--measure-selfcheck]');
    }
    await assembleModular(path.resolve(output), { recipe, measure });
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
