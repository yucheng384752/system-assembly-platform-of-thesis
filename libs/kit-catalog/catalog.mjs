// Kit 目錄的共用載入器（設定收斂 M1）。「基線清單加上目錄覆寫」這件事原本在四個地方各寫一份
// （Composer 的 catalog.ts、預覽組裝的 policyData、kit-check 的 declaredDependencies、系統包組裝的版本查找），
// 一致只靠人工。現在都讀這一份。
// 本檔是純 JavaScript，而且不可匯入任何東西：預覽的映像只有 node 執行檔、沒有 node_modules
// （services/preview/Dockerfile 在映像內執行 assemble.mjs），所以這裡不能靠 esbuild 或任何套件。
// 型別在同資料夾的 catalog.d.mts；改這裡的函式時要一起改。
// 本檔只做合併，不做 schema 驗證，也不讀檔；讀檔在 node.mjs，驗證留在各呼叫端。

/** 這個 Kit 是否已被取代（不再出現在目錄）。 */
export function isReplaced(overlay, id) {
  return Object.hasOwn(overlay.replacements, id);
}

/** 一個 Kit 的有效相依：基線宣告的相依換成取代者，再加上覆寫補的相依，不重複。 */
export function effectiveDependencies(entry, overlay) {
  return [...new Set([...entry.dependencies.map(id => overlay.replacements[id] ?? id), ...(overlay.extraDependencies?.[entry.id] ?? [])])];
}

/**
 * 目錄中的全部 Kit：基線清單去掉被取代的，接著是覆寫新增的，順序不變。
 * 每一筆保留原有欄位，並套用顯示名稱、版本（自己沒寫就用覆寫的版本）與有效相依。
 */
export function catalogKits(suite, overlay) {
  return [...suite.kits.filter(k => !isReplaced(overlay, k.id)), ...overlay.add].map(k => ({
    ...k, ...overlay.presentation?.[k.id], version: k.version ?? overlay.version,
    dependencies: effectiveDependencies(k, overlay),
  }));
}

/** 目錄標為必要的 Kit（不含它們的相依，也不含必要流程帶入的 Kit）。 */
export function requiredKitIds(suite, overlay) {
  return catalogKits(suite, overlay).filter(k => k.required).map(k => k.id);
}

/**
 * 系統包組裝寫進 system-manifest 的 Kit 版本。
 * 注意：這條規則只查基線清單，覆寫新增的 Kit 即使自己寫了版本也拿到覆寫的共用版本，與 catalogKits 的版本不同
 * （草案問題 4，已列入一致性檢查 C2 的已知不一致清單）。M1 只收斂讀取位置、不改行為，所以原樣保留；
 * 修正需另行決定，因為會改變已產出的 system-manifest 內容。
 */
export function packagedKitVersion(suite, overlay, id) {
  const own = suite.kits.find(k => k.id === id)?.version;
  return { version: own ?? overlay.version, versionSource: own ? 'kit-manifest' : 'config/kits/overlay.json' };
}
