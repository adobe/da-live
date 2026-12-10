import { validateSchema } from '../../../deps/da-sc-sdk/dist/index.js';
import { checkHelix6, fetchSourceByPath, isSiteBusy, listPath } from './da-api.js';

const FORMS_BASE_PATH = '/.da/forms';
// The API allows 100 requests per site in 10 s and the pacer uses half. A read costs two
// requests (the preflight and the call), so 20 reads fit in the other half.
const BURST_READS = 20;
const cache = new Map();

function cacheKey(owner, repo) {
  if (!owner || !repo) return '';
  return `${owner}/${repo}`;
}

/**
 * @typedef {object} SiteSchemas
 * @property {Record<string, object>} schemas The schemas the form can open, by file name.
 * @property {Set<string>} outdated The names of the schemas in an older format.
 * @property {string} [error] Why the schemas could not be loaded.
 * @property {true} [busy] The site is rate limited. The load is not cached, so it can be retried.
 */

/**
 * @typedef {object} SchemaProgress
 * @property {Record<string, object>} schemas The schemas loaded so far, by file name.
 * @property {Set<string>} outdated The names of the outdated schemas found so far.
 * @property {string[]} pending The names of the schema files that are still loading.
 */

/**
 * @typedef {object} SchemaFormat
 * @property {string} extension The extension of the schema files.
 * @property {(source: string) => string|undefined} readJson Gets the schema JSON from a file.
 * @property {(schema: object) => boolean} isOutdated Checks if the site does not support a schema.
 */

/**
 * Checks if a schema is a document schema, with metadata and data.
 * @param {object} schema The schema JSON.
 * @returns {boolean} True for a document schema.
 */
function isDocumentSchema(schema) {
  return !validateSchema({ schema }).schemaIssues
    .some(({ reason }) => reason === 'missing-document-schema');
}

/**
 * Gets the schema JSON from the `<code>` of a legacy schema file.
 * @param {string} html The schema file.
 * @returns {string|undefined} The schema JSON, or undefined when there is no `<code>`.
 */
function readHtmlSchemaJson(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.querySelector('code')?.textContent;
}

/**
 * The schema files of each site type. A Helix 6 site stores the JSON as is, and the form opens
 * only its document schemas.
 * @type {{ helix6: SchemaFormat, legacy: SchemaFormat }}
 */
const SCHEMA_FORMATS = {
  helix6: {
    extension: 'json',
    readJson: (source) => source,
    isOutdated: (schema) => !isDocumentSchema(schema),
  },
  legacy: {
    extension: 'html',
    readJson: readHtmlSchemaJson,
    isOutdated: () => false,
  },
};

/**
 * Loads one schema file. The form does not change the schema.
 * @param {{ path: string }} entry The schema file.
 * @param {SchemaFormat} format The schema format of the site.
 * @param {Function} fetch Gets the source of the file.
 * @param {boolean} burst Whether the read may skip the site pacer.
 * @returns {Promise<{ schema?: object, outdated?: true, busy?: true }|undefined>} The schema,
 *   `{ outdated: true }`, or `{ busy: true }` when the site is rate limited. Undefined when the
 *   form cannot read the file.
 */
async function loadSchema(entry, format, fetch, burst) {
  const result = await fetch({ path: entry.path, burst });
  if (isSiteBusy(result)) return { busy: true };
  if (result.error || !result.html) return undefined;

  try {
    const schemaJson = format.readJson(result.html);
    if (!schemaJson) return undefined;
    const schema = JSON.parse(schemaJson);
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return undefined;
    if (format.isOutdated(schema)) return { outdated: true };
    return { schema };
  } catch {
    return undefined;
  }
}

const noSchemas = () => ({ schemas: {}, outdated: new Set() });

const SITE_BUSY = 'The site is busy.';
const siteBusy = () => ({ ...noSchemas(), error: SITE_BUSY, busy: true });

/**
 * Loads the schemas of a site one time and keeps them in the module cache, also after a failure.
 * A rate limited site is not cached, because a partial list would hide schemas.
 * The first schema files are read right away, the others through the site pacer. Once the
 * folder is listed, `onProgress` gets the schemas loaded so far after each read.
 * Like the Schema Editor, the form uses only the `.json` schemas of a Helix 6 site and only the
 * `.html` schemas of a legacy site.
 * `list`, `fetch` and `checkSite` are injectable for testability; defaults are the production
 * network calls. Tests pass stubs and use unique (owner, repo) pairs to bypass the cache.
 * @param {object} [options]
 * @param {string} [options.owner] The org.
 * @param {string} [options.repo] The site.
 * @param {Function} [options.list] Lists the schema folder.
 * @param {Function} [options.fetch] Gets the source of a schema file.
 * @param {Function} [options.checkSite] Checks if the site is a Helix 6 site.
 * @param {(progress: SchemaProgress) => void} [options.onProgress] Gets the progress of an
 *   uncached load.
 * @returns {Promise<SiteSchemas>} The schemas by file name. Documents use the file name as their
 *   schema name, also when the schema has an `id`. An `error` when the list or the site check
 *   fails, and also `busy` when the site is rate limited.
 */
export async function loadSchemas({
  owner,
  repo,
  list = listPath,
  fetch = fetchSourceByPath,
  checkSite = checkHelix6,
  onProgress,
} = {}) {
  const key = cacheKey(owner, repo);
  if (!key) return noSchemas();

  if (cache.has(key)) return cache.get(key);

  const path = `/${owner}/${repo}${FORMS_BASE_PATH}/schemas`;
  const [listed, site] = await Promise.all([list({ path }), checkSite({ owner, repo })]);
  if (isSiteBusy(listed)) return siteBusy();
  if (listed.error || site.error) {
    const failed = { ...noSchemas(), error: listed.error ?? site.error };
    cache.set(key, failed);
    return failed;
  }

  const format = site.hlx6 ? SCHEMA_FORMATS.helix6 : SCHEMA_FORMATS.legacy;
  const entries = listed.json.filter((entry) => entry.name && entry.ext === format.extension);
  const pending = new Set(entries.map(({ name }) => name));
  const progress = noSchemas();
  const report = () => onProgress?.({
    schemas: { ...progress.schemas },
    outdated: new Set(progress.outdated),
    pending: [...pending],
  });
  const addSchema = (into, name, item) => {
    if (item?.outdated) into.outdated.add(name);
    else if (item?.schema) into.schemas[name] = item.schema;
  };
  report();

  const loaded = await Promise.all(entries.map(async (entry, i) => {
    const item = await loadSchema(entry, format, fetch, i < BURST_READS);
    if (!item?.busy) {
      addSchema(progress, entry.name, item);
      pending.delete(entry.name);
      report();
    }
    return item;
  }));
  if (loaded.some((item) => item?.busy)) return siteBusy();

  const result = noSchemas();
  loaded.forEach((item, i) => addSchema(result, entries[i].name, item));

  cache.set(key, result);
  return result;
}
