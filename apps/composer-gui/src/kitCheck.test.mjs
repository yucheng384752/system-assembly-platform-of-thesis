// D217: services/package/kit-check.mjs checks assembly against "what Composer always adds". It reads the same data files
// but cannot import catalog.ts (a Vite module), so this test keeps the two answers equal; if Composer's selection rules
// change and the check does not follow, the check would vouch for selections Composer no longer makes.
import { expect, test } from 'vitest';
import { catalogData, composerMinimum } from '../../../services/package/kit-check.mjs';
import { flows, kits, selectKits } from './catalog';

test('the Kit check starts from exactly what Composer selects before anything is chosen', () => {
  expect(composerMinimum(catalogData())).toEqual([...selectKits(kits, [], [], flows, []).enabledKits].sort());
});
