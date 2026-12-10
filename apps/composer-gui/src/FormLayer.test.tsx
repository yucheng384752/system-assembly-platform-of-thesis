// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WorkflowCanvas } from './WorkflowCanvas';
import { emptyGraph, type AovGraphDocument } from './workflowGraph';
import { addTool, startLogic } from './testNav';
afterEach(cleanup);
let current = emptyGraph;
function Editor() {
  const [doc, setDoc] = useState<AovGraphDocument>(emptyGraph); current = doc;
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
  expect(screen.getAllByRole('status').map(s => s.textContent).join('')).toContain('唯一鍵');
});
