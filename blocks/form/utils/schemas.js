import { validateSchema } from '../../../deps/da-sc-sdk/dist/index.js';
import { checkHelix6, fetchSourceByPath, listPath } from './da-api.js';

const FORMS_BASE_PATH = '/.da/forms';
const schemasBySite = new Map();
const schemaFilesBySite = new Map();
const schemaReadsBySite = new Map();

function cacheKey(owner, repo) {
  if (!owner || !repo) return '';
  return `${owner}/${repo}`;
}

/**
 * @typedef {object} SiteSchemas
 * @property {Record<string, object>} schemas The schemas the form can open, by file name.
 * @property {Set<string>} outdated The names of the schemas in an older format.
 * @property {string} [error] Why the schemas could not be loaded.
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
 * @typedef {object} SchemaResult
 * @property {object} [schema] The schema the form can open.
 * @property {true} [outdated] The schema is in an older format.
 * @property {string} [error] Why the schema could not be read.
 */

/**
 * Loads one schema file. The form does not change the schema.
 * @param {{ path: string }} entry The schema file.
 * @param {SchemaFormat} format The schema format of the site.
 * @param {Function} fetch Gets the source of the file.
 * @returns {Promise<SchemaResult|undefined>} The schema, `{ outdated: true }`, or the `error`
 *   of the read. Undefined when the file is not a schema.
 */
async function loadSchemaFile(entry, format, fetch) {
  const result = await fetch({ path: entry.path });
  if (result.error) return { error: result.error };
  if (!result.html) return undefined;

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

/**
 * Reads one schema file of a site once and keeps the result in the module cache, so that
 * documents of the same schema, and a later `loadSchemas`, reuse it. A failed read is not kept,
 * so the next call reads the file again.
 * @param {string} key The cache key of the site.
 * @param {{ name: string, path: string }} entry The schema file.
 * @param {SchemaFormat} format The schema format of the site.
 * @param {Function} fetch Gets the source of the file.
 * @returns {Promise<SchemaResult|undefined>} The result of `loadSchemaFile`.
 */
function readSchemaFile(key, entry, format, fetch) {
  if (!schemaReadsBySite.has(key)) schemaReadsBySite.set(key, new Map());
  const reads = schemaReadsBySite.get(key);
  if (!reads.has(entry.name)) {
    const read = loadSchemaFile(entry, format, fetch);
    reads.set(entry.name, read);
    const forget = () => reads.delete(entry.name);
    read.then((result) => { if (result?.error) forget(); }, forget);
  }
  return reads.get(entry.name);
}

const noSchemas = () => ({ schemas: {}, outdated: new Set() });

/**
 * Lists the schema files of a site once and keeps the list in the module cache, also after a
 * failure. Never rejects: a thrown error resolves to `{ error }`, because the list can start
 * before anything awaits it.
 * @param {{ owner: string, repo: string, list: Function, checkSite: Function }} options
 * @returns {Promise<{ format: SchemaFormat, entries: object[] }|{ error: string }>} The schema
 *   format of the site and its schema files, or the `error` of the list or the site check.
 */
function listSchemaFiles({ owner, repo, list, checkSite }) {
  const key = cacheKey(owner, repo);
  if (!schemaFilesBySite.has(key)) {
    const path = `/${owner}/${repo}${FORMS_BASE_PATH}/schemas`;
    schemaFilesBySite.set(key, Promise.all([list({ path }), checkSite({ owner, repo })])
      .then(([listed, site]) => {
        if (listed.error || site.error) return { error: listed.error ?? site.error };
        const format = site.hlx6 ? SCHEMA_FORMATS.helix6 : SCHEMA_FORMATS.legacy;
        const entries = listed.json
          .filter((entry) => entry.name && entry.ext === format.extension);
        return { format, entries };
      })
      .catch((error) => ({ error: error?.message ?? String(error) })));
  }
  return schemaFilesBySite.get(key);
}

/**
 * Loads the schemas of a site one time and keeps them in the module cache, also after a failure.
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
 * @returns {Promise<SiteSchemas>} The schemas by file name. Documents use the file name as their
 *   schema name, also when the schema has an `id`. An `error` when the list or the site check
 *   fails.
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

  if (schemasBySite.has(key)) return schemasBySite.get(key);

  const listed = await listSchemaFiles({ owner, repo, list, checkSite });
  if (listed.error) {
    const failed = { ...noSchemas(), error: listed.error };
    schemasBySite.set(key, failed);
    return failed;
  }

  const { format, entries } = listed;
  const loaded = await Promise.all(
    entries.map((entry) => readSchemaFile(key, entry, format, fetch)),
  );

  const result = noSchemas();
  loaded.forEach((item, i) => {
    const { name } = entries[i];
    if (item?.outdated) result.outdated.add(name);
    else if (item?.schema) result.schemas[name] = item.schema;
  });

  schemasBySite.set(key, result);
  return result;
}

/**
 * Loads one schema of a site, the one a document names, without reading the other schemas.
 * Reuses a schema that an earlier call or `loadSchemas` has read.
 * Takes the same options as `loadSchemas`.
 * @param {object} [options]
 * @param {string} [options.name] The schema name of the document, the file name of the schema.
 * @returns {Promise<SchemaResult>} The schema, `{ outdated: true }`, or an `error` when the
 *   list, the site check or the read fails. Empty when the site has no schema of that name.
 */
export async function loadSchemaByName({
  owner,
  repo,
  name,
  list = listPath,
  fetch = fetchSourceByPath,
  checkSite = checkHelix6,
} = {}) {
  const key = cacheKey(owner, repo);
  if (!key || !name) return {};

  const listed = await listSchemaFiles({ owner, repo, list, checkSite });
  if (listed.error) return { error: listed.error };

  const entry = listed.entries.find((item) => item.name === name);
  if (!entry) return {};
  return (await readSchemaFile(key, entry, listed.format, fetch)) ?? {};
}

/**
 * Starts to list the schema folder of a site, so that the list loads with the document. The
 * schemas are read only once the document shows which ones the form needs.
 * Takes the same options as `loadSchemas`.
 * @param {object} [options]
 * @returns {{
 *   all: () => Promise<SiteSchemas>,
 *   byName: (name: string) => Promise<SchemaResult>,
 * }} Loads all the schemas, for the picker of a new document, or only the schema an existing
 *   document names.
 */
export function openSiteSchemas({
  owner,
  repo,
  list = listPath,
  fetch = fetchSourceByPath,
  checkSite = checkHelix6,
} = {}) {
  const options = { owner, repo, list, fetch, checkSite };
  if (cacheKey(owner, repo)) listSchemaFiles(options);
  return {
    all: () => loadSchemas(options),
    byName: (name) => loadSchemaByName({ ...options, name }),
  };
}
