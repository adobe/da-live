import { render } from 'da-lit';
import { getNx, getNx2, getNx2Api, setPageTitle } from '../../scripts/utils.js';
import { isValidSiteIdentifier } from '../shared/site-origin.js';
import { EMPTY_DOC } from '../shared/utils.js';
import { renderEmptyList, EMPTY_LIST_CSS } from '../shared/empty-list.js';
import { composeComment } from './editor-utils/comments-bridge.js';
import { initPreflightResponder } from './editor-utils/preflight-responder.js';
import {
  normalizeCanvasEditorView,
  readInitialCanvasEditorView,
  persistCanvasEditorView,
} from './utils/view.js';
import {
  persistPinnedToolPanelViews,
  persistToolPanelView,
  readPinnedToolPanelViews,
  resolveInitialToolPanelView,
  shouldAutoOpenAfterPanel,
} from './utils/panel.js';
import './ew-canvas-header/ew-canvas-header.js';
import './ew-editor-doc/ew-editor-doc.js';
import './ew-editor-wysiwyg/ew-editor-wysiwyg.js';
import {
  syncEditorSplitLayout,
  finalizeSplitEditorMountOrder,
  installEditorSplitDrag,
  removeSplitGutter,
} from './ew-editor-split/ew-editor-split.js';
import { resolveEditorDocSession, createdDocSession, createdDocId } from './ew-editor-doc/utils/load-editor-doc.js';
import { SEL_BLOCK, SEL_ITEM, SEL_TEXT } from './ew-editor-doc/utils/selection.js';
import { getChatPanelContent, chatAvailability } from '../shared/chat-panel.js';
import { canvasBus } from './utils/canvas-bus.js';
import { initBranchBridge } from './editor-utils/branch-bridge.js';
import { resolveCanvasBranch } from './editor-utils/branch-state.js';
import { installComparison } from './ew-comparison/comparison.js';
import { docToHtml } from '../shared/version/compare.js';
import { addRecentFile } from '../shared/recent-files.js';
import {
  TOOL_PANEL_SECTION,
  createToolPanelSection,
  syncOpenToolPanel,
} from '../shared/tool-panel/tool-panel-section.js';

const { loadStyle, hashChange } = await import(`${getNx()}/utils/utils.js`);
const { CHAT_EVENT } = await import(`${getNx()}/utils/chat.js`);
const {
  wasPanelOpen,
  registerPanelSection,
  PANEL_EVENT,
} = await import(`${getNx()}/utils/panel.js`);

const [buttonStyle, emptyListStyle, style] = await Promise.all([
  loadStyle(`${getNx2()}/styles/buttons.css`),
  loadStyle(EMPTY_LIST_CSS),
  loadStyle(import.meta.url),
]);
document.adoptedStyleSheets = [
  ...document.adoptedStyleSheets, buttonStyle, emptyListStyle, style,
];

function buildCanvasDocPath(state) {
  const { org, site, path } = state || {};
  if (!org || !site || !path) return null;
  return `${org}/${site}/${path}`;
}

export function notifyCanvasEditorActive(view) {
  const v = normalizeCanvasEditorView(view);
  canvasBus.editorViewState.emit({ view: v });
}

function canvasEditorMountRoot(block) {
  return block.querySelector('.default-content') || block;
}

function removeCanvasEditors(mountRoot) {
  removeSplitGutter(mountRoot);
  mountRoot.querySelector('ew-editor-doc')?.remove();
  mountRoot.querySelector('ew-editor-wysiwyg')?.remove();
}

export function showNotPermitted(mountRoot, message) {
  let el = mountRoot.querySelector('.nx-not-permitted');
  if (!el) {
    el = document.createElement('div');
    el.className = 'nx-not-permitted';
    mountRoot.append(el);
  }
  render(renderEmptyList(message), el);
}

export function removeNotPermitted(mountRoot) {
  mountRoot.querySelector('.nx-not-permitted')?.remove();
}

// Incremented on each load to prevent stale network requests
// from overwriting the current editor session.
let editorLoadCount = 0;

function ensureNxEditorDoc(mountRoot) {
  let el = mountRoot.querySelector('ew-editor-doc');
  if (!el) {
    el = document.createElement('ew-editor-doc');
    mountRoot.append(el);
  }
  return el;
}

function ensureNxEditorWysiwyg(mountRoot) {
  let frame = mountRoot.querySelector('ew-editor-wysiwyg');
  if (!frame) {
    frame = document.createElement('ew-editor-wysiwyg');
    mountRoot.append(frame);
  }
  return frame;
}

function editorCtxFromHashState(state, fullPath) {
  return { org: state.org, repo: state.site, path: fullPath };
}

function mountCanvasEditors({ mountRoot, header, session, ctx }) {
  removeNotPermitted(mountRoot);
  const canWrite = session.permissions?.some((permission) => permission === 'write') === true;
  header.authorized = true;
  header.canWrite = canWrite;
  const docEl = ensureNxEditorDoc(mountRoot);
  docEl.session = session;
  docEl.ctx = ctx;
  const wysiwygEl = ensureNxEditorWysiwyg(mountRoot);
  // Must be set before `ctx`: the ctx change reloads the iframe, and the quick-edit
  // INIT payload sent on load reads `canWrite` to decide contenteditable.
  wysiwygEl.canWrite = canWrite;
  wysiwygEl.previewActive = header.previewActive;
  wysiwygEl.previewBody = undefined;
  wysiwygEl.ctx = ctx;
  finalizeSplitEditorMountOrder(mountRoot);
  notifyCanvasEditorActive(header.editorView);
  syncEditorSplitLayout({ mountRoot, view: header.editorView });
}

async function createEwDoc(path) {
  const { source } = await getNx2Api();
  return source.save(`/${path}.html`, { body: EMPTY_DOC });
}

// A navigated-to URL with no document: prompt to create it (mirrors the classic
// doc editor). The stale-load guard (loadCount) stands in for da-not-found's
// hashchange race guard - if the hash moved on while we awaited, drop the result.
async function handleCanvasNotFound({ mountRoot, header, ctx, session, loadCount }) {
  removeCanvasEditors(mountRoot);
  removeNotPermitted(mountRoot);
  header.authorized = false;
  header.canWrite = false;
  const { default: showEwNotFoundDialog, libraryHashFromPath } = await import('./ew-not-found/ew-not-found.js');
  const name = ctx.path.split('/').pop();
  const choice = await showEwNotFoundDialog({ name });
  if (loadCount !== editorLoadCount) return;
  if (choice === 'hashchange') return;
  if (choice !== 'create') {
    window.location.hash = libraryHashFromPath(ctx.path);
    return;
  }
  const createResp = await createEwDoc(ctx.path);
  if (loadCount !== editorLoadCount) return;
  if (!createResp?.ok) {
    showNotPermitted(mountRoot, 'Could not create the document.');
    return;
  }
  const docId = await createdDocId(session.sourceUrl, createResp);
  if (loadCount !== editorLoadCount) return;
  mountCanvasEditors({
    mountRoot,
    header,
    ctx,
    session: createdDocSession(session, createResp, docId),
  });
}

async function syncCanvasEditorsToHash({ mountRoot, header, state }) {
  editorLoadCount += 1;
  const loadCount = editorLoadCount;
  header.undoAvailable = false;
  header.redoAvailable = false;
  if ((state?.org && !isValidSiteIdentifier(state.org))
    || (state?.site && !isValidSiteIdentifier(state.site))) {
    resolveCanvasBranch();
    removeCanvasEditors(mountRoot);
    showNotPermitted(mountRoot, 'Invalid document path');
    header.authorized = false;
    header.canWrite = false;
    return;
  }
  const fullPath = buildCanvasDocPath(state);
  const name = state?.path?.split('/').pop();
  setPageTitle(name && `Edit ${name}`);
  if (!fullPath) {
    resolveCanvasBranch();
    removeCanvasEditors(mountRoot);
    removeNotPermitted(mountRoot);
    header.authorized = true;
    header.canWrite = true;
    return;
  }
  addRecentFile(`/${fullPath.replace(/\.html$/, '')}.html`);
  const editorCtx = editorCtxFromHashState(state, fullPath);
  const ctx = { ...editorCtx, branchPromise: resolveCanvasBranch(editorCtx) };
  const session = await resolveEditorDocSession(ctx);
  if (loadCount !== editorLoadCount) return;
  if (session.notFound) {
    await handleCanvasNotFound({ mountRoot, header, ctx, session, loadCount });
    return;
  }
  if (!session.ok) {
    removeCanvasEditors(mountRoot);
    showNotPermitted(mountRoot, session.error);
    header.authorized = false;
    return;
  }
  mountCanvasEditors({ mountRoot, header, session, ctx });
}

function hashState() {
  const [org, site] = window.location.hash.slice(2).split('/');
  if ((org && !isValidSiteIdentifier(org)) || (site && !isValidSiteIdentifier(site))) {
    return {};
  }
  return { org: org || undefined, site: site || undefined };
}

export async function installCanvasHeader(block, { org, site }) {
  const header = document.createElement('ew-canvas-header');
  header.editorView = await readInitialCanvasEditorView({ org, site });
  let pendingPreview;
  let restorePreview = false;
  const setPreview = (active) => {
    header.previewActive = active;
    const mountRoot = canvasEditorMountRoot(block);
    const frame = mountRoot.querySelector('ew-editor-wysiwyg');
    if (frame) frame.previewActive = active;
    if (active) mountRoot.querySelector('ew-editor-doc').quickEditPort = undefined;
  };
  const togglePreview = async () => {
    if (header.previewBusy) return;
    if (header.previewActive) {
      restorePreview = false;
      setPreview(false);
      return;
    }
    const mountRoot = canvasEditorMountRoot(block);
    const frame = mountRoot.querySelector('ew-editor-wysiwyg');
    const doc = mountRoot.querySelector('ew-editor-doc');
    if (!frame?.ctx || !doc || header.editorView !== 'layout') return;
    const { ctx } = frame;
    const request = {};
    pendingPreview = request;
    const isCurrent = () => pendingPreview === request && frame.ctx === ctx
      && frame.isConnected && header.editorView === 'layout';
    header.previewBusy = true;
    try {
      await import(`${getNx()}/blocks/shared/segmented-btn/segmented.js`);
      if (!isCurrent()) return;
      frame.previewBody = doc.getPreviewHTML();
      restorePreview = true;
      setPreview(true);
    } catch (error) {
      if (!isCurrent()) return;
      const { showToast, VARIANT_ERROR } = await import(`${getNx2()}/blocks/shared/toast/toast.js`);
      showToast({ variant: VARIANT_ERROR, text: error.message });
    } finally {
      if (pendingPreview === request) {
        pendingPreview = undefined;
        header.previewBusy = false;
      }
    }
  };
  canvasBus.previewRequest.subscribe(togglePreview);
  canvasBus.editorHtmlState.subscribe((html) => {
    if (!html || !header.previewActive) return;
    const mountRoot = canvasEditorMountRoot(block);
    const frame = mountRoot.querySelector('ew-editor-wysiwyg');
    const doc = mountRoot.querySelector('ew-editor-doc');
    // Keep the snapshot until preview is reopened or the document changes.
    if (!frame?.previewActive || frame.previewBody || doc?.ctx !== frame.ctx) return;
    frame.previewBody = doc.getPreviewHTML();
  });
  canvasBus.editorViewRequest.subscribe(({ view: rawView }) => {
    const view = normalizeCanvasEditorView(rawView);
    if (view !== 'layout') {
      pendingPreview = undefined;
      header.previewBusy = false;
      setPreview(false);
    }
    header.editorView = view;
    persistCanvasEditorView(view);
    notifyCanvasEditorActive(view);
    syncEditorSplitLayout({ mountRoot: canvasEditorMountRoot(block), view });
    if (view === 'layout' && restorePreview && !header.previewActive) togglePreview();
  });
  canvasBus.undoRequest.subscribe(() => {
    canvasEditorMountRoot(block).querySelector('ew-editor-doc')?.undo();
  });
  canvasBus.redoRequest.subscribe(() => {
    canvasEditorMountRoot(block).querySelector('ew-editor-doc')?.redo();
  });
  block.before(header);
  return header;
}

function openPanelSection(section, id, options) {
  document.dispatchEvent(new CustomEvent(PANEL_EVENT.OPEN, { detail: { section, id, options } }));
}

function openNewVersionRow() {
  openPanelSection(TOOL_PANEL_SECTION, 'versions', { newVersion: true });
}

const isMac = typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform);

const SHORTCUTS = [
  {
    code: 'KeyS',
    mod: true,
    altKey: true,
    channel: canvasBus.newVersionRequest,
  },
  {
    code: 'KeyM',
    mod: true,
    altKey: true,
    channel: canvasBus.commentComposeRequest,
  },
];
document.addEventListener('keydown', (e) => {
  const modKey = isMac ? e.metaKey : e.ctrlKey;
  const otherModKey = isMac ? e.ctrlKey : e.metaKey;
  const match = SHORTCUTS.find((s) => (
    s.code === e.code
    && !!s.mod === modKey
    && !otherModKey
    && !!s.altKey === e.altKey
  ));
  if (!match) return;
  e.preventDefault();
  match.channel.emit();
});

canvasBus.newVersionRequest.subscribe(openNewVersionRow);

canvasBus.commentComposeRequest.subscribe(composeComment);

export default async function decorate(block) {
  const { org, site } = hashState();

  // Make the "Preflight" side panel the responder for the publish gate's run request.
  initPreflightResponder();

  chatAvailability.subscribe((enabled) => {
    if (enabled === undefined) return;
    if (!enabled) {
      document.dispatchEvent(new CustomEvent(PANEL_EVENT.CLOSE, { detail: { section: 'chat' } }));
      return;
    }
    registerPanelSection('chat', {
      position: 'before',
      width: '400px',
      getContent: getChatPanelContent(),
      onShow: async (aside, id, options) => {
        if (!options?.text && !options?.onReady) return;
        if (options.onReady) {
          await aside?.querySelector('nx-chat, nx-chat-ao')?.updateComplete;
          await options.onReady();
        }
        if (!options.text) return;
        const detail = { text: options.text, autoSend: options.autoSend };
        document.dispatchEvent(new CustomEvent(CHAT_EVENT.SET_PROMPT, { detail }));
      },
    });
    if (wasPanelOpen('chat')) openPanelSection('chat');
  });

  registerPanelSection(TOOL_PANEL_SECTION, createToolPanelSection({
    host: {
      getViews: async (context) => {
        const { getCanvasToolPanelViews } = await import('./ew-panel-extensions/helpers.js');
        return getCanvasToolPanelViews(context);
      },
      resolveInitialView: resolveInitialToolPanelView,
      persistView: persistToolPanelView,
      readPinnedViews: readPinnedToolPanelViews,
      persistPinnedViews: persistPinnedToolPanelViews,
      onActiveViewChange: (viewId) => canvasBus.toolPanelViewState.emit(viewId),
    },
    getContext: hashState,
    onShow: async (toolPanel, id, options) => {
      if (options?.newVersion) {
        await toolPanel.updateComplete;
        toolPanel.shadowRoot?.querySelector('ew-canvas-versions')?.handleNew();
      }
    },
  }));

  const header = await installCanvasHeader(block, { org, site });

  const mountRoot = canvasEditorMountRoot(block);
  mountRoot.classList.add('nx-canvas-editor-mount');
  syncEditorSplitLayout({ mountRoot, view: header.editorView });
  installEditorSplitDrag(mountRoot);

  canvasBus.mergeConflictsState.subscribe((detail) => {
    header.hasUnresolvedMergeConflicts = detail?.hasMergeConflicts ?? false;
    if (header.hasUnresolvedMergeConflicts && header.editorView !== 'content') {
      canvasBus.editorViewRequest.emit({ view: 'content' });
    }
  });

  let comparisonContext;
  const comparison = installComparison({
    mountRoot,
    getContext: () => comparisonContext,
    getDocument: () => {
      const { view } = mountRoot.querySelector('ew-editor-doc')
        ?.getComparisonSession(comparisonContext) || {};
      return view ? docToHtml(view) : undefined;
    },
    saveDocument: () => mountRoot.querySelector('ew-editor-doc')?.saveForComparison(comparisonContext),
  });

  canvasBus.undoState.subscribe((detail) => {
    header.undoAvailable = detail?.canUndo ?? false;
    header.redoAvailable = detail?.canRedo ?? false;
  });

  initBranchBridge();
  hashChange.subscribe((state) => {
    const valid = (!state?.org || isValidSiteIdentifier(state.org))
      && (!state?.site || isValidSiteIdentifier(state.site));
    comparisonContext = valid ? state : {};
    comparison.contextChanged();
    syncCanvasEditorsToHash({ mountRoot, header, state });
    syncOpenToolPanel(comparisonContext);
  });

  if (wasPanelOpen(TOOL_PANEL_SECTION)) {
    openPanelSection(TOOL_PANEL_SECTION);
  } else {
    shouldAutoOpenAfterPanel({ org, site }).then((open) => {
      if (open) openPanelSection(TOOL_PANEL_SECTION);
    });
  }

  // Any non-empty selection in doc mode is sent as chat context.
  // wysiwyg has no block-select equivalent yet.
  const CANVAS_CHAT_KEY = 'canvas-selection';
  const SELECTION_LABEL = 'Selection';
  let hasContext = false;
  canvasBus.editorSelectState.subscribe(({
    blockIndex, blockName, proseIndex, innerText, source,
    selectionType, selectedHTML, selFrom, selTo, blockSelectedData,
  }) => {
    if (source !== 'doc') return;
    const isBlock = selectionType === SEL_BLOCK && blockIndex >= 0 && !!blockName;
    const isContent = selectionType === SEL_TEXT || selectionType === SEL_ITEM;
    if (!isBlock && !isContent) {
      if (hasContext) {
        hasContext = false;
        document.dispatchEvent(
          new CustomEvent(CHAT_EVENT.ADD_TO_CHAT, { detail: { key: CANVAS_CHAT_KEY } }),
        );
      }
      return;
    }
    hasContext = true;
    const detail = isBlock
      ? {
        key: CANVAS_CHAT_KEY,
        id: CANVAS_CHAT_KEY,
        type: SEL_BLOCK,
        label: blockSelectedData ?? blockName,
        blockName,
        blockSelectedData,
        proseIndex,
        innerText,
        selectionType,
        selFrom,
        selTo,
        pinnable: true,
      }
      : {
        key: CANVAS_CHAT_KEY,
        id: CANVAS_CHAT_KEY,
        type: SEL_TEXT,
        label: SELECTION_LABEL,
        proseIndex: typeof proseIndex === 'number' ? proseIndex : selFrom,
        innerHTML: selectedHTML,
        selectionType,
        selFrom,
        selTo,
        pinnable: true,
      };
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.ADD_TO_CHAT, { detail }));
  });
}
