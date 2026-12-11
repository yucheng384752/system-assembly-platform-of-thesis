// 設定收斂 M2：Kit 設定的一致性檢查（C1 至 C7）。
// 同一件事（能力 id、版本、顯示名稱、必要 Kit、分頁名稱、識別字格式）目前分散在好幾份檔案，沒有程式保證它們相同；
// 不同時，各個讀取者各自相信自己那一份，問題要到組裝、安裝或現場才出現。這裡把「應該相同」寫成檢查。
//
// 現有資料已經有不一致（草案 A2）。本檔不修資料、也不放寬檢查，而是對照 configConsistency.known.ts 的已知不一致清單：
// 一、檢查找到的不一致不在清單內 → 失敗（新的不一致不能悄悄進來）。
// 二、清單裡的項目已經不再不一致，或現值變了 → 失敗（清單不能過期；修好資料的人要同時刪掉那一筆）。
// 每個檢查另有一個用假資料的測試，證明檢查本身抓得到問題。
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalogKits, packagedKitVersion, requiredKitIds, type CatalogOverlay, type CatalogSuite } from '../../../libs/kit-catalog/catalog.mjs';
import { kits as composerKits, selectKits } from './catalog';
import { KNOWN_INCONSISTENCIES, type CheckId } from './configConsistency.known';

const repository = path.resolve(__dirname, '../../..');
const kitsDir = path.join(repository, 'kits');
const at = (...parts: string[]) => path.join(repository, ...parts);
const readText = (file: string) => readFileSync(file, 'utf8').replace(/^﻿/, '');
const readJson = (file: string) => JSON.parse(readText(file));
const kitFolders = readdirSync(kitsDir).filter(name => statSync(path.join(kitsDir, name)).isDirectory()).sort();

/** 一筆不一致。key 是穩定的識別字，用來對照已知清單；current 是現在的值。 */
interface Finding { key: string; current: string; detail: string }

/** 找到的不一致必須剛好等於已知清單中這一項檢查的項目，現值也要相同。 */
function expectOnlyKnown(check: CheckId, findings: Finding[]) {
  const known = KNOWN_INCONSISTENCIES.filter(item => item.check === check);
  expect(new Set(known.map(item => item.key)).size, '已知清單的 key 不可重複').toBe(known.length);
  const unexpected = findings.filter(f => !known.some(item => item.key === f.key)).map(f => `${f.key}：${f.detail}`);
  expect(unexpected, '出現已知清單以外的不一致。請修正資料；若確定暫時無法修，才加入 configConsistency.known.ts 並說明').toEqual([]);
  const stale = known.filter(item => !findings.some(f => f.key === item.key)).map(item => item.key);
  expect(stale, '已知清單中的項目已經一致，請從 configConsistency.known.ts 刪除').toEqual([]);
  const changed = known.flatMap(item => {
    const found = findings.find(f => f.key === item.key);
    return found && found.current !== item.current ? [`${item.key}：清單記的現值是「${item.current}」，實際是「${found.current}」`] : [];
  });
  expect(changed, '已知清單記的現值與實際不同，請更新清單').toEqual([]);
}

// 真實資料 ---------------------------------------------------------------------------------------------------------
const suite: CatalogSuite<{ id: string; displayName: string; dependencies: string[]; required?: boolean; version?: string }> = readJson(at('kits/form-analysis.kit-manifest.json'));
const overlay: CatalogOverlay<{ id: string; displayName: string; dependencies: string[]; required?: boolean; version?: string }> = readJson(at('config/kits/overlay.json'));
const catalog = catalogKits(suite, overlay);

// C1 ---------------------------------------------------------------------------------------------------------------
interface Route { capability: string; method: string; path: string }
interface Contract { kit: string; provides: { api: Route[]; db?: (string | { capability: string })[] }; entryPoints?: { routes: Route[] }[] }
interface Registry { kitId: string; capabilities: { id: string; method?: string; path?: string }[] }

/** 契約（provides.api 與 entryPoints.routes）與能力登錄對同一條路由、同一個能力 id 的說法必須相同。 */
function checkCapabilityIds(contracts: Contract[], registries: Registry[]): Finding[] {
  const idsOfRoute = new Map<string, Set<string>>(), routesOfId = new Map<string, Set<string>>();
  for (const contract of contracts) {
    for (const route of [...contract.provides.api, ...(contract.entryPoints ?? []).flatMap(entry => entry.routes)]) {
      const key = `${route.method} ${route.path}`;
      idsOfRoute.set(key, (idsOfRoute.get(key) ?? new Set()).add(route.capability));
      routesOfId.set(route.capability, (routesOfId.get(route.capability) ?? new Set()).add(key));
    }
  }
  const findings: Finding[] = [];
  for (const registry of registries) for (const capability of registry.capabilities) {
    if (!capability.method || !capability.path) continue;
    const route = `${capability.method} ${capability.path}`;
    const contractIds = idsOfRoute.get(route), contractRoutes = routesOfId.get(capability.id);
    if (contractIds && !contractIds.has(capability.id)) {
      findings.push({ key: `C1:route:${registry.kitId}:${route}`, current: capability.id,
        detail: `路由 ${route} 在 config/registry/${registry.kitId}.json 叫 ${capability.id}，在契約叫 ${[...contractIds].join('、')}` });
    } else if (contractRoutes && !contractRoutes.has(route)) {
      findings.push({ key: `C1:id:${registry.kitId}:${capability.id}`, current: route,
        detail: `能力 ${capability.id} 在 config/registry/${registry.kitId}.json 是 ${route}，在契約是 ${[...contractRoutes].join('、')}` });
    }
  }
  return findings;
}

describe('C1 契約與能力登錄的能力 id 一致', () => {
  // 為什麼重要：動作目錄與流程節點用登錄的 id 找能力，入口權限與現場自檢用契約的 id 管同一條路由。
  // 兩邊名稱不同時，從「動作」推不到「受哪個入口保護的路由」，預覽閘門與正式系統也會對同一條路由給出不同答案。
  it('同一條路由只有一個能力 id，同一個 id 只指一條路由（清單外的不一致會失敗）', () => {
    const contracts: Contract[] = kitFolders.filter(kit => existsSync(path.join(kitsDir, kit, 'kit.contract.json'))).map(kit => readJson(path.join(kitsDir, kit, 'kit.contract.json')));
    const registries: Registry[] = readdirSync(at('config/registry')).filter(name => name.endsWith('.json')).sort().map(name => readJson(at('config/registry', name)));
    expect(contracts.length).toBeGreaterThan(0);
    expect(registries.length).toBeGreaterThan(0);
    expectOnlyKnown('C1', checkCapabilityIds(contracts, registries));
  });

  it('檢查抓得到：登錄把契約的路由改了名字，或把契約的 id 指到別條路由', () => {
    const contract: Contract = { kit: 'demo-kit', provides: { api: [{ capability: 'links.create', method: 'POST', path: '/api/links' }] },
      entryPoints: [{ routes: [{ capability: 'links.list', method: 'GET', path: '/api/links' }] }] };
    const same = { kitId: 'demo-kit', capabilities: [{ id: 'links.create', method: 'POST', path: '/api/links' }, { id: 'links.list', method: 'GET', path: '/api/links' }, { id: 'links.extra', method: 'GET', path: '/api/extra' }] };
    expect(checkCapabilityIds([contract], [same])).toEqual([]);
    expect(checkCapabilityIds([contract], [{ kitId: 'demo-kit', capabilities: [{ id: 'links.upsert', method: 'POST', path: '/api/links' }] }]).map(f => f.key)).toEqual(['C1:route:demo-kit:POST /api/links']);
    expect(checkCapabilityIds([contract], [{ kitId: 'demo-kit', capabilities: [{ id: 'links.list', method: 'GET', path: '/api/links/all' }] }]).map(f => f.key)).toEqual(['C1:id:demo-kit:links.list']);
  });
});

// C2 ---------------------------------------------------------------------------------------------------------------
interface VersionClaim { kit: string; source: string; versions: string[] }

/** 每個提到 Kit 版本的地方，都要包含目錄的版本。 */
function checkVersions(catalogVersions: Map<string, string | undefined>, claims: VersionClaim[]): Finding[] {
  return claims.filter(claim => catalogVersions.has(claim.kit) && !claim.versions.includes(catalogVersions.get(claim.kit) ?? ''))
    .map(claim => ({ key: `C2:${claim.source}:${claim.kit}`, current: claim.versions.join('、'),
      detail: `${claim.kit} 在目錄的版本是 ${catalogVersions.get(claim.kit)}，${claim.source} 是 ${claim.versions.join('、') || '（沒有）'}` }));
}

describe('C2 Kit 版本一致', () => {
  // 為什麼重要：Composer 用目錄版本去找流程描述與手冊片段（版本不符就拒用），系統包的 system-manifest 則記錄交付了哪一版。
  // 同一個 Kit 在這幾處版本不同時，畫面說的版本、手冊寫的版本與實際交付紀錄對不起來，升級與追溯無從判斷。
  it('流程描述、手冊資料夾、系統包記錄的版本都等於目錄版本（清單外的不一致會失敗）', () => {
    const claims: VersionClaim[] = [];
    for (const kit of catalog) {
      const workflow = path.join(kitsDir, kit.id, 'workflow.aov.json');
      if (existsSync(workflow)) claims.push({ kit: kit.id, source: 'workflow.kitVersion', versions: [readJson(workflow).kitVersion] });
      const manuals = at('manuals/kits', kit.id);
      if (existsSync(manuals)) claims.push({ kit: kit.id, source: 'manuals', versions: readdirSync(manuals).filter(name => statSync(path.join(manuals, name)).isDirectory()) });
      claims.push({ kit: kit.id, source: 'system-manifest', versions: [packagedKitVersion(suite, overlay, kit.id).version ?? ''] });
    }
    expect(claims.filter(c => c.source === 'workflow.kitVersion').length).toBeGreaterThan(0);
    expect(claims.filter(c => c.source === 'manuals').length).toBeGreaterThan(0);
    expectOnlyKnown('C2', checkVersions(new Map(catalog.map(k => [k.id, k.version])), claims));
  });

  it('檢查抓得到：某一處的版本與目錄不同', () => {
    const versions = new Map([['demo-kit', '1.2.0']]);
    expect(checkVersions(versions, [{ kit: 'demo-kit', source: 'manuals', versions: ['1.1.0', '1.2.0'] }])).toEqual([]);
    expect(checkVersions(versions, [{ kit: 'demo-kit', source: 'manuals', versions: ['1.1.0'] }, { kit: 'demo-kit', source: 'workflow.kitVersion', versions: ['1.2.0'] }]).map(f => f.key))
      .toEqual(['C2:manuals:demo-kit']);
  });
});

// C3 ---------------------------------------------------------------------------------------------------------------
interface NameSources { kit: string; source?: string; composer?: string; manifest?: string }

/** 規則一：安裝 manifest 的名稱等於目錄來源（基線清單或覆寫新增）的名稱。規則二：Composer 顯示的名稱等於安裝 manifest 的名稱。 */
function checkDisplayNames(names: NameSources[], presentationKeys: string[]): Finding[] {
  const findings: Finding[] = [];
  for (const item of names) {
    if (item.manifest === undefined) continue;
    if (item.source !== undefined && item.manifest !== item.source) {
      findings.push({ key: `C3:manifest:${item.kit}`, current: item.manifest, detail: `${item.kit} 的 manifest.json 叫「${item.manifest}」，目錄來源叫「${item.source}」` });
    }
    if (item.composer !== undefined && item.composer !== item.manifest) {
      findings.push({ key: `C3:composer:${item.kit}`, current: item.composer, detail: `${item.kit} 在 Composer 顯示「${item.composer}」，manifest.json 是「${item.manifest}」` });
    }
  }
  for (const key of presentationKeys.filter(key => !names.some(item => item.kit === key && item.composer !== undefined))) {
    findings.push({ key: `C3:orphan:${key}`, current: key, detail: `overlay.presentation 的 ${key} 不是目錄中的 Kit，這段文字不會被任何畫面使用` });
  }
  return findings;
}

describe('C3 顯示名稱規則', () => {
  // 為什麼重要：使用者在 Composer 看到的功能名稱、手冊與安裝包（manifest.json 隨系統包交付）裡的名稱若不同，
  // 現場人員拿著手冊找不到畫面上那個功能。刻意改成業務語言的名稱必須逐筆列在已知清單，不能無聲出現。
  it('Composer 顯示名稱、目錄來源名稱與安裝 manifest 名稱相同（清單外的不一致會失敗）', () => {
    const names: NameSources[] = kitFolders.map(kit => {
      const manifestFile = path.join(kitsDir, kit, 'manifest.json');
      return { kit, source: [...suite.kits, ...overlay.add].find(k => k.id === kit)?.displayName, composer: catalog.find(k => k.id === kit)?.displayName,
        manifest: existsSync(manifestFile) ? readJson(manifestFile).displayName : undefined };
    });
    expect(names.filter(item => item.manifest !== undefined && item.composer !== undefined).length).toBe(catalog.length);
    expectOnlyKnown('C3', checkDisplayNames(names, Object.keys(overlay.presentation ?? {})));
  });

  it('檢查抓得到：manifest 改名、Composer 另取名稱、覆寫文字指向不存在的 Kit', () => {
    expect(checkDisplayNames([{ kit: 'demo-kit', source: '檢驗', composer: '檢驗', manifest: '檢驗' }], ['demo-kit'])).toEqual([]);
    expect(checkDisplayNames([{ kit: 'demo-kit', source: '檢驗', composer: '品質檢驗', manifest: '檢驗紀錄' }], ['gone-kit']).map(f => f.key))
      .toEqual(['C3:manifest:demo-kit', 'C3:composer:demo-kit', 'C3:orphan:gone-kit']);
  });
});

// C4 ---------------------------------------------------------------------------------------------------------------
/** 一個 Python 檔可能讀取的環境變數名稱片段：全大寫的字串常值（例如 "VALID_MATERIALS_CSV"、"ENTRY_PERMISSION_"、
 * "_WINDOW_SECONDS"），以及 pydantic 設定類別的欄位（`secret_key: str` 讀的是 SECRET_KEY）。 */
function envNames(source: string): Set<string> {
  const names = new Set([...source.matchAll(/(["'])([A-Z0-9_]{3,})\1/g)].map(match => match[2]));
  if (source.includes('BaseSettings')) for (const match of source.matchAll(/^ {4}([a-z][a-z0-9_]*)\s*:/gm)) names.add(match[1].toUpperCase());
  return names;
}

/** 變數名稱是否能由同一個檔案裡最多三段字串常值接成（涵蓋「前綴 + 名稱 + 後綴」的寫法）。 */
function composable(name: string, literals: Set<string>, parts = 3): boolean {
  if (literals.has(name)) return true;
  if (parts <= 1) return false;
  return [...literals].some(piece => name.startsWith(piece) && composable(name.slice(piece.length), literals, parts - 1));
}

/** manifest.json 的 runtimeEnv 宣告的每個環境變數，都要由宣告它的 Kit 自己的後端程式讀取。sources：每個 Kit 的 Python 原始碼。 */
function checkRuntimeEnv(declared: Map<string, string[]>, sources: Map<string, string[]>): Finding[] {
  const readers = (name: string) => [...sources].filter(([, files]) => files.some(text => composable(name, envNames(text)))).map(([kit]) => kit).sort();
  const findings: Finding[] = [];
  for (const [kit, names] of declared) for (const name of names) {
    const readBy = readers(name);
    if (!readBy.includes(kit)) {
      findings.push({ key: `C4:${kit}:${name}`, current: readBy.length ? `由 ${readBy.join('、')} 讀取` : '沒有 Kit 讀取',
        detail: `${kit} 的 manifest.json 宣告 ${name}，但它自己的程式沒有讀；${readBy.length ? `實際讀取的是 ${readBy.join('、')}` : '沒有任何 Kit 讀取'}` });
    }
  }
  return findings;
}

function pythonSources(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__pycache__' || entry.name === 'node_modules' ? [] : pythonSources(full);
    return entry.name.endsWith('.py') ? [readText(full)] : [];
  });
}

describe('C4 runtimeEnv 宣告在實際讀取它的 Kit', () => {
  // 為什麼重要：runtimeEnv 是「選了這個 Kit，安裝時可以設定這些變數」的宣告。宣告在不讀它的 Kit，
  // 沒選那個 Kit 的系統就不知道有這個設定（實際讀取的 Kit 仍在）；宣告了卻沒有程式讀，安裝人員設了也沒有效果。
  // 範圍：只檢查「宣告了的要有人讀」。程式讀了卻沒宣告的變數（例如草案問題 25 的 PDF_WINDER_TABLE_CODES_CSV）不在這項檢查內。
  // 讀取以靜態方式判斷：Kit 的 src 底下的 Python 檔出現該名稱的字串常值、同一檔案內最多三段常值可接成該名稱，
  // 或 pydantic 設定類別有同名欄位。用其他方式讀取的變數會被判成沒有人讀，屆時要擴充這裡的判斷，不是加進已知清單。
  it('每個宣告的變數都由宣告它的 Kit 讀取（清單外的不一致會失敗）', () => {
    const declared = new Map<string, string[]>(), sources = new Map<string, string[]>();
    for (const kit of kitFolders) {
      const manifestFile = path.join(kitsDir, kit, 'manifest.json');
      if (existsSync(manifestFile)) declared.set(kit, readJson(manifestFile).runtimeEnv ?? []);
      sources.set(kit, pythonSources(path.join(kitsDir, kit, 'src')));
    }
    expect([...declared.values()].flat().length).toBeGreaterThan(0);
    expectOnlyKnown('C4', checkRuntimeEnv(declared, sources));
  });

  it('檢查抓得到：變數宣告在別的 Kit，或沒有任何程式讀；也認得前綴加名稱的讀法', () => {
    const sources = new Map([
      ['core-kit', ['items = os.environ.get("VALID_ITEMS_CSV", "")', 'class Settings(BaseSettings):\n    secret_key: str = Field(default="")\n']],
      ['login-kit', ['PREFIX = "LOGIN_"\nwindow = environ.get(PREFIX + name + "_WINDOW_SECONDS")\nthrottle("THROTTLE")']],
    ]);
    expect(checkRuntimeEnv(new Map([['core-kit', ['VALID_ITEMS_CSV', 'SECRET_KEY']], ['login-kit', ['LOGIN_THROTTLE', 'LOGIN_THROTTLE_WINDOW_SECONDS']]]), sources)).toEqual([]);
    expect(checkRuntimeEnv(new Map([['login-kit', ['VALID_ITEMS_CSV', 'LOGIN_LOCKOUT']]]), sources).map(f => [f.key, f.current]))
      .toEqual([['C4:login-kit:VALID_ITEMS_CSV', '由 core-kit 讀取'], ['C4:login-kit:LOGIN_LOCKOUT', '沒有 Kit 讀取']]);
  });
});

// C5 ---------------------------------------------------------------------------------------------------------------
/** 相依的遞移閉包。 */
function closure(dependencies: Map<string, string[]>, roots: string[]): string[] {
  const done = new Set<string>(), stack = [...roots];
  while (stack.length) {
    const id = stack.pop()!;
    if (done.has(id)) continue;
    done.add(id);
    stack.push(...(dependencies.get(id) ?? []));
  }
  return [...done].sort();
}

/** 組裝程式中無條件要求某個 Kit 的寫法：函式本體第一層（縮排兩格以內）的 if (!<清單>.includes('<kit>')) throw。
 * 包在其他條件裡的（縮排更深）是有條件的要求，不算。只認這一種寫法，是靜態掃描的限制。 */
const hardRequiredKits = (source: string) => [...source.matchAll(/^ {0,2}if \(!([A-Za-z_.]+)\.includes\('([a-z][a-z0-9-]*-kit)'\)\) throw/gm)].map(match => match[2]);

interface RequiredSources {
  /** 目錄標為必要的 Kit。 */ required: string[];
  /** 目錄的有效相依。 */ dependencies: Map<string, string[]>;
  /** Composer 在使用者什麼都沒選時帶入的 Kit（含必要流程）。 */ composerMinimum: string[];
  /** 程式裡無條件要求的 Kit：[檔案, Kit]。 */ hardRequired: [string, string][];
  /** 手寫的必帶清單：[來源, Kit 清單]。 */ handWritten: [string, string[]][];
  /** 手寫的組合，每個都必須包含必帶的 Kit：[來源, Kit 清單]。 */ combinations: [string, string[]][];
}

/** 「哪些 Kit 一定要有」只能由目錄的 required 與相依推導出來。 */
function checkRequiredKits(data: RequiredSources): Finding[] {
  const derived = closure(data.dependencies, data.required);
  const findings: Finding[] = [];
  for (const [file, kit] of data.hardRequired) if (!data.required.includes(kit)) {
    findings.push({ key: `C5:code:${file}:${kit}`, current: 'required: false', detail: `${file} 無條件要求 ${kit}，但目錄沒有把它標為必要` });
  }
  for (const kit of data.composerMinimum.filter(kit => !derived.includes(kit))) {
    findings.push({ key: `C5:flows:${kit}`, current: '只由 config/flows.json 的必要流程帶入', detail: `${kit} 一定會被 Composer 帶入，但目錄的 required 與相依推導不出它` });
  }
  for (const kit of derived.filter(kit => !data.composerMinimum.includes(kit))) {
    findings.push({ key: `C5:composer:${kit}`, current: 'Composer 沒有帶入', detail: `目錄推導出 ${kit} 是必帶的，Composer 的預設選取卻沒有它` });
  }
  const minimum = [...data.composerMinimum].sort();
  for (const [source, list] of data.handWritten) if (JSON.stringify([...list].sort()) !== JSON.stringify(minimum)) {
    findings.push({ key: `C5:list:${source}`, current: [...list].sort().join('、'), detail: `${source} 手寫的必帶清單與 Composer 實際必帶的（${minimum.join('、')}）不同` });
  }
  for (const [source, list] of data.combinations) {
    const missing = minimum.filter(kit => !list.includes(kit));
    if (missing.length) findings.push({ key: `C5:combination:${source}`, current: `缺少 ${missing.join('、')}`, detail: `${source} 的組合缺少必帶的 ${missing.join('、')}，Composer 產生不出這個組合` });
  }
  return findings;
}

describe('C5 必要 Kit 只由目錄推導', () => {
  // 為什麼重要：「一定要有的 Kit」若另外寫死在組裝程式、流程設定或測試組合裡，目錄說可以不選的 Kit 會在組裝時被拒絕，
  // 或測試部署的是 Composer 根本產生不出的組合，測試通過也不代表使用者做得出來。
  it('程式寫死的必要 Kit、必要流程帶入的 Kit、e2e 手寫清單都與目錄推導相同（清單外的不一致會失敗）', () => {
    const assemblers = ['services/package', 'services/preview'].flatMap(directory => readdirSync(at(directory)).filter(name => name.endsWith('.mjs')).map(name => `${directory}/${name}`));
    const hardRequired = assemblers.flatMap(file => hardRequiredKits(readText(at(file))).map((kit): [string, string] => [file, kit]));
    const matrix = /const required = (\[[^\]]*\]);/.exec(readText(at('services/package/e2e/kit-matrix/assemble-matrix.mjs')));
    expect(matrix, '讀不到 assemble-matrix.mjs 的 required 清單，檢查需要跟著改').not.toBeNull();
    const configs: Record<string, { enabledKits: string[] }> = readJson(at('services/package/e2e/pages/configs.json')).configs;
    expect(Object.keys(configs)).toContain('base');
    expectOnlyKnown('C5', checkRequiredKits({
      required: requiredKitIds(suite, overlay), dependencies: new Map(catalog.map(k => [k.id, k.dependencies])),
      composerMinimum: selectKits(composerKits, []).enabledKits, hardRequired,
      handWritten: [['services/package/e2e/kit-matrix/assemble-matrix.mjs', JSON.parse(matrix![1].replaceAll("'", '"'))], ['services/package/e2e/pages/configs.json#base', configs.base.enabledKits]],
      combinations: Object.entries(configs).map(([name, config]): [string, string[]] => [`services/package/e2e/pages/configs.json#${name}`, config.enabledKits]),
    }));
  });

  it('認得組裝程式裡寫死的必要 Kit，有條件的相依不算', () => {
    expect(hardRequiredKits("  if (!recipe.enabledKits.includes('login-kit')) throw new Error('x');")).toEqual(['login-kit']);
    expect(hardRequiredKits("  if (formsFile) {\n    if (!plan.included.includes('factory-kit')) throw new Error('x');\n  }")).toEqual([]);
    expect(hardRequiredKits("if (selected.includes('a-kit') && !selected.includes('b-kit')) { throw new Error('x'); }")).toEqual([]);
  });

  it('檢查抓得到：程式寫死、流程帶入、手寫清單不同、組合缺少必帶 Kit', () => {
    const base: RequiredSources = { required: ['core-kit'], dependencies: new Map([['core-kit', []], ['form-kit', ['core-kit']], ['import-kit', ['core-kit']]]),
      composerMinimum: ['core-kit'], hardRequired: [], handWritten: [['list', ['core-kit']]], combinations: [['combo', ['core-kit', 'form-kit']]] };
    expect(checkRequiredKits(base)).toEqual([]);
    expect(checkRequiredKits({ ...base, hardRequired: [['assemble.mjs', 'form-kit']] }).map(f => f.key)).toEqual(['C5:code:assemble.mjs:form-kit']);
    expect(checkRequiredKits({ ...base, composerMinimum: ['core-kit', 'import-kit'], handWritten: [], combinations: [] }).map(f => f.key)).toEqual(['C5:flows:import-kit']);
    expect(checkRequiredKits({ ...base, handWritten: [['list', ['core-kit', 'form-kit']]] }).map(f => f.key)).toEqual(['C5:list:list']);
    expect(checkRequiredKits({ ...base, combinations: [['combo', ['form-kit']]] }).map(f => f.key)).toEqual(['C5:combination:combo']);
  });
});

// C6 ---------------------------------------------------------------------------------------------------------------
/** 從 e2e 的 stack.mjs 原始碼取出 TAB_LABELS。不直接匯入：該模組需要 Playwright 與執行期環境變數。 */
function parseTabLabels(source: string): Record<string, string> {
  const block = /export const TAB_LABELS = \{([\s\S]*?)\};/.exec(source);
  if (!block) throw new Error('讀不到 TAB_LABELS，檢查需要跟著改');
  return Object.fromEntries([...block[1].matchAll(/([A-Za-z][A-Za-z0-9]*): '([^']*)'/g)].map(match => [match[1], match[2]]));
}

/** e2e 用來點分頁的文字，必須等於頁面清單的每一頁在語系檔的名稱；兩邊的頁面集合也要相同。 */
function checkTabLabels(tabLabels: Record<string, string>, pages: { id: string; label: string }[], localeTabs: Record<string, string>): Finding[] {
  const findings: Finding[] = [];
  for (const page of pages) {
    const shown = localeTabs[page.label];
    if (shown === undefined) findings.push({ key: `C6:locale:${page.id}`, current: '（沒有）', detail: `頁面 ${page.id} 的語系鍵 tabs.${page.label} 不在 zh-TW 語系檔` });
    else if (tabLabels[page.id] !== shown) findings.push({ key: `C6:label:${page.id}`, current: tabLabels[page.id] ?? '（沒有）', detail: `頁面 ${page.id} 在系統顯示「${shown}」，e2e 的 TAB_LABELS 是「${tabLabels[page.id] ?? '（沒有）'}」` });
  }
  for (const id of Object.keys(tabLabels).filter(id => !pages.some(page => page.id === id))) {
    findings.push({ key: `C6:extra:${id}`, current: tabLabels[id], detail: `TAB_LABELS 的 ${id} 不在頁面清單（config/kits/pages.json）` });
  }
  return findings;
}

describe('C6 e2e 的 TAB_LABELS 等於語系檔', () => {
  // 為什麼重要：頁面操作測試靠 TAB_LABELS 的文字點分頁。語系檔改了名稱而這裡沒跟著改，測試會在測試機部署完才失敗
  // （一輪約 3 到 16 分鐘）；新增的頁面沒進 TAB_LABELS 則是這一頁沒有任何頁面測試卻沒人發現。
  it('每個頁面的分頁文字與 zh-TW 語系檔相同，頁面集合也相同（清單外的不一致會失敗）', () => {
    const pages: Record<string, { id: string; label: string }[]> = readJson(at('config/kits/pages.json')).pages;
    const localeTabs: Record<string, string> = readJson(at('services/frontend/base/src/locales/zh-TW/common.json')).tabs;
    const tabLabels = parseTabLabels(readText(at('services/package/e2e/pages/lib/stack.mjs')));
    expect(Object.keys(tabLabels).length).toBeGreaterThan(0);
    expectOnlyKnown('C6', checkTabLabels(tabLabels, Object.values(pages).flat(), localeTabs));
  });

  it('檢查抓得到：文字不同、頁面沒有 e2e 文字、語系檔缺鍵、TAB_LABELS 多出不存在的頁面', () => {
    const pages = [{ id: 'forms', label: 'forms' }, { id: 'logs', label: 'logs' }];
    expect(checkTabLabels(parseTabLabels("export const TAB_LABELS = {\n  forms: '通用表格', logs: '日誌',\n};"), pages, { forms: '通用表格', logs: '日誌' })).toEqual([]);
    expect(checkTabLabels({ forms: '通用表單', old: '舊頁' }, [...pages, { id: 'query', label: 'query' }], { forms: '通用表格', logs: '日誌' }).map(f => f.key))
      .toEqual(['C6:label:forms', 'C6:label:logs', 'C6:locale:query', 'C6:extra:old']);
  });
});

// C7 ---------------------------------------------------------------------------------------------------------------
/** D217 定下的 Kit 識別字格式：小寫字母開頭、小寫英數與連字號、以 -kit 結尾。發布閘門（selftest.mjs）用的就是這一條。 */
const KIT_ID_PATTERN = '^[a-z][a-z0-9-]*-kit$';

/** schema 中放 Kit 識別字的位置（JSON Pointer）。新增放 Kit 識別字的欄位時要加在這裡。 */
const KIT_ID_SCHEMA_LOCATIONS: [string, string][] = [
  ['schemas/kit.schema.json', '/properties/kits/items/properties/id'],
  ['schemas/action-catalog.schema.json', '/properties/actions/items/properties/requiresTemplates/items/properties/kitId'],
  ['schemas/kit-contract.schema.json', '/properties/kit'],
  ['schemas/kit-install-manifest.schema.json', '/properties/kit'],
  ['schemas/kit-registry.schema.json', '/properties/kitId'],
  ['schemas/kit-registry.schema.json', '/$defs/capability/properties/implementedBy/oneOf/1/properties/kitId'],
  ['schemas/kit-workflow.schema.json', '/properties/kitId'],
  ['schemas/action-catalog.schema.json', '/properties/actions/items/properties/requiresKits/items/properties/kitId'],
  ['schemas/entry-points.schema.json', '/$defs/entryPoint/properties/kitId'],
  ['schemas/composer-test-plan.schema.json', '/properties/source/properties/contracts/items/properties/kit'],
  ['schemas/executable-plan.schema.json', '/$defs/node/properties/binding/properties/kitId'],
  ['schemas/line-profile.schema.json', '/properties/entries/items/properties/kit'],
  ['schemas/license.schema.json', '/$defs/licensePayload/properties/enabledKits'],
  ['schemas/license.schema.json', '/$defs/licensePayloadV3/properties/enabledKits'],
  ['schemas/manual.schema.json', '/properties/kitId'],
  ['schemas/package-manifest.schema.json', '/properties/kits/items/properties/id'],
  ['schemas/recipe.schema.json', '/properties/enabledKits'],
  ['schemas/recipe.schema.json', '/$defs/frontendNavigationItem/properties/kit'],
  ['schemas/ui-definition.schema.json', '/properties/kitId'],
];
/** 程式中檢查 Kit 識別字的位置：[檔案, 取出 pattern 的寫法]。Python 的 fullmatch 沒有頭尾錨點，比較前補上。 */
const KIT_ID_CODE_LOCATIONS: [string, RegExp][] = [
  ['services/package/selftest.mjs', /const KIT_ID = \/(.+?)\/;/],
  ['services/package/kit-check.mjs', /e\.isDirectory\(\) && \/(.+?)\/\.test\(e\.name\)/],
  ['services/installer/engine/license.py', /for kit in kits:\s+pattern\(kit, r'(.+?)'\)/],
];
/** 屬性名稱看起來是 Kit 識別字的欄位；出現在 schema 卻沒有登記在上面的清單時要失敗。 */
const KIT_ID_PROPERTY_NAMES = ['kit', 'kitId', 'enabledKits'];

type Schema = { [key: string]: unknown };
const pointerOf = (root: Schema, pointer: string): Schema | undefined =>
  pointer.split('/').slice(1).reduce<Schema | undefined>((node, part) => (node?.[part] as Schema | undefined), root);

/** 這個位置實際生效的 pattern：跟著本檔內的 $ref 走，陣列看它的 items。 */
function effectivePattern(root: Schema, pointer: string): string | undefined {
  let node = pointerOf(root, pointer);
  for (let hops = 0; node && hops < 10; hops += 1) {
    if (typeof node.pattern === 'string') return node.pattern;
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#')) node = pointerOf(root, node.$ref.slice(1));
    else if (node.items) node = node.items as Schema;
    else return undefined;
  }
  return undefined;
}

/** schema 中所有名稱像 Kit 識別字的屬性的位置。 */
function kitIdProperties(node: unknown, pointer = ''): string[] {
  if (Array.isArray(node)) return node.flatMap((item, index) => kitIdProperties(item, `${pointer}/${index}`));
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) => [
    ...(pointer.endsWith('/properties') && KIT_ID_PROPERTY_NAMES.includes(key) ? [`${pointer}/${key}`] : []),
    ...kitIdProperties(value, `${pointer}/${key}`),
  ]);
}

/** 每個放 Kit 識別字的位置都用同一條 pattern。locations：[位置名稱, 實際的 pattern]。 */
function checkKitIdPatterns(locations: [string, string | undefined][]): Finding[] {
  return locations.filter(([, pattern]) => pattern !== KIT_ID_PATTERN)
    .map(([name, pattern]) => ({ key: `C7:${name}`, current: pattern ?? '（沒有 pattern）', detail: `${name} 的 Kit 識別字格式是 ${pattern ?? '（沒有 pattern）'}，應為 ${KIT_ID_PATTERN}` }));
}

describe('C7 Kit 識別字 pattern 一致', () => {
  // 為什麼重要：格式寬嚴不一時，一個不以 -kit 結尾的識別字能通過 Recipe、能力登錄與授權檔的檢查，一路走到發布閘門
  // 才被拒絕（D217 就是為此收緊 kit.schema）。每一處用同一條 pattern，錯的識別字才會在最早寫下它的地方被擋住。
  it('schema 與程式中每個 Kit 識別字的位置都用 D217 的格式（清單外的不一致會失敗）', () => {
    const schemaLocations = KIT_ID_SCHEMA_LOCATIONS.map(([file, pointer]): [string, string | undefined] => [`${file}#${pointer}`, effectivePattern(readJson(at(file)), pointer)]);
    const codeLocations = KIT_ID_CODE_LOCATIONS.map(([file, extract]): [string, string | undefined] => {
      const match = extract.exec(readText(at(file)));
      expect(match, `在 ${file} 讀不到 Kit 識別字的 pattern，檢查需要跟著改`).not.toBeNull();
      return [file, file.endsWith('.py') ? `^${match![1]}$` : match![1]];
    });
    expectOnlyKnown('C7', checkKitIdPatterns([...schemaLocations, ...codeLocations]));
  });

  it('schema 中名稱像 Kit 識別字的欄位都已登記在檢查位置，新增的欄位不會漏檢', () => {
    const registered = new Set(KIT_ID_SCHEMA_LOCATIONS.map(([file, pointer]) => `${file}#${pointer}`));
    const found = readdirSync(at('schemas')).filter(name => name.endsWith('.json')).sort()
      .flatMap(name => kitIdProperties(readJson(at('schemas', name))).map(pointer => `schemas/${name}#${pointer}`));
    expect(found.filter(location => !registered.has(location))).toEqual([]);
  });

  it('目錄中現有的 Kit 識別字都符合這個格式', () => {
    expect(catalog.map(k => k.id).filter(id => !new RegExp(KIT_ID_PATTERN).test(id))).toEqual([]);
  });

  it('檢查抓得到：較寬的 pattern、沒有 pattern；$ref 與陣列會解析到實際生效的那一條', () => {
    const schema: Schema = { properties: { kitId: { $ref: '#/$defs/id' }, enabledKits: { type: 'array', items: { pattern: KIT_ID_PATTERN } }, name: { type: 'string' } }, $defs: { id: { pattern: '^[a-z0-9-]+$' } } };
    expect(kitIdProperties(schema)).toEqual(['/properties/kitId', '/properties/enabledKits']);
    const locations = ['/properties/kitId', '/properties/enabledKits', '/properties/name'].map((pointer): [string, string | undefined] => [pointer, effectivePattern(schema, pointer)]);
    expect(checkKitIdPatterns(locations).map(f => [f.key, f.current])).toEqual([['C7:/properties/kitId', '^[a-z0-9-]+$'], ['C7:/properties/name', '（沒有 pattern）']]);
  });
});

// D265：動作目錄的 requiresTemplates（動作要哪些設定樣板的值）要與 requiresKits、Kit 契約對得上。
// 為什麼重要：缺口清單是由它算出來的。寫錯 Kit 或樣板名，缺口就永遠補不上，或該有的缺口悄悄沒有。
interface TemplateAction { id: string; requiresKits?: { kitId: string }[]; requiresTemplates?: { kitId: string; type: string }[] }
function checkRequiresTemplates(actions: TemplateAction[], declared: Map<string, Set<string>>): { findings: Finding[]; skipped: string[] } {
  const findings: Finding[] = [];
  const skipped = new Set<string>();
  for (const action of actions) {
    const seen = new Set<string>();
    for (const need of action.requiresTemplates ?? []) {
      const key = `C8:${action.id}:${need.kitId}:${need.type}`;
      const add = (detail: string) => findings.push({ key, current: `${need.kitId} ${need.type}`, detail: `動作 ${action.id}：${detail}` });
      if (!(action.requiresKits ?? []).some(k => k.kitId === need.kitId)) add(`requiresTemplates 的 ${need.kitId} 不在這個動作的 requiresKits（節點的 Kit 由 requiresKits 推出，缺了它這個設定永遠對不上節點）`);
      if (seen.has(`${need.kitId} ${need.type}`)) add(`requiresTemplates 重複列了 ${need.kitId} 的 ${need.type}`);
      seen.add(`${need.kitId} ${need.type}`);
      const templates = declared.get(need.kitId);
      // A Kit that declares no template at all is skipped, not failed: the catalogue may be ahead of a Kit whose contract change still waits for approval (kits/ is read-only).
      if (!templates?.size) skipped.add(need.kitId);
      else if (!templates.has(need.type)) add(`${need.kitId} 沒有宣告設定樣板「${need.type}」（它宣告的是 ${[...templates].join('、')}）`);
    }
  }
  return { findings, skipped: [...skipped] };
}

describe('C8 動作目錄的 requiresTemplates 對得上 requiresKits 與 Kit 契約', () => {
  const declaredByKit = new Map(kitFolders.map(kit => {
    const contract = existsSync(path.join(kitsDir, kit, 'kit.contract.json')) ? readJson(path.join(kitsDir, kit, 'kit.contract.json')) : {};
    return [kit, new Set<string>((contract.settingTemplates ?? []).map((t: { type: string }) => t.type))] as const;
  }));

  it('目錄裡每個 requiresTemplates 都對得上（清單外的不一致會失敗）；沒有宣告任何樣板的 Kit 略過並列出', () => {
    const { findings, skipped } = checkRequiresTemplates(readJson(at('config', 'actions.json')).actions, declaredByKit);
    expectOnlyKnown('C8', findings);
    // 現在沒有任何 Kit 宣告設定樣板，所以第二條只對「有宣告的 Kit」生效；這裡把被略過的 Kit 印出來，有人看得到。
    const declaring = [...declaredByKit].filter(([, set]) => set.size).map(([kit]) => kit);
    console.info(`C8：宣告設定樣板的 Kit：${declaring.join('、') || '（沒有）'}；requiresTemplates 指向但因沒有宣告而略過的 Kit：${skipped.join('、') || '（沒有）'}`);
  });

  it('檢查抓得到：Kit 不在 requiresKits、重複、Kit 有宣告但沒有這個樣板；沒宣告任何樣板的 Kit 略過', () => {
    const actions: TemplateAction[] = [
      { id: 'a', requiresKits: [{ kitId: 'x-kit' }], requiresTemplates: [{ kitId: 'y-kit', type: 't' }] },
      { id: 'b', requiresKits: [{ kitId: 'x-kit' }], requiresTemplates: [{ kitId: 'x-kit', type: 't' }, { kitId: 'x-kit', type: 't' }] },
      { id: 'c', requiresKits: [{ kitId: 'x-kit' }], requiresTemplates: [{ kitId: 'x-kit', type: 'missing' }] },
      { id: 'd', requiresKits: [{ kitId: 'z-kit' }], requiresTemplates: [{ kitId: 'z-kit', type: 'any' }] },
      { id: 'e' },
    ];
    const { findings, skipped } = checkRequiresTemplates(actions, new Map([['x-kit', new Set(['t'])], ['z-kit', new Set<string>()]]));
    expect(findings.map(f => f.key)).toEqual(['C8:a:y-kit:t', 'C8:b:x-kit:t', 'C8:c:x-kit:missing']);
    expect(findings[0].detail).toMatch(/不在這個動作的 requiresKits/);
    expect(findings[1].detail).toMatch(/重複/);
    expect(findings[2].detail).toMatch(/沒有宣告設定樣板「missing」.*它宣告的是 t/);
    expect(skipped.sort()).toEqual(['y-kit', 'z-kit']);
  });

  it('動作目錄的格式接受合法的 requiresTemplates，擋下不像 Kit 識別字的 kitId、多餘欄位與重複', async () => {
    const { parseActionCatalog } = await import('../../../libs/ui-runtime/registry');
    const base = readJson(at('config', 'actions.json'));
    const withNeeds = (requiresTemplates: unknown) => ({ ...base, actions: [{ ...base.actions[0], requiresTemplates }, ...base.actions.slice(1)] });
    expect(() => parseActionCatalog(withNeeds([{ kitId: 'demo-flow-kit', type: 'gate-rule' }]))).not.toThrow();
    expect(() => parseActionCatalog(withNeeds([{ kitId: 'demo', type: 'gate-rule' }]))).toThrow();
    expect(() => parseActionCatalog(withNeeds([{ kitId: 'demo-flow-kit', type: 'Gate Rule' }]))).toThrow();
    expect(() => parseActionCatalog(withNeeds([{ kitId: 'demo-flow-kit', type: 'gate-rule', scope: 'node' }]))).toThrow();
    expect(() => parseActionCatalog(withNeeds([{ kitId: 'demo-flow-kit', type: 'g' }, { kitId: 'demo-flow-kit', type: 'g' }]))).toThrow();
  });
});
