// catalog.mjs 的型別。實作在 catalog.mjs（純 JavaScript，預覽映像內直接執行）；改函式時兩邊要一起改。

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
export function isReplaced(overlay: Pick<CatalogOverlay, 'replacements'>, id: string): boolean;
/** 一個 Kit 的有效相依：基線宣告的相依換成取代者，再加上覆寫補的相依，不重複。 */
export function effectiveDependencies(entry: CatalogEntry, overlay: Pick<CatalogOverlay, 'replacements' | 'extraDependencies'>): string[];
/** 目錄中的全部 Kit：基線清單去掉被取代的，接著是覆寫新增的；每一筆套用顯示名稱、版本與有效相依。 */
export function catalogKits<K extends CatalogEntry, A extends CatalogEntry, V extends string | undefined>(suite: CatalogSuite<K>, overlay: CatalogOverlay<A> & { version?: V }):
  ((K | A) & { displayName?: string; businessCapability?: string; version: string | V; dependencies: string[] })[];
/** 目錄標為必要的 Kit（不含它們的相依，也不含必要流程帶入的 Kit）。 */
export function requiredKitIds(suite: CatalogSuite, overlay: CatalogOverlay): string[];
/** 系統包組裝寫進 system-manifest 的 Kit 版本（只查基線清單；與目錄版本的差異見 catalog.mjs 的說明）。 */
export function packagedKitVersion(suite: CatalogSuite, overlay: Pick<CatalogOverlay, 'version'>, id: string): { version: string | undefined; versionSource: 'kit-manifest' | 'config/kits/overlay.json' };
