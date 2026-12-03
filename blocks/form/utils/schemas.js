import { validateSchema } from '../../../deps/da-sc-sdk/dist/index.js';
import { fetchSourceByPath, listPath } from './da-api.js';

const FORMS_BASE_PATH = '/.da/forms';
const cache = new Map();

function cacheKey(owner, repo) {
  if (!owner || !repo) return '';
  return `${owner}/${repo}`;
}

// A schema file this site can't use. A Helix 6 site (`.json` schemas) only supports document
// schemas, with the shared Metadata and a Data group; its pages of an older schema are not opened.
export const OUTDATED_SCHEMA = Object.freeze({ outdated: true });

// The SDK warns about any schema that is not a document schema, `{ metadata, data }`.
function isDocumentSchema(schema) {
  try {
    return !validateSchema({ schema }).schemaIssues
      .some(({ reason }) => reason === 'missing-document-schema');
  } catch {
    return false;
  }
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

  // Keyed by the file name, which documents reference as their schema name.
  const schemas = loaded.reduce((acc, schema, i) => {
    const name = listed.json[i]?.name;
    if (!schema || !name) return acc;
    acc[name] = schema;
    return acc;
  }, {});

  cache.set(key, schemas);
  return schemas;
}
