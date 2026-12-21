import { VIEW } from '../events.js';
import { LAYOUT, appliesTo, isView } from './extensions-config.js';

/**
 * The views of the header besides Content: the built-in JSON Preview and the configured view
 * extensions of the document's schema. Views sharing a `group` share one tab, labelled with its
 * active member. Nothing is pinned by default; the author's pins and picks are remembered per
 * org and site.
 */

/** How the view shows next to Content. */
export const MODE = Object.freeze({ CONTENT: 'content', FULL: 'full', SPLIT: 'split' });

const STORAGE_PREFIX = 'ew-form-views';

/** The view id of a view extension. */
export const extensionViewId = (name) => `extension:${name}`;

const JSON_VIEW = Object.freeze({ id: VIEW.JSON, label: 'JSON Preview', layout: LAYOUT.SPLIT, group: '' });

/** The empty preferences: nothing pinned, no picks. */
export const emptyPrefs = () => ({ pinned: [], active: {} });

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
      layout: ext.layout ?? LAYOUT.SPLIT,
      group: ext.group ?? '',
      ext,
    }));
  return [JSON_VIEW, ...configured];
}

/** How `view` shows: alone for a `full` layout, otherwise next to the fields. */
export function viewMode(view) {
  if (!view) return MODE.CONTENT;
  return view.layout === LAYOUT.FULL ? MODE.FULL : MODE.SPLIT;
}

const isSplit = (view) => viewMode(view) === MODE.SPLIT;

/** The tab a view belongs to: its group, or the view itself. */
export const tabKey = (view) => (view.group ? `group:${view.group}` : view.id);

/**
 * The tabs of the views, in the order of their first member. A tab shows its active member:
 * the view on screen, otherwise the last pick of the group, otherwise its first view.
 * A tab, and each member, is `split` when its view shows next to the fields. A tab is
 * `extension` when its views come from the `sc-library` sheet rather than the editor.
 * @returns {{ key: string, label: string, name: string, view: string, pinned: boolean,
 *   split: boolean, extension: boolean,
 *   members: { id: string, label: string, split: boolean }[] }[]}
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
      split: isSplit(active),
      extension: members.some((view) => view.ext),
      members: members.map(({ id, label, ...view }) => ({ id, label, split: isSplit(view) })),
    };
  });
}

/**
 * The items of the Views picker: the editor's own views, then the extension views, under
 * section headings like the Panels picker of the tools panel. Without extension views there
 * is nothing to separate, so no headings.
 */
export function viewPickerItems(tabs) {
  const item = (tab) => ({ value: tab.key, label: tab.name });
  const builtIn = tabs.filter((tab) => !tab.extension);
  const extensions = tabs.filter((tab) => tab.extension);
  if (!extensions.length) return builtIn.map(item);
  return [
    ...(builtIn.length ? [{ section: 'Editor' }, ...builtIn.map(item)] : []),
    { section: 'Extensions' },
    ...extensions.map(item),
  ];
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

const storageKey = ({ org, site }) => `${STORAGE_PREFIX}:${org}/${site}`;

/** The author's view preferences for a site. */
export function loadViewPrefs(scope) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey(scope)) ?? 'null');
    return {
      pinned: Array.isArray(saved?.pinned) ? saved.pinned.filter((k) => typeof k === 'string') : [],
      active: saved?.active && typeof saved.active === 'object' ? saved.active : {},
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
