import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Field } from '../../../libs/line-profile/fieldModel';
import { fieldErrors, pruneValue, referenceBlocked, textBlocked } from '../../../libs/line-profile/fieldValue';
import { childPath, itemPath } from '../../../libs/line-profile/rules.mjs';

// D264: draws the form of one setting template from its field model (libs/line-profile/fieldModel.ts). The value is the parent's: every change goes up as a new
// value, and nothing is kept here but what is being typed. Labels and notes are the form's own words. Nothing is offered that would carry order (a node list is a
// set of checkboxes in the line's own order, a list has no move buttons).
// Text is different from the rest: what is typed stays in the field until the user leaves it (or presses Enter), and only then is it checked and handed up. A text
// that looks like a secret is never handed up, not even in part: the parent keeps the value it had before the edit, and is told which fields are held back
// (`onBlockedChange`) so it can refuse to save while any is (D259, security baseline).
export interface FormNode { id: string; name: string }
interface Ctx {
  nodes: readonly FormNode[]; issues: ReadonlyMap<string, string[]>; shown: (path: string) => boolean; touch: (path: string) => void;
  /** A control tells where it stands: `path` when its typed text is held back, null when it is not (or it is gone). */
  hold: (control: string, path: string | null) => void;
}
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const patch = (value: unknown, key: string, next: unknown): Obj => {
  const copy: Obj = isObj(value) ? { ...value } : {};
  if (next === undefined) delete copy[key]; else copy[key] = next;
  return copy;
};
/** What a new list row starts as: a row cannot be left out of a list, so an unfilled one is an empty value that the checks name (null is not a number). */
const blank = (item: Field): unknown => (item.kind === 'text' || item.kind === 'secretRef' ? '' : item.kind === 'boolean' ? false : item.kind === 'group' || item.kind === 'variant' ? {} : item.kind === 'list' || item.kind === 'nodes' ? [] : null);
/** An optional group, list or node set that has been emptied is taken out of the value altogether, so it can be cleared; a required one stays, empty. */
const settle = (field: Field, next: unknown): unknown => ((field.kind === 'group' && isObj(next) && !Object.keys(next).length) || ((field.kind === 'list' || field.kind === 'nodes') && Array.isArray(next) && !next.length)) && !field.required ? undefined : next;

const Required = ({ field }: { field: Field }) => (field.required ? <span className="required-mark">（必填）</span> : null);
function Note({ id, help, messages }: { id: string; help: string; messages: string[] }) {
  return <>
    {help && <small id={`${id}-help`}>{help}</small>}
    <span id={`${id}-error`} className="field-error" role={messages.length ? 'alert' : undefined}>{messages.join('')}</span>
  </>;
}
const describedBy = (id: string, field: Field) => `${field.help ? `${id}-help ` : ''}${id}-error`;
const problemsAt = (ctx: Ctx, path: string): string[] => (ctx.shown(path) ? ctx.issues.get(path) ?? [] : []);

function Control({ field, value, onChange, path, ctx }: { field: Field; value: unknown; onChange: (v: unknown) => void; path: string; ctx: Ctx }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null); // text being typed; null when the field is not being edited
  const [blocked, setBlocked] = useState('');
  const check = field.kind === 'secretRef' ? referenceBlocked : textBlocked;
  useEffect(() => { ctx.hold(id, blocked ? path : null); }, [blocked, path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => ctx.hold(id, null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const messages = blocked ? [blocked] : problemsAt(ctx, path);
  const common = { id, 'aria-describedby': describedBy(id, field), 'aria-invalid': messages.length > 0 || undefined };
  const shell = (control: ReactNode, extra?: ReactNode) => <div className="setting-field"><label htmlFor={id}>{field.label}<Required field={field} /></label>{control}{extra}<Note id={id} help={field.help} messages={messages} /></div>;
  switch (field.kind) {
    case 'text': case 'secretRef': {
      const shown = draft ?? (typeof value === 'string' ? value : '');
      const commit = () => {
        if (draft === null) return;
        const why = check(draft);
        setBlocked(why);
        if (why) return; // held back: the parent keeps what it had before this edit
        setDraft(null);
        onChange(draft === '' ? undefined : draft);
      };
      return shell(<input {...common} type="text" autoComplete="off" value={shown}
        onChange={e => { setDraft(e.target.value); setBlocked(check(e.target.value)); }}
        onBlur={() => { ctx.touch(path); commit(); }} onKeyDown={e => { if (e.key === 'Enter') commit(); }} />,
      field.kind === 'secretRef' ? <small>這裡不填密碼或連線字串，只填外部保管處的引用名稱。</small> : null);
    }
    case 'number': {
      // What is being typed is kept only while it still says the value; a value replaced from outside wins.
      const shown = draft !== null && (draft === '' ? value === undefined : Number(draft) === value) ? draft : typeof value === 'number' ? String(value) : '';
      return shell(<input {...common} type="number" inputMode="decimal" step={field.integer ? 1 : field.multipleOf ?? 'any'} min={field.minimum} max={field.maximum} value={shown} onBlur={() => ctx.touch(path)}
        onChange={e => { const raw = e.target.value; setDraft(raw); onChange(raw === '' || Number.isNaN(Number(raw)) ? undefined : Number(raw)); }} />);
    }
    case 'boolean': return <div className="setting-field switch-field"><label htmlFor={id}>{field.label}<Required field={field} /></label>
      <input {...common} className="switch" role="switch" type="checkbox" checked={value === true} onBlur={() => ctx.touch(path)} onChange={e => { ctx.touch(path); onChange(e.target.checked); }} />
      <Note id={id} help={field.help} messages={messages} /></div>;
    case 'choice': { // an option is picked by its place in the list, never by its value: '' is a legal value, and '請選擇' must not be mistaken for it
      const picked = field.options.findIndex(o => o.value === value);
      return shell(<select {...common} value={picked < 0 ? '' : `o${picked}`} onBlur={() => ctx.touch(path)}
        onChange={e => { ctx.touch(path); onChange(e.target.value === '' ? undefined : field.options[Number(e.target.value.slice(1))]?.value); }}>
        <option value="">請選擇</option>{field.options.map((o, i) => <option key={i} value={`o${i}`}>{o.label}</option>)}</select>);
    }
    default: return null;
  }
}

/** `messages` replaces what is shown for the box when its problems are found under its items (a set of options: a stale value is reported at grades[0], and shown on the set). */
function Box({ field, path, ctx, children, messages }: { field: Field; path: string; ctx: Ctx; children: ReactNode; messages?: string[] }) {
  const id = useId();
  const shown = messages ?? problemsAt(ctx, path);
  return <fieldset className="setting-group" aria-describedby={describedBy(id, field)} aria-invalid={shown.length > 0 || undefined}>
    <legend>{field.label}<Required field={field} /></legend>{children}<Note id={id} help={field.help} messages={shown} /></fieldset>;
}

function Fields({ fields, value, onChange, path, ctx }: { fields: Field[]; value: unknown; onChange: (v: unknown) => void; path: string; ctx: Ctx }) {
  const obj = isObj(value) ? value : {};
  return <>{fields.map(f => <FieldView key={f.key} field={f} value={obj[f.key]} path={childPath(path, f.key)} ctx={ctx} onChange={next => onChange(patch(obj, f.key, next))} />)}</>;
}

/** A checkbox row for something chosen from a fixed set. A chosen value the set no longer has is still shown, so it can be seen and taken out, never dropped by another click. */
function CheckRow({ label, checked, note, onToggle }: { label: string; checked: boolean; note?: string; onToggle: (on: boolean) => void }) {
  return <label className="check-row"><input type="checkbox" checked={checked} onChange={e => onToggle(e.target.checked)} />{label}{note && <small>{note}</small>}</label>;
}

function ListField({ field, value, onChange, path, ctx }: { field: Extract<Field, { kind: 'list' }>; value: unknown; onChange: (v: unknown) => void; path: string; ctx: Ctx }) {
  const rows = Array.isArray(value) ? value : [];
  // Each row has an identity of its own (screen state, not part of the value), so what a row holds on the screen goes with the row when another is removed.
  const ids = useRef<string[]>([]);
  const serial = useRef(0);
  while (ids.current.length < rows.length) ids.current.push(`row-${serial.current++}`);
  if (ids.current.length > rows.length) ids.current.length = rows.length;
  const item = field.item;
  const set = (next: unknown[]) => onChange(settle(field, next));
  if (item.kind === 'choice' && field.uniqueItems) { // a set of options: boxes in the form's own order, nothing to move
    const known: unknown[] = item.options.map(o => o.value);
    const inside = [...ctx.issues].filter(([at]) => at === path || at.startsWith(`${path}[`)).flatMap(([, list]) => list);
    return <Box field={field} path={path} ctx={ctx} messages={ctx.shown(path) ? inside : []}>
      {item.options.map(o => <CheckRow key={String(o.value)} label={o.label} checked={rows.includes(o.value)}
        onToggle={on => { ctx.touch(path); set([...known.filter(x => (x === o.value ? on : rows.includes(x))), ...rows.filter(x => !known.includes(x))]); }} />)}
      {rows.filter(x => !known.includes(x)).map(x => <CheckRow key={`old-${String(x)}`} label={String(x)} checked note="（這個選項已不在表單裡，取消勾選即可移除）" onToggle={() => { ctx.touch(path); set(rows.filter(r => r !== x)); }} />)}
    </Box>;
  }
  return <Box field={field} path={path} ctx={ctx}>
    {rows.map((row, i) => <div key={ids.current[i]} className="setting-row">
      <FieldView field={{ ...item, label: `${field.label}第 ${i + 1} 項` }} value={row} path={itemPath(path, i)} ctx={ctx} onChange={next => onChange(rows.map((r, j) => (j === i ? next ?? blank(item) : r)))} />
      <button type="button" onClick={() => { ctx.touch(path); ids.current.splice(i, 1); set(rows.filter((_, j) => j !== i)); }}>移除第 {i + 1} 項</button></div>)}
    <button type="button" disabled={field.maxItems !== undefined && rows.length >= field.maxItems} onClick={() => { ctx.touch(path); onChange([...rows, blank(item)]); }}>新增一項</button>
  </Box>;
}

function FieldView({ field, value, onChange, path, ctx }: { field: Field; value: unknown; onChange: (v: unknown) => void; path: string; ctx: Ctx }) {
  switch (field.kind) {
    case 'group': return <Box field={field} path={path} ctx={ctx}><Fields fields={field.fields} value={value} onChange={next => onChange(settle(field, next))} path={path} ctx={ctx} /></Box>;
    case 'nodes': {
      const chosen = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
      const known = new Set(ctx.nodes.map(n => n.id));
      const stale = chosen.filter(id => !known.has(id));
      // The value is written in the line's own node order whatever order the boxes were ticked in (a set has no order to keep); a node the line no longer has stays until the user unticks it.
      const set = (id: string, on: boolean) => { ctx.touch(path); onChange(settle(field, [...ctx.nodes.map(n => n.id).filter(x => (x === id ? on : chosen.includes(x))), ...stale.filter(x => x !== id)])); };
      return <Box field={field} path={path} ctx={ctx}>
        {ctx.nodes.length === 0 && <p>這條產線的流程還沒有可選的節點。</p>}
        {ctx.nodes.map(n => <CheckRow key={n.id} label={n.name} checked={chosen.includes(n.id)} onToggle={on => set(n.id, on)} />)}
        {stale.map(id => <CheckRow key={`old-${id}`} label={id} checked note="（這個節點已不在這條產線，取消勾選即可移除）" onToggle={() => set(id, false)} />)}
      </Box>;
    }
    case 'list': return <ListField field={field} value={value} onChange={onChange} path={path} ctx={ctx} />;
    case 'variant': {
      const current = isObj(value) ? value[field.discriminator] : undefined;
      const branch = field.branches.find(b => b.value === current);
      return <Box field={field} path={path} ctx={ctx}>
        <div role="radiogroup" aria-label={field.label}>{field.branches.map(b => <label key={String(b.value)} className="check-row">
          <input type="radio" name={path} checked={b === branch} onChange={() => { ctx.touch(path); if (b !== branch) onChange({ [field.discriminator]: b.value }); }} />{b.label}{b.help && <small>{b.help}</small>}</label>)}</div>
        {/* Another way is another set of fields: the fields of the one left are gone, what was typed in them too. */}
        {branch && <Fields key={String(branch.value)} fields={branch.fields} value={value} onChange={onChange} path={path} ctx={ctx} />}
      </Box>;
    }
    default: return <Control field={field} value={value} onChange={onChange} path={path} ctx={ctx} />;
  }
}

/** `showAll` shows every problem at once (after a save was tried); otherwise a field's problems show once it has been touched.
 * `onBlockedChange` is told, whenever it changes, the fields whose typed text is held back; while there are any the parent must not save. */
export function SettingForm({ model, value, onChange, nodes, showAll = false, onBlockedChange }: {
  model: Field; value: unknown; onChange: (next: unknown) => void; nodes: readonly FormNode[]; showAll?: boolean; onBlockedChange?: (paths: readonly string[]) => void;
}) {
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const held = useRef(new Map<string, string>());
  const told = useRef('');
  const notify = useRef(onBlockedChange);
  notify.current = onBlockedChange; // the controls report through the first render's closure: they must reach the callback of the latest one
  const issues = new Map<string, string[]>();
  for (const issue of fieldErrors(model, value, new Set(nodes.map(n => n.id)))) issues.set(issue.path, [...(issues.get(issue.path) ?? []), issue.message]);
  const ctx: Ctx = {
    nodes, issues, shown: path => showAll || touched.has(path), touch: path => setTouched(prev => (prev.has(path) ? prev : new Set(prev).add(path))),
    hold: (control, path) => {
      if (path === null) held.current.delete(control); else held.current.set(control, path);
      const paths = [...new Set(held.current.values())].sort();
      if (paths.join('\n') !== told.current) { told.current = paths.join('\n'); notify.current?.(paths); }
    },
  };
  const left = pruneValue(model, value).removed;
  const rootProblems = problemsAt(ctx, '');
  return <div className="setting-form">
    {left.length > 0 && <p role="status">這份設定有樣板已不使用的內容：{left.join('、')}。儲存時會移除。</p>}
    {rootProblems.length > 0 && model.kind === 'group' && <p role="alert">{rootProblems.join('')}</p>}
    {model.kind === 'group'
      ? <Fields fields={model.fields} value={value} onChange={onChange} path="" ctx={ctx} />
      : <FieldView field={model} value={value} onChange={onChange} path="" ctx={ctx} />}
  </div>;
}
