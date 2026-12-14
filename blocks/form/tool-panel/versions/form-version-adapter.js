import { convertHtmlToJson, convertJsonToHtml } from '../../../../deps/da-sc-sdk/dist/index.js';
import { getNx2, getNx2Api } from '../../../../scripts/utils.js';
import { getVersionId } from '../../../shared/version/version-actions.js';
import { formEvents } from '../../events.js';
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
    const resp = await versions.get(path, { versionId: getVersionId(path, entry) });
    return resp.ok ? await resp.text() : null;
  } catch {
    return null;
  }
}

const isJsonPath = (path) => path?.toLowerCase().endsWith(JSON_EXTENSION);

/**
 * Parses the stored source of a document: JSON on a Helix 6 site, HTML otherwise.
 * @param {string} path The path of the document.
 * @param {string} text The source.
 * @returns {{ metadata?: object, data?: object }|null} The document, or null when the source
 *   is not structured content.
 */
function parseSource(path, text) {
  try {
    const json = isJsonPath(path) ? JSON.parse(text) : convertHtmlToJson({ html: text }).json;
    return json && typeof json === 'object' && !Array.isArray(json) ? json : null;
  } catch {
    return null;
  }
}

/**
 * Brings a document into its stored shape, so only content differences show: without
 * empty values, which are not saved, and, for an HTML source, as read back from the HTML.
 * @param {{ metadata?: object, data?: object }} json The document.
 * @param {{ model?: object, path?: string }} [options] The model the document is written
 *   with, to read it back from HTML, and the path of the document.
 * @returns {{ metadata?: object, data: object }} The document in its stored shape.
 */
function storedShape(json, { model, path } = {}) {
  let stored = json;
  if (model && !isJsonPath(path)) {
    const { html, error } = convertJsonToHtml({ json, model });
    const read = error ? null : convertHtmlToJson({ html }).json;
    if (read) stored = read;
  }
  return { metadata: stored?.metadata, data: pruneEmpty(stored?.data) ?? {} };
}

/**
 * Connects the shared version history to the structured content form: versions are
 * documents, `{ metadata, data }`, compared as JSON and restored through the form, which
 * saves them.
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
    return renderDocument(storedShape(json));
  },

  async buildDiff({ json }) {
    if (!formState) return null;
    const { document: current, model } = formState;
    const stored = storedShape(current, { model, path: documentState?.path });
    const dom = renderDiff(stored, storedShape(json));
    return { dom, cleanup: () => {} };
  },

  // The form saves the restored version. Nothing is restored into another document opened
  // while the version loaded or saved, and leaving the document is not a failure.
  async restore({ json, path }) {
    if (path !== documentState?.path) return true;
    if (!formState || !this.canWrite()) return false;
    const restored = formEvents.restoreRequest.subscriberCount > 0
      && await new Promise((resolve) => { formEvents.restoreRequest.emit({ json, resolve }); });
    return restored || path !== documentState?.path;
  },

  // The compare popover covers the form and, when open, the chat panel next to it. The form
  // block scrolls, while the editor inside it is as tall as its content.
  getCompareArea() {
    const editor = document.querySelector('ew-form-editor');
    const form = editor?.closest('.form') ?? editor;
    const chat = document.querySelector('aside.panel[data-position="before"]:not([hidden])');
    // Without the editor there is nothing to compare over; the chat alone is not a target.
    return form ? [form, chat] : [];
  },
};
