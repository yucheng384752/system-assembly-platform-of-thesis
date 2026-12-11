import { emptyProduction, productionErrors } from '../../../libs/ui-runtime/production';
import { productionBindings } from './ProductionPage';
import { useEffect, useMemo, useState } from 'react';
import type { Recipe } from '../../../libs/ui-runtime/types';
import { flows, includedBecause } from './catalog';
import { catalog } from './previewCatalog';
import { RecipeTransfer } from './RecipeTransfer';
import { exportRecipe } from '../../../libs/ui-runtime/recipe';
import { downloadBlob, downloadJson } from './fileTransfer';
import { buildDeliveryPackage, deliveryManualStatus } from './deliveryPackage';
import { loadFragments } from './manual';
import { sha256Hex, WORKFLOW_FILE } from './workflow';
import { exportAovGraph, graphIssues, nodeNamesOf, type WorkflowIssue, type AovGraphDocument } from './workflowGraph';
import { Column } from './Column';
import { Icon } from './Icons';
import { useSiteTransfer } from './SiteTransfer';
import type { SiteSession } from './siteSession';
import { KitWorkflowSummary } from './KitWorkflowSummary';
import { TabOrder } from './TabOrder';
import { SettingsTransfer } from './SettingsTransfer';
import { detailsIssuesOf } from './NodeDetailsStep';
import { exportProjectDetails, isEmptyProjectDetails, type ProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { exportFormLibrary, type FormLibrary } from '../../../libs/aov-integration/formLibrary';

const included = ['客戶代稱', '已選功能', '可調整的畫面設定', '分頁順序（有調整時）', '流程規格的檔名與校驗碼'];
const workflowIncluded = ['流程節點、先後順序、子流程與位置', '時機、負責職務與動作設定', '各節點的標準表單、欄位及驗證規則', '已確認的表單關聯'];
const packageIncluded = ['流程規格與系統設定檔', '節點細項與表單庫（有設定時）：物料型別、各節點的物料流設定、客戶表單的欄位、型別與單位', '所選功能流程總表：步驟、連線與缺漏狀態', '檔案清單：各檔案的校驗碼與所選功能的版本', '檢查報告：靜態檢查結果，測試環境演練與現場驗證標為未執行', '所選功能的使用手冊：齊全時才附上'];
// The feature that keeps links between forms in the delivered system: confirmed relations reach the system only with it (D256).
const LINK_KIT = 'station-data-link-kit';
const excluded = ['原始資料列與樣本內容', '連線資訊與密碼', '未確認的推測關聯', '程式碼、資料庫變更與安裝腳本：設定交付包不是安裝包'];
export function OutputPage({ recipe, workflow, selectedFlows, onChange, onImport, site, siteConflict = '', onSiteChange, onLocate, details, forms, onDetailsImport, onFormsImport }: { details?: ProjectDetails; forms?: FormLibrary; onDetailsImport?: (next: ProjectDetails) => void; onFormsImport?: (next: FormLibrary) => void; onLocate?: (issue: WorkflowIssue) => void; recipe: Recipe; workflow: AovGraphDocument; selectedFlows: string[]; onChange: (recipe: Recipe) => void; onImport: (recipe: Recipe) => void; site?: SiteSession; siteConflict?: string; onSiteChange?: (site?: SiteSession) => void }) {
  const transfer = useSiteTransfer({ current: site, referenced: Boolean(recipe.siteRef), onChange: onSiteChange ?? (() => {}) });
  const siteTransfer = onSiteChange ? transfer : undefined;
  const settingsErrors = [...productionErrors(recipe.productionSettings ?? emptyProduction), ...productionBindings(recipe.productionSettings ?? emptyProduction, workflow)];
  const issues = graphIssues(workflow);
  const name = (id: string) => catalog.kits.find(k => k.id === id)?.displayName ?? id;
  const groups = flows.filter(f => selectedFlows.includes(f.id)).map(f => ({ id: f.id, title: f.name, kits: f.kits.filter(id => recipe.enabledKits.includes(id)) }));
  // Required features and dependencies that no selected flow names directly.
  const others = recipe.enabledKits.filter(id => !groups.some(g => g.kits.includes(id)));
  // Each of them says why it is there: required, or which selected feature needs it (D217).
  const reason = (id: string) => {
    const why = includedBecause(catalog.kits, recipe.enabledKits, id);
    // More than two names make the line longer than the feature it explains; give the count instead.
    if (why.required) return '必要功能';
    if (why.neededBy.length > 2) return `${why.neededBy.length} 項已選功能需要`;
    return why.neededBy.length ? `${why.neededBy.map(k => `「${name(k)}」`).join('、')}需要` : '系統基本功能';
  };
  // The downloaded text is the checksum input, so both files always describe the same Workflow (A22).
  const exported = useMemo(() => { try { return { text: exportAovGraph(workflow), error: '' }; } catch (failure) { return { text: '', error: failure instanceof Error ? failure.message : '流程規格無法輸出。' }; } }, [workflow]);
  const [digest, setDigest] = useState({ text: '', sha256: '' });
  const [notice, setNotice] = useState('');
  // The package is the one download to hand over; the loose files are for loading the settings back (D86).
  const [advancedOpen, setAdvancedOpen] = useState(false);
  useEffect(() => {
    let current = true;
    if (exported.text) sha256Hex(exported.text).then(sha256 => { if (current) setDigest({ text: exported.text, sha256 }); });
    return () => { current = false; };
  }, [exported.text]);
  const sha256 = exported.text && digest.text === exported.text ? digest.sha256 : '';
  const linked: Recipe = { ...recipe, ...(sha256 ? { workflowRef: { path: WORKFLOW_FILE, sha256 } } : {}),
    ...(site && !recipe.siteRef ? { siteRef: { path: 'site.profile.json', sha256: site.sha256 } } : {}) };
  // Node settings and the form library travel with the package only when they hold something; half-filled settings block it.
  const detailsIssues = details ? detailsIssuesOf(details, workflow) : [];
  const detailsText = details && !isEmptyProjectDetails(details) ? exportProjectDetails(details) : undefined;
  const formsText = forms?.forms.length ? exportFormLibrary(forms) : undefined;
  const [packing, setPacking] = useState(false);
  const [packageError, setPackageError] = useState('');
  const [packageNotice, setPackageNotice] = useState('');
  const fragments = useMemo(() => loadFragments(), []);
  const manualStatus = deliveryManualStatus(recipe, catalog, fragments);
  // Said here, where the package is made, so no one learns at the site that the relations stayed behind (D256).
  const relationCount = workflow.relations.length;
  const relationsDelivered = recipe.enabledKits.includes(LINK_KIT);
  const relationNote = !relationCount ? '' : relationsDelivered
    ? `${relationCount} 條已確認的表單關聯會隨系統包帶入，安裝後即生效。`
    : `注意：流程規格有 ${relationCount} 條已確認的表單關聯，但尚未選用「${name(LINK_KIT)}」功能，這些關聯不會帶進系統。要帶入請加選「${name(LINK_KIT)}」功能後重新下載設定交付包。`;
  // Packs the same bytes as the separate downloads, so the package and the loose files never disagree (D36).
  async function downloadPackage() {
    if (settingsErrors.length) { setPackageError(settingsErrors.join(" ")); return; }
    if (siteConflict) { setPackageError(siteConflict); return; }
    if (detailsIssues.length) { setPackageError(`節點細項尚未填完：${detailsIssues[0].message}`); return; }
    setPacking(true);
    try {
      const built = await buildDeliveryPackage(exportRecipe(linked, catalog), exported.text, catalog, { selectedFlows, flows, fragments }, site?.text, { detailsText, formsText });
      downloadBlob(new Blob([built.bytes], { type: 'application/zip' }), built.fileName);
      setPackageError(''); setPackageNotice(`已下載 ${built.fileName}；不含資料列、樣本內容或秘密值。`);
    } catch (failure) {
      setPackageNotice(''); setPackageError(failure instanceof Error ? failure.message : '設定交付包未產生。');
    } finally { setPacking(false); }
  }
  return <div className="columns integrated-columns output-columns">
    <Column scroll id="summary" title="選配摘要" lead={`已選擇 ${recipe.enabledKits.length} 項功能，依業務流程列出。`}>
      {[...groups, ...(others.length ? [{ id: 'others', title: '必要與相依功能', kits: others }] : [])].map(group => <section key={group.id} className="flow-card" aria-labelledby={`sum-${group.id}`}>
        <div className="flow-title"><h3 id={`sum-${group.id}`} className="actions"><Icon name="check" />{group.title}</h3><span className="badge badge-selected">已選擇</span></div>
        <p className="muted">包含的功能</p><ul>{group.kits.map(id => <li key={id}>{name(id)}{group.id === 'others' && <small className="muted">（{reason(id)}）</small>}</li>)}</ul>
      </section>)}
      <p className="column-foot"><Icon name="info" />必要功能一併保留，已包含於系統設定檔中。</p>
      <KitWorkflowSummary recipe={recipe} kits={catalog.kits} />
      <TabOrder recipe={recipe} pages={catalog.pages ?? {}} onChange={onChange} />
    </Column>
    <Column scroll id="package" title="設定交付包" lead="這個壓縮檔把流程規格、系統設定檔、檔案清單與檢查報告放在一起，是發行端建置系統包的輸入；內容是設定，不能直接安裝或部署。客戶現場收到的是發行端簽章後的單一系統包，已併入這些內容。">
      <label htmlFor="client-name" className="field-label">客戶代稱</label>
      <input id="client-name" value={recipe.clientName ?? ''} maxLength={100} required aria-describedby="client-note client-error" onChange={e => onChange({ ...recipe, clientName: e.target.value })} />
      <p id="client-note" className="muted">使用去識別化代稱，勿包含個資或秘密值。</p>
      {siteTransfer?.importer}
      <p id="manual-status" role="status">{manualStatus.description}</p>
      {/* 客戶代稱錯誤、參數設定錯誤、場域匯入結果與衝突、流程規格錯誤與待修正清單都放在按鈕下方，按鈕位置不受其多寡推動（D239）；
          停用原因以 aria-describedby 關聯到按鈕。按鈕前只留固定高度的內容。 */}
      <button className="primary" disabled={packing || settingsErrors.length > 0 || !sha256 || !recipe.clientName?.trim() || Boolean(siteConflict)} aria-describedby={`package-error client-error settings-errors manual-status site-conflict workflow-error${relationNote ? ' relation-delivery' : ''}`} onClick={downloadPackage}><Icon name="download" />下載設定交付包</button>
      <p id="package-error" role={packageError ? 'alert' : undefined}>{packageError}</p>
      <p role="status">{packageNotice}</p>
      <p id="client-error">{!recipe.clientName?.trim() ? '請填寫客戶代稱後下載。' : ''}</p>
      {siteTransfer?.result}
      <p id="settings-errors" role={settingsErrors.length ? 'alert' : undefined}>{settingsErrors.length ? `${settingsErrors.join(' ')} 請至「參數設定」修正。` : ''}</p>
      <p id="site-conflict" role={siteConflict ? 'alert' : undefined}>{siteConflict ? `場域設定衝突：${siteConflict} 修正前無法下載設定。` : ''}</p>
      <p id="workflow-error" role={exported.error ? 'alert' : undefined}>{exported.error}</p>
      {issues.length > 0 && <section aria-label="待修正流程"><h3>流程待修正</h3><ul>{issues.map((issue, i) => <li key={i}>{issue.message}{onLocate && <button onClick={() => onLocate(issue)}>前往修改{issue.nodeId ? '節點' : '流程'}</button>}</li>)}</ul></section>}
      {relationNote && (relationsDelivered
        ? <p id="relation-delivery" role="status">{relationNote}</p>
        : <p id="relation-delivery" role="status" className="note note-warning"><Icon name="warning" /><span>{relationNote}</span></p>)}
      <section className="advanced-files" aria-label="個別檔案與載入設定">
        <button aria-expanded={advancedOpen} aria-controls="advanced-files" onClick={() => setAdvancedOpen(!advancedOpen)}>進階：個別檔案與載入設定</button>
        <div id="advanced-files" hidden={!advancedOpen}>
          <p className="muted">個別檔案用來重新載入設定、再次編輯；交付請使用上面的設定交付包。</p>
          <div className="file-card"><Icon name="file" /><div>
            <strong>流程規格</strong><p className="muted">流程節點、子流程、標準表單與已確認的關聯。</p>
            <button disabled={!exported.text} aria-describedby="workflow-error" onClick={() => { downloadJson(exported.text, WORKFLOW_FILE); setNotice('流程規格已下載；不含資料列或樣本內容。'); }}><Icon name="download" />下載流程規格</button>
            <p role="status">{notice}</p>
          </div></div>
          {details && forms && onDetailsImport && onFormsImport && <SettingsTransfer details={details} forms={forms} onDetailsImport={onDetailsImport} onFormsImport={onFormsImport} />}
          <RecipeTransfer recipe={linked} catalog={catalog} blocked={!sha256 || Boolean(siteConflict)} onImport={next => {
            onImport(next);
            setNotice(next.workflowRef && next.workflowRef.sha256 !== sha256 ? '注意：載入的設定檔記錄的流程規格與目前流程不同。請在「流程畫布」匯入對應的流程規格，或重新下載設定交付包。' : '');
          }} />
        </div>
      </section>
    </Column>
    <Column scroll id="contents" title="檔案內容" lead="設定交付包與其中各檔案包含與不包含的項目。">
      <ul className="check-list"><li className="list-title">設定交付包包含</li>{packageIncluded.map(item => <li key={item}><Icon name="check" />{item}</li>)}</ul>
      <ul className="check-list"><li className="list-title">系統設定檔包含</li>{included.map(item => <li key={item}><Icon name="check" />{item}</li>)}</ul>
      <ul className="check-list"><li className="list-title">流程規格包含</li>{workflowIncluded.map(item => <li key={item}><Icon name="check" />{item}</li>)}</ul>
      <ul className="check-list excluded"><li className="list-title">皆不包含</li>{excluded.map(item => <li key={item}><Icon name="minus" />{item}</li>)}</ul>
    </Column>
  </div>;
}
