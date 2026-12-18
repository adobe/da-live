import createOutlineView from './outline/outline-view.js';
import createVersionsView from './versions/versions-view.js';

const getViews = () => [createOutlineView(), createVersionsView()];

/* The form's delegate for the shared tool panel. */
export const toolPanelHost = Object.freeze({ getViews });
