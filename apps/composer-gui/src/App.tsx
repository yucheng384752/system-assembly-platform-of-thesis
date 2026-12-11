import { ProductionPage, productionBindings } from './ProductionPage';
import { InspectionBindings } from './InspectionBindings';
import { emptyProduction, productionErrors } from '../../../libs/ui-runtime/production';
import { emptySimulation } from './simulation';
import { useEffect, useMemo, useState } from 'react';
import { CaseLibraryPage } from './CaseLibraryPage';
import { caseStoreClient, type Lifecycle } from './caseStoreClient';
import type { Recipe } from '../../../libs/ui-runtime/types';
import { flows, selectKits } from './catalog';
import { catalog } from './previewCatalog';
import { StepShell } from './StepShell';
import { FlowPage } from './FlowPage';
import { actionCatalog } from './workflow';
import { OutputPage } from './OutputPage';
import { siteError, type SiteSession } from './siteSession';
import { AppShell, HomePage, PlaceholderPage, type PageId } from './AppShell';
import './style.css';
import { WorkflowCanvas } from './WorkflowCanvas';
import { emptyGraph, graphPath, graphActionIds, graphErrors, integrityErrors, nodeIdsOf } from './workflowGraph';
import { deriveKits } from '../../../libs/ui-runtime/actions';
import { registry } from './registryData';
import { WorkflowTransfer } from './WorkflowTransfer';
import { ExampleLibrary } from './ExampleLibrary';
import { NodeDetailsStep, nodeDetailsError } from './NodeDetailsStep';
import { PublishPrepPage } from './PublishPrepPage';
import { emptyProjectDetails, withoutNodeSettings, withoutRemovedNodes } from '../../../libs/aov-integration/projectDetails';
import { emptyFormLibrary } from '../../../libs/aov-integration/formLibrary';

export function withSelection(recipe: Recipe, enabledKits: string[]): Recipe {
  return { ...recipe, enabledKits, selectedSubfeatures: { ...recipe.selectedSubfeatures,
    ...Object.fromEntries(enabledKits.map(id => [id, recipe.selectedSubfeatures[id] ?? catalog.kits.find(k => k.id === id)!.subfeatures.filter(s => s.defaultSelected).map(s => s.id)])),
  } };
}
export const initialRecipe = withSelection({
  recipeVersion: '0.3.0', name: 'my-system', sourceManifest: 'form-analysis.kit-manifest.json', database: { engine: 'postgresql' },
  enabledKits: [], selectedSubfeatures: {}, selectedSubfeatureOptions: {}, uiOverrides: {},
}, selectKits(catalog.kits, []).enabledKits);
export function App() {
  const [simulation, setSimulation] = useState(emptySimulation);
  const [locate, setLocate] = useState<{ nodeId: string; fieldId?: string; request: number }>();
  const [storedRecipe, setRecipe] = useState<Recipe>(initialRecipe);
  const [requested, setRequested] = useState<string[]>([]);
  const [manual, setManual] = useState<string[]>([]);
  const [graph, setGraph] = useState(emptyGraph);
  const [details, setDetails] = useState(emptyProjectDetails);
  const [formLibrary, setFormLibrary] = useState(emptyFormLibrary);
  const [graphSession, setGraphSession] = useState(0);
  // D259: the production line the canvas shows; the step-by-step simulation walks the same one. A replaced flow starts from the default.
  const [line, setLine] = useState('');
  useEffect(() => { setLine(''); }, [graphSession]);
  const [canvasPath, setCanvasPath] = useState<string[]>([]);
  const [session, setSession] = useState(0);
  const [site, setSite] = useState<SiteSession>();
  const [page, setPage] = useState<PageId>('home');
  const [caseLifecycle, setCaseLifecycle] = useState<Lifecycle>();
  useEffect(() => {
    if (page === 'cases') return;
    let current = true;
    void caseStoreClient.lifecycle().then(result => { if (current) setCaseLifecycle(result.ok ? result.value : undefined); });
    return () => { current = false; };
  }, [page]);
  const derived = deriveKits(graphActionIds(graph), actionCatalog, registry);
  const derivedIds = derived.kits.map(k => k.kitId);
  const selection = selectKits(catalog.kits, requested, manual, flows, derivedIds);
  const recipe = withSelection(storedRecipe, selection.enabledKits);
  const conflict = siteError(recipe, catalog, site);
  const workflowProblems = [...integrityErrors(graph), ...graphErrors(graph)];
  const stepError = (step: number) => [
    workflowProblems[0], nodeDetailsError(details, graph), conflict,
    [...productionErrors(recipe.productionSettings ?? emptyProduction), ...productionBindings(recipe.productionSettings ?? emptyProduction, graph)][0],
    conflict || productionErrors(recipe.productionSettings ?? emptyProduction)[0] || productionBindings(recipe.productionSettings ?? emptyProduction, graph)[0] || (!recipe.clientName?.trim() ? '請填寫客戶代稱。' : workflowProblems.length ? `流程規格尚未完成：${workflowProblems[0]}` : ''),
  ][step] ?? '';
  // Replacing the whole flow (import or example) also ends the simulation: the new flow may reuse the same node and field ids
  // for different meanings. Edits made on the canvas keep the values whose field is unchanged (keepMatchingValues).
  // The step flow stays mounted (only hidden) so switching pages never loses the confirmed steps.
  const inspectionBindings = useMemo(() => (recipe.productionSettings?.products ?? []).filter(p => p.formId && p.fieldId).map(p => ({ formId: p.formId, fieldId: p.fieldId, product: p.name, productId: p.id })), [recipe.productionSettings]);
  const steps = <StepShell stepError={stepError} renderStep={(step, navigate) => step === 0 ? <WorkflowCanvas line={line} onLineChange={setLine} lifecycle={caseLifecycle} nodeSettings={details.nodes} locate={locate} resetKey={graphSession} value={graph} onChange={next => { setDetails(held => withoutRemovedNodes(held, nodeIdsOf(graph), nodeIdsOf(next))); setGraph(next); }} path={canvasPath} onPathChange={setCanvasPath} toolbarExtra={<><WorkflowTransfer nodeSettings={Object.keys(details.nodes).length} onChange={(next, extra) => { if (extra) { setDetails(extra.details); setFormLibrary(extra.forms); } else setDetails(withoutNodeSettings); setGraph(next); setSimulation(emptySimulation); setCanvasPath([]); setGraphSession(s => s + 1); }} /><ExampleLibrary current={graph} nodeSettings={Object.keys(details.nodes).length} onLoad={next => { setDetails(withoutNodeSettings); setGraph(next); setSimulation(emptySimulation); setCanvasPath([]); setGraphSession(s => s + 1); }} /></>} />
    : step === 1 ? <NodeDetailsStep graph={graph} details={details} forms={formLibrary} onChange={setDetails} onFormsChange={setFormLibrary} />
    : step === 2 ? <FlowPage line={line} simulation={simulation} onSimulationChange={setSimulation} graph={graph} derived={derived} site={site?.site} recipe={recipe} onChange={setRecipe} requested={requested} manual={manual} session={session} onSelect={(nextFlows, nextKits) => {
      setRequested(nextFlows); setManual(nextKits);
    }} />
      : step === 3 ? <ProductionPage recipe={recipe} onChange={setRecipe} graph={graph} /> : <OutputPage onLocate={issue => { const g = graph.graphs.find(g => g.id === issue.graphId || g.nodes.some(n => n.id === issue.nodeId)); setCanvasPath(g ? graphPath(graph, g.id) : []); setLocate(issue.nodeId ? { nodeId: issue.nodeId, fieldId: issue.fieldId, request: Date.now() } : undefined); navigate(0); }} site={site} siteConflict={conflict} onSiteChange={next => {
        setSite(next);
        setRecipe(previous => { const { siteRef: _siteRef, ...rest } = previous; return next ? { ...rest, siteRef: { path: 'site.profile.json', sha256: next.sha256 } } : rest; });
      }} recipe={recipe} workflow={graph} selectedFlows={selection.selectedFlows} onChange={setRecipe} details={details} forms={formLibrary} onDetailsImport={setDetails} onFormsImport={setFormLibrary} onImport={next => {
        // Validate required flow membership before replacing any part of the session.
        const importedFlows = flows.filter(f => f.kits.every(id => next.enabledKits.includes(id))).map(f => f.id);
        const selection = selectKits(catalog.kits, importedFlows, [], flows, derivedIds);
        if (selection.enabledKits.some(id => !next.enabledKits.includes(id))) throw new Error('設定檔缺少必要流程的功能。');
        setRecipe(next); setRequested(importedFlows); setManual(next.enabledKits.filter(id => !selection.enabledKits.includes(id))); setSession(s => s + 1);
      }} />} />;
  return <AppShell page={page} onNavigate={setPage}>
    {page === 'home' && <HomePage aov={graph} enabledKits={recipe.enabledKits.length} onNavigate={setPage} />}
    {page === 'cases' && <CaseLibraryPage onLifecycle={setCaseLifecycle} canvas={{ graph, details, forms: formLibrary }} />}
    <div hidden={page !== 'flow'}><InspectionBindings.Provider value={inspectionBindings}>{steps}</InspectionBindings.Provider></div>
    <div hidden={page !== 'publish'}><PublishPrepPage graph={graph} details={details} forms={formLibrary} /></div>
    {page === 'datasets' && <PlaceholderPage title="資料集" lead="集中管理設定用與執行用資料集。" items={['資料集列表與版本', 'CSV 匯入與欄位對應', '引用此資料集的系統清單']} />}
    {page === 'runs' && <PlaceholderPage title="執行記錄" lead="目前只做設定期（D16），尚無執行期；此頁日後顯示驗證紀錄。" items={['驗證紀錄列表', '節點時間線與錯誤位置']} />}
    {page === 'settings' && <PlaceholderPage title="系統設定" lead="場域、相容性與資料遷移。" items={['Migration 變更分析', 'Migration 計畫與演練', '相容性檢查']} />}
  </AppShell>;
}
