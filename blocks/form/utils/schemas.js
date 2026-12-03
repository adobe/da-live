import { validateSchema } from '../../../deps/da-sc-sdk/dist/index.js';
import { checkHelix6, fetchSourceByPath, listPath } from './da-api.js';

const FORMS_BASE_PATH = '/.da/forms';
const cache = new Map();

function cacheKey(owner, repo) {
  if (!owner || !repo) return '';
  return `${owner}/${repo}`;
}

// A schema file the form cannot use. On a Helix 6 site, the form opens a schema only when it is a
// document schema, with the shared Metadata and a Data group.
export const OUTDATED_SCHEMA = Object.freeze({ outdated: true });

// The SDK warns about any schema that is not a document schema, `{ metadata, data }`. When the
// SDK cannot check a schema, it throws and `loadSchema` skips the file.
function isDocumentSchema(schema) {
  return !validateSchema({ schema }).schemaIssues
    .some(({ reason }) => reason === 'missing-document-schema');
}

// The schema JSON in a source: a Helix 6 site stores `.json` files, a legacy site HTML with the
// JSON in a `<code>`.
function schemaText(hlx6, text) {
  if (hlx6) return text;
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return doc.querySelector('code')?.textContent;
}

// The schema JSON as authored: the SDK checks every keyword, so nothing is added to it.
// `OUTDATED_SCHEMA` for a Helix 6 schema of an older shape.
async function loadSchema(entry, hlx6, fetch) {
  const result = await fetch({ path: entry?.path });
  if (result.error || !result.html) return null;

  try {
    const jsonStr = schemaText(hlx6, result.html);
    if (!jsonStr) return null;
    const schema = JSON.parse(jsonStr);
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
    if (hlx6 && !isDocumentSchema(schema)) return OUTDATED_SCHEMA;
    return schema;
  } catch {
    return null;
  }
}

// `list`, `fetch` and `checkSite` are injectable for testability; defaults are the
// production network calls. Tests pass stubs and use unique (owner, repo)
// pairs to bypass the module-level cache.
export async function loadSchemas({
  owner,
  repo,
  list = listPath,
  fetch = fetchSourceByPath,
  checkSite = checkHelix6,
} = {}) {
  const key = cacheKey(owner, repo);
  if (!key) return {};

  if (cache.has(key)) return cache.get(key);

  const path = `/${owner}/${repo}${FORMS_BASE_PATH}/schemas`;
  const [listed, site] = await Promise.all([list({ path }), checkSite({ owner, repo })]);
  if (listed.error || site.error) {
    cache.set(key, {});
    return {};
  }

  // Like the Schema Editor, the form uses only the `.json` schemas of a Helix 6 site and only the
  // `.html` schemas of a legacy site, so two files with the same name cannot conflict.
  const ext = site.hlx6 ? 'json' : 'html';
  const entries = listed.json.filter((entry) => entry?.name && entry.ext === ext);
  const loaded = await Promise.all(entries.map((entry) => loadSchema(entry, site.hlx6, fetch)));

  // Keyed by the file name, which documents reference as their schema name. A top-level `id` in
  // the schema does not change the key.
  const schemas = loaded.reduce((acc, schema, i) => {
    if (schema) acc[entries[i].name] = schema;
    return acc;
  }, {});

  cache.set(key, schemas);
  return schemas;
}
