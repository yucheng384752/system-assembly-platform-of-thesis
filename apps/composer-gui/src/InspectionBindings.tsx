import { createContext, useContext } from 'react';

/** A field a product's inspection spec (parameter settings) is bound to. The canvas does not hold the settings, so the page that does
 * hands this list down; the form editor uses it to refuse making such a field an item field (D255). */
export interface InspectionBinding { formId: string; fieldId: string; product: string; /** The product code: unique once the settings are valid, and not the name, which the settings allow to repeat or to be empty. */ productId: string }
export const InspectionBindings = createContext<readonly InspectionBinding[]>([]);
export const useInspectionBindings = () => useContext(InspectionBindings);
