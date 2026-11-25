import { useEffect, useRef, useState } from 'react';
import { tabs } from '../../../services/frontend/base/src/locales/zh-TW/common.json';
import { assemblyOrder, navigationOf, orderPages, type KitPages, type NavigationItem } from '../../../libs/ui-runtime/navigation';
import type { Recipe } from '../../../libs/ui-runtime/types';

// The names are the ones the built system shows on its tabs, read from its own language file.
const names: Record<string, string> = tabs;

/**
 * The stored list after the tabs on the screen were put in a new order. Entries of features that are not selected now are
 * not on the screen; they keep their places, so a feature that is selected again finds its tab where it was left.
 */
export function withVisibleOrder(stored: NavigationItem[], visible: NavigationItem[]): NavigationItem[] {
  const shown = new Set(visible.map(item => item.tab));
  const next = [...visible];
  const merged = stored.map(item => shown.has(item.tab) ? next.shift()! : item);
  return [...merged, ...next];
}

/** The tabs of the built system in the order they will have, with a way to change that order (D225). */
export function TabOrder({ recipe, pages, onChange }: { recipe: Recipe; pages: KitPages; onChange: (recipe: Recipe) => void }) {
  // The message belongs to the order it describes: once the order is replaced from outside (a loaded file, a changed
  // selection) it is no longer shown.
  const [notice, setNotice] = useState({ text: '', order: '' });
  const list = useRef<HTMLOListElement>(null);
  const moved = useRef<{ tab: string; by: number }>();
  const kits = assemblyOrder(recipe.enabledKits);
  const all = recipe.frontendNavigation ?? [];
  const stored = all.filter(item => kits.includes(item.kit));
  const entries = orderPages(pages, kits, stored);
  const ids = (items: typeof entries) => items.map(entry => entry.page.id).join();
  const order = ids(entries);
  // The button that was pressed is disabled once its tab reaches an end; move focus to the other one instead of losing it.
  useEffect(() => {
    const last = moved.current; moved.current = undefined;
    if (!last) return;
    const buttons = [...list.current?.querySelectorAll<HTMLButtonElement>(`button[data-tab="${last.tab}"]`) ?? []];
    (buttons.find(button => Number(button.dataset.by) === last.by && !button.disabled) ?? buttons.find(button => !button.disabled))?.focus();
  }, [order]);
  if (!entries.length) return null;
  const name = (label: string) => names[label] ?? label;
  function move(index: number, by: number) {
    const next = [...entries];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    moved.current = { tab: entries[index].page.id, by };
    onChange({ ...recipe, frontendNavigation: withVisibleOrder(all, navigationOf(next)) });
    setNotice({ text: `「${name(entries[index].page.label)}」已移到第 ${index + by + 1} 個，共 ${entries.length} 個分頁。`, order: ids(next) });
  }
  function restore() {
    const { frontendNavigation: _order, ...rest } = recipe;
    onChange(rest);
    setNotice({ text: '已恢復預設順序。', order: ids(orderPages(pages, kits)) });
  }
  return <section className="tab-order" role="region" aria-labelledby="tab-order-title">
    <h3 id="tab-order-title">分頁順序</h3>
    <p className="muted">產出的系統依這個順序排列分頁；開啟系統後第一次登入看到的是第一個。這裡只調整順序，不能隱藏分頁或改名稱。</p>
    <ol ref={list}>{entries.map((entry, index) => <li key={entry.page.id}><div className="tab-order-row">
      <span><span className="tab-name">{name(entry.page.label)}</span>{index === 0 && <small className="muted">（登入後開啟）</small>}</span>
      <span className="actions">
        <button data-tab={entry.page.id} data-by={-1} disabled={index === 0} onClick={() => move(index, -1)}>上移<span className="visually-hidden">：{name(entry.page.label)}</span></button>
        <button data-tab={entry.page.id} data-by={1} disabled={index === entries.length - 1} onClick={() => move(index, 1)}>下移<span className="visually-hidden">：{name(entry.page.label)}</span></button>
      </span>
    </div></li>)}</ol>
    <button disabled={!stored.length} onClick={restore}>恢復預設順序</button>
    <p role="status">{notice.order === order ? notice.text : ''}</p>
  </section>;
}
