/**
 * Which preview apps (`sc-live-preview` extensions) apply to a document. Each app decides for
 * itself: after it gets the document, it answers `previewSupport` for the document's schema. An
 * app that does not answer within `PROBE_TIMEOUT` is kept, so apps without the reply still show.
 */

export const SUPPORT = Object.freeze({
  SUPPORTED: 'supported',
  UNSUPPORTED: 'unsupported',
});

/** How long an app has to answer before it is kept anyway. */
export const PROBE_TIMEOUT = 8000;

const STORAGE_PREFIX = 'ew-form-preview-app';

/** The key of an app's answer for a schema. */
export const supportKey = (name, schemaName) => `${name}\n${schemaName}`;

/**
 * The apps of a document and the one the Preview control opens. The app on screen stays shown
 * until it answers; the others are probed.
 * @param {object} opts
 * @param {{ view: string, ext: { name: string } }[]} opts.previews the configured apps, in order
 * @param {Record<string, string>} opts.support the answers, by `supportKey`
 * @param {string} [opts.schemaName] the document's schema
 * @param {string} [opts.current] the view on screen
 * @param {string} [opts.remembered] the name of the app the author last picked for the schema
 * @returns {{ apps: object[], probes: object[], selected: object|null }} `apps` can be opened,
 *   `probes` have not answered yet and are not on screen, `selected` is the app to open
 */
export function choosePreviewApps(opts) {
  const { previews = [], support = {}, schemaName } = opts;
  const { current, remembered } = opts;
  const status = (preview) => support[supportKey(preview.ext.name, schemaName)];
  const onScreen = (preview) => preview.view === current && !status(preview);
  const apps = previews.filter((p) => status(p) === SUPPORT.SUPPORTED || onScreen(p));
  const probes = previews.filter((p) => !status(p) && !onScreen(p));
  const selected = apps.find((preview) => preview.view === current)
    ?? apps.find((preview) => preview.ext.name === remembered)
    ?? apps[0]
    ?? null;
  return { apps, probes, selected };
}

const storageKey = ({ org, site, schemaName }) => `${STORAGE_PREFIX}:${org}/${site}/${schemaName}`;

/** The name of the app the author last picked for a schema, if any. */
export function loadPreviewChoice(scope) {
  try {
    return window.localStorage.getItem(storageKey(scope)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Remembers the app the author picked for a schema. */
export function savePreviewChoice(scope, name) {
  try {
    window.localStorage.setItem(storageKey(scope), name);
  } catch {
    // Storage may be unavailable, for example in a private window.
  }
}
