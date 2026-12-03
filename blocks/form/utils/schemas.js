import { validateSchema } from '../../../deps/da-sc-sdk/dist/index.js';
import { checkHelix6, fetchSourceByPath, listPath } from './da-api.js';

const FORMS_BASE_PATH = '/.da/forms';
const cache = new Map();

function cacheKey(owner, repo) {
  if (!owner || !repo) return '';
  return `${owner}/${repo}`;
}

/**
 * @typedef {object} SiteSchemas
 * @property {Record<string, object>} schemas The schemas the form can open, by file name.
 * @property {Set<string>} outdated The names of the schemas in an older format, which the site
 *   does not support. On a Helix 6 site, the form opens a schema only when it is a document
 *   schema, with the shared Metadata and a Data group.
 */

/**
 * Finds out if a schema is a document schema, `{ metadata, data }`. The SDK warns about any other
 * schema. When the SDK cannot check a schema, it throws and `loadSchema` skips the file.
 * @param {object} schema The schema JSON.
 * @returns {boolean} True for a document schema.
 */
function isDocumentSchema(schema) {
  return !validateSchema({ schema }).schemaIssues
    .some(({ reason }) => reason === 'missing-document-schema');
}

/**
 * Reads the schema JSON from a schema source.
 * @param {boolean} hlx6 True for a Helix 6 site, which stores `.json` files. A legacy site stores
 *   HTML with the JSON in a `<code>`.
 * @param {string} source The text of the schema file.
 * @returns {string|undefined} The schema JSON, or undefined when the HTML has no `<code>`.
 */
function readSchemaJson(hlx6, source) {
  if (hlx6) return source;
  const doc = new DOMParser().parseFromString(source, 'text/html');
  return doc.querySelector('code')?.textContent;
}

/**
 * Loads one schema file. The schema stays as the author wrote it, because the SDK checks every
 * keyword.
 * @param {{ path: string }} entry The listed schema file.
 * @param {boolean} hlx6 True for a Helix 6 site.
 * @param {Function} fetch Gets the source of the file.
 * @returns {Promise<{ schema?: object, outdated?: true }|null>} The schema, `{ outdated: true }`
 *   for a Helix 6 schema in an older format, or null when the form cannot read the file.
 */
async function loadSchema(entry, hlx6, fetch) {
  const result = await fetch({ path: entry?.path });
  if (result.error || !result.html) return null;

  try {
    const schemaJson = readSchemaJson(hlx6, result.html);
    if (!schemaJson) return null;
    const schema = JSON.parse(schemaJson);
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
    if (hlx6 && !isDocumentSchema(schema)) return { outdated: true };
    return { schema };
  } catch {
    return null;
  }
}

const noSchemas = () => ({ schemas: {}, outdated: new Set() });

/**
 * Loads the schemas of a site one time and keeps them in the module cache, also after a failure.
 * Like the Schema Editor, the form uses only the `.json` schemas of a Helix 6 site and only the
 * `.html` schemas of a legacy site, so two files with the same name cannot conflict.
 * `list`, `fetch` and `checkSite` are injectable for testability; defaults are the production
 * network calls. Tests pass stubs and use unique (owner, repo) pairs to bypass the cache.
 * @param {object} [options]
 * @param {string} [options.owner] The org.
 * @param {string} [options.repo] The site.
 * @param {Function} [options.list] Lists the schema folder.
 * @param {Function} [options.fetch] Gets the source of a schema file.
 * @param {Function} [options.checkSite] Finds out if the site is a Helix 6 site.
 * @returns {Promise<SiteSchemas>} The schemas, keyed by the file name, which documents reference
 *   as their schema name. A top-level `id` in the schema does not change the key.
 */
export async function loadSchemas({
  owner,
  repo,
  list = listPath,
  fetch = fetchSourceByPath,
  checkSite = checkHelix6,
} = {}) {
  const key = cacheKey(owner, repo);
  if (!key) return noSchemas();

  if (cache.has(key)) return cache.get(key);

  const path = `/${owner}/${repo}${FORMS_BASE_PATH}/schemas`;
  const [listed, site] = await Promise.all([list({ path }), checkSite({ owner, repo })]);
  if (listed.error || site.error) {
    const empty = noSchemas();
    cache.set(key, empty);
    return empty;
  }

  const ext = site.hlx6 ? 'json' : 'html';
  const entries = listed.json.filter((entry) => entry?.name && entry.ext === ext);
  const loaded = await Promise.all(entries.map((entry) => loadSchema(entry, site.hlx6, fetch)));

  const result = noSchemas();
  loaded.forEach((item, i) => {
    const { name } = entries[i];
    if (item?.outdated) result.outdated.add(name);
    else if (item?.schema) result.schemas[name] = item.schema;
  });

  cache.set(key, result);
  return result;
}
