/* eslint-disable import/no-unresolved -- importmap */
import { Plugin, PluginKey, NodeSelection } from 'da-y-wrapper';
import { getTableBlockName, getTableBlockVariant, getFragmentHref } from './blocks.js';
import { toolbarController } from './toolbar-controller.js';
import { canvasBus } from '../utils/canvas-bus.js';

const NON_TEXT_NODES = new Set(['table']);

/** Set on transactions that mirror WYSIWYG iframe text selection into ProseMirror. */
export const NX_QUICK_EDIT_IFRAME_SELECTION_META = 'nxQuickEditIframeSelection';

/** Clears iframe-origin flag when the iframe reports a caret (no range). */
export const NX_QUICK_EDIT_CLEAR_IFRAME_SELECTION_ORIGIN_META = 'nxClearQuickEditIframeSelectionOrigin';

const selectionToolbarOriginKey = new PluginKey('nxSelectionToolbarOrigin');

export function getSelectionOriginFromIframe(state) {
  return selectionToolbarOriginKey.getState(state)?.fromIframe ?? false;
}

export function setSelectionToolbarCtx({ org = null, site = null, sourceUrl = null } = {}) {
  const tb = toolbarController.ensureToolbar();
  tb.org = org;
  tb.site = site;
  tb.sourceUrl = sourceUrl;
  // The block toolbar needs org/site to resolve the block library (variants,
  // "Replace block") — it serves both editing surfaces, so wire it here too.
  const blockTb = toolbarController.ensureBlockToolbar();
  blockTb.org = org;
  blockTb.site = site;
}

export function openLinkDialog(view) {
  toolbarController.ensureToolbar().openLinkDialog(view);
}

export function openAltDialog() {
  toolbarController.ensureToolbar().openAltDialog();
}

export function triggerAddImage() {
  toolbarController.ensureToolbar().triggerAddImage();
}

function isNonTextSelection({ selection }) {
  return selection instanceof NodeSelection
    && NON_TEXT_NODES.has(selection.node.type.name);
}

/** `{ name, variant }` when a whole block node is selected, else null. */
export function selectedBlockDescriptor(state) {
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.$from.depth === 0
    && selection.node.type.name === 'paragraph' && getFragmentHref(selection.node)) {
    return { name: 'fragment', variant: '' };
  }
  if (!isNonTextSelection(state)) return null;
  const { node } = selection;
  return { name: getTableBlockName(node), variant: getTableBlockVariant(node) };
}

export function createSelectionToolbarPlugin() {
  return new Plugin({
    key: selectionToolbarOriginKey,
    state: {
      init: () => ({ fromIframe: false }),
      apply(tr, prev) {
        if (tr.getMeta(NX_QUICK_EDIT_IFRAME_SELECTION_META)) return { fromIframe: true };
        if (tr.getMeta(NX_QUICK_EDIT_CLEAR_IFRAME_SELECTION_ORIGIN_META)) {
          return { fromIframe: false };
        }
        if (tr.selectionSet) return { fromIframe: false };
        return prev;
      },
    },
    view() {
      return {
        update(view) {
          // Iframe-origin dispatches are owned by the wysiwyg handlers; the doc
          // plugin only reports the *doc* selection, and never claims the surface
          // (activation comes from real focus — see toolbar-controller.js).
          if (getSelectionOriginFromIframe(view.state)) return;
          const block = selectedBlockDescriptor(view.state);
          canvasBus.toolbarSelectionState.emit({ surface: 'doc', showable: block === null, block });
        },
        destroy() {
          toolbarController.reset();
        },
      };
    },
  });
}
