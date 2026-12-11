// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { buildFieldModel } from '../../../libs/line-profile/fieldModel';
import { fieldErrors } from '../../../libs/line-profile/fieldValue';
import { declarationsOf } from '../../../libs/line-profile';
import { SettingForm } from './SettingForm';

// D264. Why: the user fills a setting template in on this screen, so what matters is what the user sees (their own words, a reason next to the field),
// what the screen will not do (offer order, keep a secret, even in part), and that what comes out is a value the system accepts. Fictional forms (M01).
afterEach(cleanup);
const words = (title: string) => ({ title, description: `${title}的說明` });
const form = {
  ...words('超規擋站'), type: 'object', additionalProperties: false, required: ['limit', 'connection'],
  properties: {
    limit: { ...words('上限'), type: 'number', minimum: 1, maximum: 10 },
    上限: { ...words('上限（日）'), type: 'number' }, 下限: { ...words('下限（日）'), type: 'number' },
    unit: { ...words('單位'), type: 'string', enum: ['kg', 'g'], 'x-enumLabels': { kg: '公斤', g: '公克' } },
    memo: { ...words('備註'), type: 'string', maxLength: 20 },
    short: { ...words('代號'), type: 'string', maxLength: 2 },
    on: { ...words('啟用'), type: 'boolean' },
    applies: { ...words('適用節點'), type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true },
    grades: { ...words('等級'), type: 'array', uniqueItems: true, items: { type: 'string', enum: ['A', 'B'], 'x-enumLabels': { A: '甲級', B: '乙級' } } },
    rows: { ...words('規格列'), type: 'array', maxItems: 3, items: { ...words('一列'), type: 'string' } },
    extra: { ...words('附加'), type: 'object', properties: { note: { ...words('附註'), type: 'string' } } },
    connection: { ...words('連線'), oneOf: [
      { ...words('直連'), type: 'object', additionalProperties: false, required: ['mode', 'alias'], properties: { mode: { const: 'direct' }, alias: { ...words('設備別名'), type: 'string', minLength: 1 } } },
      { ...words('經代理'), type: 'object', additionalProperties: false, required: ['mode', 'secret_ref'], properties: { mode: { const: 'proxy' }, secret_ref: { ...words('憑證引用'), type: 'string', maxLength: 30 } } },
    ] },
  },
};
const model = buildFieldModel(form);
const declared = declarationsOf('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'line', schemaRef: 'x.json' }] }, () => form);
const nodes = [{ id: 'open', name: '開單' }, { id: 'inspect', name: '檢驗' }, { id: 'pack', name: '包裝' }];
const nodeIds = new Set(nodes.map(n => n.id));

function Harness({ start = {}, showAll = false, spy, blocked }: { start?: unknown; showAll?: boolean; spy?: (v: unknown) => void; blocked?: (paths: readonly string[]) => void }) {
  const [value, setValue] = useState<unknown>(start);
  return <SettingForm model={model} value={value} nodes={nodes} showAll={showAll} onBlockedChange={blocked} onChange={next => { spy?.(next); setValue(next); }} />;
}
const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)?.[0];
const type = (field: HTMLElement, text: string) => fireEvent.change(field, { target: { value: text } });
const describing = (field: HTMLElement) => (field.getAttribute('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent ?? '');

test('標籤、必填與說明都是表單自己的話；說明與問題的元素以 aria-describedby 關聯到欄位', () => {
  render(<Harness />);
  const limit = screen.getByLabelText(/^上限（必填）/);
  expect(screen.getAllByText('（必填）', { selector: '.required-mark' })).toHaveLength(2);
  expect(describing(limit)).toEqual(['上限的說明', '']);
  expect([...screen.getByLabelText('單位').querySelectorAll('option')].map(o => o.textContent)).toEqual(['請選擇', '公斤', '公克']);
  // Nothing the user reads is a property name, a code or the format's own words.
  expect(document.body.textContent).not.toMatch(/json|ajv|schema|instancePath|secret_ref|oneOf|x-nodeList/i);
});

test('數字與選項的輸入變成值；清空就拿掉那個欄位，不留空字串', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} />);
  type(screen.getByLabelText(/^上限（必填）/), '2.5');
  expect(last(spy)).toEqual({ limit: 2.5 });
  fireEvent.change(screen.getByLabelText('單位'), { target: { value: 'o1' } });
  expect(last(spy)).toEqual({ limit: 2.5, unit: 'g' });
  type(screen.getByLabelText(/^上限（必填）/), '');
  expect(last(spy)).toEqual({ unit: 'g' });
  fireEvent.click(screen.getByLabelText('啟用'));
  expect(last(spy)).toEqual({ unit: 'g', on: true });
});

test('問題在碰過欄位後才顯示，用欄位名稱說明並標 aria-invalid；整份送出時（showAll）一次全顯示', () => {
  render(<Harness start={{ limit: 11 }} />);
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.blur(screen.getByLabelText(/^上限（必填）/));
  expect(screen.getByRole('alert').textContent).toBe('「上限」不可大於 10。');
  expect(screen.getByLabelText(/^上限（必填）/).getAttribute('aria-invalid')).toBe('true');
  cleanup();
  render(<Harness showAll />);
  expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['「上限」必填。', '「連線」必填。']);
});

test('逐字輸入連線字串或 Bearer：上層從頭到尾沒有收到任何秘密的片段；離開欄位時被擋下，上層保持編輯前的值', () => {
  const spy = vi.fn(); const blocked = vi.fn();
  render(<Harness spy={spy} start={{ memo: '正常' }} blocked={blocked} />);
  const memo = screen.getByLabelText('備註') as HTMLInputElement;
  for (const secret of ['postgres://admin:S3cret!@host/db', 'Bearer abcdefghijklmnop', 'password=hunter2']) {
    for (let i = 1; i <= secret.length; i++) type(memo, secret.slice(0, i));
    fireEvent.blur(memo);
  }
  expect(spy).not.toHaveBeenCalled(); // not once: nothing was handed up, so no part of any secret was either
  expect(blocked).toHaveBeenLastCalledWith(['memo']);
  // The reason is in the element the field points to, and what was typed is still there to be corrected.
  expect(describing(memo).join('')).toMatch(/不能填連線字串、密碼或憑證.*沒有保存/);
  expect(memo.value).toBe('password=hunter2');
  expect(memo.getAttribute('aria-invalid')).toBe('true');
  expect(document.querySelectorAll('input[type=password]')).toHaveLength(0);
  type(memo, '改好了'); fireEvent.blur(memo);
  expect(last(spy)).toEqual({ memo: '改好了' });
  expect(blocked).toHaveBeenLastCalledWith([]);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('文字在離開欄位或按 Enter 時才交給上層；打到一半不交', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} />);
  const memo = screen.getByLabelText('備註');
  type(memo, '半'); expect(spy).not.toHaveBeenCalled();
  fireEvent.keyDown(memo, { key: 'Enter' });
  expect(last(spy)).toEqual({ memo: '半' });
  type(memo, '半途'); fireEvent.blur(memo);
  expect(last(spy)).toEqual({ memo: '半途' });
});

test('引用欄位旁說明「只填引用名稱」；不是單純引用的文字不保存，說明在 aria-describedby 指到的元素裡', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} />);
  fireEvent.click(screen.getByLabelText('經代理', { exact: false }));
  expect(last(spy)).toEqual({ connection: { mode: 'proxy' } });
  expect(screen.getByText(/只填外部保管處的引用名稱/)).toBeTruthy();
  const ref = screen.getByLabelText(/憑證引用/);
  expect(ref.getAttribute('type')).toBe('text');
  spy.mockClear();
  type(ref, 'password=abc'); fireEvent.blur(ref);
  expect(spy).not.toHaveBeenCalled();
  expect(describing(ref).join('')).toMatch(/引用名稱只能用/);
  type(ref, 'vault/line-a'); fireEvent.blur(ref);
  expect(last(spy)).toEqual({ connection: { mode: 'proxy', secret_ref: 'vault/line-a' } });
});

test('節點清單只列這條產線的節點，值依產線自己的順序寫，不依勾選先後；沒有排序控制', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} />);
  const group = screen.getByRole('group', { name: /適用節點/ });
  expect(within(group).getAllByRole('checkbox').map(c => c.parentElement?.textContent)).toEqual(['開單', '檢驗', '包裝']);
  fireEvent.click(within(group).getByLabelText('包裝'));
  fireEvent.click(within(group).getByLabelText('開單'));
  expect(last(spy)).toEqual({ applies: ['open', 'pack'] });
  expect(screen.queryByRole('button', { name: /上移|下移|排序|拖/ })).toBeNull();
});

test('已不在這條產線的節點以原始代碼列出；勾選其他節點時不被丟掉，只有使用者自己取消才移除', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} start={{ applies: ['ghost'] }} />);
  const group = screen.getByRole('group', { name: /適用節點/ });
  fireEvent.click(within(group).getByLabelText('包裝'));
  expect(last(spy)).toEqual({ applies: ['pack', 'ghost'] });
  fireEvent.click(within(group).getByLabelText(/ghost/));
  expect(last(spy)).toEqual({ applies: ['pack'] });
});

test('選填的節點清單、群組、清單清空時整個鍵拿掉（不留空陣列或空物件）', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} start={{ applies: ['open'], rows: ['a'], extra: { note: 'x' }, unit: 'kg' }} />);
  fireEvent.click(within(screen.getByRole('group', { name: /適用節點/ })).getByLabelText('開單'));
  expect(last(spy)).toEqual({ rows: ['a'], extra: { note: 'x' }, unit: 'kg' });
  fireEvent.click(screen.getByRole('button', { name: '移除第 1 項' }));
  expect(last(spy)).toEqual({ extra: { note: 'x' }, unit: 'kg' });
  const note = screen.getByLabelText('附註');
  type(note, ''); fireEvent.blur(note);
  expect(last(spy)).toEqual({ unit: 'kg' });
});

test('選項集合以核取框呈現，值依表單自己的選項順序；已不在選項裡的舊值仍列出，不被丟掉', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} start={{ grades: ['C'] }} />);
  fireEvent.click(screen.getByLabelText('乙級'));
  fireEvent.click(screen.getByLabelText('甲級'));
  expect(last(spy)).toEqual({ grades: ['A', 'B', 'C'] });
  fireEvent.click(screen.getByLabelText(/^C/));
  expect(last(spy)).toEqual({ grades: ['A', 'B'] });
});

test('清單可新增與移除，到上限就不能再新增，沒有移動順序的按鈕', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} start={{ rows: ['a', 'b', 'c'] }} />);
  expect((screen.getByRole('button', { name: '新增一項' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '移除第 1 項' }));
  expect(last(spy)).toEqual({ rows: ['b', 'c'] });
  fireEvent.click(screen.getByRole('button', { name: '新增一項' }));
  expect(last(spy)).toEqual({ rows: ['b', 'c', ''] });
  expect(screen.queryByRole('button', { name: /上移|下移|排序/ })).toBeNull();
});

test('刪掉一列時，那一列被擋下的秘密文字跟著消失，不會留在下一列的欄位裡，也不再算擋下', () => {
  const spy = vi.fn(); const blocked = vi.fn();
  render(<Harness spy={spy} start={{ rows: ['a', 'b'] }} blocked={blocked} />);
  const rowInputs = () => screen.getAllByLabelText(/^規格列第/) as HTMLInputElement[];
  type(rowInputs()[0], 'password=hunter2'); fireEvent.blur(rowInputs()[0]);
  expect(blocked).toHaveBeenLastCalledWith(['rows[0]']);
  fireEvent.click(screen.getByRole('button', { name: '移除第 1 項' }));
  expect(last(spy)).toEqual({ rows: ['b'] });
  expect(rowInputs().map(i => i.value)).toEqual(['b']);
  expect(document.body.textContent).not.toMatch(/hunter2/);
  expect(blocked).toHaveBeenLastCalledWith([]);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('切換 oneOf 的做法會清掉另一支的欄位，也清掉在那裡打到一半的字', () => {
  const spy = vi.fn(); const blocked = vi.fn();
  render(<Harness spy={spy} start={{ connection: { mode: 'direct', alias: 'a1' } }} blocked={blocked} />);
  const alias = screen.getByLabelText(/設備別名/) as HTMLInputElement;
  type(alias, 'password=x'); fireEvent.blur(alias);
  expect(blocked).toHaveBeenLastCalledWith(['connection.alias']);
  fireEvent.click(screen.getByLabelText('經代理', { exact: false }));
  expect(last(spy)).toEqual({ connection: { mode: 'proxy' } });
  expect(screen.queryByLabelText(/設備別名/)).toBeNull();
  expect(blocked).toHaveBeenLastCalledWith([]);
  fireEvent.click(screen.getByLabelText('直連', { exact: false }));
  expect((screen.getByLabelText(/設備別名/) as HTMLInputElement).value).toBe('');
});

test('非 ASCII 的欄位名稱不會產生重複的 id（上限（日）與下限（日）各有各的）', () => {
  render(<Harness />);
  const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const input of document.querySelectorAll('.setting-field input, .setting-field select')) expect(document.querySelectorAll(`label[for="${CSS.escape(input.id)}"]`).length, input.id).toBe(1);
});

test('長度照碼位算：一個擴充區字元是一個字；輸入框不自行截斷', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} showAll />);
  const short = screen.getByLabelText('代號') as HTMLInputElement;
  expect(short.hasAttribute('maxlength')).toBe(false);
  type(short, '\u{20000}\u{20001}'); fireEvent.blur(short);
  expect(screen.queryByText(/「代號」最多/)).toBeNull();
  type(short, '\u{20000}\u{20001}\u{20002}'); fireEvent.blur(short);
  expect(screen.getByText('「代號」最多 2 個字。')).toBeTruthy();
});

test('載入時帶有樣板已不使用的內容：明講並說儲存時會移除，不靜默', () => {
  render(<Harness start={{ limit: 2, connection: { mode: 'proxy', alias: 'old', secret_ref: 'vault/a' }, legacy: 1 }} />);
  expect(screen.getByRole('status').textContent).toBe('這份設定有樣板已不使用的內容：連線的「alias」、「legacy」。儲存時會移除。');
});

test('值整個不是物件時，根層的問題顯示得出來', () => {
  render(<Harness start="壞的" showAll />);
  expect(screen.getAllByRole('alert').map(a => a.textContent)).toContain('「超規擋站」的內容不完整。');
});

test('從畫面填出來的值，通過系統自己的檢查（值格式的 check 沒有問題），不只是 fieldErrors 自己同意自己', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} />);
  type(screen.getByLabelText(/^上限（必填）/), '3');
  fireEvent.click(screen.getByLabelText('直連', { exact: false }));
  const alias = screen.getByLabelText(/設備別名/);
  type(alias, 'press-1'); fireEvent.blur(alias);
  fireEvent.click(within(screen.getByRole('group', { name: /適用節點/ })).getByLabelText('檢驗'));
  expect(last(spy)).toEqual({ limit: 3, connection: { mode: 'direct', alias: 'press-1' }, applies: ['inspect'] });
  expect(declared[0].check(last(spy))).toEqual([]);
  expect(fieldErrors(model, last(spy), nodeIds)).toEqual([]);
});

test('兩支都有同名欄位時，切換後打到一半的字不會帶到另一支', () => {
  const twin = buildFieldModel({ ...words('根'), type: 'object', properties: { c: { ...words('做法'), oneOf: [
    { ...words('甲'), type: 'object', required: ['m'], properties: { m: { const: 'a' }, note: { ...words('附註'), type: 'string' } } },
    { ...words('乙'), type: 'object', required: ['m'], properties: { m: { const: 'b' }, note: { ...words('附註'), type: 'string' } } },
  ] } } });
  function Twin() { const [v, setV] = useState<unknown>({ c: { m: 'a' } }); return <SettingForm model={twin} value={v} nodes={[]} onChange={setV} />; }
  render(<Twin />);
  type(screen.getByLabelText('附註'), '打到一半');
  fireEvent.click(screen.getByLabelText('乙', { exact: false }));
  expect((screen.getByLabelText('附註') as HTMLInputElement).value).toBe('');
});

// Codex review of S2. A choice may legitimately have '' among its options, so '請選擇' must not be told apart by the empty string.
test('選項裡有合法的空字串：載入空字串只選到那個選項；選回「請選擇」移除欄位，不是寫入空字串', () => {
  const m = buildFieldModel({ ...words('根'), type: 'object', properties: { u: { ...words('單位'), type: 'string', enum: ['', 'A'], 'x-enumLabels': { '': '不指定', A: '甲' } } } });
  const spy = vi.fn();
  function Pick() { const [v, setV] = useState<unknown>({ u: '' }); return <SettingForm model={m} value={v} nodes={[]} onChange={n => { spy(n); setV(n); }} />; }
  render(<Pick />);
  const select = screen.getByLabelText('單位') as HTMLSelectElement;
  expect([...select.options].filter(o => o.selected).map(o => o.textContent)).toEqual(['不指定']);
  fireEvent.change(select, { target: { value: select.options[0].value } }); // 請選擇
  expect(last(spy)).toEqual({});
  expect([...select.options].filter(o => o.selected).map(o => o.textContent)).toEqual(['請選擇']);
  fireEvent.change(select, { target: { value: [...select.options].find(o => o.textContent === '不指定')!.value } });
  expect(last(spy)).toEqual({ u: '' });
  fireEvent.change(select, { target: { value: [...select.options].find(o => o.textContent === '甲')!.value } });
  expect(last(spy)).toEqual({ u: 'A' });
});

test('選項集合載入了已失效的值：錯誤顯示在集合上（showAll），核取框所在的群組標為無效', () => {
  render(<Harness start={{ grades: ['C'] }} showAll />);
  const box = screen.getByRole('group', { name: /等級/ });
  expect(within(box).getAllByRole('alert').map(a => a.textContent).join('')).toMatch(/等級/);
  expect(box.getAttribute('aria-invalid')).toBe('true');
  expect(describing(box).join('')).toMatch(/等級/);
});
