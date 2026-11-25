// D225: Composer lists the tabs in the order the assembler will give them. The assembler takes the selected Kits in the
// order of their folders (services/preview/assemble.mjs), not the order of the Recipe; Composer cannot call it (it reads
// the disk), so this test keeps Composer's idea of that order equal to the assembler's own answer for every Kit with a page.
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
