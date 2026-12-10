import { convertHtmlToJson } from '../../../deps/da-sc-sdk/dist/index.js';
import { fetchSourceHtml, fetchSourceText, isSiteBusy } from './da-api.js';
import { loadSchemas } from './schemas.js';
import { HTML_EXTENSION, JSON_EXTENSION } from './source.js';

export { convertHtmlToJson };

export function isEmptyDocumentHtml(htmlString) {
  if (typeof htmlString !== 'string') return false;

  const doc = new DOMParser().parseFromString(htmlString, 'text/html');
  const mainContainer = doc.querySelector('body > main > div');
  if (!mainContainer) return false;

  if (mainContainer.childElementCount !== 0) return false;
  if (mainContainer.textContent.trim().length > 0) return false;

  return true;
}

export function isStructuredContentHtml(htmlString) {
  if (!htmlString) return false;

  const doc = new DOMParser().parseFromString(htmlString, 'text/html');
  const formBlock = doc.querySelector('body > main > div > div.da-form');
  if (!formBlock) return false;

  const rows = Array.from(formBlock.children)
    .filter((row) => row.children.length >= 2);
  if (rows.length === 0) return false;

  const keys = rows
    .map((row) => row.children[0]?.textContent?.trim().toLowerCase())
    .filter(Boolean);

  const hasTitle = keys.includes('title');
  const hasSchemaName = keys.includes('x-schema-name');
  return hasTitle && hasSchemaName;
}

function displayPath(details) {
  const fullpath = (details?.fullpath ?? '').trim();
  const extension = details?.extension ?? '';
  return extension && fullpath.toLowerCase().endsWith(extension)
    ? fullpath.slice(0, -extension.length)
    : fullpath;
}

function loadErrorToBlocker(result) {
  const status = result?.status;
  if (status === 401 || status === 403) return { type: 'no-access' };
  if (status === 404) return { type: 'not-document' };
  if (isSiteBusy(result)) return { type: 'site-busy' };
  if (typeof status === 'number') return { type: 'load-failed', status };
  return { type: 'load-failed' };
}

function withBase(details, schemas) {
  return {
    details,
    schemas,
    displayPath: displayPath(details),
  };
}

function resolveDocument({ json, schemas, outdated, details }) {
  const schemaName = json?.metadata?.schemaName;
  if (outdated.has(schemaName)) {
    return {
      status: 'blocked',
      blocker: { type: 'outdated-schema', schemaName },
      json,
      ...withBase(details, schemas),
    };
  }
  const schema = schemaName ? schemas[schemaName] : null;
  if (!schema) {
    return {
      status: 'blocked',
      blocker: { type: 'missing-schema', schemaName: schemaName ?? '' },
      json,
      ...withBase(details, schemas),
    };
  }

  return {
    status: 'ready',
    schemaName,
    schema,
    json,
    ...withBase(details, schemas),
  };
}

function emptyDocument({ schemas, outdated, details }) {
  let status = 'select-schema';
  if (!Object.keys(schemas).length) {
    status = outdated.size ? 'outdated-schemas' : 'no-schemas';
  }
  return { status, ...withBase(details, schemas) };
}

// Parses the text of a `.json` document. An empty text or object is an empty document,
// which leads to schema selection. Returns `undefined` for invalid JSON.
function parseJsonText(text) {
  if (!text?.trim()) return {};
  try {
    const json = JSON.parse(text);
    return json && typeof json === 'object' && !Array.isArray(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

// The read result of a source document: an empty document, the document's JSON, or a
// blocker.
const EMPTY = { empty: true };
const NOT_FORM_CONTENT = { blocker: { type: 'not-form-content' } };

// An `.html` document is converted to JSON with the SDK.
function parseHtmlSource({ html = '' }) {
  if (isEmptyDocumentHtml(html)) return EMPTY;
  if (!isStructuredContentHtml(html)) return NOT_FORM_CONTENT;

  const { json, error } = convertHtmlToJson({ html });
  if (error || !json) return { blocker: { type: 'load-failed' } };
  return { json };
}

// A `.json` document (Helix 6) is read as is, without an HTML conversion.
function parseJsonSource({ text }) {
  const json = parseJsonText(text);
  if (json && !Object.keys(json).length) return EMPTY;
  if (!json?.metadata?.schemaName) return NOT_FORM_CONTENT;
  return { json };
}

// How each source format is fetched and parsed, by the extension of the source. The site's
// Helix 6 check picks the format, see `details.hlx6`. A missing `.json` document is a new
// one, so it leads to schema selection like an empty one.
const SOURCE_FORMATS = {
  [HTML_EXTENSION]: {
    fetch: ({ details, fetchHtml }) => (details.sourceUrl
      ? fetchHtml({ sourceUrl: details.sourceUrl })
      : { error: 'Missing source URL.' }),
    parse: parseHtmlSource,
    missingIsNew: false,
  },
  [JSON_EXTENSION]: {
    fetch: ({ details, fetchJson }) => fetchJson({ path: details.fullpath }),
    parse: parseJsonSource,
    missingIsNew: true,
  },
};

// Whether a read source document is new or empty, so the author picks its schema.
function startsEmpty(format, sourceDocument) {
  const isNew = format.missingIsNew && sourceDocument.error && sourceDocument.status === 404;
  if (isNew) return true;
  return !sourceDocument.error && !!format.parse(sourceDocument).empty;
}

/**
 * Loads the document of the form and the schemas of its site.
 * `fetchHtml`, `fetchJson` and `fetchSchemas` are injectable for testability; defaults are the
 * production network calls. Tests pass stubs without touching importmaps or stubbing globals.
 * @param {object} [options]
 * @param {object} [options.details] The document.
 * @param {Function} [options.fetchHtml] Reads an `.html` document.
 * @param {Function} [options.fetchJson] Reads a `.json` document.
 * @param {Function} [options.fetchSchemas] Loads the schemas of the site.
 * @param {(context: object) => void} [options.onUpdate] Gets a `select-schema` context, with
 *   the `pending` schema names, while the schemas of a new or empty document load.
 * @returns {Promise<object>} The form context.
 */
export async function loadFormContext({
  details,
  fetchHtml = fetchSourceHtml,
  fetchJson = fetchSourceText,
  fetchSchemas = loadSchemas,
  onUpdate,
} = {}) {
  let progress;
  let startsBlank = false;
  let done = false;
  const update = () => {
    if (done || !startsBlank || !progress) return;
    if (!progress.pending.length && !Object.keys(progress.schemas).length) return;
    onUpdate?.({
      status: 'select-schema',
      pending: progress.pending,
      ...withBase(details, progress.schemas),
    });
  };

  const schemasPromise = fetchSchemas({
    owner: details?.owner,
    repo: details?.repo,
    onProgress: (next) => {
      progress = next;
      update();
    },
  });

  const format = details && SOURCE_FORMATS[details.hlx6 ? JSON_EXTENSION : HTML_EXTENSION];
  if (!format) {
    const { schemas } = await schemasPromise;
    return {
      status: 'blocked',
      blocker: { type: 'not-document' },
      ...withBase(details, schemas),
    };
  }

  const sourcePromise = Promise.resolve(format.fetch({ details, fetchHtml, fetchJson }))
    .then((sourceDocument) => {
      startsBlank = startsEmpty(format, sourceDocument);
      update();
      return sourceDocument;
    });
  const [siteSchemas, sourceDocument] = await Promise.all([schemasPromise, sourcePromise]);
  done = true;
  const { schemas, outdated } = siteSchemas;
  const isNew = format.missingIsNew && sourceDocument.error && sourceDocument.status === 404;

  if (sourceDocument.error && !isNew) {
    return {
      status: 'blocked',
      blocker: loadErrorToBlocker(sourceDocument),
      ...withBase(details, schemas),
    };
  }

  if (siteSchemas.error) {
    return {
      status: 'blocked',
      blocker: { type: siteSchemas.busy ? 'site-busy' : 'load-failed' },
      ...withBase(details, schemas),
    };
  }

  const { empty, blocker, json } = isNew ? EMPTY : format.parse(sourceDocument);
  if (blocker) {
    return { status: 'blocked', blocker, ...withBase(details, schemas) };
  }
  if (empty) {
    return emptyDocument({ schemas, outdated, details });
  }

  return resolveDocument({ json, schemas, outdated, details });
}
