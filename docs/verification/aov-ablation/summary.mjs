// 系統包的檔案分類，以及把 results.json 寫成表格（results/summary.md）。

/** 系統包的檔案分類：預期與實際都以這些類別比對。@param {string} name */
export function groupOf(name) {
  if (name === 'config/system.recipe.json') return 'recipe';
  if (name === 'aov/workflow.aov.json') return 'flow-document';
  if (/^aov\/kit-workflows\.(json|md)$/.test(name)) return 'kit-workflow-summary';
  if (/^docs\/manual-[a-z]+\.md$/.test(name)) return 'manuals';
  if (name === 'docs/delivery-README.md') return 'delivery-readme';
  if (name === 'validation/delivery-report.json') return 'delivery-report';
  if (name.startsWith('backend/app/form_definitions_delivered/')) return 'delivered-forms';
  if (name.startsWith('backend/app/form_links_delivered/')) return 'delivered-form-links';
  if (name === 'backend/app/main.py') return 'backend-main';
  if (/^backend\/app\/(system_init|secret_files|guard|license_hardware|license_gate|selfcheck)\.py$/.test(name)) return 'backend-entry';
  if (name.startsWith('backend/')) return 'backend-source';
  if (name === 'permissions/entry_points.json') return 'entry-points';
  if (name === 'permissions/endpoint_permissions.json') return 'endpoint-permissions';
  if (name === 'frontend/src/App.tsx') return 'frontend-app';
  if (name.startsWith('frontend/')) return 'frontend-source';
  if (name.startsWith('kits/')) return 'kit-metadata';
  if (/^aov\/[^/]+\/workflow\.aov\.json$/.test(name)) return 'kit-workflow';
  if (name === 'deployment/backend/requirements.txt') return 'requirements';
  if (name.startsWith('deployment/') || name === '.dockerignore') return 'deployment';
  if (name === 'database/migrations/plan.json') return 'migration-plan';
  if (name.startsWith('evaluator/')) return 'evaluator';
  if (name === 'docs/installation-operations-manual.md') return 'operations-manual';
  if (name === 'validation/report.json') return 'validation-report';
  return `other:${name}`;
}
export const GROUP_NAMES = /** @type {Record<string, string>} */ ({
  recipe: '系統設定檔的副本', 'flow-document': '流程規格的副本', 'kit-workflow-summary': '功能流程總表', manuals: '操作手冊', 'delivery-readme': '交付包說明',
  'delivery-report': '交付包檢查報告', 'delivered-forms': '表單定義', 'delivered-form-links': '表單關聯', 'backend-main': '後端路由接線', 'backend-entry': '後端啟動與初始化程式',
  'backend-source': 'Kit 後端程式', 'entry-points': '入口目錄', 'endpoint-permissions': '端點權限', 'frontend-app': '前端分頁外框',
  'frontend-source': '前端頁面原始碼', 'kit-metadata': 'Kit 契約與清單', 'kit-workflow': 'Kit 流程描述', requirements: 'Python 依賴', deployment: '部署檔',
  'migration-plan': '資料庫結構版本', evaluator: '求值器', 'operations-manual': '安裝維運手冊', 'validation-report': '組裝檢查報告',
});
/** 只是把設定檔與流程規格原樣放進系統包的兩個類別：產出系統的程式不讀它們（README 第 4 節）。 */
export const COPIES = ['recipe', 'flow-document'];
const OUTCOMES = /** @type {Record<string, string>} */ ({ ok: '做出系統包', 'composer-blocked': 'Composer 擋下', 'package-blocked': '交付包未產生', 'assemble-failed': '組裝失敗', 'merge-failed': '併入交付包被拒' });
const DIMENSIONS = /** @type {Record<string, string>} */ ({ outcome: '結果', message: '訊息', recipe: '系統設定檔變的欄位', delivery: '交付包變的檔', system: '系統包變的類別', kits: 'Kit 增減', tabs: '分頁', forms: '表單定義', details: '內容', deterministic: '兩次產生相同' });

/** @param {string} name */
const groupName = name => GROUP_NAMES[name] ?? name;
/** @param {{added: unknown[], removed: unknown[]}} diff */
const plusMinus = diff => (diff.added.length || diff.removed.length) ? [diff.added.length ? `加 ${diff.added.join('、')}` : '', diff.removed.length ? `減 ${diff.removed.join('、')}` : ''].filter(Boolean).join('；') : '不變';
/** @param {unknown} value */
const cell = value => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
/** @param {string[]} head @param {unknown[][]} rows */
const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map(row => `| ${row.map(cell).join(' | ')} |`)].join('\n');

/** @param {any} results */
export function summary(results) {
  const { baseline, variants } = results;
  const made = variants.filter(/** @param {any} v */ v => v.actual.outcome === 'ok');
  const failed = variants.filter(/** @param {any} v */ v => v.actual.outcome !== 'ok');
  const copiesOnly = made.filter(/** @param {any} v */ v => Object.keys(v.actual.system.groups).every(name => COPIES.includes(name)));
  const wrong = variants.filter(/** @param {any} v */ v => !v.match);
  const lines = [
    '# 消融測試結果', '',
    '由 `run.mjs` 產生，請勿手改；重跑會整份覆寫。說明、預期的依據與發現在上一層的 `README.md`。', '',
    '## 1. 基準', '',
    table(['項目', '內容'], [
      ['來源', `\`${baseline.source}\``],
      ['流程文件', `${baseline.document.factories} 個工廠、${baseline.document.graphs} 個生產邏輯或子流程、${baseline.document.nodes} 個節點、${baseline.document.edges} 條連線、${baseline.document.forms} 張表單、${baseline.document.relations} 條關聯`],
      ['重新走一次目前的 Composer', `流程規格與來源${baseline.workflowSameAsSource ? '逐位元相同' : '不同'}；系統設定檔與來源不同的欄位：${[...baseline.recipeDiffersFromSourceAt.added, ...baseline.recipeDiffersFromSourceAt.removed, ...baseline.recipeDiffersFromSourceAt.changed].join('、') || '無'}`],
      ['由動作推導的 Kit', `${baseline.derivedKits.length} 個；推導時的缺口 ${baseline.gaps} 項、需要人決定的 ${baseline.ambiguities} 項`],
      ['系統設定檔的已選功能', baseline.enabledKits.join('、')],
      ['系統包', `${baseline.system.files} 個檔`],
      ['後端路由模組', `${baseline.system.routers.length} 個`],
      ['入口目錄', `${baseline.system.entryPoints} 個入口、${baseline.system.entryRoutes} 條路由`],
      ['前端分頁', baseline.system.tabs.join('、')],
      ['隨系統包帶出的表單定義', `${baseline.system.deliveredForms.length} 張`],
      ['資料庫結構版本', Object.entries(baseline.system.schemaVersions).map(([kit, version]) => `${kit}：${version}`).join('、') || '無'],
      ['Python 依賴', `${baseline.system.requirements} 行`],
      ['同樣的輸入做兩次', `Composer 的三樣產出${baseline.determinism.composerTwice ? '逐位元相同' : '不同'}；系統包${baseline.determinism.assembledTwice ? '逐檔相同' : '不同'}`],
    ]), '',
    '系統包各類別的檔數：', '',
    table(['類別', '檔數'], Object.entries(baseline.system.filesByGroup).sort(([a], [b]) => a < b ? -1 : 1).map(([name, count]) => [groupName(name), count])), '',
    '## 2. 總表', '',
    `${variants.length} 個變體：做出系統包 ${made.length} 個，沒有做出 ${failed.length} 個；與事前寫下的預期完全相符 ${variants.length - wrong.length} 個，不符 ${wrong.length} 個。`, '',
    table(['變體', '改了什麼', '級別', '結果', '系統設定檔變的欄位', '系統包變的類別（新增、移除、內容改變的檔數）', '與預期'], variants.map(/** @param {any} v */ v => [
      `\`${v.id}\``, v.change, v.level, OUTCOMES[v.actual.outcome] ?? v.actual.outcome,
      v.actual.recipe ? (v.actual.recipe.keys.join('、') || '無') : '',
      v.actual.system ? (Object.entries(v.actual.system.groups).sort(([a], [b]) => a < b ? -1 : 1).map(([name, n]) => `${groupName(name)}（${/** @type {any} */ (n).added}、${/** @type {any} */ (n).removed}、${/** @type {any} */ (n).changed}）`).join('；') || '沒有任何檔案改變') : '',
      v.match ? '相符' : `不符：${Object.entries(v.verdict).filter(([, d]) => !/** @type {any} */ (d).ok).map(([k]) => DIMENSIONS[k] ?? k).join('、')}`,
    ])), '',
    '## 3. 做出系統包的變體：結構化比對', '',
    '每一格是與基準的差異；「不變」表示與基準逐項相同。', '',
    table(['變體', 'Kit', '後端路由模組', '入口（鍵；路由數）', '前端分頁', '表單定義', '資料庫結構版本', 'Python 依賴', '系統包未變的檔數'], made.map(/** @param {any} v */ v => {
      const s = v.actual.system;
      const entry = (s.entryPoints.added.length || s.entryPoints.removed.length || s.entryPoints.publicPaths.added.length || s.entryPoints.publicPaths.removed.length)
        ? `加 ${s.entryPoints.added.length}、減 ${s.entryPoints.removed.length}；路由 ${s.entryPoints.routes >= 0 ? '+' : ''}${s.entryPoints.routes}${s.entryPoints.publicPaths.added.length ? `；公開路徑加 ${s.entryPoints.publicPaths.added.join('、')}` : ''}` : '不變';
      const forms = [s.forms.added.length ? `加 ${s.forms.added.join('、')}` : '', s.forms.removed.length ? `減 ${s.forms.removed.join('、')}` : '', s.forms.changed.length ? `改 ${s.forms.changed.join('、')}` : ''].filter(Boolean).join('；') || '不變';
      const versions = [...s.schemaVersions.added.map(/** @param {string} k */ k => `加 ${k}`), ...s.schemaVersions.removed.map(/** @param {string} k */ k => `減 ${k}`), ...s.schemaVersions.changed.map(/** @param {string} k */ k => `改 ${k}`)].join('；') || '不變';
      return [`\`${v.id}\``, plusMinus(s.kits), plusMinus(s.routers), entry, isSame(s.tabs, baseline.system.tabs) ? '不變' : s.tabs.join('、'), forms, versions,
        (s.requirements.added.length || s.requirements.removed.length) ? `加 ${s.requirements.added.length} 行、減 ${s.requirements.removed.length} 行` : '不變', `${s.files.same}／${baseline.system.files}`];
    })), '',
    '## 4. 改了流程或設定，但系統包只有兩份副本不同的變體', '',
    `下列 ${copiesOnly.length} 個變體的系統包，與基準相比只有「${COPIES.map(groupName).join('」與「')}」不同（或其中之一）；後端、前端、入口目錄、表單定義、部署檔逐檔相同。`, '',
    table(['變體', '改了什麼', '級別', '系統包裡不同的檔'], copiesOnly.map(/** @param {any} v */ v => [`\`${v.id}\``, v.change, v.level, (v.actual.system.changedFiles ?? []).join('、')])), '',
    '## 5. 沒有做出系統包的變體', '',
    failed.length ? table(['變體', '改了什麼', '停在哪裡', '訊息', '與預期'], failed.map(/** @param {any} v */ v => [`\`${v.id}\``, v.change, OUTCOMES[v.actual.outcome] ?? v.actual.outcome, v.actual.message ?? '', v.match ? '相符' : '不符'])) : '沒有。', '',
    '## 6. 與預期不符的項目', '',
    wrong.length ? table(['變體', '項目', '事前的預期', '實際'], wrong.flatMap(/** @param {any} v */ v => Object.entries(v.verdict).filter(([, d]) => !/** @type {any} */ (d).ok)
      .map(([k, d]) => [`\`${v.id}\``, DIMENSIONS[k] ?? k, show(/** @type {any} */ (d).expected), show(/** @type {any} */ (d).actual)]))) : '沒有。', '',
    '## 7. 事前寫下的預期與依據', '',
    '取自 `variants.mjs`（在任何變體執行之前提交）。沒有列在「預期會變」裡的類別，就是預期不變。', '',
    table(['變體', '預期結果', '系統設定檔預期會變的欄位', '交付包預期會變的檔', '系統包預期會變的類別', '依據'], variants.map(/** @param {any} v */ v => [
      `\`${v.id}\``, (OUTCOMES[v.verdict.outcome.expected] ?? v.verdict.outcome.expected) + (v.verdict.message ? `（${v.verdict.message.expected}）` : ''),
      // 預期不是「做出系統包」的變體，沒有寫這三欄的預期。
      v.verdict.recipe ? show(v.verdict.recipe.expected) : (v.verdict.outcome.expected === 'ok' ? '（實際沒有做出系統包，未比對）' : ''),
      v.verdict.delivery ? v.verdict.delivery.expected.join('、') : '', v.verdict.system ? show(v.verdict.system.expected) : '', v.basis,
    ])), '',
  ];
  return lines.join('\n');
}
/** @param {unknown[]} a @param {unknown[]} b */
const isSame = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
/** @param {unknown} value */
function show(value) {
  if (Array.isArray(value)) return value.map(item => typeof item === 'string' ? groupName(item) : JSON.stringify(item)).join('、') || '（無）';
  if (value && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
