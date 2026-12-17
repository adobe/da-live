import { insertText, insertHTML, replaceHTMLAtCursor, getEditorSelection } from './helpers.js';
import { getActiveBlockIndex } from '../editor-utils/blocks.js';
import { getInstrumentedHTMLForSDK } from '../editor-utils/editor-utils.js';
import { isRequestId, replyToGetSelection, fetchConfigBusOptions } from '../../shared/utils.js';
import { createExtensionChannel } from '../../shared/extensions/channel.js';
import { canvasBus } from '../utils/canvas-bus.js';
import { getCanvasBranch } from '../utils/branch.js';
import { routeComparisonMessage } from '../ew-comparison/comparison.js';

const CAPABILITIES = { liveDocument: 1, sendHTMLReplace: 1, dragDrop: 1 };
const DRAG_ACTIONS = ['dragStart', 'dragMove', 'dragFinish', 'dragCancel'];

/**
 * Wire a two-way MessageChannel between the canvas and a BYO plugin iframe: the shared
 * extension channel plus the canvas actions (live document, HTML edits, selection, drag
 * and drop, comparison).
 *
 * @param {object} opts
 * @param {HTMLIFrameElement} opts.iframe
 * @param {object} opts.hashState
 * @param {Function} opts.getView
 * @param {Function} opts.onClose
 * @returns {{ channel: MessageChannel, destroy: () => void }}
 */
export async function setupIframeChannel({ iframe, hashState, getView, onClose }) {
  const { org, site, path } = hashState;
  if (!org || !site || !iframe.contentWindow) return { channel: null, destroy() { } };

  const previewOptions = await fetchConfigBusOptions({ org, site });

  let port;
  let subscribed = false;
  let htmlTimer;
  let unsubscribeDoc;
  let unsubscribeHtml;
  let unsubscribeSelect;
  let lastBlockIndex = null;
  let dragSource;
  let destroyed = false;

  const selectionFor = (editorView) => {
    const index = getActiveBlockIndex(editorView);
    return { blockIndex: index < 0 ? null : index };
  };
  const broadcastDocument = (snapshot) => {
    clearTimeout(htmlTimer);
    htmlTimer = undefined;
    if (!subscribed) return;
    let documentState = snapshot;
    if (!documentState) {
      const editorView = getView();
      documentState = {
        html: editorView ? getInstrumentedHTMLForSDK(editorView, previewOptions) : '',
        selection: selectionFor(editorView),
        editable: !!editorView?.editable,
      };
    }
    lastBlockIndex = documentState.selection.blockIndex;
    port.postMessage({
      action: 'liveDocument',
      ...documentState,
    });
  };
  const scheduleDocument = () => {
    if (!subscribed) return;
    clearTimeout(htmlTimer);
    htmlTimer = setTimeout(broadcastDocument, 150);
  };
  const broadcastSelection = ({ blockIndex }) => {
    if (!subscribed || htmlTimer !== undefined) return;
    const index = Number.isInteger(blockIndex) && blockIndex >= 0 ? blockIndex : null;
    if (lastBlockIndex === index) return;
    lastBlockIndex = index;
    port.postMessage({ action: 'liveSelection', selection: { blockIndex: index } });
  };
  const stopSubscription = () => {
    subscribed = false;
    clearTimeout(htmlTimer);
    htmlTimer = undefined;
    unsubscribeDoc?.();
    unsubscribeHtml?.();
    unsubscribeSelect?.();
    unsubscribeDoc = undefined;
    unsubscribeHtml = undefined;
    unsubscribeSelect = undefined;
  };

  const handleSendHTMLReplace = (requestId, details, editorView) => {
    try {
      if (!editorView) throw Object.assign(new Error('No editor view'), { code: 'NO_EDITOR' });
      if (details?.replace !== true) throw Object.assign(new Error('Invalid replacement request'), { code: 'INVALID_HTML' });
      if (details.expected !== undefined) {
        const { expected } = details;
        if (typeof expected?.html !== 'string' || !Number.isSafeInteger(expected.blockIndex) || expected.blockIndex < 0) {
          throw Object.assign(new Error('Invalid replacement precondition'), { code: 'INVALID_EXPECTED' });
        }
        if (getActiveBlockIndex(editorView) !== expected.blockIndex) {
          throw Object.assign(new Error('The selected block changed'), { code: 'WRONG_SELECTION' });
        }
        if (getInstrumentedHTMLForSDK(editorView, previewOptions) !== expected.html) {
          throw Object.assign(new Error('The live document changed while editing'), { code: 'STALE_LIVE' });
        }
      }
      replaceHTMLAtCursor(editorView, details.html);
    } catch (error) {
      port.postMessage({
        action: 'sdkResponse',
        requestId,
        result: { ok: false, error: error.code || 'REPLACE_FAILED', message: error.message },
      });
      return;
    }
    const result = { ok: true, html: null };
    try {
      result.selection = selectionFor(editorView);
      result.editable = !!editorView.editable;
      result.html = getInstrumentedHTMLForSDK(editorView, previewOptions);
      broadcastDocument({
        html: result.html,
        selection: result.selection,
        editable: result.editable,
      });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('Could not serialize or broadcast the live document after replacement:', error);
    }
    port.postMessage({ action: 'sdkResponse', requestId, result });
  };

  let targetOrigin;
  const onMessage = (data, hostPort) => {
    port = hostPort;
    const { action, details } = data;
    if (DRAG_ACTIONS.includes(action)) {
      if (['dragStart', 'dragFinish'].includes(action) && !isRequestId(data.requestId)) return true;
      dragSource ??= import('../drop/sources/sdk.js').then(({ createSdkDragSource }) => (
        destroyed ? null : createSdkDragSource({
          iframe,
          getView,
          page: { org, site, path },
          notify: (result) => {
            if (!destroyed) port.postMessage({ action: 'dragResult', details: result });
          },
        })
      ));
      dragSource.then((source) => source?.handle(data))
        .catch(() => ({ ok: false, error: 'invalid-drag-data' }))
        .then((result) => {
          if (!destroyed && isRequestId(data.requestId)) {
            port.postMessage({ action: 'sdkResponse', requestId: data.requestId, result });
          }
        });
      return true;
    }
    if (action === 'subscribeLiveDocument') {
      if (!subscribed) {
        subscribed = true;
        unsubscribeDoc = canvasBus.editorDocState.subscribe(scheduleDocument);
        unsubscribeHtml = canvasBus.editorHtmlState.subscribe(scheduleDocument);
        unsubscribeSelect = canvasBus.editorSelectState.subscribe(broadcastSelection);
      }
      broadcastDocument();
      return true;
    }
    if (action === 'unsubscribeLiveDocument') {
      stopSubscription();
      return true;
    }

    if (routeComparisonMessage(data, { context: { org, site, path }, port })) return true;
    const editorView = getView();

    if (action === 'sendHTML' && typeof details === 'object') {
      if (isRequestId(data.requestId)) handleSendHTMLReplace(data.requestId, details, editorView);
      return true;
    }
    if (action === 'sendText') {
      if (editorView) insertText(editorView, details);
      return true;
    }
    if (action === 'sendHTML') {
      if (editorView) insertHTML(editorView, details);
      return true;
    }
    if (action === 'getSelection') {
      replyToGetSelection({
        port,
        target: iframe.contentWindow,
        targetOrigin,
        requestId: data.requestId,
        html: editorView ? getEditorSelection(editorView) : null,
        error: editorView ? 'No selection found' : 'No editor view',
      });
      return true;
    }
    return false;
  };

  const connection = await createExtensionChannel({
    iframe,
    hashState,
    getBranch: () => getCanvasBranch({ org, site }),
    capabilities: CAPABILITIES,
    onMessage,
    onClose,
  });
  ({ targetOrigin } = connection);
  port = connection.channel.port1;

  const destroy = () => {
    destroyed = true;
    dragSource?.then((source) => source?.destroy(), () => {});
    stopSubscription();
    connection.destroy();
  };

  return { channel: connection.channel, destroy };
}
