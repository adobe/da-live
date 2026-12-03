import { fetchSourceByPath, listPath } from './da-api.js';

const FORMS_BASE_PATH = '/.da/forms';
const cache = new Map();

function cacheKey(owner, repo) {
  if (!owner || !repo) return '';
  return `${owner}/${repo}`;
}

// The schema JSON as authored: the SDK checks every keyword, so nothing is added to it.
async function loadSchema(entry, fetch) {
  const result = await fetch({ path: entry?.path });
  if (result.error || !result.html) return null;

  try {
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const jsonStr = doc.querySelector('code')?.textContent;
    if (!jsonStr) return null;
    const schema = JSON.parse(jsonStr);
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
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
