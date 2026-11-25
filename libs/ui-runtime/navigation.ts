// The tab order of the built system (D224, D225). One implementation for both sides: Composer imports it, and the
// assembler (services/package/frontend.mjs) compiles this one file by itself, so it must not import anything.
export interface Page { id: string; component: string; file: string; label: string }
/** Pages each Kit contributes (config/kits/pages.json). `label` is an i18n key under `tabs`. */
export type KitPages = Record<string, Page[]>;
export interface NavigationItem { tab: string; labelKey: string; kit: string }
export interface PageEntry { kit: string; page: Page }

/** The assembler takes the selected Kits in the order of their folder names (services/preview/assemble.mjs, inventory),
 * whatever order the Recipe lists them in. Composer shows the pages in this order so that what it shows is what is built. */
export const assemblyOrder = (kits: string[]): string[] => [...kits].sort((a, b) => a < b ? -1 : 1);

/**
 * The pages of the selected Kits in tab order. Without `navigation` the order is that of `selected`. With it (the Recipe's
 * `frontendNavigation`) the pages it names come first, in its order, and the pages it leaves out follow in the order they
 * would have had: a Recipe written before a Kit was added still shows that Kit's page.
 * An entry that names no page of a selected Kit is refused, so a misspelt tab cannot pass as an order that was applied.
 */
export function orderPages(kitPages: KitPages, selected: string[], navigation: NavigationItem[] = []): PageEntry[] {
  const pages = selected.flatMap(kit => (kitPages[kit] ?? []).map(page => ({ kit, page })));
  const first: PageEntry[] = [];
  for (const [index, item] of navigation.entries()) {
    const at = `frontendNavigation 第 ${index + 1} 項`;
    const found = pages.find(entry => entry.page.id === item.tab);
    if (!found) throw new Error(`${at}的分頁「${item.tab}」不是所選 Kit 的頁面；可用的分頁：${pages.map(entry => entry.page.id).join('、')}`);
    if (found.kit !== item.kit) throw new Error(`${at}的分頁「${item.tab}」屬於 ${found.kit}，不是 ${item.kit}`);
    if (item.labelKey !== `tabs.${found.page.label}`) throw new Error(`${at}的 labelKey 必須是 tabs.${found.page.label}；分頁名稱由 Kit 決定，這裡不能改名`);
    if (first.includes(found)) throw new Error(`${at}的分頁「${item.tab}」重複`);
    first.push(found);
  }
  return [...first, ...pages.filter(entry => !first.includes(entry))];
}

/** The list a Recipe carries for this order. */
export const navigationOf = (entries: PageEntry[]): NavigationItem[] =>
  entries.map(({ kit, page }) => ({ tab: page.id, labelKey: `tabs.${page.label}`, kit }));
