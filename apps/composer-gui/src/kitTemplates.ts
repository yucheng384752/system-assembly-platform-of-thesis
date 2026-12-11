import { declarationsOf, TemplateFormError, type TemplateDeclaration } from '../../../libs/line-profile';

// D264/D265: the setting templates the selected Kits declare, with the form of each value. Where the Kit's files come from is handed in (the real source reads
// kits/ read-only at build time, kitTemplatesVite.ts; the tests hand in a fictional Kit), so nothing here touches kits/. A Kit whose template cannot be used is
// reported with its Kit and template and left out: the page goes on with the others and says so, it neither breaks nor drops it silently.
export interface TemplateSource {
  /** The Kit's contract (kit.contract.json), or undefined when it has none. */
  contract(kit: string): { settingTemplates?: unknown } | undefined;
  /** The Kit's value form file, by the path the contract gives (relative to the Kit's folder). Rejects when it cannot be read. */
  form(kit: string, schemaRef: string): Promise<unknown>;
}
export interface LoadedTemplate { declaration: TemplateDeclaration; schemaRef: string; form: unknown }
/** A template that cannot be used, for the screen: `message` is business language, `detail` is for the Kit's developer. */
export interface TemplateProblem { kit: string; template: string; message: string; detail: string[] }
export interface LoadedTemplates { templates: LoadedTemplate[]; problems: TemplateProblem[] }

const SCHEMA_REF = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\.json$/;
const unusable = (kit: string, template: string, detail: string): TemplateProblem => ({
  kit, template, message: `${kit} 的設定樣板「${template}」的值格式不能使用，這種設定目前無法填寫。請通知這個 Kit 的開發者修正。`, detail: [detail],
});

export async function loadTemplates(source: TemplateSource, kitIds: readonly string[]): Promise<LoadedTemplates> {
  const templates: LoadedTemplate[] = [];
  const problems: TemplateProblem[] = [];
  for (const kit of kitIds) {
    const declared = source.contract(kit)?.settingTemplates;
    if (declared === undefined) continue;
    if (!Array.isArray(declared)) { problems.push(unusable(kit, '（全部）', 'settingTemplates 不是陣列')); continue; }
    for (const entry of declared) {
      const { type, scope, schemaRef } = (entry ?? {}) as Record<string, unknown>;
      if (typeof type !== 'string' || (scope !== 'line' && scope !== 'node') || typeof schemaRef !== 'string') { problems.push(unusable(kit, typeof type === 'string' ? type : '（未命名）', '宣告缺少 type、scope 或 schemaRef')); continue; }
      // Kit-check keeps a value form inside its Kit's folder; this does not trust that a contract it did not check says so.
      if (!SCHEMA_REF.test(schemaRef) || schemaRef.split('/').some(part => part === '..' || part === '.')) { problems.push(unusable(kit, type, `schemaRef「${schemaRef}」不在這個 Kit 的資料夾內`)); continue; }
      let form: unknown;
      try { form = await source.form(kit, schemaRef); } catch (error) { problems.push(unusable(kit, type, `讀不到值格式 ${schemaRef}：${error instanceof Error ? error.message : String(error)}`)); continue; }
      try {
        const [declaration] = declarationsOf(kit, { settingTemplates: [{ type, scope, schemaRef }] }, () => form);
        templates.push({ declaration, schemaRef, form });
      } catch (error) {
        if (error instanceof TemplateFormError) problems.push({ kit, template: type, message: error.message, detail: [...error.problems] });
        else throw error; // not a fault of the Kit's form: a fault in the program, which must not look like one
      }
    }
  }
  return { templates, problems };
}
