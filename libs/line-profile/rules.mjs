// D259: the two things a line profile may not carry, as plain functions with no dependency, so the profile check (TypeScript, runs in the
// browser) and kit-check (Node, checks a Kit's value forms) judge by the same rule.

/** Property names that carry the order of stations (order is read from the flow alone). Compared after lower-casing and dropping every
 * character that is not a letter or digit, so station_order, station-order and stationOrder are one name. A name outside this list is not
 * caught: the check guards against the usual spellings, it does not prove that no order is carried. */
export const ORDER_NAMES = ['stations', 'stationorder', 'stationsequence', 'sequence', 'seq', 'order', 'steps', 'next', 'nextstation', 'nextstations', 'route', 'routing', 'processorder'];
export const isOrderKey = key => ORDER_NAMES.includes(String(key).toLowerCase().replace(/[^a-z0-9]/g, ''));

/** A property name that says its value is a secret. The name is cut into words (camelCase, acronyms such as DBPassword, `_`, `-`, digits), each
 * word loses a trailing number and a plural s, and the name is a secret when a secret word is in it, unless the word after it says the value is
 * only about the secret (tokenCount, passwordLength, connectionType). A name written as one lower-case word (dbpassword, sharedsecret,
 * connectionstring) is a secret when it ends in a secret word; secretary and tokencount do not. A name that ends in "connection" is refused
 * too (dbConnection, connectionUrl, and so pipeConnection as well: they cannot be told apart reliably), so a Kit that means a pipe uses
 * another word. `secret_ref` is the one name allowed, and its value has to be a plain reference. */
const SECRET_WORDS = new Set(['password', 'passwd', 'pwd', 'secret', 'token', 'credential', 'dsn']);
const SECRET_PAIRS = new Set(['api key', 'private key', 'access key', 'secret key', 'connection string', 'auth header']);
const ABOUT_ONLY = new Set(['count', 'type', 'level', 'length', 'limit', 'size', 'max', 'min', 'ttl', 'expiry', 'expires', 'name', 'kind', 'mode', 'label', 'enabled', 'required', 'policy', 'rotation', 'age']);
const CONNECTION_FOLLOWERS = new Set(['string', 'url', 'uri', 'info', 'params', 'config', 'details']);
const JOINED_ENDINGS = ['password', 'passwd', 'pwd', 'secret', 'token', 'credential', 'dsn', 'apikey', 'privatekey', 'accesskey', 'secretkey', 'connectionstring', 'connection'];
const JOINED_WITH_SUFFIX = /^(?:password|passwd|pwd|secret|token|credential|dsn|apikey|privatekey)(?:value|plain|hash|pem|string|url|json|file)$/;
const stem = word => { const w = word.replace(/\d+$/, ''); return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w; };
export const secretKeyName = key => {
  const words = String(key).replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
    .split(/[^a-z0-9]+/).map(stem).filter(Boolean);
  if (!words.length) return false;
  if (words.length === 1) {
    const w = words[0];
    return JOINED_WITH_SUFFIX.test(w) || JOINED_ENDINGS.some(ending => w.endsWith(ending));
  }
  return words.some((word, i) => {
    const next = words[i + 1];
    if (SECRET_WORDS.has(word)) return !(next && ABOUT_ONLY.has(next));
    if (word === 'connection') return next === undefined || CONNECTION_FOLLOWERS.has(next);
    return next !== undefined && SECRET_PAIRS.has(`${word} ${next}`) && !ABOUT_ONLY.has(words[i + 2]);
  }) || JOINED_ENDINGS.some(ending => words.join('').endsWith(ending) && ending.length > 8);
};

/** A text value that looks like a credential: a URL with a password in it (the user may be empty: redis://:pw@host), a private key or
 * certificate block, a Bearer token (a word with a digit or a symbol, or a long one), or name=value for a password-like name, whatever is in
 * front of the name (PGPASSWORD=x, db_password=x). A URL that merely contains an @, or a port followed by a path with an @, is not one. */
export const SECRET_TEXT = /\w+:\/\/[^\s/@:]*:(?!\d+(?:[/?#]|$))[^\s@]*@|BEGIN (?:[A-Z]+ )*PRIVATE KEY|BEGIN CERTIFICATE|Bearer\s+(?:(?=\S*[\d._~+/=-])[A-Za-z0-9._~+/=-]{6,}|[A-Za-z0-9]{12,})|(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\s*=\s*\S/i;

/** The way out, said wherever a secret is refused. */
export const SECRET_ADVICE = '若這不是秘密值，請 Kit 把欄位改成別的名稱（以 connection 結尾的名稱也會被擋，可改用 connector、joint 之類）；若是，請改用 secret_ref 外部引用。';
