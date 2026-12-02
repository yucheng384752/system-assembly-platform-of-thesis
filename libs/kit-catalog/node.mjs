// Node 端工具（預覽組裝、系統包組裝、kit-check）使用共用載入器的入口：合併規則加上讀兩份來源檔。
// 只用 Node 內建模組：預覽的映像沒有 node_modules（services/preview/Dockerfile），這個資料夾會整個複製進去。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export { catalogKits, effectiveDependencies, isReplaced, packagedKitVersion, requiredKitIds } from './catalog.mjs';

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** @param {string} file */
const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

/** 目錄的兩份來源檔：基線清單在 Kit 資料夾，覆寫固定在本專案的 config/kits/overlay.json。
 * @param {string} [kitsDir] Kit 資料夾，預設是本專案的 kits/
 * @returns {{suite: import('./catalog.mjs').CatalogSuite<any> & Record<string, any>, overlay: import('./catalog.mjs').CatalogOverlay<any> & Record<string, any>}} */
export function readCatalogSources(kitsDir = path.join(repository, 'kits')) {
  return { suite: readJson(path.join(kitsDir, 'form-analysis.kit-manifest.json')), overlay: readJson(path.join(repository, 'config/kits/overlay.json')) };
}
