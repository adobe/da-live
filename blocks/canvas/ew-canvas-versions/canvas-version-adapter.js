import { DOMParser as PMDOMParser } from 'da-y-wrapper';
import { getNx } from '../../../scripts/utils.js';
import { fetchVersionHtml } from '../../shared/version/version-actions.js';
import { docToHtml, domToHtml, buildCompareDom } from '../../shared/version/compare.js';
import { getExtensionsBridge } from '../editor-utils/extensions-bridge.js';
import { canvasBus } from '../utils/canvas-bus.js';
import { trackingPluginKey } from '../editor-utils/prose-diff.js';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform);
const SHORTCUT_HINT = IS_MAC ? '⌘ + ⌥ + S' : 'Ctrl + Alt + S';

const { hashChange } = await import(`${getNx()}/utils/utils.js`);

export function buildDocumentPath(state) {
  const { org, site, path } = state ?? {};
  return org && site && path ? `/${org}/${site}/${path}.html` : '';
}

/** @type {import('../../shared/version/ew-canvas-versions.js').VersionAdapter} */
export const canvasVersionAdapter = {
  shortcutHint: SHORTCUT_HINT,

  subscribePath(callback) {
    return hashChange?.subscribe((state) => callback(buildDocumentPath(state)));
  },

  canWrite() {
    return getExtensionsBridge().view?.editable ?? false;
  },

  subscribeCanWrite(callback) {
    return canvasBus.editorHtmlState.subscribe(() => callback());
  },

  loadVersion(path, entry) {
    return fetchVersionHtml(path, entry);
  },

  previewDom(versionBody) {
    return versionBody;
  },

  async buildDiff(versionBody) {
    const { view } = getExtensionsBridge();
    if (!view) return null;
    return buildCompareDom({
      htmlA: domToHtml(versionBody),
      htmlB: docToHtml(view),
      closeOnOutsideClick: false,
    });
  },

  getCompareArea() {
    const section = document.querySelector('ew-canvas-header')?.parentElement
      ?? document.querySelector('.nx-canvas-editor-mount');
    const chat = document.querySelector('aside.panel[data-position="before"]:not([hidden])');
    // Without the editor there is nothing to compare over; the chat alone is not a target.
    return section ? [section, chat] : [];
  },

  restore(versionBody) {
    const { view } = getExtensionsBridge();
    if (!view) return false;
    const newDocument = PMDOMParser.fromSchema(view.state.schema).parse(versionBody);
    const { doc } = view.state;
    const transaction = view.state.tr
      .replaceWith(0, doc.content.size, newDocument.content)
      .setMeta(trackingPluginKey, true);
    view.dispatch(transaction);
    return true;
  },
};
