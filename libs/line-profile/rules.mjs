// D259: the two things a line profile may not carry, as plain functions with no dependency, so the profile check (TypeScript, runs in the
// browser) and kit-check (Node, checks a Kit's value forms) judge by the same rule.

/** Property names that carry the order of stations (order is read from the flow alone). Compared after lower-casing and dropping every
 * character that is not a letter or digit, so station_order, station-order and stationOrder are one name. A name outside this list is not
 * caught: the check guards against the usual spellings, it does not prove that no order is carried. */
export const ORDER_NAMES = ['stations', 'stationorder', 'stationsequence', 'sequence', 'seq', 'order', 'steps', 'next', 'nextstation', 'nextstations', 'route', 'routing', 'processorder'];
export const isOrderKey = key => ORDER_NAMES.includes(String(key).toLowerCase().replace(/[^a-z0-9]/g, ''));

/** A property name that says its value is a secret. The name is cut into words (camelCase, acronyms such as DBPassword, `_`, `-`, digits),
 * each word loses a trailing number and a plural s, and the name is a secret when:
 * - a secret word (password, token, ...) is in it, unless the one word after it is the LAST word of the name and says the value is only about
 *   the secret (tokenCount, passwordLength, tokenExpiry; passwordTypeValue is still refused);
 * - "connection" is in it, unless the same holds (connectionType is fine; connection, connectionString, connectionHost are not);
 * - a pair such as api key, private key, access key, connection string is in it (same exception);
 * - a word written joined and lower-case contains a secret word (dbpassword, mypasswordvalue, connectionstr), unless it is a known
 *   other word (secretary, tokenizer) or a secret word plus a plain measure (tokencount, passwordlength).
 * Known and accepted over-refusals: pipeConnection and reconnection, max_tokens. `secret_ref` is the one name allowed, and its value has to
 * be a plain reference. The lists are judgement, not a proof: a Kit that is refused wrongly picks another name (SECRET_ADVICE). */
const SECRET_WORDS = new Set(['password', 'passwd', 'pwd', 'secret', 'token', 'credential', 'dsn']);
const SECRET_PAIRS = new Set(['api key', 'private key', 'access key', 'secret key', 'connection string', 'auth header']);
/** Words that make the name about the secret, not the secret itself, when they are the last word. */
const ABOUT_ONLY = new Set(['count', 'type', 'level', 'length', 'limit', 'size', 'max', 'min', 'ttl', 'expiry', 'expires', 'name', 'kind', 'mode', 'label']);
/** The measures that are plain enough to follow a joined word (tokencount) without the name being a secret; name and label are not here. */
const MEASURE = /(?:count|type|level|length|limit|size|max|min|ttl|expiry|expires)$/;
const JOINED_SECRETS = ['password', 'passwd', 'pwd', 'secret', 'token', 'credential', 'dsn', 'apikey', 'privatekey', 'accesskey', 'secretkey', 'connection'];
const OTHER_WORDS = new Set(['secretary', 'secretaries', 'secretariat', 'tokenizer', 'tokenize', 'tokenized', 'tokenization', 'tokenizers']);
const stem = word => { const w = word.replace(/\d+$/, ''); return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w; };
const joinedSecret = word => {
  if (OTHER_WORDS.has(word) || SECRET_WORDS.has(word) || word === 'connection') return false; // the exact words are judged with their neighbours
  const measured = MEASURE.exec(word);
  const rest = measured ? word.slice(0, measured.index) : word;
  if (measured && JOINED_SECRETS.some(secret => rest.endsWith(secret))) return false;
  return JOINED_SECRETS.some(secret => word.includes(secret));
};
export const secretKeyName = key => {
  const words = String(key).replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
    .split(/[^a-z0-9]+/).map(stem).filter(Boolean);
  const last = words.length - 1;
  const aboutOnly = at => at === last && ABOUT_ONLY.has(words[at]);
  return words.some((word, i) => {
    if (SECRET_WORDS.has(word) || word === 'connection') return !aboutOnly(i + 1);
    if (i < last && SECRET_PAIRS.has(`${word} ${words[i + 1]}`)) return !aboutOnly(i + 2);
    return joinedSecret(word);
  });
};

/** A text value that looks like a credential: a URL with a password in it (the user may be empty: redis://:pw@host), a private key or
 * certificate block, a Bearer token (a word with a digit or a symbol, or a long one), or name=value for a password-like name, whatever is in
 * front of the name (PGPASSWORD=x, db_password=x). A URL that merely contains an @, or a port followed by a path with an @, is not one. */
export const SECRET_TEXT = /\w+:\/\/[^\s/@:]*:(?!\d+(?:[/?#]|$))[^\s@]*@|BEGIN (?:[A-Z]+ )*PRIVATE KEY|BEGIN CERTIFICATE|Bearer\s+(?:(?=\S*[\d._~+/=-])[A-Za-z0-9._~+/=-]{6,}|[A-Za-z0-9]{12,})|(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\s*=\s*\S/i;

/** The way out, said wherever a secret is refused. */
export const SECRET_ADVICE = '若這不是秘密值，請 Kit 把欄位改成別的名稱（以 connection 結尾的名稱也會被擋，可改用 connector、joint 之類）；若是，請改用 secret_ref 外部引用。';

// ---- "applies to these nodes" fields (D259, docs/kit-line-settings.md 3.3.1) ----
// A value form marks a field with "x-nodeList": true to say its value is a SET of the line's nodes, not an order. Ajv is strict, so the keyword
// has to be registered on every Ajv that compiles a value form (it changes no verdict).
export const NODE_LIST_KEYWORD = 'x-nodeList';
export const registerNodeListKeyword = ajv => { ajv.addKeyword({ keyword: NODE_LIST_KEYWORD, schemaType: 'boolean' }); return ajv; };

/** Where a value form puts its marked fields and its closed choices. A path is the property names joined by `.`, with `[]` for an array's
 * items (`rules[].nodes`). Local `$ref`s (`#/$defs/x`) are followed, once each per path. A closed choice is an array whose items are an enum.
 * @param {any} schema @returns {{ nodeList: { path: string, node: any }[], closedChoice: { path: string, options: unknown[] }[] }} */
export const collectFields = schema => {
  const nodeList = [];
  const closedChoice = [];
  const resolve = (node, seen) => {
    if (node && typeof node.$ref === 'string' && node.$ref.startsWith('#/') && !seen.has(node.$ref)) {
      let target = schema;
      for (const part of node.$ref.slice(2).split('/')) target = target?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
      if (target && typeof target === 'object') return resolve(target, new Set([...seen, node.$ref]));
    }
    return node;
  };
  const walk = (raw, path, seen) => {
    const node = resolve(raw, seen);
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    if (node[NODE_LIST_KEYWORD] === true) nodeList.push({ path, node });
    const items = resolve(node.items, seen);
    if (items && Array.isArray(items.enum)) closedChoice.push({ path, options: items.enum });
    for (const [name, child] of Object.entries(node.properties ?? {})) walk(child, path ? `${path}.${name}` : name, seen);
    if (node.items && typeof node.items === 'object') walk(node.items, `${path}[]`, seen);
    for (const key of ['allOf', 'anyOf', 'oneOf']) for (const part of node[key] ?? []) walk(part, path, seen);
  };
  walk(schema, '', new Set());
  return { nodeList, closedChoice };
};

/** A concrete path (`rules[2].nodes`) in the form collectFields writes it (`rules[].nodes`). */
export const generalPath = path => path.replace(/\[\d+\]/g, '[]');

/** The values a collectFields path points at in a value, with their concrete paths.
 * @param {unknown} value @param {string} path @returns {{ at: string, value: unknown }[]} */
export const valuesAt = (value, path) => {
  const parts = path.split(/(?=\[\])|\./).filter(Boolean);
  let found = [{ at: '', value }];
  for (const part of parts) {
    const next = [];
    for (const { at, value: v } of found) {
      if (part === '[]') { if (Array.isArray(v)) v.forEach((item, i) => next.push({ at: `${at}[${i}]`, value: item })); }
      else if (v && typeof v === 'object' && !Array.isArray(v) && part in v) next.push({ at: at ? `${at}.${part}` : part, value: v[part] });
    }
    found = next;
  }
  return found;
};
