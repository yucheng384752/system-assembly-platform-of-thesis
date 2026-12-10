// Static executor: runs the plan's static cases against an assembled system tree (assembleSystem output). No Docker.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

/** @param {string} root @param {string} name @returns {any} the parsed file, or null when it cannot be read */
function readJson(root, name) {
  try { return JSON.parse(readFileSync(path.join(root, name), 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

/** The tab ids in the order App.tsx lists them. @param {string} root @returns {string[] | null} */
function tabsOf(root) {
  let source;
  try { source = readFileSync(path.join(root, 'frontend/src/App.tsx'), 'utf8'); } catch { return null; }
  return [...source.matchAll(/^\s*\{ id: "([^"]+)", label: /gm)].map(match => match[1]);
}

/** @param {unknown[]} a @param {unknown[]} b */
const same = (a, b) => a.length === b.length && a.every((value, index) => JSON.stringify(value) === JSON.stringify(b[index]));
/** @param {{method: string, path: string}[]} routes */
const routeKeys = routes => routes.map(route => `${route.method} ${route.path}`).sort();

/** @param {any} expect @param {{kits: string[] | null, tabs: string[] | null, entries: any[] | null, publicPaths: string[] | null, contracts: Record<string, any>, root: string}} system @returns {string | null} null when it holds, else why not */
function check(expect, system) {
  const { kits, tabs, entries, publicPaths, contracts, root } = system;
  switch (expect.kind) {
    case 'kit-present':
      if (!kits) return 'system-manifest.json 讀不到';
      return kits.includes(expect.kit) ? null : `系統沒有 Kit ${expect.kit}`;
    case 'kit-set-exact': {
      if (!kits) return 'system-manifest.json 讀不到';
      const actual = [...kits].sort();
      return same(actual, expect.kits) ? null : `Kit 集合不同：預期 ${expect.kits.join(',')}，實際 ${actual.join(',')}`;
    }
    case 'page-present':
      if (!tabs) return 'frontend/src/App.tsx 讀不到';
      return tabs.includes(expect.id) ? null : `系統沒有分頁 ${expect.id}`;
    case 'page-set': {
      if (!tabs) return 'frontend/src/App.tsx 讀不到';
      const actual = [...tabs].sort();
      return same(actual, expect.ids) ? null : `分頁集合不同：預期 ${expect.ids.join(',')}，實際 ${actual.join(',')}`;
    }
    case 'page-order':
      if (!tabs) return 'frontend/src/App.tsx 讀不到';
      return same(tabs, expect.ids) ? null : `分頁順序不同：預期 ${expect.ids.join(',')}，實際 ${tabs.join(',')}`;
    case 'entry-directory': {
      if (!entries) return 'permissions/entry_points.json 讀不到';
      const entry = entries.find(candidate => candidate.key === expect.key);
      if (!entry) return `入口目錄沒有 ${expect.key}`;
      if (entry.kitId !== expect.kitId || entry.access !== expect.access) return `入口 ${expect.key} 的 Kit 或讀寫不同`;
      if (!same([...entry.defaultRoles].sort(), expect.defaultRoles)) return `入口 ${expect.key} 的預設角色不同`;
      return same(routeKeys(entry.routes), routeKeys(expect.routes)) ? null : `入口 ${expect.key} 的路由不同`;
    }
    case 'action-chain': {
      if (!kits) return 'system-manifest.json 讀不到';
      if (!kits.includes(expect.kit)) return `動作鏈的 Kit ${expect.kit} 不在系統`;
      if (!entries) return 'permissions/entry_points.json 讀不到';
      const entry = entries.find(candidate => candidate.key === expect.entryKey && candidate.kitId === expect.kit);
      const found = entry?.routes.some(/** @param {any} route */ route => route.capability === expect.capability && route.method === expect.method && route.path === expect.path);
      return found ? null : `入口目錄沒有 ${expect.entryKey} 的 ${expect.capability} 路由`;
    }
    case 'public-path':
      if (!publicPaths) return 'permissions/entry_points.json 的 publicPaths 讀不到';
      return publicPaths.includes(expect.path) ? null : `入口目錄的公開路徑沒有 ${expect.path}（${expect.kit} 宣告的 ${expect.capability}）`;
    case 'capability-provided': {
      if (!kits) return 'system-manifest.json 讀不到';
      if (!kits.includes(expect.kit)) return `Kit ${expect.kit} 不在系統`;
      const contract = contracts[expect.kit];
      if (!contract) return `kits/${expect.kit}/kit.contract.json 讀不到`;
      const found = (contract.provides?.api ?? []).some(/** @param {any} entry */ entry => entry.capability === expect.capability && entry.method === expect.method && entry.path === expect.path);
      return found ? null : `契約沒有提供 ${expect.capability}`;
    }
    case 'form-definition': {
      const actual = readJson(root, `backend/app/form_definitions_delivered/${expect.code}.json`);
      if (!actual) return `系統沒有表單定義檔 ${expect.code}`;
      return isDeepStrictEqual(actual, expect.definition) ? null : `表單 ${expect.code} 的定義與流程文件不同`;
    }
    case 'relation-absent': {
      const links = readJson(root, 'backend/app/form_links_delivered/form-links.json');
      return !links || !(links.links ?? []).some(/** @param {{relationId: string}} link */ link => link.relationId === expect.relationId) ? null : `系統沒有站點資料串聯功能，關聯 ${expect.relationId} 不應出現在關聯檔`;
    }
    case 'relation-link': {
      const links = readJson(root, 'backend/app/form_links_delivered/form-links.json');
      if (!links) return '表單關聯檔 form-links.json 讀不到';
      const link = (links.links ?? []).find(/** @param {any} candidate */ candidate => candidate.relationId === expect.relationId);
      if (!link) return `關聯檔沒有關聯 ${expect.relationId}`;
      const { relationId, fromCode, toCode, rules, sortOrder } = expect;
      return isDeepStrictEqual(link, { relationId, fromCode, toCode, rules, sortOrder }) ? null : `關聯 ${expect.relationId} 的內容與流程文件不同`;
    }
    case 'form-set': {
      let names = [];
      try { names = readdirSync(path.join(root, 'backend/app/form_definitions_delivered')); } catch { /* no delivered forms: an empty set */ }
      const actual = names.filter(name => name.endsWith('.json')).map(name => name.slice(0, -'.json'.length)).sort();
      return same(actual, expect.codes) ? null : `表單定義檔的集合不同：預期 ${expect.codes.join(',')}，實際 ${actual.join(',')}`;
    }
    case 'relation-set': {
      const links = readJson(root, 'backend/app/form_links_delivered/form-links.json');
      if (expect.absent) return links ? '系統沒有站點資料串聯功能，不應有關聯檔 form-links.json' : null;
      if (!links) return '表單關聯檔 form-links.json 讀不到';
      const actual = (links.links ?? []).map(/** @param {{relationId: string}} link */ link => link.relationId).sort();
      return same(actual, expect.ids) ? null : `關聯的集合不同：預期 ${expect.ids.join(',')}，實際 ${actual.join(',')}`;
    }
    default:
      return `不認得的預期種類：${String(expect.kind)}`;
  }
}

/** Cases whose evidence is a copy of a declaration in the system tree, not behaviour: a contract copy proves nothing about the backend route. */
export const DECLARATION_LEVEL = new Set(['capability-provided']);

/** @param {any} plan @param {string} systemDir
 * @returns {{id: string, item: string, level: 'declaration' | 'system', status: 'pass' | 'fail', message: string}[]} one result per static case, in plan order */
export function runStatic(plan, systemDir) {
  const manifest = readJson(systemDir, 'system-manifest.json');
  const directory = readJson(systemDir, 'permissions/entry_points.json');
  const kits = manifest ? manifest.kits.map(/** @param {{kit: string}} entry */ entry => entry.kit) : null;
  /** @type {Record<string, any>} */
  const contracts = {};
  for (const kit of kits ?? []) contracts[kit] = readJson(systemDir, `kits/${kit}/kit.contract.json`);
  const system = { kits, tabs: tabsOf(systemDir), entries: directory ? directory.entryPoints : null, publicPaths: Array.isArray(directory?.publicPaths) ? directory.publicPaths : null, contracts, root: systemDir };
  return plan.cases.filter(/** @param {{layer: string}} testCase */ testCase => testCase.layer === 'static').map(/** @param {{id: string, item: string, expect: any}} testCase */ testCase => {
    const problem = check(testCase.expect, system);
    return { id: testCase.id, item: testCase.item, level: DECLARATION_LEVEL.has(testCase.expect.kind) ? 'declaration' : 'system', status: problem ? 'fail' : 'pass', message: problem ?? '' };
  });
}
