import { insertText, insertHTML, replaceHTMLAtCursor, getEditorSelection } from './helpers.js';
import { getActiveBlockIndex } from '../editor-utils/blocks.js';
import { getInstrumentedHTMLForSDK } from '../editor-utils/editor-utils.js';
import { getNx } from '../../../scripts/utils.js';
import { getPostMessageTargetOrigin, isRequestId, isValidHref, replyToGetSelection, fetchConfigBusOptions } from '../../shared/utils.js';
import { canvasBus } from '../utils/canvas-bus.js';
import { chatTurnCompleted } from '../../shared/chat-panel.js';
import { getCanvasBranch } from '../utils/branch.js';
import { routeComparisonMessage } from '../ew-comparison/comparison.js';
import { imsOrgFromProfile } from '../../shared/ims-org.js';

const { CHAT_EVENT } = await import(`${getNx()}/utils/chat.js`);
const { PANEL_EVENT } = await import(`${getNx()}/utils/panel.js`);

/**
 * Wire a two-way MessageChannel between the host and a BYO plugin iframe.
 *
 * @param {object} opts
 * @param {HTMLIFrameElement} opts.iframe
 * @param {object} opts.hashState
 * @param {Function} opts.getView
 * @param {Function} opts.onClose
 * @returns {{ channel: MessageChannel, destroy: () => void }}
 */
export async function setupIframeChannel({ iframe, hashState, getView, onClose }) {
  const { org, site, path, view } = hashState;
  if (!org || !site || !iframe.contentWindow) return { channel: null, destroy() { } };

  const previewOptions = await fetchConfigBusOptions({ org, site });
  const targetOrigin = getPostMessageTargetOrigin(iframe.src);

  const channel = new MessageChannel();
  let subscribed = false;
  let htmlTimer;
  let unsubscribeDoc;
  let unsubscribeHtml;
  let unsubscribeSelect;
  let unsubscribeTurn;
  let lastSelectionKey = null;
  let currentSelection = { blockIndex: null, blockSelectedData: null };
  let dragSource;
  let destroyed = false;

  const selectionFor = (editorView) => {
    const index = getActiveBlockIndex(editorView);
    const blockIndex = index < 0 ? null : index;
    const data = currentSelection.blockIndex === blockIndex
      ? currentSelection.blockSelectedData : null;
    return { blockIndex, ...(data ? { blockSelectedData: data } : {}) };
  };
  const selectionKey = ({ blockIndex, blockSelectedData }) => `${blockIndex}|${blockSelectedData ?? ''}`;
  const trackSelection = ({ blockIndex, blockSelectedData }) => {
    const index = Number.isInteger(blockIndex) && blockIndex >= 0 ? blockIndex : null;
    currentSelection = { blockIndex: index, blockSelectedData: blockSelectedData || null };
  };
  const unsubscribeTrack = canvasBus.editorSelectState.subscribe(trackSelection);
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
    lastSelectionKey = selectionKey(documentState.selection);
    channel.port1.postMessage({
      action: 'liveDocument',
      ...documentState,
    });
  };
  const scheduleDocument = () => {
    if (!subscribed) return;
    clearTimeout(htmlTimer);
    htmlTimer = setTimeout(broadcastDocument, 150);
  };
  const broadcastSelection = (detail) => {
    trackSelection(detail);
    // A pending document broadcast carries the current selection.
    if (!subscribed || htmlTimer !== undefined) return;
    const { blockIndex, blockSelectedData } = currentSelection;
    const key = selectionKey(currentSelection);
    if (lastSelectionKey === key) return;
    lastSelectionKey = key;
    channel.port1.postMessage({
      action: 'liveSelection',
      selection: { blockIndex, ...(blockSelectedData ? { blockSelectedData } : {}) },
    });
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

  channel.port1.onmessage = (e) => {
    const { action, details } = e.data || {};
    if (action === 'subscribeChatTurnCompleted') {
      unsubscribeTurn ??= chatTurnCompleted.subscribe((detail) => {
        if (detail?.org !== org || detail.site !== site
          || (detail.path || '').replace(/^\/+/, '') !== (path || '').replace(/^\/+/, '')) return;
        channel.port1.postMessage({ action: 'chatTurnCompleted', detail });
      });
      return;
    }
    if (action === 'unsubscribeChatTurnCompleted') {
      unsubscribeTurn?.();
      unsubscribeTurn = undefined;
      return;
    }
    if (['dragStart', 'dragMove', 'dragFinish', 'dragCancel'].includes(action)) {
      if (['dragStart', 'dragFinish'].includes(action) && !isRequestId(e.data.requestId)) return;
      dragSource ??= import('../drop/sources/sdk.js').then(({ createSdkDragSource }) => (
        destroyed ? null : createSdkDragSource({
          iframe,
          getView,
          page: { org, site, path },
          notify: (result) => {
            if (!destroyed) channel.port1.postMessage({ action: 'dragResult', details: result });
          },
        })
      ));
      dragSource.then((source) => source?.handle(e.data))
        .catch(() => ({ ok: false, error: 'invalid-drag-data' }))
        .then((result) => {
          if (!destroyed && isRequestId(e.data.requestId)) {
            channel.port1.postMessage({ action: 'sdkResponse', requestId: e.data.requestId, result });
          }
        });
      return;
    }
    if (action === 'subscribeLiveDocument') {
      if (!subscribed) {
        subscribed = true;
        unsubscribeDoc = canvasBus.editorDocState.subscribe(scheduleDocument);
        unsubscribeHtml = canvasBus.editorHtmlState.subscribe(scheduleDocument);
        unsubscribeSelect = canvasBus.editorSelectState.subscribe(broadcastSelection);
      }
      broadcastDocument();
      return;
    }
    if (action === 'unsubscribeLiveDocument') {
      stopSubscription();
      return;
    }

    const port = channel.port1;
    if (routeComparisonMessage(e.data || {}, { context: { org, site, path }, port })) return;
    const editorView = getView();

    if (action === 'sendHTML' && typeof details === 'object') {
      const { requestId } = e.data;
      if (!isRequestId(requestId)) return;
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
        channel.port1.postMessage({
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
      channel.port1.postMessage({ action: 'sdkResponse', requestId, result });
      return;
    }

    if (action === 'sendText' && editorView) {
      insertText(editorView, details);
    }

    if (action === 'sendHTML' && editorView) {
      insertHTML(editorView, details);
    }

    if (action === 'setHash') {
      window.location.hash = details;
    }

    if (action === 'setHref' && isValidHref(details)) {
      window.location.href = details;
    }

    if (action === 'closeLibrary') {
      onClose();
    }

    if (action === 'showPanel') {
      document.dispatchEvent(
        new CustomEvent(PANEL_EVENT.OPEN, { detail: { section: 'tools', id: details } }),
      );
    }

    if (action === 'setPrompt') {
      const text = typeof details === 'string' ? details : details.text;
      const autoSend = typeof details === 'object' && details.autoSend;
      document.dispatchEvent(
        new CustomEvent(PANEL_EVENT.OPEN, { detail: { section: 'chat', options: { text, autoSend } } }),
      );
    }

    if (action === 'getSelection') {
      replyToGetSelection({
        port: channel.port1,
        target: iframe.contentWindow,
        targetOrigin,
        requestId: e.data.requestId,
        html: editorView ? getEditorSelection(editorView) : null,
        error: editorView ? 'No selection found' : 'No editor view',
      });
    }
  };

  const ref = new URLSearchParams(window.location.search).get('ref') || 'main';
  const project = {
    org,
    repo: site,
    site,
    ref,
    path: path ? `/${path}` : '/',
    view: view || 'edit',
    hash: window.location.hash,
  };

  let token;
  let imsOrg;
  try {
    const { loadIms } = await import(`${getNx()}/utils/ims.js`);
    const ims = await loadIms();
    token = ims?.accessToken?.token;
    imsOrg = imsOrgFromProfile(ims);
  } catch { /* proceed without token */ }

  const readyTimer = setTimeout(() => {
    if (!iframe.contentWindow) return;
    // Keep ref's plugin-development meaning; branch is the selected site code.
    const context = { ...project, branch: getCanvasBranch({ org, site }) };
    iframe.contentWindow.postMessage(
      {
        ready: true,
        project: context,
        context,
        token,
        ...(imsOrg && { imsOrg }),
        capabilities: { liveDocument: 1, sendHTMLReplace: 1, chatTurnCompleted: 1, dragDrop: 1 },
      },
      targetOrigin,
      [channel.port2],
    );
  }, 750);

  const onAgentChange = ({ detail }) => {
    if (!iframe.contentWindow) return;
    iframe.contentWindow.postMessage({ action: 'agentChange', detail }, targetOrigin);
  };
  document.addEventListener(CHAT_EVENT.AGENT_CHANGE, onAgentChange);

  const destroy = () => {
    destroyed = true;
    unsubscribeTrack();
    dragSource?.then((source) => source?.destroy(), () => {});
    stopSubscription();
    unsubscribeTurn?.();
    unsubscribeTurn = undefined;
    clearTimeout(readyTimer);
    document.removeEventListener(CHAT_EVENT.AGENT_CHANGE, onAgentChange);
    channel.port1.close();
    channel.port2.close();
  };

  return { channel, destroy };
}
