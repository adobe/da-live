import { validateSchema } from '../../../deps/da-sc-sdk/dist/index.js';
import { fetchSourceByPath, listPath } from './da-api.js';

const FORMS_BASE_PATH = '/.da/forms';
const cache = new Map();

function cacheKey(owner, repo) {
  if (!owner || !repo) return '';
  return `${owner}/${repo}`;
}

// A schema file the form cannot use. Helix 6 sites store schemas as `.json` files, and the form
// opens a `.json` schema only when it is a document schema, with the shared Metadata and a Data
// group. The check applies to each `.json` file, so a legacy `.html` schema is not affected.
export const OUTDATED_SCHEMA = Object.freeze({ outdated: true });

// The SDK warns about any schema that is not a document schema, `{ metadata, data }`. When the
// SDK cannot check a schema, it throws and `loadSchema` skips the file.
function isDocumentSchema(schema) {
  return !validateSchema({ schema }).schemaIssues
    .some(({ reason }) => reason === 'missing-document-schema');
}

// The schema JSON in a source: a Helix 6 site stores `.json` files, a legacy site HTML with the
// JSON in a `<code>`.
function schemaText(entry, text) {
  if (entry?.ext === 'json') return text;
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return doc.querySelector('code')?.textContent;
}

// The schema JSON as authored: the SDK checks every keyword, so nothing is added to it.
// `OUTDATED_SCHEMA` for a Helix 6 schema of an older shape.
async function loadSchema(entry, fetch) {
  const result = await fetch({ path: entry?.path });
  if (result.error || !result.html) return null;

  try {
    const jsonStr = schemaText(entry, result.html);
    if (!jsonStr) return null;
    const schema = JSON.parse(jsonStr);
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
    if (entry?.ext === 'json' && !isDocumentSchema(schema)) return OUTDATED_SCHEMA;
    return schema;
  } catch {
    return null;
  }
}

// When a `.html` and a `.json` file have the same name, the form uses the file it can open. If it
// can open both, it uses the `.json` file, which the Schema Editor writes on Helix 6 sites. The
// result does not depend on the order of the listing.
function rank(schema, entry) {
  if (!schema) return 0;
  if (schema === OUTDATED_SCHEMA) return 1;
  return entry?.ext === 'json' ? 3 : 2;
}

// `list` and `fetch` are injectable for testability; defaults are the
// production network calls. Tests pass stubs and use unique (owner, repo)
// pairs to bypass the module-level cache.
export async function loadSchemas({
  owner,
  repo,
  list = listPath,
  fetch = fetchSourceByPath,
} = {}) {
  const key = cacheKey(owner, repo);
  if (!key) return {};

  if (cache.has(key)) return cache.get(key);

  const path = `/${owner}/${repo}${FORMS_BASE_PATH}/schemas`;
  const listed = await list({ path });
  if (listed.error) {
    cache.set(key, {});
    return {};
  }

  const loaded = await Promise.all(listed.json.map((entry) => loadSchema(entry, fetch)));

  // Keyed by the file name, which documents reference as their schema name. A top-level `id` in
  // the schema does not change the key.
  const best = {};
  loaded.forEach((schema, i) => {
    const entry = listed.json[i];
    const name = entry?.name;
    const score = rank(schema, entry);
    if (!name || !score || score <= (best[name]?.score ?? 0)) return;
    best[name] = { schema, score };
  });
  const schemas = Object.fromEntries(Object.entries(best)
    .map(([name, { schema }]) => [name, schema]));

  cache.set(key, schemas);
  return schemas;
}
