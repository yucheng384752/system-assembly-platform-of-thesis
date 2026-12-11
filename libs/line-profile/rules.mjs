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

/** The one form a `secret_ref` value may take: a plain reference to something kept elsewhere. The profile check and the form on the screen both apply it. */
export const SECRET_REF = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/;

/** The way out, said wherever a secret is refused. */
export const SECRET_ADVICE = '若這不是秘密值，請 Kit 把欄位改成別的名稱（以 connection 結尾的名稱也會被擋，可改用 connector、joint 之類）；若是，請改用 secret_ref 外部引用。';

// ---- "applies to these nodes" fields (D259, docs/kit-line-settings.md 3.3.1) ----
// A value form marks a field with "x-nodeList": true to say its value is a SET of the line's nodes, not an order. Ajv is strict, so the keyword
// has to be registered on every Ajv that compiles a value form (it changes no verdict).
export const NODE_LIST_KEYWORD = 'x-nodeList';
export const ENUM_LABELS_KEYWORD = 'x-enumLabels';
/** Registers the two annotations a value form may carry (x-nodeList, x-enumLabels) on an Ajv; neither changes a verdict. Every Ajv that compiles a value form calls this. */
export const registerFormKeywords = ajv => {
  ajv.addKeyword({ keyword: NODE_LIST_KEYWORD, schemaType: 'boolean' });
  ajv.addKeyword({ keyword: ENUM_LABELS_KEYWORD, schemaType: 'object' });
  return ajv;
};

// A field path is the property names joined by `.`, with `[]` (a general path) or `[3]` (a concrete one) for an array's items: `rules[].nodes`.
// A name that contains `.`, `[`, `]` or `\` is written with a backslash in front of each of them, so `a.b` (one property) and `a` then `b` (two) differ.
const escapeName = name => name.replace(/[\\.[\]]/g, '\\$&');
/** The path of a property under `path`. */
export const childPath = (path, name) => path ? `${path}.${escapeName(name)}` : escapeName(name);
/** The path of an item of the array at `path` (`index` absent for the general form). */
export const itemPath = (path, index) => `${path}[${index ?? ''}]`;
/** Takes a path apart: `{ key }` for a property, `{ index }` for an array item (null when general). */
const parsePath = path => {
  const parts = [];
  let key = null;
  for (let i = 0; i < path.length; i++) {
    const c = path[i];
    if (c === '\\') key = (key ?? '') + path[++i];
    else if (c === '.' || c === '[') {
      if (key !== null) { parts.push({ key }); key = null; }
      if (c === '[') { const end = path.indexOf(']', i); const n = path.slice(i + 1, end); parts.push({ index: n === '' ? null : Number(n) }); i = end; }
    } else key = (key ?? '') + c;
  }
  if (key !== null) parts.push({ key });
  return parts;
};
/** The property name a path ends in (an array's own name when it ends in `[]`), or '' for the root. */
export const lastName = path => parsePath(path).findLast(p => 'key' in p)?.key ?? '';
/** A concrete path (`rules[2].nodes`) in the form collectFields writes it (`rules[].nodes`). */
export const generalPath = path => parsePath(path).reduce((out, p) => 'key' in p ? childPath(out, p.key) : itemPath(out), '');

/** Where a value form puts its marked fields. Local `$ref`s (`#/$defs/x`) are followed, once each per path.
 * - `nodeList`: the marked fields, by path.
 * - `inconsistent`: paths that two branches of one oneOf/anyOf declare, one marked and the other not (the exemption is by path, so the branches must agree).
 * - `stray`: JSON pointers of marks that this reading does not reach (inside if/then, patternProperties, additionalProperties, prefixItems, an unused $defs ...): they would do nothing.
 * @param {any} schema @returns {{ nodeList: { path: string, node: any }[], inconsistent: string[], stray: string[] }} */
export const collectFields = schema => {
  const nodeList = [];
  const reached = new Set();
  const occurrences = []; // { path, marked, choices: ['<choice>:<branch>', ...] }
  let choiceCount = 0;
  // Follows a local $ref; `seen` is the chain of refs followed on the way down, so a form that refers back to itself (a tree) stops at the second visit.
  const resolve = (node, seen) => {
    if (node && typeof node.$ref === 'string' && node.$ref.startsWith('#/') && !seen.has(node.$ref)) {
      let target = schema;
      for (const part of node.$ref.slice(2).split('/')) target = target?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
      if (target && typeof target === 'object') return resolve(target, new Set([...seen, node.$ref]));
    }
    return { node, seen };
  };
  const walk = (raw, path, from, choices, field) => {
    const { node, seen } = resolve(raw, from);
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    const marked = node[NODE_LIST_KEYWORD] === true;
    if (marked && path !== '') { nodeList.push({ path, node }); reached.add(node); } // a mark on the root is a mark on the whole value, which is an object: it stays stray
    if (field) occurrences.push({ path, marked, choices });
    for (const [name, child] of Object.entries(node.properties ?? {})) walk(child, childPath(path, name), seen, choices, true);
    if (node.items && typeof node.items === 'object') walk(node.items, itemPath(path), seen, choices, true);
    for (const part of node.allOf ?? []) walk(part, path, seen, choices, false);
    for (const key of ['anyOf', 'oneOf']) {
      const id = choiceCount++;
      (node[key] ?? []).forEach((part, branch) => walk(part, path, seen, [...choices, `${id}:${branch}`], false));
    }
  };
  walk(schema, '', new Set(), [], true);
  // Marked in one branch and not in the other branch of the same choice.
  const inconsistent = new Set();
  for (const a of occurrences) for (const b of occurrences) {
    if (a.path !== b.path || a.marked === b.marked) continue;
    const differ = a.choices.some(x => b.choices.some(y => x.split(':')[0] === y.split(':')[0] && x !== y));
    if (differ) inconsistent.add(a.path);
  }
  // Every mark in the document, found by reading all of it (keywords whose content is data are skipped), against those the walk reached.
  const stray = [];
  const SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
  const scan = (node, pointer, isMap) => {
    if (!node || typeof node !== 'object') return;
    if (!isMap && !Array.isArray(node) && node[NODE_LIST_KEYWORD] === true && !reached.has(node)) stray.push(pointer || '（根）');
    for (const [key, inner] of Object.entries(node)) {
      if (!Array.isArray(node) && !isMap && ['enum', 'const', 'default', 'examples', 'example', ENUM_LABELS_KEYWORD].includes(key)) continue;
      // The names inside these are the author's own (a property may be called x-nodeList), so the map is not itself a schema.
      scan(inner, `${pointer}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`, !isMap && SCHEMA_MAPS.has(key));
    }
  };
  scan(schema, '', false);
  return { nodeList, inconsistent: [...inconsistent], stray };
};

/** The values a collectFields path points at in a value, with their concrete paths.
 * @param {unknown} value @param {string} path @returns {{ at: string, value: unknown }[]} */
export const valuesAt = (value, path) => {
  let found = [{ at: '', value }];
  for (const part of parsePath(path)) {
    const next = [];
    for (const { at, value: v } of found) {
      if ('index' in part) { if (Array.isArray(v)) v.forEach((item, i) => next.push({ at: itemPath(at, i), value: item })); }
      else if (v && typeof v === 'object' && !Array.isArray(v) && Object.hasOwn(v, part.key)) next.push({ at: childPath(at, part.key), value: v[part.key] });
    }
    found = next;
  }
  return found;
};
