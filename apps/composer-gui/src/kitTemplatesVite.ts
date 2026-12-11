import { KitFileMissing, type TemplateSource } from './kitTemplates';

// The real source of the Kits' setting templates: kits/ is read at build time, read-only (the same way kitWorkflows.ts reads each Kit's workflow file).
// Contracts are small and loaded with the page; a value form is fetched only when a Kit's contract declares it, so the JSON of every Kit does not ride along. Only kits/<kit>/settings/ is bundled: that is where a Kit keeps its value forms (docs/kit-authoring.md). A contract file that is not valid JSON would break the page at build time (eager import); kit-check, which runs in npm test, is what stops one from being delivered.
const contracts = import.meta.glob('../../../kits/*/kit.contract.json', { eager: true, import: 'default' }) as Record<string, { settingTemplates?: unknown }>;
const forms = import.meta.glob('../../../kits/*/settings/**/*.json', { import: 'default' }) as Record<string, () => Promise<unknown>>;
const at = (kit: string, file: string) => `../../../kits/${kit}/${file}`;

export const kitTemplateSource: TemplateSource = {
  contract: kit => contracts[at(kit, 'kit.contract.json')],
  form: (kit, schemaRef) => {
    const load = forms[at(kit, schemaRef)];
    return load ? load() : Promise.reject(new KitFileMissing('這個 Kit 的契約指到的檔案不在它的 settings/ 資料夾裡'));
  },
};
