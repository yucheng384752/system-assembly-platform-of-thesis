import { importWorkflow, type AovGraphDocument } from './workflowGraph';
import { kits } from './catalog';
import { parseKitWorkflow } from './kitWorkflows';
import { kitWorkflowToCanvas } from './kitExamples';
import { projectToCanvas } from './projectToCanvas';
import { bundleToCanvas } from './canvasBundle';
import { MAX_JSON_FILE_BYTES } from './fileTransfer';
import { MAX_BUNDLE_BYTES } from '../../../libs/aov-integration';
import type { ProjectFile } from '../../../libs/aov-core';
import type { ProjectDetails } from '../../../libs/aov-integration/projectDetails';
import type { FormLibrary } from '../../../libs/aov-integration/formLibrary';

export function importAny(text: string): { value: AovGraphDocument; notices: string[]; details?: ProjectDetails; forms?: FormLibrary } {
  let input: unknown;
  try { input = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error('無法辨識的檔案格式。原流程已保留。'); }
  if (typeof input === 'object' && input !== null && 'format' in input && input.format === 'composer-kit-workflow'
    && 'kitId' in input && typeof input.kitId === 'string') {
    const kit = kits.find(kit => kit.id === input.kitId);
    if (!kit) throw new Error('此流程所屬功能尚未登錄。原流程已保留。');
    if (!('kitVersion' in input) || input.kitVersion !== kit.version) throw new Error('此流程的功能版本不符。原流程已保留。');
    try { return kitWorkflowToCanvas(parseKitWorkflow(text, kit), kit); }
    catch { throw new Error('此功能的流程內容或連線不符合規格。原流程已保留。'); }
  }
  if (typeof input === 'object' && input !== null
    && (!('format' in input) || (input.format !== 'composer-aov-list' && input.format !== 'composer-kit-workflow'))
    && 'formatVersion' in input && input.formatVersion === 1
    && 'nodes' in input && Array.isArray(input.nodes) && 'flows' in input && Array.isArray(input.flows)) {
    try { return projectToCanvas(input as ProjectFile); }
    catch (failure) { throw new Error(`${failure instanceof Error ? failure.message : '專案檔內容不合法。'}原流程已保留。`); }
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)
    || ('format' in input && input.format !== 'composer-aov-list')) {
    throw new Error('無法辨識的檔案格式。原流程已保留。');
  }
  return importWorkflow(text);
}

// The entry the screen uses (D230). A bundle from the case library is checked against its own checksums first, which takes
// time, so it is the one file that is answered later; every other file is answered at once by importAny, as before.
// Size limits follow each format's own contract: a bundle may be 10,000,000 bytes, every other file stays at 2 MB.
// Pasted text and a chosen file go through here alike.
export function importAnyFile(text: string): ReturnType<typeof importAny> | Promise<ReturnType<typeof importAny>> {
  const tooLarge = (limit: number) => text.length > limit || new TextEncoder().encode(text).length > limit;
  if (tooLarge(MAX_BUNDLE_BYTES)) throw new Error('檔案不可超過 10 MB。原流程已保留。');
  let input: unknown;
  try { input = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { input = undefined; }
  if (typeof input === 'object' && input !== null && 'format' in input && input.format === 'composer-aov-bundle') return bundleToCanvas(text);
  if (tooLarge(MAX_JSON_FILE_BYTES)) throw new Error('流程規格與專案檔不可超過 2 MB；只有整合包可以到 10 MB。原流程已保留。');
  return importAny(text);
}
