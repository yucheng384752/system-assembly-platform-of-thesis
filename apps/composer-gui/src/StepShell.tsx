import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icons';

export interface StepInfo { number: string; title: string; lead: string; hint: string }
// The Workflow is the configuration entry point and every step is required (D17, D30).
export const steps: StepInfo[] = [
  { number: '01', title: '流程畫布', lead: '建立節點、標準表單與關聯，設定先後順序及子流程。', hint: '請使用職務名稱，勿填個資。' },
  { number: '02', title: '節點細項', lead: '設定每個節點處理的物料、倉位，以及入庫或出庫的方向。', hint: '尚未設定的節點不會擋下本步驟，但轉成專案時會被指出。' },
  { number: '03', title: '功能選配', lead: '確認流程所需功能，調整其他選配與畫面設定。', hint: '目前為設定與模擬預覽。' },
  { number: '04', title: '參數設定', lead: '設定批號格式、產品與初始檢驗規格。', hint: '變更會同步影響模擬與下載設定。' },
  { number: '05', title: '輸出', lead: '把設定打包成設定交付包，交給發行端建置系統包；客戶現場只收發行端簽章後的單一系統包。', hint: '個別的流程規格與系統設定檔放在「進階」，用來重新載入設定。' },
];
// stepError: a non-empty message blocks confirming that step until the content is fixed.
export function StepShell({ renderStep, stepError = () => '' }: { renderStep: (step: number, navigate: (step: number) => void) => ReactNode; stepError?: (step: number) => string }) {
  const [step, setStep] = useState(0);
  const [confirmed, setConfirmed] = useState<number[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const error = stepError(step);
  // A confirmation lasts only while the step's content stays valid: once a step shows an error it is no longer confirmed,
  // and it stays unconfirmed after the error is fixed until the user confirms it again. Later steps were confirmed on top of
  // it (03 功能選配 is derived from the 01 flow), so a confirmed step turning invalid also drops every later confirmation.
  const broken = steps.flatMap((_, index) => stepError(index) ? [index] : []);
  const firstLost = Math.min(...confirmed.filter(index => broken.includes(index)));
  const completed = confirmed.filter(index => !broken.includes(index) && index < firstLost);
  useEffect(() => { if (completed.length !== confirmed.length) setConfirmed(completed); }, [completed, confirmed]);
  const current = steps[step];
  const shown = useRef(step);
  // Focus moves only on step change (not on load, nor on StrictMode effect replay) so the first Tab reaches the skip link.
  useEffect(() => { if (shown.current !== step) { shown.current = step; heading.current?.focus(); } }, [step]);
  return <>
    <a className="skip-link" href="#main-content">跳到主要內容</a>
    <header className="topbar">
      <nav aria-label="組裝步驟"><ol className="stepper">{steps.map((info, index) => {
        const done = completed.includes(index);
        return <li key={info.number}><button aria-current={index === step ? 'step' : undefined} onClick={() => setStep(index)}>
          <span className={done ? 'step-number done' : 'step-number'}>{done ? <><Icon name="check" /><span className="visually-hidden">{info.number}</span></> : info.number}</span>
          {' '}<span className="step-name">{info.title}</span>{' '}
          {done ? <span className="step-state">已確認</span> : <span className="visually-hidden">待確認</span>}
        </button></li>;
      })}</ol></nav>
    </header>
    <main id="main-content" tabIndex={-1} className={step === 0 ? 'main-wide' : undefined}>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{current.title}</h1>
      </div>
      <p className="lead">{current.lead}</p>
      <div className="step-content" key={step}>{renderStep(step, setStep)}</div>
      <footer className="step-actions">
        <p id="step-status" role="status"><Icon name={error ? 'warning' : 'info'} />{error ? `尚無法確認本步驟：${error}` : completed.includes(step) ? '已確認本步驟；修改後請再次確認。' : current.hint}</p>
        {step > 0 && <button onClick={() => setStep(step - 1)}>上一步</button>}
        <button className="primary" disabled={Boolean(error)} aria-describedby="step-status" onClick={() => { setConfirmed(previous => [...new Set([...previous, step])]); if (step < steps.length - 1) setStep(step + 1); }}>{step < steps.length - 1 ? '確認並繼續' : '確認本步驟'}</button>
      </footer>
    </main>
  </>;
}
