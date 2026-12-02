// Kit 目錄的共用載入器（設定收斂 M1）。「基線清單加上目錄覆寫」這件事原本在四個地方各寫一份
// （Composer 的 catalog.ts、預覽組裝的 policyData、kit-check 的 declaredDependencies、系統包組裝的版本查找），
// 一致只靠人工。現在都讀這一份：Composer 直接匯入，Node 端工具經由 node.mjs 編譯這一個檔案後使用，
// 因此本檔不可匯入任何東西（比照 libs/ui-runtime/navigation.ts，D225）。
// 本檔只做合併，不做 schema 驗證，也不讀檔；讀檔在 node.mjs，驗證留在各呼叫端。

/** 目錄中一個 Kit 至少要有的欄位；其餘欄位原樣保留。 */
export interface CatalogEntry { id: string; dependencies: string[]; required?: boolean; version?: string }
/** 基線 Kit 清單（kits/form-analysis.kit-manifest.json），唯讀。 */
export interface CatalogSuite<K extends CatalogEntry = CatalogEntry> { kits: K[] }
/** 目錄覆寫（config/kits/overlay.json）。 */
export interface CatalogOverlay<A extends CatalogEntry = CatalogEntry> {
  /** 基線清單沒有寫版本的 Kit 使用的版本。 */
  version?: string;
  /** 被取代的 Kit：鍵是基線的 Kit，值是取代它的 Kit（D03）。 */
  replacements: Record<string, string>;
  /** 基線清單沒寫、但組裝後的前端需要的相依。 */
  extraDependencies?: Record<string, string[]>;
  /** Composer 顯示用的業務名稱與說明，蓋過基線清單的文字。 */
  presentation?: Record<string, { displayName: string; businessCapability: string }>;
  /** 基線清單沒有的 Kit。 */
  add: A[];
}

/** 這個 Kit 是否已被取代（不再出現在目錄）。 */
export function isReplaced(overlay: Pick<CatalogOverlay, 'replacements'>, id: string): boolean {
  return Object.hasOwn(overlay.replacements, id);
}

/** 一個 Kit 的有效相依：基線宣告的相依換成取代者，再加上覆寫補的相依，不重複。 */
export function effectiveDependencies(entry: CatalogEntry, overlay: Pick<CatalogOverlay, 'replacements' | 'extraDependencies'>): string[] {
  return [...new Set([...entry.dependencies.map(id => overlay.replacements[id] ?? id), ...(overlay.extraDependencies?.[entry.id] ?? [])])];
}

/**
 * 目錄中的全部 Kit：基線清單去掉被取代的，接著是覆寫新增的，順序不變。
 * 每一筆保留原有欄位，並套用顯示名稱、版本（自己沒寫就用覆寫的版本）與有效相依。
 */
export function catalogKits<K extends CatalogEntry, A extends CatalogEntry, V extends string | undefined>(suite: CatalogSuite<K>, overlay: CatalogOverlay<A> & { version?: V }) {
  return [...suite.kits.filter(k => !isReplaced(overlay, k.id)), ...overlay.add].map(k => ({
    ...k, ...overlay.presentation?.[k.id], version: k.version ?? (overlay.version as V),
    dependencies: effectiveDependencies(k, overlay),
  }));
}

/** 目錄標為必要的 Kit（不含它們的相依，也不含必要流程帶入的 Kit）。 */
export function requiredKitIds(suite: CatalogSuite, overlay: CatalogOverlay): string[] {
  return catalogKits(suite, overlay).filter(k => k.required).map(k => k.id);
}

/**
 * 系統包組裝寫進 system-manifest 的 Kit 版本。
 * 注意：這條規則只查基線清單，覆寫新增的 Kit 即使自己寫了版本也拿到覆寫的共用版本，與 catalogKits 的版本不同
 * （草案問題 4，已列入一致性檢查 C2 的已知不一致清單）。M1 只收斂讀取位置、不改行為，所以原樣保留；
 * 修正需另行決定，因為會改變已產出的 system-manifest 內容。
 */
export function packagedKitVersion(suite: CatalogSuite, overlay: Pick<CatalogOverlay, 'version'>, id: string): { version: string | undefined; versionSource: 'kit-manifest' | 'config/kits/overlay.json' } {
  const own = suite.kits.find(k => k.id === id)?.version;
  return { version: own ?? overlay.version, versionSource: own ? 'kit-manifest' : 'config/kits/overlay.json' };
}
