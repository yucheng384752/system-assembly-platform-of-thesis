// 已知不一致清單（設定收斂 M2，2026-12-02 依 main c4fa69c 的資料）。
// configConsistency.test.ts 的每項檢查都對照這份清單：清單外的不一致會讓測試失敗；清單內的項目若已經一致，
// 或現值（current）與實際不同，也會失敗。所以修好資料的人要同時刪掉對應的那一筆。
// 這份清單不是豁免：每一筆都是待處理的矛盾。修正屬於草案的 M3、M4（多數要改 kits/ 或既有 schema，需 user 逐項核准），
// 這裡只負責讓它們看得見、不再增加。draftIssue 是草案
// 「Claude outputs/kit-aov-convergence-and-test-generation-draft.md」A2 的問題編號。
export type CheckId = 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7' | 'C8';

export interface KnownInconsistency {
  /** 哪一項檢查。 */ check: CheckId;
  /** 檢查產生的識別字，必須與測試輸出的 key 完全相同。 */ key: string;
  /** 不一致所在的檔案。 */ file: string;
  /** 欄位。 */ field: string;
  /** 現值；測試會核對。 */ current: string;
  /** 應有值；尚待 user 決定者照實寫明。 */ expected: string;
  /** 草案 A2 的問題編號。 */ draftIssue: string;
  note?: string;
}

const KIT_ID = '^[a-z][a-z0-9-]*-kit$';
const looseKitId = (location: string, current: string, note?: string): KnownInconsistency => ({
  check: 'C7', key: `C7:${location}`, file: location.split('#')[0], field: location.split('#')[1] ?? 'Kit 識別字的檢查式',
  current, expected: KIT_ID, draftIssue: '13', ...(note ? { note } : {}),
});
const renamed = (kit: string, composer: string, manifest: string): KnownInconsistency => ({
  check: 'C3', key: `C3:composer:${kit}`, file: 'config/kits/overlay.json', field: `presentation.${kit}.displayName`,
  current: composer, expected: `與 kits/${kit}/manifest.json 的 displayName「${manifest}」相同；以哪一邊為準待 user 決定（草案待決問題 2）`, draftIssue: '11',
});

export const KNOWN_INCONSISTENCIES: KnownInconsistency[] = [
  // C1：同一條路由在契約與能力登錄的能力 id 不同。草案原則是以契約為準（待決問題 6）。
  { check: 'C1', key: 'C1:route:generic-forms-kit:POST /api/dataflows/links', file: 'config/registry/generic-forms-kit.json', field: 'capabilities[].id（POST /api/dataflows/links）',
    current: 'dataflows.links.upsert', expected: 'dataflows.links.create（kits/generic-forms-kit/kit.contract.json 的 entryPoints）', draftIssue: '9',
    note: '改 id 會影響動作目錄的 requires 與範例庫對應（D187），屬 M3' },
  { check: 'C1', key: 'C1:route:mod-subscription-kit:GET /api/mod/subscriptions/{external_subscription_id}/entitlements', file: 'config/registry/mod-subscription-kit.json',
    field: 'capabilities[].id（GET /api/mod/subscriptions/{external_subscription_id}/entitlements）',
    current: 'subscriptions.entitlements.get', expected: 'subscriptions.entitlements（kits/mod-subscription-kit/kit.contract.json 的 entryPoints）', draftIssue: '9',
    note: '草案只舉 dataflows 一例，這一筆是同類問題，由本檢查找出' },
  { check: 'C1', key: 'C1:route:upload-validation-kit:GET /api/validate', file: 'config/registry/upload-validation-kit.json', field: 'capabilities[].id（GET /api/validate）',
    current: 'upload.validation.get', expected: 'validate.result.get（kits/upload-validation-kit/kit.contract.json 的 entryPoints）', draftIssue: '9',
    note: '草案只舉 dataflows 一例，這一筆是同類問題，由本檢查找出' },

  // C2：系統包組裝只查基線清單的版本，覆寫新增的三個 Kit 自己寫的 0.1.0 沒被採用（libs/kit-catalog/catalog.mjs 的 packagedKitVersion）。
  // services/package/tests/package.test.mjs 目前把這個結果寫成預期值；修正會改變 system-manifest 的內容，需另行決定。
  ...['entry-permission-kit', 'factory-core-kit', 'analytical-four-kit'].map((kit): KnownInconsistency => ({
    check: 'C2', key: `C2:system-manifest:${kit}`, file: 'services/package/assemble-system.mjs（system-manifest.json 的 kits[].version）', field: `kits[${kit}].version`,
    current: 'c4b2b7b-ui.1', expected: '0.1.0（config/kits/overlay.json 的 add[].version，也是流程描述與手冊資料夾使用的版本）', draftIssue: '4',
  })),

  // C3：Composer 的顯示名稱（覆寫的 presentation）與隨系統包交付的 manifest.json 名稱不同。
  renamed('analytics-kit', '資料分析', '分析與報表'),
  renamed('audit-edit-kit', '稽核與修正', '稽核與資料修正'),
  renamed('generic-forms-kit', '通用表單', '通用表格'),
  renamed('import-pipeline-kit', '資料匯入', '資料匯入流程'),
  renamed('logs-ops-kit', '運作日誌', '日誌與維運'),
  renamed('mod-subscription-kit', '訂閱服務串接', 'MOD 訂閱串接'),
  renamed('platform-core-kit', '系統基本功能', '平台核心'),
  renamed('station-admin-kit', '站點管理', '站點與規則管理'),

  // C4：runtimeEnv 宣告在不讀它的 Kit。
  ...['VALID_MATERIALS_CSV', 'VALID_SLITTING_MACHINES_CSV'].map((name): KnownInconsistency => ({
    check: 'C4', key: `C4:upload-validation-kit:${name}`, file: 'kits/upload-validation-kit/manifest.json', field: `runtimeEnv（${name}）`,
    current: '由 platform-core-kit 讀取', expected: '宣告在實際讀取的 platform-core-kit（kits/platform-core-kit/src/backend/app/config/constants.py）', draftIssue: '25',
    note: '需改 kits/，屬 M3，要 user 同意',
  })),
  ...['SECRET_KEY', 'AUTH_MODE'].map((name): KnownInconsistency => ({
    check: 'C4', key: `C4:tenant-auth-kit:${name}`, file: 'kits/tenant-auth-kit/manifest.json', field: `runtimeEnv（${name}）`,
    current: '由 platform-core-kit 讀取', expected: 'tenant-auth-kit 已廢除（D03）、不會被組裝：宣告移到實際讀取的 platform-core-kit，或隨這個 Kit 一併移除', draftIssue: '25、29',
    note: '草案沒有逐筆列出，由本檢查找出；需改 kits/',
  })),

  // C5：必要 Kit 有目錄以外的來源。
  { check: 'C5', key: 'C5:code:services/package/assemble-system.mjs:entry-permission-kit', file: 'config/kits/overlay.json', field: 'add[entry-permission-kit].required',
    current: 'required: false', expected: '二擇一：目錄改為 required: true（並更新過時的說明文字），或取消 assemble-system.mjs 的硬條件；待 user 決定（草案待決問題 3）', draftIssue: '6、23',
    note: '目前因為必要的 Kit 都相依它，Composer 實際上一定會帶入，所以畫面選不出會被組裝拒絕的組合' },
  { check: 'C5', key: 'C5:flows:import-pipeline-kit', file: 'config/flows.json', field: 'data-import.required 與 kits',
    current: '只由 config/flows.json 的必要流程帶入', expected: '由目錄的 required 或相依推導得出；flows.json 保留、降級或移除待 user 決定（草案待決問題 14）', draftIssue: '6',
    note: 'kit-check 實測（D217）沒有 import-pipeline-kit 組不出系統，所以它實際上是必帶的，只是目錄沒有這樣寫' },

  // C7：Kit 識別字的格式比 D217 的格式寬，或沒有格式。收緊屬 M4（加法式 schema 收緊）。
  looseKitId('schemas/kit-registry.schema.json#/properties/kitId', '^[a-z0-9-]+$'),
  looseKitId('schemas/kit-registry.schema.json#/$defs/capability/properties/implementedBy/oneOf/1/properties/kitId', '^[a-z0-9-]+$'),
  looseKitId('schemas/kit-workflow.schema.json#/properties/kitId', '^[a-z0-9-]+$'),
  looseKitId('schemas/action-catalog.schema.json#/properties/actions/items/properties/requiresKits/items/properties/kitId', '^[a-z0-9-]+$'),
  looseKitId('schemas/entry-points.schema.json#/$defs/entryPoint/properties/kitId', '^[a-z0-9-]+$'),
  looseKitId('schemas/executable-plan.schema.json#/$defs/node/properties/binding/properties/kitId', '（沒有 pattern）', '只限制長度 1 到 200'),
  looseKitId('schemas/license.schema.json#/$defs/licensePayload/properties/enabledKits', '^[a-z0-9-]+$'),
  looseKitId('schemas/license.schema.json#/$defs/licensePayloadV3/properties/enabledKits', '^[a-z0-9-]+$', '引用 licensePayload 的同一個定義'),
  looseKitId('schemas/manual.schema.json#/properties/kitId', '^[a-z0-9-]+$'),
  looseKitId('schemas/package-manifest.schema.json#/properties/kits/items/properties/id', '^[a-z0-9-]+$'),
  looseKitId('schemas/recipe.schema.json#/properties/enabledKits', '^[a-z0-9-]+$', '基線版的格式；收緊前要確認既有 Recipe 都符合'),
  looseKitId('schemas/recipe.schema.json#/$defs/frontendNavigationItem/properties/kit', '^[a-z0-9-]+$'),
  looseKitId('schemas/ui-definition.schema.json#/properties/kitId', '^[a-z][a-z0-9-]*$', '第三種寬嚴：要求字母開頭，但不要求 -kit 結尾'),
  looseKitId('services/installer/engine/license.py', '^[a-z0-9-]+$', '安裝引擎驗證授權檔 enabledKits 的檢查式（原始碼寫成 fullmatch 的 [a-z0-9-]+）'),
];
