// Node 端工具（預覽組裝、系統包組裝、kit-check）使用共用載入器的入口。
// 合併規則是 Composer 自己的 TypeScript（catalog.ts）；在這裡只編譯那一個檔案，維持單一實作（比照 D225 的 frontend.mjs）。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repository = path.resolve(here, '../..');

const compiled = /** @type {typeof import('./catalog.ts')} */ (
  await import(`data:text/javascript;base64,${Buffer.from(transformSync(readFileSync(path.join(here, 'catalog.ts'), 'utf8'), { loader: 'ts', format: 'esm' }).code).toString('base64')}`));
export const { catalogKits, effectiveDependencies, isReplaced, packagedKitVersion, requiredKitIds } = compiled;

/** @param {string} file */
const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

/** 目錄的兩份來源檔：基線清單在 Kit 資料夾，覆寫固定在本專案的 config/kits/overlay.json。
 * @param {string} [kitsDir] Kit 資料夾，預設是本專案的 kits/
 * @returns {{suite: import('./catalog.ts').CatalogSuite<any> & Record<string, any>, overlay: import('./catalog.ts').CatalogOverlay<any> & Record<string, any>}} */
export function readCatalogSources(kitsDir = path.join(repository, 'kits')) {
  return { suite: readJson(path.join(kitsDir, 'form-analysis.kit-manifest.json')), overlay: readJson(path.join(repository, 'config/kits/overlay.json')) };
}
