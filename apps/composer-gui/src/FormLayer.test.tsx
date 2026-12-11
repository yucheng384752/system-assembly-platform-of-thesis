// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { WorkflowCanvas } from './WorkflowCanvas';
import { emptyGraph, listToGraph, type AovGraphDocument } from './workflowGraph';
import { addRelation } from './relations';
import { InspectionBindings, type InspectionBinding } from './InspectionBindings';
import { addTool, startLogic } from './testNav';
afterEach(cleanup);
let current = emptyGraph;
function Editor({ initial = emptyGraph }: { initial?: AovGraphDocument }) {
  const [doc, setDoc] = useState<AovGraphDocument>(initial); current = doc;
  const [path, setPath] = useState<string[]>([]);
  return <WorkflowCanvas value={doc} onChange={setDoc} path={path} onPathChange={setPath} />;
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
function withFields(count = 2) {
  render(<Editor />); startLogic(); addTool('建立表單'); click('新增空白表單');
  for (let i = 0; i < count; i++) click('新增欄位');
}
const NOTE = '發布後不能增減明細';

// D255: a field is in the record layer unless the person says it is one of the rows under a record. Why: the delivered form
// (and the uploaded rows) are built from this setting, so it must reach the document and keep the key rules.
test('a field is a record field until set to item, and the setting reaches the flow document', () => {
  withFields();
  expect((screen.getByLabelText('欄位 2 層') as HTMLSelectElement).value).toBe('record');
  fireEvent.change(screen.getByLabelText('欄位 2 層'), { target: { value: 'item' } });
  expect(current.forms[0].fields.map(f => f.layer)).toEqual([undefined, 'item']);
  fireEvent.change(screen.getByLabelText('欄位 2 層'), { target: { value: 'record' } });
  expect('layer' in current.forms[0].fields[1]).toBe(false);
});

test('an item field cannot be an identifying field: setting the layer clears the key and the box is disabled', () => {
  withFields();
  fireEvent.click(screen.getByLabelText('欄位 2 識別欄位'));
  expect(current.forms[0].fields[1].isKey).toBe(true);
  fireEvent.change(screen.getByLabelText('欄位 2 層'), { target: { value: 'item' } });
  expect(current.forms[0].fields[1].isKey).toBe(false);
  expect((screen.getByLabelText('欄位 2 識別欄位') as HTMLInputElement).disabled).toBe(true);
});

test('the warning that items cannot be added or removed after publishing shows only when a field is an item', () => {
  withFields();
  expect(screen.queryByText(new RegExp(NOTE))).toBeNull();
  fireEvent.change(screen.getByLabelText('欄位 2 層'), { target: { value: 'item' } });
  expect(screen.getByText(new RegExp(NOTE))).toBeTruthy();
});

test('a form with item fields but no identifying record field is told what is missing', () => {
  withFields();
  fireEvent.change(screen.getByLabelText('欄位 2 層'), { target: { value: 'item' } });
  expect(screen.getAllByRole('status').map(s => s.textContent).join('')).toContain('識別欄位');
});

// Why: the installation publishes the forms first and applies the relations after, and published items cannot be added or removed.
// A field a relation uses has to stay in the record layer, so the Composer refuses the change instead of leaving it to the system.
const textField = (id: string, name: string, isKey = false) => ({ id, name, type: 'text' as const, required: false, isKey });
function related() {
  const base = listToGraph({ format: 'composer-aov-list', version: 3, steps: [
    { id: 'step-1', name: '收料', when: '', owner: '', formIds: ['form-1'], actions: [] },
    { id: 'step-2', name: '檢驗', when: '', owner: '', formIds: ['form-2'], actions: [] }],
  forms: [{ id: 'form-1', name: '收料單', fields: [textField('field-1', '批號', true), textField('field-2', '備註')] },
    { id: 'form-2', name: '檢驗單', fields: [textField('field-1', '批號', true)] }], relations: [] }).value;
  render(<Editor initial={addRelation(base, { from: { formId: 'form-1', fieldId: 'field-1' }, to: { formId: 'form-2', fieldId: 'field-1' } }, 'user')} />);
  click(/^開啟：/); click('收料');
}
const setLayer = (n: number, value: 'item' | 'record', scope: Pick<typeof screen, 'getByLabelText'> = screen) => fireEvent.change(scope.getByLabelText(`欄位 ${n} 層`), { target: { value } });
const statuses = (scope: Pick<typeof screen, 'queryAllByRole'> = screen) => scope.queryAllByRole('status').map(s => s.textContent ?? '').join('|');
const REFUSED = '已被表單關聯使用';

test('a field a relation uses cannot be set to item, and says why; any other field can', () => {
  related();
  setLayer(1, 'item');
  expect('layer' in current.forms[0].fields[0]).toBe(false);
  expect(statuses()).toContain(REFUSED);
  setLayer(2, 'item');
  expect(current.forms[0].fields[1].layer).toBe('item');
});

// Why: the full-screen dialog shows the table and the buttons, so a message left outside it is never seen by the person who just
// changed a setting there (the select falls back and nothing says why).
test('the refusal and the missing-identifier message are shown inside the full-screen dialog', () => {
  related();
  click('展開全螢幕');
  const box = screen.getByRole('dialog', { name: '欄位設定' });
  setLayer(1, 'item', within(box));
  expect(statuses(within(box))).toContain(REFUSED);
  expect((within(box).getByLabelText('欄位 1 層') as HTMLSelectElement).value).toBe('record');
  // Field 2 as item while field 1 is no longer the only identifier: take the identifier away first.
  fireEvent.click(within(box).getByLabelText('欄位 1 識別欄位'));
  setLayer(2, 'item', within(box));
  expect(statuses(within(box))).toContain('至少有一個識別欄位是紀錄欄位');
});

// Why: a message that stays after its cause is gone, or that replaces another one, tells the person something false or hides what they
// still have to fix.
test('the refusal never hides another message of the form, goes when the relation is removed, and goes when something else is set', () => {
  related();
  // Field 2 named like field 1 first: the form's own message shows, then the refusal comes next to it, neither replacing the other.
  fireEvent.change(screen.getByLabelText('欄位 2 名稱'), { target: { value: '批號' } });
  setLayer(1, 'item');
  expect(statuses()).toContain('欄位名稱不能重複');
  expect(statuses()).toContain(REFUSED);
  fireEvent.change(screen.getByLabelText('欄位 2 名稱'), { target: { value: '備註' } });
  expect(statuses(), 'operating another field puts the refusal away').not.toContain(REFUSED);
  setLayer(1, 'item');
  expect(statuses()).toContain(REFUSED);
  click(/^移除關聯 /); click('確認移除關聯');
  expect(statuses(), 'the cause is gone').not.toContain(REFUSED);
});

// Why: the dialog is as wide as its table (D88). A message that counts towards that width made the table 390px wider the moment the
// note appeared, and the select the person had just used moved out from under the pointer. jsdom has no layout, so what can be held is
// that the messages sit in a box the stylesheet takes out of the width, and that the stylesheet does so.
test('the layer messages are in a box that does not count towards the width of the dialog', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(import.meta.dirname + '/style.css', 'utf8');
  expect(/\.layer-messages\s*\{[^}]*contain:\s*inline-size/.test(css)).toBe(true);
  expect(/\.modal-backdrop:has\(\.field-table-wrap\)\s*\{[^}]*place-items:\s*start center/.test(css)).toBe(true);
  expect(/\.modal-backdrop:has\(\.field-table-wrap\) \.modal-body\s*\{[^}]*scrollbar-gutter:\s*stable/.test(css)).toBe(true);
  related();
  setLayer(2, 'item');
  expect(document.querySelector('.layer-messages')?.textContent).toContain(NOTE);
});

test('the layer messages do not sit above the table, so the select the person just used stays where it was', () => {
  related();
  const table = screen.getByRole('region', { name: '欄位設定' });
  const above = (el: Element) => !!(table.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
  const shown = (pattern: RegExp) => { const found = screen.queryAllByRole('status').filter(s => pattern.test(s.textContent ?? '')); expect(found).toHaveLength(1); return found[0]; };
  setLayer(1, 'item');
  expect(above(shown(/已被表單關聯使用/))).toBe(false);
  fireEvent.click(screen.getByLabelText('欄位 1 識別欄位'));
  setLayer(2, 'item');
  expect(above(shown(/識別欄位是紀錄欄位/))).toBe(false);
});

// Why: only the select's `disabled` keeps an item field from being chosen by hand; the message of the refused relation comes later.
test('an item field is listed in the manual relation menu but cannot be chosen', () => {
  related();
  setLayer(2, 'item');
  fireEvent.change(screen.getByLabelText('上游表單'), { target: { value: 'form-1' } });
  const options = [...(screen.getByLabelText('上游欄位') as HTMLSelectElement).options];
  const item = options.find(o => o.textContent?.includes('備註'))!;
  expect(item.disabled).toBe(true);
  expect(item.textContent).toContain('明細欄位，不能用來關聯');
  expect(options.find(o => o.textContent?.includes('批號'))!.disabled).toBe(false);
});

// Why: the parameter settings bind a product's inspection value to one field. An item field has a value on every row under the record,
// so the binding would no longer name one number. The settings live outside the canvas, so the editor is told which fields are bound.
function boundTo(bindings: InspectionBinding[]) {
  const doc = listToGraph({ format: 'composer-aov-list', version: 3, steps: [{ id: 'step-1', name: '收料', when: '', owner: '', formIds: ['form-1'], actions: [] }],
    forms: [{ id: 'form-1', name: '收料單', fields: [textField('field-1', '批號', true), textField('field-2', '厚度'), textField('field-3', '卷號')] }], relations: [] }).value;
  const view = (list: InspectionBinding[]) => <InspectionBindings.Provider value={list}><Editor initial={doc} /></InspectionBindings.Provider>;
  const result = render(view(bindings));
  click(/^開啟：/); click('收料');
  return (list: InspectionBinding[]) => result.rerender(view(list));
}

test('a field a product is bound to cannot be set to item, the message names the product, and it goes when the binding goes', () => {
  const bind = boundTo([{ formId: 'form-1', fieldId: 'field-2', product: '產品甲', productId: 'A1' }]);
  setLayer(2, 'item');
  expect('layer' in current.forms[0].fields[1]).toBe(false);
  expect(statuses()).toContain('已被產品「產品甲」的檢驗規格綁定');
  setLayer(3, 'item');
  expect(current.forms[0].fields[2].layer).toBe('item');
  setLayer(2, 'item');
  expect(statuses()).toContain('已被產品「產品甲」的檢驗規格綁定');
  bind([]);
  expect(statuses()).not.toContain('檢驗規格綁定');
  setLayer(2, 'item');
  expect(current.forms[0].fields[1].layer).toBe('item');
});

test('the binding message is below the table like the other layer messages, and is shown in the full-screen dialog', () => {
  boundTo([{ formId: 'form-1', fieldId: 'field-2', product: '產品甲', productId: 'A1' }]);
  const table = screen.getByRole('region', { name: '欄位設定' });
  setLayer(2, 'item');
  const message = screen.getAllByRole('status').find(s => /檢驗規格綁定/.test(s.textContent ?? ''))!;
  expect(table.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(message.closest('.layer-messages')).not.toBeNull();
  click('展開全螢幕');
  const box = screen.getByRole('dialog', { name: '欄位設定' });
  setLayer(2, 'item', within(box));
  expect(statuses(within(box))).toContain('檢驗規格綁定');
});

// Why: ids freed by a deletion are given out again to the next new field, so a binding left behind would quietly move to a field that has
// nothing to do with the product. The person is told before deleting, as for a relation.
test('deleting a field or a form a product is bound to lists that product in the confirmation', () => {
  boundTo([{ formId: 'form-1', fieldId: 'field-2', product: '產品甲', productId: 'A1' }]);
  click('刪除欄位 3');
  expect(screen.getByRole('region', { name: '確認刪除表單內容' }).textContent).not.toContain('產品檢驗規格');
  click('取消刪除表單內容');
  click('刪除欄位 2');
  expect(screen.getByRole('region', { name: '確認刪除表單內容' }).textContent).toContain('產品檢驗規格：產品「產品甲」的檢驗欄位會失效');
  click('取消刪除表單內容');
  click('刪除此表單');
  expect(screen.getByRole('region', { name: '確認刪除表單內容' }).textContent).toContain('產品「產品甲」');
});

// Why: the settings allow two products to share a name, or to have none yet, and to be bound to the same field. Both lines have to be
// listed, and the list must not give React two children with one key.
test('two products with the same name on one field are both listed in the delete confirmation, without a duplicate key', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  boundTo([{ formId: 'form-1', fieldId: 'field-2', product: '', productId: 'A1' }, { formId: 'form-1', fieldId: 'field-2', product: '', productId: 'A2' },
    { formId: 'form-1', fieldId: 'field-2', product: '產品甲', productId: 'B1' }, { formId: 'form-1', fieldId: 'field-2', product: '產品甲', productId: 'B2' }]);
  click('刪除欄位 2');
  const items = within(screen.getByRole('region', { name: '確認刪除表單內容' })).getAllByRole('listitem').map(li => li.textContent);
  expect(items).toHaveLength(4);
  expect(items.filter(text => text?.includes('產品「（未命名）」'))).toHaveLength(2);
  expect(items.filter(text => text?.includes('產品「產品甲」'))).toHaveLength(2);
  expect(errors.mock.calls.map(call => String(call[0]) + String(call[1] ?? '')).filter(text => /same key|unique "key"/.test(text))).toEqual([]);
  errors.mockRestore();
});
