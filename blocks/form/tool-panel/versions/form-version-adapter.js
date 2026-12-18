import { convertHtmlToJson, convertJsonToHtml } from '../../../../deps/da-sc-sdk/dist/index.js';
import { getNx2, getNx2Api } from '../../../../scripts/utils.js';
import { getCompareArea } from '../../../shared/version/helpers.js';
import { getVersionId } from '../../../shared/version/version-actions.js';
import { formEvents } from '../../events.js';
import { isStructuredContentHtml, parseJsonText } from '../../utils/context.js';
import { pruneEmpty } from '../../utils/persistence.js';
import { JSON_EXTENSION } from '../../utils/source.js';
import { renderDiff, renderDocument } from './form-version-diff.js';

const { loadStyle } = await import(`${getNx2()}/utils/utils.js`);

const [prismTheme, diffStyle] = await Promise.all([
  loadStyle(new URL('../../utils/prism.css', import.meta.url).href),
  loadStyle(new URL('./form-version-diff.css', import.meta.url).href),
]);

/** The open document, `{ path, canWrite }`, see `formEvents.documentState`. */
let documentState = null;
formEvents.documentState.subscribe((state) => { documentState = state; });

/** The engine state of the open document, see `formEvents.formState`. */
let formState = null;
formEvents.formState.subscribe((state) => { formState = state; });

/**
 * Fetches the stored source of a version.
 * @param {string} path The path of the document.
 * @param {object} entry The version entry.
 * @returns {Promise<string|null>} The source, or null when it cannot be fetched.
 */
async function fetchSource(path, entry) {
  try {
    const { versions } = await getNx2Api();
    const response = await versions.get(path, { versionId: getVersionId(path, entry) });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

const isJsonPath = (path) => path?.toLowerCase().endsWith(JSON_EXTENSION);

/**
 * Parses stored JSON or HTML text into a structured content document.
 * @param {string} path The document path.
 * @param {string} text The stored source text.
 * @returns {object|null} The document, or null when the text is not structured content.
 */
function parseSource(path, text) {
  try {
    if (isJsonPath(path)) {
      const json = parseJsonText(text);
      return json?.metadata?.schemaName ? json : null;
    }
    if (!isStructuredContentHtml(text)) {
      return null;
    }
    const { json, error } = convertHtmlToJson({ html: text });
    return !error && json?.metadata?.schemaName ? json : null;
  } catch {
    return null;
  }
}

/**
 * Normalizes a document to its stored shape so comparisons show only content changes.
 * @param {object} json The document.
 * @param {{ model?: object, path?: string }} [options] Optional model and document path.
 * @returns {object} The normalized document.
 */
function toStoredShape(json, { model, path } = {}) {
  let stored = json;
  if (model && !isJsonPath(path)) {
    const { html, error } = convertJsonToHtml({ json, model });
    const parsed = error ? null : convertHtmlToJson({ html }).json;
    if (parsed) {
      stored = parsed;
    }
  }
  return { metadata: stored?.metadata, data: pruneEmpty(stored?.data) ?? {} };
}

/**
 * Connects the shared version history panel to the structured content form.
 * @type {import('../../../shared/version/ew-canvas-versions.js').VersionAdapter}
 */
export const formVersionAdapter = {
  compareStyles: [prismTheme, diffStyle],

  subscribePath(callback) {
    return formEvents.documentState.subscribe((state) => callback(state?.path ?? ''));
  },

  canWrite() {
    return !!documentState?.canWrite;
  },

  subscribeCanWrite(callback) {
    return formEvents.documentState.subscribe(() => callback());
  },

  async loadVersion(path, entry) {
    const text = await fetchSource(path, entry);
    const json = text === null ? null : parseSource(path, text);
    return json ? { json, path } : null;
  },

  previewDom({ json }) {
    return renderDocument(toStoredShape(json));
  },

  async buildDiff({ json }) {
    if (!formState) {
      return null;
    }
    const { document: current, model } = formState;
    const stored = toStoredShape(current, { model, path: documentState?.path });
    const dom = renderDiff(stored, toStoredShape(json));
    return { dom, cleanup: () => {} };
  },

  // The form saves the restored version. Nothing is restored into another document opened
  // while the version loaded or saved.
  async restore({ json, path }) {
    if (!path || path !== documentState?.path || !formState || !this.canWrite()) {
      return false;
    }
    if (formEvents.restoreRequest.subscriberCount === 0) {
      return false;
    }
    const restored = await new Promise((resolve) => {
      formEvents.restoreRequest.emit({ json, resolve });
    });
    return restored && path === documentState?.path;
  },

  // The compare popover covers the scrolling form block and the open chat panel.
  getCompareArea() {
    const editor = document.querySelector('ew-form-editor');
    const form = editor?.closest('.form') ?? editor;
    return getCompareArea(form);
  },
};
