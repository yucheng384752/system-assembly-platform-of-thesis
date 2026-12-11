import { useState, type ReactNode } from 'react';
import type { Field } from '../../../libs/line-profile/fieldModel';
import { fieldErrors, referenceBlocked, textBlocked } from '../../../libs/line-profile/fieldValue';
import { childPath, itemPath } from '../../../libs/line-profile/rules.mjs';

// D264: draws the form of one setting template from its field model (libs/line-profile/fieldModel.ts). The value is the parent's: every change
// goes up as a new value, and nothing is kept here but what is being typed. Labels and notes are the form's own words. Nothing is offered that
// would carry order (a node list is a set of checkboxes in the line's own order, a list has no move buttons), and text that looks like a secret
// is not passed on at all (D259, security baseline).
export interface FormNode { id: string; name: string }
interface Ctx { nodes: readonly FormNode[]; issues: ReadonlyMap<string, string[]>; shown: (path: string) => boolean; touch: (path: string) => void; prefix: string }
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const domId = (ctx: Ctx, path: string) => `${ctx.prefix}-${path.replace(/[^A-Za-z0-9_-]/g, '-') || 'root'}`;
/** What a new list row starts as: a row cannot be left out of a list, so an unfilled one is an empty value that the checks call a gap. */
const blank = (item: Field): unknown => (item.kind === 'text' || item.kind === 'secretRef' ? '' : item.kind === 'boolean' ? false : item.kind === 'group' || item.kind === 'variant' ? {} : item.kind === 'list' || item.kind === 'nodes' ? [] : null);
const patch = (value: unknown, key: string, next: unknown): Obj => {
  const copy: Obj = isObj(value) ? { ...value } : {};
  if (next === undefined) delete copy[key]; else copy[key] = next;
  return copy;
};

function Note({ field, id, ctx, path }: { field: Field; id: string; ctx: Ctx; path: string }) {
  const messages = ctx.shown(path) ? ctx.issues.get(path) ?? [] : [];
  return <>
    {field.help && <small id={`${id}-help`}>{field.help}</small>}
    <span id={`${id}-error`} className="field-error" role={messages.length ? 'alert' : undefined}>{messages.join('')}</span>
  </>;
}
const describedBy = (id: string, field: Field) => `${field.help ? `${id}-help ` : ''}${id}-error`;
const Label = ({ field, id }: { field: Field; id: string }) => <label htmlFor={id}>{field.label}{field.required && <span className="required-mark">（必填）</span>}</label>;

function Control({ field, value, onChange, path, ctx }: { field: Field; value: unknown; onChange: (v: unknown) => void; path: string; ctx: Ctx }) {
  const id = domId(ctx, path);
  const shell = (control: ReactNode) => <div className="setting-field"><Label field={field} id={id} />{control}<Note field={field} id={id} ctx={ctx} path={path} /></div>;
  const [blocked, setBlocked] = useState('');
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = (ctx.shown(path) && (ctx.issues.get(path)?.length ?? 0) > 0) || blocked !== '';
  const common = { id, 'aria-describedby': describedBy(id, field), 'aria-invalid': invalid || undefined, onBlur: () => ctx.touch(path) };
  switch (field.kind) {
    case 'text': case 'secretRef': {
      const shown = draft ?? (typeof value === 'string' ? value : '');
      const check = field.kind === 'secretRef' ? referenceBlocked : textBlocked;
      return shell(<>
        <input {...common} type="text" autoComplete="off" value={shown} maxLength={field.maxLength}
          onChange={e => { const text = e.target.value; const why = check(text); setBlocked(why); setDraft(why ? text : null); if (!why) onChange(text === '' ? undefined : text); }} />
        {field.kind === 'secretRef' && <small>這裡不填密碼或連線字串，只填外部保管處的引用名稱。</small>}
        {blocked && <span role="alert" className="field-error">{blocked}</span>}
      </>);
    }
    case 'number': {
      // What is being typed is kept only while it still says the value; a value replaced from outside wins.
      const shown = draft !== null && (draft === '' ? value === undefined : Number(draft) === value) ? draft : typeof value === 'number' ? String(value) : '';
      return shell(<input {...common} type="number" inputMode="decimal" step={field.integer ? 1 : field.multipleOf ?? 'any'} min={field.minimum} max={field.maximum} value={shown}
        onChange={e => { const raw = e.target.value; setDraft(raw); onChange(raw === '' || Number.isNaN(Number(raw)) ? undefined : Number(raw)); }} />);
    }
    case 'boolean': return <div className="setting-field switch-field"><label htmlFor={id}>{field.label}{field.required && <span className="required-mark">（必填）</span>}</label>
      <input {...common} className="switch" role="switch" type="checkbox" checked={value === true} onChange={e => { ctx.touch(path); onChange(e.target.checked); }} />
      <Note field={field} id={id} ctx={ctx} path={path} /></div>;
    case 'choice': return shell(<select {...common} value={field.options.some(o => o.value === value) ? String(value) : ''}
      onChange={e => { ctx.touch(path); const picked = field.options.find(o => String(o.value) === e.target.value); onChange(picked?.value); }}>
      <option value="">請選擇</option>{field.options.map(o => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}</select>);
    default: return null;
  }
}

function Box({ field, path, ctx, children }: { field: Field; path: string; ctx: Ctx; children: ReactNode }) {
  const id = domId(ctx, path);
  return <fieldset className="setting-group" aria-describedby={describedBy(id, field)}>
    <legend>{field.label}{field.required && <span className="required-mark">（必填）</span>}</legend>{children}<Note field={field} id={id} ctx={ctx} path={path} /></fieldset>;
}

function Fields({ fields, value, onChange, path, ctx }: { fields: Field[]; value: unknown; onChange: (v: unknown) => void; path: string; ctx: Ctx }) {
  const obj = isObj(value) ? value : {};
  return <>{fields.map(f => <FieldView key={f.key} field={f} value={obj[f.key]} path={childPath(path, f.key)} ctx={ctx} onChange={next => onChange(patch(obj, f.key, next))} />)}</>;
}

function FieldView({ field, value, onChange, path, ctx }: { field: Field; value: unknown; onChange: (v: unknown) => void; path: string; ctx: Ctx }) {
  switch (field.kind) {
    case 'group': return <Box field={field} path={path} ctx={ctx}><Fields fields={field.fields} value={value} onChange={onChange} path={path} ctx={ctx} /></Box>;
    case 'nodes': {
      const chosen = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
      const known = new Set(ctx.nodes.map(n => n.id));
      const stale = chosen.filter(id => !known.has(id));
      // The value is written in the line's own node order whatever order the boxes were ticked in: a set has no order to keep.
      const set = (id: string, on: boolean) => { ctx.touch(path); const next = ctx.nodes.map(n => n.id).filter(x => (x === id ? on : chosen.includes(x))); onChange(next.length || field.required ? next : []); };
      return <Box field={field} path={path} ctx={ctx}>
        {ctx.nodes.length === 0 && <p>這條產線的流程還沒有可選的節點。</p>}
        {ctx.nodes.map(n => <label key={n.id} className="check-row"><input type="checkbox" checked={chosen.includes(n.id)} onChange={e => set(n.id, e.target.checked)} />{n.name}</label>)}
        {stale.map(id => <label key={id} className="check-row"><input type="checkbox" checked onChange={() => { ctx.touch(path); onChange(chosen.filter(x => x !== id)); }} />{id}（這個節點已不在這條產線，取消勾選即可移除）</label>)}
      </Box>;
    }
    case 'list': {
      const rows = Array.isArray(value) ? value : [];
      const item = field.item;
      if (item.kind === 'choice' && field.uniqueItems) { // a set of options: boxes in the form's own order, nothing to move
        return <Box field={field} path={path} ctx={ctx}>{item.options.map(o => <label key={String(o.value)} className="check-row"><input type="checkbox" checked={rows.includes(o.value)}
          onChange={e => { ctx.touch(path); onChange(item.options.map(x => x.value).filter(x => (x === o.value ? e.target.checked : rows.includes(x)))); }} />{o.label}</label>)}</Box>;
      }
      return <Box field={field} path={path} ctx={ctx}>
        {rows.map((row, i) => <div key={i} className="setting-row">
          <FieldView field={{ ...item, label: `${field.label}第 ${i + 1} 項` }} value={row} path={itemPath(path, i)} ctx={ctx} onChange={next => onChange(rows.map((r, j) => (j === i ? next ?? blank(item) : r)))} />
          <button type="button" onClick={() => { ctx.touch(path); onChange(rows.filter((_, j) => j !== i)); }}>移除第 {i + 1} 項</button></div>)}
        <button type="button" disabled={field.maxItems !== undefined && rows.length >= field.maxItems} onClick={() => { ctx.touch(path); onChange([...rows, blank(item)]); }}>新增一項</button>
      </Box>;
    }
    case 'variant': {
      const current = isObj(value) ? value[field.discriminator] : undefined;
      const branch = field.branches.find(b => b.value === current);
      const id = domId(ctx, path);
      return <Box field={field} path={path} ctx={ctx}>
        <div role="radiogroup" aria-label={field.label}>{field.branches.map(b => <label key={String(b.value)} className="check-row">
          <input type="radio" name={id} checked={b === branch} onChange={() => { ctx.touch(path); onChange({ [field.discriminator]: b.value }); }} />{b.label}{b.help && <small>{b.help}</small>}</label>)}</div>
        {branch && <Fields fields={branch.fields} value={value} onChange={onChange} path={path} ctx={ctx} />}
      </Box>;
    }
    default: return <Control field={field} value={value} onChange={onChange} path={path} ctx={ctx} />;
  }
}

/** `showAll` shows every problem at once (after a save was tried); otherwise a field's problems show once it has been touched. */
export function SettingForm({ model, value, onChange, nodes, idPrefix, showAll = false }: {
  model: Field; value: unknown; onChange: (next: unknown) => void; nodes: readonly FormNode[]; idPrefix: string; showAll?: boolean;
}) {
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const issues = new Map<string, string[]>();
  for (const issue of fieldErrors(model, value, new Set(nodes.map(n => n.id)))) issues.set(issue.path, [...(issues.get(issue.path) ?? []), issue.message]);
  const ctx: Ctx = { nodes, issues, prefix: idPrefix, shown: path => showAll || touched.has(path), touch: path => setTouched(prev => (prev.has(path) ? prev : new Set(prev).add(path))) };
  return <div className="setting-form">{model.kind === 'group'
    ? <Fields fields={model.fields} value={value} onChange={onChange} path="" ctx={ctx} />
    : <FieldView field={model} value={value} onChange={onChange} path="" ctx={ctx} />}</div>;
}
