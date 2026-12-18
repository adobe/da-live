/*
 * The form's tools panel tabs, kept for the browser tab's session like canvas's
 * (`blocks/canvas/utils/panel.js`), under keys of its own: the two editors offer different views.
 */
export const ACTIVE_VIEW_KEY = 'ew-form-tool-panel-active-view';
export const PINNED_VIEWS_KEY = 'ew-form-tool-panel-pinned-views';

const DEFAULT_PINNED = ['outline'];

export function readActiveView(storage = globalThis.sessionStorage) {
  try {
    return storage.getItem(ACTIVE_VIEW_KEY);
  } catch {
    return null;
  }
}

export function persistActiveView(viewId, storage = globalThis.sessionStorage) {
  try {
    if (viewId) storage.setItem(ACTIVE_VIEW_KEY, viewId);
  } catch { /* storage may be unavailable, for example in a private window */ }
}

/** The active view after a reload, when the panel still offers it. */
export function resolveInitialView({ availableIds }, storage = globalThis.sessionStorage) {
  const saved = readActiveView(storage);
  return saved && new Set(availableIds).has(saved) ? saved : undefined;
}

export function readPinnedViews(storage = globalThis.sessionStorage) {
  try {
    const ids = JSON.parse(storage.getItem(PINNED_VIEWS_KEY));
    const valid = Array.isArray(ids) ? [...new Set(ids.filter((id) => typeof id === 'string' && id))] : [];
    return valid.length ? valid : [...DEFAULT_PINNED];
  } catch {
    return [...DEFAULT_PINNED];
  }
}

export function persistPinnedViews(ids, storage = globalThis.sessionStorage) {
  try {
    storage.setItem(PINNED_VIEWS_KEY, JSON.stringify(ids));
  } catch { /* storage may be unavailable, for example in a private window */ }
}
