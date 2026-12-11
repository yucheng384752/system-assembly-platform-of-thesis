import { declarationsOf, TemplateFormError, type TemplateDeclaration } from '../../../libs/line-profile';

// D264/D265: the setting templates the selected Kits declare, with the form of each value. Where the Kit's files come from is handed in (the real source reads
// kits/ read-only at build time, kitTemplatesVite.ts; the tests hand in a fictional Kit), so nothing here touches kits/. A Kit whose template cannot be used is
// reported with its Kit and template and left out: the page goes on with the others and says so, it neither breaks nor drops it silently.
export interface TemplateSource {
  /** The Kit's contract (kit.contract.json), or undefined when it has none. */
  contract(kit: string): { settingTemplates?: unknown } | undefined;
  /** The Kit's value form file, by the path the contract gives (relative to the Kit's folder). Rejects with KitFileMissing when the Kit names a file that is not there
   * (the Kit's fault); any other rejection is the environment's (the file could not be fetched), and is told differently. */
  form(kit: string, schemaRef: string): Promise<unknown>;
}
/** The Kit's contract names a value form that is not among its files. */
export class KitFileMissing extends Error {}
export interface LoadedTemplate { declaration: TemplateDeclaration; schemaRef: string; form: unknown }
/** A template that cannot be used, for the screen: `message` is business language, `detail` is for the Kit's developer. */
/** `reason`: kit = the Kit's declaration or form is wrong; environment = the form could not be fetched, try again; program = a fault of this program, not the Kit's. */
export interface TemplateProblem { kit: string; template: string; reason: 'kit' | 'environment' | 'program'; message: string; detail: string[] }
export interface LoadedTemplates { templates: LoadedTemplate[]; problems: TemplateProblem[] }

/** Value forms live under the Kit's settings/ folder (docs/kit-authoring.md); no . or .. segment, so a path means one place. */
const SCHEMA_REF = /^settings(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+\.json$/;
const unusable = (kit: string, template: string, detail: string): TemplateProblem => ({
  kit, template, reason: 'kit', message: `${kit} 的設定樣板「${template}」的值格式不能使用，這種設定目前無法填寫。請通知這個 Kit 的開發者修正。`, detail: [detail],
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
      // Kit-check keeps a value form in the Kit's settings/ folder; this does not trust that a contract it did not check says so.
      if (!SCHEMA_REF.test(schemaRef) || schemaRef.split('/').some(part => part === '..' || part === '.')) { problems.push(unusable(kit, type, `schemaRef「${schemaRef}」寫法不被接受（要在 settings/ 底下，不可含 . 或 .. 片段）`)); continue; }
      let form: unknown;
      try { form = await source.form(kit, schemaRef); } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        if (error instanceof KitFileMissing) problems.push(unusable(kit, type, `找不到值格式 ${schemaRef}：${why}`));
        else problems.push({ kit, template: type, reason: 'environment', message: `${kit} 的設定樣板「${type}」暫時讀不到，請重新整理頁面再試。`, detail: [`讀取值格式 ${schemaRef} 失敗：${why}`] });
        continue;
      }
      try {
        const [declaration] = declarationsOf(kit, { settingTemplates: [{ type, scope, schemaRef }] }, () => form);
        templates.push({ declaration, schemaRef, form });
      } catch (error) {
        if (error instanceof TemplateFormError) problems.push({ kit, template: type, reason: 'kit', message: error.message, detail: [...error.problems] });
        else {
          // Not a fault of the Kit's form: a fault in the program, which must not look like the Kit's. The others still load.
          console.error(`設定樣板載入時的程式錯誤（${kit}／${type}）`, error);
          problems.push({ kit, template: type, reason: 'program', message: `${kit} 的設定樣板「${type}」無法載入（程式內部錯誤，不是 Kit 的問題）。請通知 Composer 的開發者。`, detail: [error instanceof Error ? error.message : String(error)] });
        }
      }
    }
  }
  return { templates, problems };
}

/** What the contracts declare (type, scope), whatever becomes of each value form: the declaration is the Kit's, a form that cannot be used is the loader's problem. */
export function declaredScopes(source: TemplateSource, kitIds: readonly string[]): { kit: string; type: string; scope: 'line' | 'node' }[] {
  return kitIds.flatMap(kit => {
    const declared = source.contract(kit)?.settingTemplates;
    if (!Array.isArray(declared)) return [];
    return declared.flatMap(entry => {
      const { type, scope } = (entry ?? {}) as Record<string, unknown>;
      return typeof type === 'string' && (scope === 'line' || scope === 'node') ? [{ kit, type, scope }] : [];
    });
  });
}
