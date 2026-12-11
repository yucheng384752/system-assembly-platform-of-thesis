// rules.mjs 的型別。實作在 rules.mjs（純 JavaScript，kit-check 在 Node 直接執行）；改函式或清單時兩邊要一起改。
export const ORDER_NAMES: string[];
export const isOrderKey: (key: string) => boolean;
export const secretKeyName: (key: string) => boolean;
export const SECRET_TEXT: RegExp;
export const SECRET_ADVICE: string;
export const SECRET_REF: RegExp;
export const NODE_LIST_KEYWORD: string;
export const ENUM_LABELS_KEYWORD: string;
export const registerFormKeywords: <T>(ajv: T) => T;
export const collectFields: (schema: unknown) => { nodeList: { path: string; node: any }[]; inconsistent: string[]; stray: string[] };
export const childPath: (path: string, name: string) => string;
export const itemPath: (path: string, index?: number) => string;
export const lastName: (path: string) => string;
export const generalPath: (path: string) => string;
export const valuesAt: (value: unknown, path: string) => { at: string; value: unknown }[];
