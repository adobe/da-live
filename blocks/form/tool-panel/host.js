import createOutlineView from './outline/outline-view.js';
import { getExtensionViews } from './extensions.js';
import { persistActiveView, persistPinnedViews, readPinnedViews, resolveInitialView } from './storage.js';

async function getViews(context = {}) {
  return [createOutlineView(), ...await getExtensionViews(context)];
}

/*
 * The form's delegate for the shared tool panel: the outline, then the configured extensions.
 * The pinned tabs and the active one survive a reload.
 */
export const toolPanelHost = Object.freeze({
  getViews,
  resolveInitialView: (context) => resolveInitialView(context),
  persistView: (viewId) => persistActiveView(viewId),
  readPinnedViews: () => readPinnedViews(),
  persistPinnedViews: (ids) => persistPinnedViews(ids),
});
