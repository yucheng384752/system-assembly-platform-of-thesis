// rules.mjs 的型別。實作在 rules.mjs（純 JavaScript，kit-check 在 Node 直接執行）；改函式或清單時兩邊要一起改。
export const ORDER_NAMES: string[];
export const isOrderKey: (key: string) => boolean;
export const secretKeyName: (key: string) => boolean;
export const SECRET_TEXT: RegExp;
export const SECRET_ADVICE: string;
