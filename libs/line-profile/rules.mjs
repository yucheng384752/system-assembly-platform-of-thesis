// D259: the two things a line profile may not carry, as plain functions with no dependency, so the profile check (TypeScript, runs in the
// browser) and kit-check (Node, checks a Kit's value forms) judge by the same rule.

/** Property names that carry the order of stations (order is read from the flow alone). Compared after lower-casing and dropping every
 * character that is not a letter or digit, so station_order, station-order and stationOrder are one name. A name outside this list is not
 * caught: the check guards against the usual spellings, it does not prove that no order is carried. */
export const ORDER_NAMES = ['stations', 'stationorder', 'stationsequence', 'sequence', 'seq', 'order', 'steps', 'next', 'nextstation', 'nextstations', 'route', 'routing', 'processorder'];
export const isOrderKey = key => ORDER_NAMES.includes(String(key).toLowerCase().replace(/[^a-z0-9]/g, ''));

/** A property name that says its value is a secret: judged by its last word (or last two), not by a substring, so tokenCount, connectionType,
 * pipeConnection, secretary and credentialLevel are not secrets while accessToken, db_password and connectionString are.
 * `secret_ref` is the one name that is allowed, and its value has to be a plain reference. */
const LAST_WORD = new Set(['password', 'passwd', 'pwd', 'secret', 'secrets', 'token', 'tokens', 'credential', 'credentials', 'dsn']);
const LAST_TWO = new Set(['api key', 'apikey', 'private key', 'access key', 'secret key', 'connection string', 'auth header']);
export const secretKeyName = key => {
  const words = String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return false;
  const last = words[words.length - 1];
  return LAST_WORD.has(last) || (words.length > 1 && LAST_TWO.has(`${words[words.length - 2]} ${last}`)) || LAST_TWO.has(last);
};

/** A text value that looks like a credential: a URL with user:password@ in it, a private key or certificate block, a Bearer token of
 * token length, or name=value for a password-like name. A URL that merely contains an @ is not one. */
export const SECRET_TEXT = /\w+:\/\/[^\s/@:]+:[^\s/@]*@|BEGIN (?:[A-Z]+ )*PRIVATE KEY|BEGIN CERTIFICATE|Bearer\s+[A-Za-z0-9._~+/=-]{16,}|\b(?:password|pwd|token|api[_-]?key)\s*=\s*\S/i;

/** The way out, said wherever a secret is refused. */
export const SECRET_ADVICE = '若這不是秘密值，請 Kit 把欄位改成別的名稱；若是，請改用 secret_ref 外部引用。';
