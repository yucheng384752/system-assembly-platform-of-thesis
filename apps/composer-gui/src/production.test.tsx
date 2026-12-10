// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { emptyProduction, productionErrors, sampleBatch, type ProductionSettings } from '../../../libs/ui-runtime/production';
import { exportRecipe, importRecipe } from '../../../libs/ui-runtime/recipe';
import { definitions, kits, sources } from './fixtures';
import { addCanvasNode, addChildGraph, addFactory, addLogic, connectCanvasNodes, patchCanvasNode } from './canvasEditing';
import { addIndustryTemplate, industryTemplates } from './industryTemplates';
import { ProductionPage, productionBindings } from './ProductionPage';
import { OutputPage } from './OutputPage';
import { emptySimulation, simulationFieldError, type SimulationSession } from './simulation';
import { WorkflowSimulation } from './WorkflowSimulation';
import { emptyGraph, exportAovGraph, integrityErrors, MAX_NODES, type AovGraphDocument } from './workflowGraph';
import { App, initialRecipe } from './App';
import { openFlow } from './testNav';
import type { FormField } from './localData';
import type { Recipe } from '../../../libs/ui-runtime/types';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const good: ProductionSettings = {
  version: 1,
  formats: [{ id: 'f1', name: '標準', pattern: '{產品}-{日期}-{流水號}' }],
  defaultFormatId: 'f1',
  products: [{ id: 'p1', name: '產品甲', formatId: 'f1', formId: 'form-1', fieldId: 'field-1', lower: 1, upper: 5, unit: 'mm' }],
};
const field = (patch: Partial<FormField>): FormField => ({ id: 'field-1', name: '量測值', type: 'decimal', required: true, isKey: false, ...patch });

describe('批號格式與產品規格：不合法的設定必須被擋下，而不是被修正', () => {
  test('合法設定沒有錯誤，空設定也沒有錯誤', () => {
    expect(productionErrors(good)).toEqual([]);
    expect(productionErrors(emptyProduction)).toEqual([]);
  });

  test('批號格式必須含 {流水號}，且只能使用已知欄位與完整括號', () => {
    for (const pattern of ['{產品}-{日期}', '{產品}-{流水號}-{未知}', '{產品}-{流水號', '{產品}}-{流水號}']) {
      expect(productionErrors({ ...good, formats: [{ ...good.formats[0], pattern }] }).length, pattern).toBeGreaterThan(0);
    }
  });

  test('格式代碼或名稱重複、預設格式不存在都被拒絕', () => {
    const twin = { ...good.formats[0], id: 'f2' };
    expect(productionErrors({ ...good, formats: [good.formats[0], twin] }).join(' ')).toContain('不可重複');
    expect(productionErrors({ ...good, defaultFormatId: 'missing' }).join(' ')).toContain('預設批號格式');
  });

  test('產品規格：上限小於下限、缺上下限、缺單位、格式不存在、代碼重複都被拒絕', () => {
    const bad = (patch: object) => productionErrors({ ...good, products: [{ ...good.products[0], ...patch }] }).length;
    expect(bad({ lower: 6 })).toBeGreaterThan(0);
    expect(bad({ lower: null })).toBeGreaterThan(0);
    expect(bad({ upper: null })).toBeGreaterThan(0);
    expect(bad({ unit: ' ' })).toBeGreaterThan(0);
    expect(bad({ formatId: 'missing' })).toBeGreaterThan(0);
    expect(productionErrors({ ...good, products: [good.products[0], { ...good.products[0] }] }).join(' ')).toContain('產品代碼不可重複');
  });

  test('批號樣本只用於顯示，日期取臺北時間且序號固定，不會真的發號', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-20T17:30:00Z')); // 21 October in Taipei
    expect(sampleBatch('{廠區}-{產品}-{類別}-{日期}-{流水號}', 'P1')).toBe('DEMO-P1-A-20261021-0001');
  });

  test('產品綁定的欄位被刪除或不是數值欄位時，輸出前就被指出', () => {
    const graph = { ...emptyGraph, forms: [{ id: 'form-1', name: '檢驗', fields: [field({})] }] } as AovGraphDocument;
    expect(productionBindings(good, graph)).toEqual([]);
    const text = { ...graph, forms: [{ id: 'form-1', name: '檢驗', fields: [field({ type: 'text' })] }] } as AovGraphDocument;
    expect(productionBindings(good, text)[0]).toContain('不存在或不是數值欄位');
    expect(productionBindings(good, emptyGraph)).toHaveLength(1);
  });
});

describe('Recipe 帶著生產設定往返，不合法的設定使匯入失敗而不是半套載入', () => {
  const catalog = { kits, definitions, sources };
  const base = { recipeVersion: '0.2.0', name: 'mock', sourceManifest: 'mock-fixtures', database: { engine: 'sqlite' }, enabledKits: ['records-kit', 'entry-permission-kit'] };

  test('匯出再匯入內容相同', () => {
    const { recipe } = importRecipe(JSON.stringify({ ...base, productionSettings: good }), catalog);
    expect(recipe.productionSettings).toEqual(good);
    expect(importRecipe(exportRecipe(recipe, catalog), catalog).recipe.productionSettings).toEqual(good);
  });

  test('沒有生產設定的舊 Recipe 仍可匯入，結果也不憑空多出設定', () => {
    expect(importRecipe(JSON.stringify(base), catalog).recipe.productionSettings).toBeUndefined();
  });

  test('下限大於上限的設定使匯入整份失敗', () => {
    const broken = { ...good, products: [{ ...good.products[0], lower: 9, upper: 1 }] };
    expect(() => importRecipe(JSON.stringify({ ...base, productionSettings: broken }), catalog)).toThrow();
  });
});

describe('逐站模擬的欄位檢查沿用表單規則', () => {
  test('必填、數值、整數、範圍', () => {
    expect(simulationFieldError(field({}), '')).toContain('必填');
    expect(simulationFieldError(field({ required: false }), '')).toBe('');
    expect(simulationFieldError(field({}), 'abc')).toContain('數值');
    expect(simulationFieldError(field({ type: 'integer' }), '1.5')).toContain('整數');
    expect(simulationFieldError(field({ validation: { minimum: 1, maximum: 3 } }), '4')).toContain('超出表單規格');
    expect(simulationFieldError(field({ validation: { minimum: 1, maximum: 3 } }), '2')).toBe('');
  });

  test('日期必須是真實存在的日期，布林只接受 true 或 false', () => {
    const date = field({ type: 'date', validation: {} });
    expect(simulationFieldError(date, '2026-02-30')).toContain('日期無效');
    expect(simulationFieldError(date, '2026-02-28')).toBe('');
    expect(simulationFieldError(field({ type: 'boolean' }), 'maybe')).toContain('是或否');
  });
});

// Two sequential stations; the second one carries the product's inspection field.
function twoStations(): AovGraphDocument {
  let doc = addLogic(addFactory(emptyGraph, '甲廠')!.value, 'factory-1', '')!.value;
  doc = addCanvasNode(addCanvasNode(doc, 'graph-1', null), 'graph-1', null);
  doc = patchCanvasNode(patchCanvasNode(doc, 'node-1', { name: '備料' }), 'node-2', { name: '檢驗', formIds: ['form-1']});
  doc = connectCanvasNodes(doc, 'graph-1', 'graph-1-start', 'node-1', true);
  doc = connectCanvasNodes(doc, 'graph-1', 'node-1', 'node-2', true);
  doc = connectCanvasNodes(doc, 'graph-1', 'node-2', 'graph-1-end', true);
  return { ...doc, forms: [{ id: 'form-1', name: '檢驗紀錄', fields: [field({ id: 'field-1' })] }] };
}

function Harness({ graph, settings }: { graph: AovGraphDocument; settings?: ProductionSettings }) {
  const [session, setSession] = useState<SimulationSession>(emptySimulation);
  const recipe = { recipeVersion: '1', name: 'x', sourceManifest: 'x', database: { engine: 'sqlite' }, enabledKits: [], productionSettings: settings } as unknown as Recipe;
  return <WorkflowSimulation graph={graph} recipe={recipe} session={session} onChange={setSession} />;
}

describe('逐站模擬：只演練填寫，前置站未完成不能完成後站，檢驗值依產品規格判定', () => {
  test('沒有作業節點時提示先到畫布建立', () => {
    render(<Harness graph={addLogic(addFactory(emptyGraph, '甲廠')!.value, 'factory-1', '')!.value} />);
    expect(screen.getByText('請先在畫布建立作業節點。')).toBeTruthy();
  });

  test('前置作業未完成時，後站不能完成', () => {
    render(<Harness graph={twoStations()} settings={good} />);
    fireEvent.click(screen.getByRole('button', { name: /2 檢驗/ }));
    fireEvent.change(screen.getByLabelText(/量測值/), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: '完成此站' }));
    expect(screen.getByRole('status').textContent).toContain('請先完成此節點的前置作業');
  });

  test('完成前站後，檢驗值在規格內可完成，超出規格被擋下並顯示上下限', () => {
    render(<Harness graph={twoStations()} settings={good} />);
    fireEvent.click(screen.getByRole('button', { name: '完成此站' }));
    expect(screen.getByRole('status').textContent).toContain('備料已完成填寫檢查');
    fireEvent.click(screen.getByRole('button', { name: /2 檢驗/ }));
    fireEvent.change(screen.getByLabelText(/量測值/), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: '完成此站' }));
    expect(screen.getByRole('status').textContent).toContain('超出 1');
    fireEvent.change(screen.getByLabelText(/量測值/), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: '完成此站' }));
    expect(screen.getByRole('status').textContent).toContain('檢驗已完成填寫檢查');
  });

  // D208: a dataflow line says whose data a station reads, not which station must be finished first. Here 檢驗 follows the start
  // only; 備料 just sends it data, so 檢驗 can be finished on its own, and editing 備料 must not undo it.
  test('資料流不是前置作業：只有資料流相連的站可以各自完成，也不因對方改填而失效', () => {
    let doc = addChildGraph(addCanvasNode(addLogic(addFactory(emptyGraph, '甲廠')!.value, 'factory-1', '')!.value, 'graph-1', null), 'node-1');
    doc = addCanvasNode(addCanvasNode(doc, 'graph-2', null), 'graph-2', null);
    doc = patchCanvasNode(patchCanvasNode(doc, 'node-2', { name: '備料', formIds: ['form-2']}), 'node-3', { name: '檢驗', formIds: ['form-1']});
    for (const [from, to] of [['graph-2-start', 'node-2'], ['graph-2-start', 'node-3'], ['node-2', 'graph-2-end'], ['node-3', 'graph-2-end']]) doc = connectCanvasNodes(doc, 'graph-2', from, to, true);
    doc = connectCanvasNodes(doc, 'graph-2', 'node-2', 'node-3', true, 'dataflow');
    doc = { ...doc, forms: [{ id: 'form-1', name: '檢驗紀錄', fields: [field({ id: 'field-1' })] }, { id: 'form-2', name: '備料紀錄', fields: [field({ id: 'field-2', name: '重量' })] }] };
    expect(integrityErrors(doc)).toEqual([]);
    render(<Harness graph={doc} />);
    fireEvent.click(screen.getByRole('button', { name: /檢驗/ }));
    fireEvent.change(screen.getByLabelText(/量測值/), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: '完成此站' }));
    expect(screen.getByRole('status').textContent).toContain('檢驗已完成填寫檢查');
    fireEvent.click(screen.getByRole('button', { name: /備料/ }));
    fireEvent.change(screen.getByLabelText(/重量/), { target: { value: '8' } });
    expect(screen.getByRole('button', { name: /檢驗/ }).textContent).toContain('已完成');
  });

  // Ids are reused: after a field is deleted the next one gets the same id, so a value is kept only while the node still
  // uses the same form and the field's definition is unchanged; an edit elsewhere (here a node rename) keeps it.
  test('局部修改：欄位定義改變的填寫內容清除，未改變的欄位保留', () => {
    const doc = twoStations();
    const withNote = { ...doc, forms: [{ ...doc.forms[0], fields: [field({ id: 'field-1' }), field({ id: 'field-2', name: '備註', type: 'text', required: false })] }] };
    const { rerender } = render(<Harness graph={withNote} />);
    fireEvent.click(screen.getByRole('button', { name: /2 檢驗/ }));
    fireEvent.change(screen.getByLabelText(/量測值/), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(/備註/), { target: { value: '外觀正常' } });
    rerender(<Harness graph={patchCanvasNode(withNote, 'node-1', { name: '領料' })} />);
    expect((screen.getByLabelText(/量測值/) as HTMLInputElement).value).toBe('3');
    expect((screen.getByLabelText(/備註/) as HTMLInputElement).value).toBe('外觀正常');
    // field-2 deleted and a different field created under the same id: its old value must not show up in it.
    const replaced = { ...withNote, forms: [{ ...withNote.forms[0], fields: [field({ id: 'field-1' }), field({ id: 'field-2', name: '重量', type: 'decimal', required: false })] }] };
    rerender(<Harness graph={replaced} />);
    expect((screen.getByLabelText(/重量/) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/量測值/) as HTMLInputElement).value).toBe('3');
    expect(screen.getByRole('status').textContent).toContain('欄位定義已改變的填寫內容已清除');
  });

  // An imported flow can carry the very same node, form and field ids with the very same field definition, yet mean
  // something else (another form for another station). Only the whole-flow replacement can tell, so it ends the simulation.
  test('整份流程匯入：相同識別碼、不同意義的流程不會帶入舊的填寫內容', async () => {
    const flow = (station: string, form: string) => {
      const doc = twoStations();
      return { ...patchCanvasNode(doc, 'node-2', { name: station }), forms: [{ ...doc.forms[0], name: form }] };
    };
    const first = flow('檢驗', '檢驗紀錄'), second = flow('出貨', '出貨紀錄');
    expect(integrityErrors(first)).toEqual([]);
    render(<App />);
    openFlow();
    const importFile = async (doc: AovGraphDocument) => {
      const toggle = screen.getByRole('button', { name: '匯入流程規格' });
      if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
      const text = exportAovGraph(doc), file = new File([text], 'flow.json', { type: 'application/json' });
      Object.defineProperty(file, 'text', { value: async () => text });
      fireEvent.change(screen.getByLabelText('選擇流程規格檔'), { target: { files: [file] } });
      await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
    };
    const openSimulation = (station: string) => {
      fireEvent.click(screen.getByRole('button', { name: /^03 功能選配/ }));
      fireEvent.click(screen.getByRole('button', { name: '逐站模擬' }));
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`2 ${station}`) }));
    };
    await importFile(first);
    openSimulation('檢驗');
    fireEvent.change(screen.getByLabelText(/量測值/), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /^01 流程畫布/ }));
    await importFile(second);
    openSimulation('出貨');
    expect((screen.getByLabelText(/量測值/) as HTMLInputElement).value).toBe('');
  });

  test('重設模擬後完成狀態與填寫內容都清除', () => {
    render(<Harness graph={twoStations()} settings={good} />);
    fireEvent.click(screen.getByRole('button', { name: '完成此站' }));
    fireEvent.click(screen.getByRole('button', { name: '重設模擬' }));
    expect(screen.getByRole('status').textContent).toContain('模擬已重設');
  });
});

describe('產業紀錄範本：只提供表單欄位起點，加入後仍是通過完整性檢查的合法流程', () => {
  const base = () => addLogic(addFactory(emptyGraph, '甲廠')!.value, 'factory-1', '')!.value;

  test('每個範本都能加入，產生一個節點與一張表單，且流程仍合法', () => {
    for (const template of industryTemplates) {
      const doc = addIndustryTemplate(base(), 'graph-1', template.id);
      const node = doc.graphs[0].nodes.find(n => n.name === template.name);
      expect(node, template.id).toBeTruthy();
      expect(doc.forms.find(f => node!.formIds.includes(f.id))?.fields.map(f => f.name), template.id).toEqual(template.fields);
      expect(integrityErrors(doc), template.id).toEqual([]);
    }
  });

  test('範本代碼不重複，欄位名稱在同一範本內不重複', () => {
    expect(new Set(industryTemplates.map(t => t.id)).size).toBe(industryTemplates.length);
    for (const t of industryTemplates) expect(new Set(t.fields).size, t.id).toBe(t.fields.length);
  });

  test('數量與量測類欄位為數值型，其餘為文字型', () => {
    const doc = addIndustryTemplate(base(), 'graph-1', 'receive');
    const form = doc.forms[0];
    expect(form.fields.find(f => f.name === '數量')?.type).toBe('decimal');
    expect(form.fields.find(f => f.name === '供應商')?.type).toBe('text');
  });

  test('範本或流程不存在、節點已達上限時拒絕並保留原文件', () => {
    expect(() => addIndustryTemplate(base(), 'graph-1', 'missing')).toThrow();
    expect(() => addIndustryTemplate(base(), 'missing', 'receive')).toThrow();
    let full = base();
    while (full.graphs[0].nodes.length < MAX_NODES) full = addCanvasNode(full, 'graph-1', null);
    const before = JSON.stringify(full);
    expect(() => addIndustryTemplate(full, 'graph-1', 'receive')).toThrow();
    expect(JSON.stringify(full)).toBe(before);
  });
});

describe('逐站模擬顯示含明細欄位的表單（D255）：紀錄欄位與明細欄位分兩區，沒有明細的表單照舊', () => {
  test('有明細欄位時分成兩區，各欄位落在自己的區', () => {
    const graph = twoStations();
    const withItems = { ...graph, forms: [{ id: 'form-1', name: '檢驗紀錄', fields: [field({ id: 'field-1', name: '批號' }), field({ id: 'field-2', name: '卷號', layer: 'item' })] }] } as AovGraphDocument;
    render(<Harness graph={withItems} settings={good} />);
    fireEvent.click(screen.getByRole('button', { name: /2 檢驗/ }));
    const headings = screen.getAllByRole('heading', { level: 5 }).map(h => h.textContent);
    expect(headings).toEqual(['紀錄欄位', '明細欄位（每一列各填一次）']);
    const text = screen.getByRole('heading', { name: '檢驗' }).parentElement!.textContent!;
    expect(text.indexOf('紀錄欄位')).toBeLessThan(text.indexOf('批號'));
    expect(text.indexOf('批號')).toBeLessThan(text.indexOf('明細欄位'));
    expect(text.indexOf('明細欄位')).toBeLessThan(text.indexOf('卷號'));
  });

  // Why: with several forms on the node the form names are h5, so the zone titles go one level down (a heading level is not skipped).
  test('節點有多張表單時，區標題在表單名稱之下一層', () => {
    const graph = twoStations();
    const two = { ...graph, forms: [{ id: 'form-1', name: '檢驗紀錄', fields: [field({ id: 'field-1', name: '批號' }), field({ id: 'field-2', name: '卷號', layer: 'item' })] },
      { id: 'form-2', name: '補充紀錄', fields: [field({ id: 'field-1', name: '備註' })] }] } as AovGraphDocument;
    two.graphs[0].nodes.find(n => n.id === 'node-2')!.formIds = ['form-1', 'form-2'];
    render(<Harness graph={two} settings={good} />);
    fireEvent.click(screen.getByRole('button', { name: /2 檢驗/ }));
    expect(screen.getAllByRole('heading', { level: 5 }).map(h => h.textContent)).toEqual(['檢驗紀錄', '補充紀錄']);
    expect(screen.getAllByRole('heading', { level: 6 }).map(h => h.textContent)).toEqual(['紀錄欄位', '明細欄位（每一列各填一次）']);
  });

  test('沒有明細欄位的表單不出現分區標題', () => {
    render(<Harness graph={twoStations()} settings={good} />);
    fireEvent.click(screen.getByRole('button', { name: /2 檢驗/ }));
    expect(screen.queryAllByRole('heading', { level: 5 })).toHaveLength(0);
  });
});

describe('產品檢驗規格不能綁明細欄位（D255）', () => {
  const item = (patch: Partial<FormField> = {}) => ({ id: 'form-1', name: '檢驗', fields: [field({ layer: 'item', ...patch })] });
  test('綁到明細層的數值欄位被指出，綁紀錄層的不受影響', () => {
    const asItem = { ...emptyGraph, forms: [item()] } as AovGraphDocument;
    expect(productionBindings(good, asItem)).toEqual(['「產品甲」的檢驗欄位是明細欄位，產品檢驗規格只能綁紀錄欄位的數值欄位，請重新指定。']);
    expect(productionBindings(good, { ...emptyGraph, forms: [{ id: 'form-1', name: '檢驗', fields: [field({ layer: 'record' })] }] } as AovGraphDocument)).toEqual([]);
  });

  test('欄位不存在或不是數值時只報原本那一則，不重複報明細', () => {
    const text = { ...emptyGraph, forms: [item({ type: 'text' })] } as AovGraphDocument;
    expect(productionBindings(good, text)).toEqual(['「產品甲」的檢驗欄位不存在或不是數值欄位，請重新指定。']);
  });

  test('輸出步驟因此不能下載，並說明原因', () => {
    const settings = { ...good };
    render(<OutputPage recipe={{ ...initialRecipe, clientName: '示範客戶', productionSettings: settings }} workflow={{ ...emptyGraph, forms: [item()] } as AovGraphDocument} selectedFlows={[]} onChange={() => {}} onImport={() => {}} />);
    expect(screen.getAllByRole('alert').map(a => a.textContent).join('')).toContain('是明細欄位');
    expect((screen.getByRole('button', { name: /下載設定交付包/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('參數設定的欄位選單把明細欄位停用並說明（綁定的是紀錄欄位時）', () => {
    const graph = { ...emptyGraph, forms: [{ id: 'form-1', name: '檢驗', fields: [field({ id: 'field-1', name: '厚度' }), field({ id: 'field-2', name: '卷重', layer: 'item' })] }] } as AovGraphDocument;
    const recipe = { recipeVersion: '1', name: 'x', sourceManifest: 'x', database: { engine: 'sqlite' }, enabledKits: [], productionSettings: good } as unknown as Recipe;
    render(<ProductionPage recipe={recipe} onChange={() => {}} graph={graph} />);
    const options = [...(screen.getByLabelText('檢驗欄位') as HTMLSelectElement).options];
    const roll = options.find(o => o.textContent?.includes('卷重'))!;
    expect(roll.disabled).toBe(true);
    expect(roll.textContent).toContain('明細欄位，不能綁定');
    expect(options.find(o => o.textContent === '厚度')!.disabled).toBe(false);
  });

  // Why: a file that arrives already bound to an item field must show that field as the chosen value, not as an empty menu, or the person
  // cannot tell what is wrong (the check names the product; the menu has to agree). The chosen option stays enabled for the same reason.
  test('已綁定的欄位本身就是明細時，那個選項沒有停用，而且是目前選中的值', () => {
    const graph = { ...emptyGraph, forms: [{ id: 'form-1', name: '檢驗', fields: [field({ id: 'field-1', name: '厚度', layer: 'item' }), field({ id: 'field-2', name: '卷重', layer: 'item' })] }] } as AovGraphDocument;
    const recipe = { recipeVersion: '1', name: 'x', sourceManifest: 'x', database: { engine: 'sqlite' }, enabledKits: [], productionSettings: good } as unknown as Recipe;
    render(<ProductionPage recipe={recipe} onChange={() => {}} graph={graph} />);
    const select = screen.getByLabelText('檢驗欄位') as HTMLSelectElement;
    const bound = [...select.options].find(o => o.textContent?.startsWith('厚度'))!;
    expect(bound.disabled).toBe(false);
    expect(select.value).toBe('field-1');
    expect(bound.selected).toBe(true);
    expect([...select.options].find(o => o.textContent?.startsWith('卷重'))!.disabled).toBe(true);
    expect(screen.getAllByRole('status').map(a => a.textContent).join('')).toContain('是明細欄位');
  });

  // Why: the canvas does not hold the parameter settings; only the App hands the bound fields down. The unit tests of the form editor wrap
  // their own provider, so without this one the App could stop doing it and every other test would still pass.
  test('整個 App：在參數設定綁定的欄位，回到畫布不能改成明細，訊息點名產品', async () => {
    render(<App />);
    openFlow();
    const text = exportAovGraph(twoStations()), file = new File([text], 'flow.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => text });
    const toggle = screen.getByRole('button', { name: '匯入流程規格' });
    if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText('選擇流程規格檔'), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByText('流程匯入成功，已替換流程、表單與關聯。')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /^04 參數設定/ }));
    fireEvent.click(screen.getByRole('button', { name: '新增產品規格' }));
    fireEvent.change(screen.getByLabelText('產品代碼'), { target: { value: 'A1' } });
    fireEvent.change(screen.getByLabelText('產品名稱'), { target: { value: '產品甲' } });
    fireEvent.change(screen.getByLabelText('檢驗表單'), { target: { value: 'form-1' } });
    fireEvent.change(screen.getByLabelText('檢驗欄位'), { target: { value: 'field-1' } });
    fireEvent.click(screen.getByRole('button', { name: /^01 流程畫布/ }));
    fireEvent.click(screen.getByRole('button', { name: /^開啟：/ }));
    fireEvent.click(screen.getByRole('button', { name: '檢驗' }));
    const layer = screen.getByLabelText('欄位 1 層') as HTMLSelectElement;
    fireEvent.change(layer, { target: { value: 'item' } });
    expect((screen.getByLabelText('欄位 1 層') as HTMLSelectElement).value).toBe('record');
    expect(screen.getAllByRole('status').map(s => s.textContent).join('|')).toContain('已被產品「產品甲」的檢驗規格綁定');
  });
});
