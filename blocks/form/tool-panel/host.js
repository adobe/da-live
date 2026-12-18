import createOutlineView from './outline/outline-view.js';
import { getExtensionViews } from './extensions.js';

async function getViews(context = {}) {
  return [createOutlineView(), ...await getExtensionViews(context)];
}

/* The form's delegate for the shared tool panel: the outline, then the configured extensions. */
export const toolPanelHost = Object.freeze({ getViews });
