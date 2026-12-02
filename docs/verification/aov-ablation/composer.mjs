// 以 Composer 自己的程式（不是另寫一份）由流程文件產生系統設定檔與設定交付包。
// Composer 的模組用到 Vite 才有的匯入方式（?raw、import.meta.glob），所以這裡開一個不監聽連接埠的 Vite，
// 用它的 SSR 載入器讀進同一份原始碼；不啟動瀏覽器，也不發出任何網路請求。
import { createServer } from 'vite';
import path from 'node:path';

/** @param {string} repo 專案根目錄 */
export async function loadComposer(repo) {
  const root = repo.split(path.sep).join('/');
  const server = await createServer({
    configFile: false, root: `${root}/apps/composer-gui`, appType: 'custom', logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  const load = /** @param {string} name */ name => server.ssrLoadModule(name);
  try {
    const [zip, preview, kitCatalog, workflow, registryData, actions, graph, app, recipeLib, delivery, manual, production, productionPage, navigation, testZip] = await Promise.all([
      load('/src/zip.ts'), load('/src/previewCatalog.ts'), load('/src/catalog.ts'), load('/src/workflow.ts'), load('/src/registryData.ts'),
      load(`/@fs/${root}/libs/ui-runtime/actions.ts`), load('/src/workflowGraph.ts'), load('/src/App.tsx'),
      load(`/@fs/${root}/libs/ui-runtime/recipe.ts`), load('/src/deliveryPackage.ts'), load('/src/manual.ts'),
      load(`/@fs/${root}/libs/ui-runtime/production.ts`), load('/src/ProductionPage.tsx'),
      load(`/@fs/${root}/libs/ui-runtime/navigation.ts`), load('/src/testZip.ts'),
    ]);
    const catalog = preview.catalog;
    const fragments = manual.loadFragments();

    /**
     * 與畫面相同的順序（App.tsx 與 OutputPage.tsx）：流程檢查 → 由動作推導 Kit → 合併選配 → 系統設定檔 → 設定交付包。
     * @param {any} doc 流程文件（composer-aov-list 第 6 版）
     * @param {{manual?: string[], patch?: (recipe: any, context: any) => any}} [settings] manual：流程頁手動勾選的選配功能；
     *   patch：使用者在流程頁、生產設定頁、輸出頁所做的設定（回傳新的 Recipe）
     * @returns {Promise<{stage: 'ok', doc: any, derivedKits: string[], gaps: number, ambiguities: number, recipe: any, recipeText: string, workflowText: string,
     *   fileName: string, bytes: Uint8Array, manifest: any} | {stage: 'composer-blocked' | 'package-blocked', message: string}>}
     */
    async function build(doc, { manual: manualKits = [], patch } = {}) {
      // 畫面第一步的檢查（stepError(0)），也是輸出流程規格前的檢查。
      const problems = [...graph.integrityErrors(doc), ...graph.graphErrors(doc)];
      if (problems.length) return { stage: 'composer-blocked', message: problems[0] };
      const derived = actions.deriveKits(graph.graphActionIds(doc), workflow.actionCatalog, registryData.registry);
      const derivedIds = derived.kits.map(/** @param {{kitId: string}} k */ k => k.kitId);
      const selection = kitCatalog.selectKits(catalog.kits, [], manualKits, kitCatalog.flows, derivedIds);
      const start = app.withSelection({ ...app.initialRecipe, clientName: 'client-a' }, selection.enabledKits);
      const stored = patch ? patch(start, { catalog, navigation, pages: catalog.pages, doc }) : start;
      const recipe = app.withSelection(stored, selection.enabledKits);
      const settings = recipe.productionSettings ?? production.emptyProduction;
      const settingsErrors = [...production.productionErrors(settings), ...productionPage.productionBindings(settings, doc)];
      if (settingsErrors.length) return { stage: 'composer-blocked', message: settingsErrors[0] };
      try {
        const workflowText = graph.exportAovGraph(doc);
        const linked = { ...recipe, workflowRef: { path: workflow.WORKFLOW_FILE, sha256: await workflow.sha256Hex(workflowText) } };
        const recipeText = recipeLib.exportRecipe(linked, catalog);
        const built = await delivery.buildDeliveryPackage(recipeText, workflowText, catalog, { selectedFlows: selection.selectedFlows, flows: kitCatalog.flows, fragments });
        return { stage: 'ok', doc, derivedKits: derivedIds, gaps: derived.gaps.length, ambiguities: derived.ambiguities.length,
          recipe: JSON.parse(recipeText), recipeText, workflowText, fileName: built.fileName, bytes: built.bytes, manifest: built.manifest };
      } catch (error) {
        return { stage: 'package-blocked', message: error instanceof Error ? error.message : String(error) };
      }
    }
    return {
      build, catalog, navigation,
      /** @param {string} text */ importFlow: text => graph.importAovGraph(text).value,
      /** @param {Uint8Array} bytes @returns {{path: string, data: Uint8Array}[]} */ readZip: bytes => testZip.readZip(bytes),
      createZip: zip.createZip,
      close: () => server.close(),
    };
  } catch (error) { await server.close(); throw error; }
}
