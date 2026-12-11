import type { TemplateSource } from './kitTemplates';

// The real source of the Kits' setting templates: kits/ is read at build time, read-only (the same way kitWorkflows.ts reads each Kit's workflow file).
// Contracts are small and loaded with the page; a value form is fetched only when a Kit's contract declares it, so the JSON of every Kit does not ride along.
const contracts = import.meta.glob('../../../kits/*/kit.contract.json', { eager: true, import: 'default' }) as Record<string, { settingTemplates?: unknown }>;
const forms = import.meta.glob('../../../kits/*/**/*.json', { import: 'default' }) as Record<string, () => Promise<unknown>>;
const at = (kit: string, file: string) => `../../../kits/${kit}/${file}`;

export const kitTemplateSource: TemplateSource = {
  contract: kit => contracts[at(kit, 'kit.contract.json')],
  form: (kit, schemaRef) => {
    const load = forms[at(kit, schemaRef)];
    return load ? load() : Promise.reject(new Error('找不到檔案'));
  },
};
