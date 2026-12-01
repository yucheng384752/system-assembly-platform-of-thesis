// @vitest-environment jsdom
import { StrictMode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StepShell, steps } from './StepShell';
afterEach(cleanup);
test('step buttons expose current and confirmed state and focus the sole h1', () => {
  render(<StrictMode><StepShell renderStep={step => <p>內容 {step}</p>} /></StrictMode>);
  // Initial load must not steal focus, otherwise the first Tab skips the skip link and step navigation.
  expect(document.activeElement).toBe(document.body);
  expect(screen.getByRole('link', { name: '跳到主要內容' }).getAttribute('href')).toBe('#main-content');
  expect(screen.getByRole('main')).toBeTruthy();
  // Every step is required since the Workflow became the entry point (D17, D30); none is labelled 選填.
  expect(screen.getAllByRole('button', { name: /待確認$/ })).toHaveLength(5);
  expect(screen.queryByText('選填')).toBeNull();
  // Pending state is still announced even though the stepper only shows it visually as an empty circle.
  const first = screen.getByRole('button', { name: '01 流程畫布 待確認' });
  expect(first.getAttribute('aria-current')).toBe('step');
  // Step buttons are plain Tab stops; arrow keys must not switch steps (G02: they only worked once because focus left the nav).
  first.focus(); fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(first.getAttribute('aria-current')).toBe('step');
  fireEvent.click(screen.getByRole('button', { name: /03 功能選配/ }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(steps[2].title);
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  expect(first.hasAttribute('aria-current')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '確認並繼續' }));
  // Confirmed = check mark plus visible text, never the icon alone (the number stays in the accessible name).
  const confirmed = screen.getByRole('button', { name: '03 功能選配 已確認' });
  expect(confirmed.querySelector('.step-state')?.textContent).toBe('已確認');
  // Last step says 確認本步驟 because there is nothing to continue to.
  fireEvent.click(screen.getByRole('button', { name: /05 輸出/ }));
  expect(screen.getByRole('button', { name: '確認本步驟' })).toBeTruthy();
});
test('a step with validation errors cannot be marked confirmed, so "已確認" never hides broken content', () => {
  let error = '請填寫表單名稱。';
  const { rerender } = render(<StepShell stepError={step => step === 0 ? error : ''} renderStep={step => <p>內容 {step}</p>} />);
  const confirm = screen.getByRole('button', { name: '確認並繼續' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toContain('請填寫表單名稱');
  error = '';
  rerender(<StepShell stepError={step => step === 0 ? error : ''} renderStep={step => <p>內容 {step}</p>} />);
  fireEvent.click(screen.getByRole('button', { name: '確認並繼續' }));
  expect(screen.getByRole('button', { name: '01 流程畫布 已確認' })).toBeTruthy();
});
// Scan item 7: the mark must not outlive the content it vouched for. Confirm, then break the step (as deleting a required
// line on the canvas would): the mark goes at once, and fixing the content does not bring it back without a new confirmation.
test('a confirmed step whose content becomes invalid loses "已確認" and needs confirming again', () => {
  let error = '';
  const view = () => <StepShell stepError={step => step === 0 ? error : ''} renderStep={step => <p>內容 {step}</p>} />;
  const { rerender } = render(view());
  fireEvent.click(screen.getByRole('button', { name: '確認並繼續' }));
  expect(screen.getByRole('button', { name: '01 流程畫布 已確認' })).toBeTruthy();
  error = '流程缺少必要連線。';
  rerender(view());
  expect(screen.getByRole('button', { name: '01 流程畫布 待確認' })).toBeTruthy();
  expect(screen.queryByText('已確認')).toBeNull();
  error = '';
  rerender(view());
  expect(screen.getByRole('button', { name: '01 流程畫布 待確認' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /01 流程畫布/ }));
  expect(screen.getByRole('status').textContent).not.toContain('已確認本步驟');
});
// A later step was confirmed on top of the earlier one, so it goes with it; an earlier step that is still valid keeps its mark.
test('when a confirmed step becomes invalid, the later confirmed steps lose "已確認" too and stay pending after the fix', () => {
  let error = '';
  const view = () => <StepShell stepError={step => step === 1 ? error : ''} renderStep={step => <p>內容 {step}</p>} />;
  const { rerender } = render(view());
  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: '確認並繼續' }));
  expect(screen.getByRole('button', { name: '03 功能選配 已確認' })).toBeTruthy();
  error = '節點細項尚未填完。';
  rerender(view());
  expect(screen.getByRole('button', { name: '01 流程畫布 已確認' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '02 節點細項 待確認' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '03 功能選配 待確認' })).toBeTruthy();
  error = '';
  rerender(view());
  expect(screen.getByRole('button', { name: '03 功能選配 待確認' })).toBeTruthy();
});
