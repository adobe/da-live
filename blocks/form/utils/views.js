import { VIEW } from '../events.js';
import { LAYOUT, appliesTo, isView } from './extensions-config.js';

/**
 * The views of the header besides Content: the built-in JSON Preview and the configured view
 * extensions of the document's schema. Views sharing a `group` share one tab, labelled with its
 * active member. Nothing is pinned by default; the author's pins, picks and split choices are
 * remembered per org and site.
 */

/** How the view shows next to Content. */
export const MODE = Object.freeze({ CONTENT: 'content', FULL: 'full', SPLIT: 'split' });

const STORAGE_PREFIX = 'ew-form-views';

/** The view id of a view extension. */
export const extensionViewId = (name) => `extension:${name}`;

const JSON_VIEW = Object.freeze({ id: VIEW.JSON, label: 'JSON Preview', layout: LAYOUT.SPLIT, group: '' });

/** The empty preferences: nothing pinned, no picks, no split choices. */
export const emptyPrefs = () => ({ pinned: [], active: {}, split: {} });

/**
 * The views of a document: JSON Preview, then the view extensions for its schema, in sheet
 * order.
 * @param {object[]} extensions the configured extensions, see `fetchFormExtensions`
 * @param {string} [schemaName] the document's schema
 */
export function documentViews(extensions = [], schemaName = undefined) {
  const configured = extensions
    .filter((ext) => isView(ext) && appliesTo(ext, schemaName))
    .map((ext) => ({
      id: extensionViewId(ext.name),
      label: ext.title,
      layout: ext.layout ?? LAYOUT.BOTH,
      group: ext.group ?? '',
      ext,
    }));
  return [JSON_VIEW, ...configured];
}

/** The tab a view belongs to: its group, or the view itself. */
export const tabKey = (view) => (view.group ? `group:${view.group}` : view.id);

/**
 * The tabs of the views, in the order of their first member. A tab shows its active member:
 * the view on screen, otherwise the last pick of the group, otherwise its first view.
 * @returns {{ key: string, label: string, name: string, view: string, pinned: boolean,
 *   members: { id: string, label: string }[] }[]}
 */
export function viewTabs(views, prefs = emptyPrefs(), current = VIEW.CONTENT) {
  const tabs = new Map();
  views.forEach((view) => {
    const key = tabKey(view);
    if (!tabs.has(key)) tabs.set(key, { key, name: view.group || view.label, members: [] });
    tabs.get(key).members.push(view);
  });
  return [...tabs.values()].map(({ key, name, members }) => {
    const active = members.find((view) => view.id === current)
      ?? members.find((view) => view.id === prefs.active?.[key])
      ?? members[0];
    return {
      key,
      name,
      label: active.label,
      view: active.id,
      pinned: prefs.pinned?.includes(key) ?? false,
      members: members.map(({ id, label }) => ({ id, label })),
    };
  });
}

/** How `view` shows: its layout, or for `both` the author's split choice (full by default). */
export function viewMode(view, prefs = emptyPrefs()) {
  if (!view) return MODE.CONTENT;
  if (view.layout === LAYOUT.FULL) return MODE.FULL;
  if (view.layout === LAYOUT.SPLIT) return MODE.SPLIT;
  return prefs.split?.[view.id] ? MODE.SPLIT : MODE.FULL;
}

/** Pins or unpins a tab. */
export function pinTab(prefs, key, pinned) {
  const rest = prefs.pinned.filter((k) => k !== key);
  return { ...prefs, pinned: pinned ? [...rest, key] : rest };
}

/** Remembers the view as the active member of its group. */
export function pickView(prefs, view) {
  if (!view.group) return prefs;
  return { ...prefs, active: { ...prefs.active, [tabKey(view)]: view.id } };
}

/** Remembers whether a `both` view shows next to the fields. */
export function splitView(prefs, view, split) {
  return { ...prefs, split: { ...prefs.split, [view.id]: split } };
}

const storageKey = ({ org, site }) => `${STORAGE_PREFIX}:${org}/${site}`;

/** The author's view preferences for a site. */
export function loadViewPrefs(scope) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey(scope)) ?? 'null');
    return {
      pinned: Array.isArray(saved?.pinned) ? saved.pinned.filter((k) => typeof k === 'string') : [],
      active: saved?.active && typeof saved.active === 'object' ? saved.active : {},
      split: saved?.split && typeof saved.split === 'object' ? saved.split : {},
    };
  } catch {
    return emptyPrefs();
  }
}

/** Remembers the author's view preferences for a site. */
export function saveViewPrefs(scope, prefs) {
  try {
    window.localStorage.setItem(storageKey(scope), JSON.stringify(prefs));
  } catch {
    // Storage may be unavailable, for example in a private window.
  }
}
