import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readdir } from 'node:fs/promises';
import { DELIVERED_DIR, DELIVERED_LINKS_FILE, deliveredForms, deliveredLinks } from './delivered-forms.mjs';

/** code -> name of the forms the selected Kits ship with, as the assembled system carries them (D209 app/form_definitions). */
async function kitForms(dir) {
  const folder = path.join(dir, 'backend/app/form_definitions');
  // No such folder: the selected Kits ship no forms. Anything else (a file in its place, no permission) is not "none":
  // the overlap check could not be made, so the merge stops and says where and why.
  const names = await readdir(folder).catch(error => {
    if (error?.code === 'ENOENT') return [];
    throw new Error(`無法讀取所選功能內附的表單定義（${folder}）：${error?.code ?? ''} ${error?.message ?? error}`);
  });
  const found = new Map();
  for (const name of names.filter(n => n.endsWith('.json')).sort()) {
    const form = JSON.parse((await readFile(path.join(folder, name), 'utf8')).replace(/^﻿/, ''));
    found.set(form.code, form.name);
  }
  return found;
}

/** Whether the assembled system can keep links between forms: the model of station-data-link-kit is among its files
 * (read from the assembled directory, as the Kits' forms are). Only "no such file" means no; anything else that keeps
 * the file from being looked at stops the merge. @param {string} dir */
async function keepsFormLinks(dir) {
  const model = path.join(dir, 'backend/app/models/form_link.py');
  return stat(model).then(found => found.isFile(), error => {
    if (error?.code === 'ENOENT') return false;
    throw new Error(`無法確認系統是否含站點資料串聯功能（${model}）：${error?.code ?? ''} ${error?.message ?? error}`);
  });
}
/** Why the relations of a flow document stay out of a system assembled without station-data-link-kit (D256). */
const NO_LINK_KIT = '系統沒有選用「站點資料串聯」功能（station-data-link-kit），沒有存放表單關聯的地方';

/** @param {Buffer | string} data */
const sha256 = data => createHash('sha256').update(data).digest('hex');
/** @param {string} a @param {string} b */
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

/** Where each GUI delivery artifact lands in the system package. `null` means "must already be identical there". */
const PLACEMENT = /** @type {Record<string, {to: string | null, role: string}>} */ ({
  'README.md': { to: 'docs/delivery-README.md', role: 'delivery-readme' },
  'config/system.recipe.json': { to: null, role: 'recipe' },
  'aov/workflow.aov.json': { to: 'aov/workflow.aov.json', role: 'delivery-workflow' },
  'aov/kit-workflows.json': { to: 'aov/kit-workflows.json', role: 'delivery-workflow' },
  'aov/kit-workflows.md': { to: 'aov/kit-workflows.md', role: 'delivery-workflow' },
  'validation/report.json': { to: 'validation/delivery-report.json', role: 'delivery-validation-report' },
  'config/site/site.profile.json': { to: 'config/site/site.profile.json', role: 'site-profile' },
});

/** Fold the Composer configuration delivery package (an unzipped directory) into an assembled system directory,
 * so the client receives one signed archive. Nothing is overwritten; a different recipe is an error.
 * @param {string} dir assembled (and bundled) system directory
 * @param {string} delivery unzipped configuration delivery package */
export async function mergeDelivery(dir, delivery) {
  const manifestFile = path.join(dir, 'system-manifest.json');
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  if (manifest.format !== 'composer-system-assembly') throw new Error('不是系統組裝目錄');
  if (manifest.delivery) throw new Error('已併入設定交付包；不覆寫，請用新的組裝目錄');
  const source = JSON.parse(await readFile(path.join(delivery, 'package-manifest.json'), 'utf8'));
  if (source.format !== 'composer-delivery-package') throw new Error('不是設定交付包');
  if (source.clientName === undefined || !Array.isArray(source.artifacts)) throw new Error('設定交付包的 manifest 不完整');
  if (source.recipe?.name !== manifest.systemId) throw new Error(`設定交付包的系統名稱（${source.recipe?.name}）與系統包（${manifest.systemId}）不同`);

  /** @type {Map<string, Buffer>} */
  const incoming = new Map();
  /** @type {{path: string, sha256: string, bytes: number, role: string}[]} */
  const added = [];
  const existing = new Set(manifest.files.map(/** @param {{path: string}} f */ f => f.path));
  /** @type {ReturnType<typeof deliveredForms> | undefined} */
  let delivered;
  /** @type {ReturnType<typeof deliveredLinks> | undefined} */
  let links;
  /** @type {{count: number, reason: string} | undefined} */
  let linksNotCarried;
  for (const artifact of source.artifacts) {
    const data = await readFile(path.join(delivery, artifact.path));
    if (sha256(data) !== artifact.sha256 || data.length !== artifact.bytes) throw new Error(`設定交付包檔案與 manifest 不符：${artifact.path}`);
    if (artifact.path === 'config/system.recipe.json') {
      const mine = JSON.parse(await readFile(path.join(dir, 'config/system.recipe.json'), 'utf8'));
      if (!isDeepStrictEqual(JSON.parse(data.toString('utf8')), mine)) throw new Error('設定交付包的 Recipe 與系統包的 Recipe 不同');
      continue;
    }
    const placement = artifact.role === 'manual' && /^docs\/manual-[a-z]+\.md$/.test(artifact.path)
      ? { to: artifact.path, role: 'manual' } : PLACEMENT[artifact.path];
    if (!placement?.to) throw new Error(`設定交付包含未知檔案：${artifact.path}`);
    if (existing.has(placement.to) || incoming.has(placement.to)) throw new Error(`系統包已有同名檔案：${placement.to}`);
    incoming.set(placement.to, data);
    added.push({ path: placement.to, sha256: artifact.sha256, bytes: artifact.bytes, role: placement.role });
    if (artifact.path === 'aov/workflow.aov.json') {
      // The forms of the flow document become forms of the installed system (D229): one definition each, published at
      // installation. Checked in full here, before anything is written, so a package never carries a form the
      // installation would refuse.
      delivered = deliveredForms(data, await kitForms(dir));
      const root = path.resolve(dir, DELIVERED_DIR);
      // Compared as the file system will see them: normalized, and without case (Windows and macOS ignore it).
      const taken = new Set([...existing, ...incoming.keys()].map(name => path.posix.normalize(name).toLowerCase()));
      for (const [name, bytes] of delivered.entries) {
        // The codes were checked to be plain file names; this stays a check of where the file lands, whatever passes them.
        const target = path.resolve(dir, name);
        if (path.dirname(target) !== root) throw new Error(`表單定義檔的位置不在 ${DELIVERED_DIR} 內：${name}`);
        const key = path.posix.normalize(name).toLowerCase();
        if (taken.has(key)) throw new Error(`系統包已有同名檔案：${name}`);
        taken.add(key);
        incoming.set(name, bytes);
        added.push({ path: name, sha256: sha256(bytes), bytes: bytes.length, role: 'delivered-form' });
      }
      // The confirmed relations of the flow document become links between those forms (D256), checked as a whole set
      // before anything is written. The file is written even when the flow document has no relation, with an empty
      // list: the installation removes the links of an earlier delivery only when a delivery says so, never because a
      // package carries no file (one no delivery was merged into). A system without station-data-link-kit has
      // nowhere to keep them: the package is still built, and the manifest says how many stayed behind and why, so no
      // one takes them to be installed.
      if (await keepsFormLinks(dir)) {
        links = deliveredLinks(data);
        const key = path.posix.normalize(DELIVERED_LINKS_FILE).toLowerCase();
        if (taken.has(key)) throw new Error(`系統包已有同名檔案：${DELIVERED_LINKS_FILE}`);
        incoming.set(DELIVERED_LINKS_FILE, links.bytes);
        added.push({ path: DELIVERED_LINKS_FILE, sha256: links.sha256, bytes: links.bytes.length, role: 'delivered-form-link' });
      } else {
        const relations = JSON.parse(data.toString('utf8').replace(/^\uFEFF/, ''))?.relations;
        if (Array.isArray(relations) && relations.length) linksNotCarried = { count: relations.length, reason: NO_LINK_KIT };
      }
    }
  }
  for (const [name, data] of incoming) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), data);
  }
  const updated = { ...manifest,
    delivery: { source: 'composer-delivery-package', manifestSha256: sha256(await readFile(path.join(delivery, 'package-manifest.json'))), clientName: source.clientName,
      // Only when the flow document has forms, so a package without any is the same as before D229.
      ...(delivered?.forms.length ? { forms: delivered.forms } : {}),
      ...(delivered?.notCarried.length ? { notCarried: delivered.notCarried } : {}),
      // Whenever the links file is written: a count of 0 says the delivery has no relation (see above).
      ...(links ? { formLinks: { count: links.count, sha256: links.sha256 } } : {}),
      ...(linksNotCarried ? { formLinksNotCarried: linksNotCarried } : {}) },
    files: [...manifest.files, ...added].sort((a, b) => compare(a.path, b.path)) };
  await writeFile(manifestFile, Buffer.from(JSON.stringify(updated, null, 2) + '\n'));
  return updated;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 5 || process.argv[3] !== '--delivery') throw new Error('用法：node services/package/merge-delivery.mjs <組裝目錄> --delivery <解壓後的設定交付包目錄>');
    await mergeDelivery(path.resolve(process.argv[2]), path.resolve(process.argv[4]));
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
