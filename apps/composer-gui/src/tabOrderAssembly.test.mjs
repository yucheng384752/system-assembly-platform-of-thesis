// D225: Composer lists the tabs in the order the assembler will give them. The assembler takes the selected Kits in the
// order of their folders (services/preview/assemble.mjs), not the order of the Recipe; Composer cannot call it (it reads
// the disk), so this test keeps Composer's idea of that order equal to the assembler's own answer for every Kit with a page.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { inventory, repository } from '../../../services/preview/assemble.mjs';
import { systemExcluded } from '../../../services/package/assemble-system.mjs';
import { KIT_PAGES, selectedPages } from '../../../services/package/frontend.mjs';
import { assemblyOrder, orderPages } from '../../../libs/ui-runtime/navigation';
import pageData from '../../../config/kits/pages.json';

test('the order Composer shows before anything is moved is the order the assembler builds', async () => {
  const selected = Object.keys(pageData.pages);
  const { included } = await inventory(path.join(repository, 'kits'), selected, systemExcluded);
  expect(included).toEqual(assemblyOrder(selected));
  expect(orderPages(pageData.pages, assemblyOrder(selected)).map(entry => entry.page)).toEqual(selectedPages(included));
  expect(KIT_PAGES).toEqual(pageData.pages);
});

test('the file that holds the ordering rule imports nothing', () => {
  // The assembler compiles this one file by itself and loads the result without a location, so an import that stayed in
  // the output could not be resolved. Said here by name, so the failure does not look like a broken assembler.
  const source = readFileSync(path.join(repository, 'libs/ui-runtime/navigation.ts'), 'utf8');
  expect(source.split(/\r?\n/).filter(line => /^\s*(import|export\s.*\sfrom)\b/.test(line))).toEqual([]);
});
