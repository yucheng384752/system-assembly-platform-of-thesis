// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { buildFieldModel } from '../../../libs/line-profile/fieldModel';
import { fieldErrors } from '../../../libs/line-profile/fieldValue';
import { SettingForm } from './SettingForm';

// D264. Why: the user fills a setting template in on this screen, so what matters is what the user sees (their own words, a reason next to the field),
// what the screen will not do (offer order, keep a secret), and that what comes out is a value the system accepts. Fictional forms (M01).
afterEach(cleanup);
const words = (title: string) => ({ title, description: `${title}的說明` });
const form = {
  ...words('超規擋站'), type: 'object', additionalProperties: false, required: ['limit', 'connection'],
  properties: {
    limit: { ...words('上限'), type: 'number', minimum: 1, maximum: 10 },
    unit: { ...words('單位'), type: 'string', enum: ['kg', 'g'], 'x-enumLabels': { kg: '公斤', g: '公克' } },
    memo: { ...words('備註'), type: 'string', maxLength: 20 },
    on: { ...words('啟用'), type: 'boolean' },
    applies: { ...words('適用節點'), type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true },
    grades: { ...words('等級'), type: 'array', uniqueItems: true, items: { type: 'string', enum: ['A', 'B'], 'x-enumLabels': { A: '甲級', B: '乙級' } } },
    rows: { ...words('規格列'), type: 'array', maxItems: 2, items: { type: 'object', required: ['name'], properties: { name: { ...words('名稱'), type: 'string', minLength: 1 } } } },
    connection: { ...words('連線'), oneOf: [
      { ...words('直連'), type: 'object', required: ['mode', 'alias'], properties: { mode: { const: 'direct' }, alias: { ...words('設備別名'), type: 'string', minLength: 1 } } },
      { ...words('經代理'), type: 'object', required: ['mode', 'secret_ref'], properties: { mode: { const: 'proxy' }, secret_ref: { ...words('憑證引用'), type: 'string', maxLength: 30 } } },
    ] },
  },
};
const model = buildFieldModel(form);
const nodes = [{ id: 'open', name: '開單' }, { id: 'inspect', name: '檢驗' }, { id: 'pack', name: '包裝' }];

function Harness({ start = {}, showAll = false, spy }: { start?: unknown; showAll?: boolean; spy?: (v: unknown) => void }) {
  const [value, setValue] = useState<unknown>(start);
  return <SettingForm model={model} value={value} nodes={nodes} idPrefix="t" showAll={showAll} onChange={next => { spy?.(next); setValue(next); }} />;
}
const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)?.[0];

test('標籤、必填與說明都是表單自己的話，說明以 aria-describedby 關聯到欄位', () => {
  render(<Harness />);
  const limit = screen.getByLabelText(/上限/);
  expect(screen.getAllByText('（必填）', { selector: '.required-mark' })).toHaveLength(2);
  expect(limit.getAttribute('aria-describedby')).toContain('t-limit-help');
  expect(document.getElementById('t-limit-help')?.textContent).toBe('上限的說明');
  expect(screen.getByLabelText('單位')).toBeTruthy();
  expect([...screen.getByLabelText('單位').querySelectorAll('option')].map(o => o.textContent)).toEqual(['請選擇', '公斤', '公克']);
  // Nothing the user reads is a property name, a code or the format's own words.
  expect(document.body.textContent).not.toMatch(/json|ajv|schema|instancePath|secret_ref|oneOf|x-nodeList/i);
});

test('數字與選項的輸入變成值；清空就拿掉那個欄位，不留空字串', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} />);
  fireEvent.change(screen.getByLabelText(/上限/), { target: { value: '2.5' } });
  expect(last(spy)).toEqual({ limit: 2.5 });
  fireEvent.change(screen.getByLabelText('單位'), { target: { value: 'g' } });
  expect(last(spy)).toEqual({ limit: 2.5, unit: 'g' });
  fireEvent.change(screen.getByLabelText(/上限/), { target: { value: '' } });
  expect(last(spy)).toEqual({ unit: 'g' });
  fireEvent.click(screen.getByLabelText('啟用'));
  expect(last(spy)).toEqual({ unit: 'g', on: true });
});

test('問題在碰過欄位後才顯示，用欄位名稱說明並標 aria-invalid；整份送出時（showAll）一次全顯示', () => {
  render(<Harness start={{ limit: 11 }} />);
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.blur(screen.getByLabelText(/上限/));
  expect(screen.getByRole('alert').textContent).toBe('「上限」不可大於 10。');
  expect(screen.getByLabelText(/上限/).getAttribute('aria-invalid')).toBe('true');
  cleanup();
  render(<Harness showAll />);
  expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['「上限」必填。', '「連線」必填。']);
});

test('疑似秘密值的文字當場擋下，不交給上層保存，畫面說明原因；沒有任何密碼輸入框', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} start={{ memo: '正常' }} />);
  const memo = screen.getByLabelText('備註') as HTMLInputElement;
  fireEvent.change(memo, { target: { value: 'postgres://u:pw@host/db' } });
  expect(spy).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toMatch(/不能填連線字串、密碼或憑證.*沒有保存/);
  fireEvent.change(memo, { target: { value: '改好了' } });
  expect(last(spy)).toEqual({ memo: '改好了' });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(document.querySelectorAll('input[type=password]')).toHaveLength(0);
});

test('引用欄位旁說明「只填引用名稱」；不是單純引用的文字不保存', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} />);
  fireEvent.click(screen.getByLabelText('經代理', { exact: false }));
  expect(last(spy)).toEqual({ connection: { mode: 'proxy' } });
  expect(screen.getByText(/只填外部保管處的引用名稱/)).toBeTruthy();
  const ref = screen.getByLabelText(/憑證引用/);
  expect(ref.getAttribute('type')).toBe('text');
  spy.mockClear();
  fireEvent.change(ref, { target: { value: 'password=abc' } });
  expect(spy).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toMatch(/引用名稱只能用/);
  fireEvent.change(ref, { target: { value: 'vault/line-a' } });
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

test('已不在這條產線的節點仍列出並可取消，不被靜默丟掉', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} start={{ applies: ['open', 'ghost'] }} />);
  const stale = screen.getByLabelText(/ghost/);
  expect(stale).toBeTruthy();
  fireEvent.click(stale);
  expect(last(spy)).toEqual({ applies: ['open'] });
});

test('選項集合（有限選項的清單）以核取框呈現，值依表單自己的選項順序', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} />);
  fireEvent.click(screen.getByLabelText('乙級'));
  fireEvent.click(screen.getByLabelText('甲級'));
  expect(last(spy)).toEqual({ grades: ['A', 'B'] });
});

test('清單可新增與移除，到上限就不能再新增，沒有移動順序的按鈕；移除的是點到的那一項', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} start={{ rows: [{ name: 'a' }, { name: 'b' }] }} />);
  expect((screen.getByRole('button', { name: '新增一項' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '移除第 1 項' }));
  expect(last(spy)).toEqual({ rows: [{ name: 'b' }] });
  fireEvent.click(screen.getByRole('button', { name: '新增一項' }));
  expect(last(spy)).toEqual({ rows: [{ name: 'b' }, {}] });
  expect(screen.queryByRole('button', { name: /上移|下移|排序/ })).toBeNull();
});

test('切換 oneOf 的做法會清掉另一支的欄位，只留判別欄位', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} start={{ connection: { mode: 'direct', alias: 'a1' } }} />);
  expect((screen.getByLabelText(/設備別名/) as HTMLInputElement).value).toBe('a1');
  fireEvent.click(screen.getByLabelText('經代理', { exact: false }));
  expect(last(spy)).toEqual({ connection: { mode: 'proxy' } });
  expect(screen.queryByLabelText(/設備別名/)).toBeNull();
});

test('從畫面填出來的值，通過同一份檢查（與 fieldErrors 一致，沒有問題）', () => {
  const spy = vi.fn();
  render(<Harness spy={spy} />);
  fireEvent.change(screen.getByLabelText(/上限/), { target: { value: '3' } });
  fireEvent.click(screen.getByLabelText('直連', { exact: false }));
  fireEvent.change(screen.getByLabelText(/設備別名/), { target: { value: 'press-1' } });
  fireEvent.click(within(screen.getByRole('group', { name: /適用節點/ })).getByLabelText('檢驗'));
  expect(last(spy)).toEqual({ limit: 3, connection: { mode: 'direct', alias: 'press-1' }, applies: ['inspect'] });
  expect(fieldErrors(model, last(spy), new Set(nodes.map(n => n.id)))).toEqual([]);
});
