import { DOMSerializer, Y } from 'da-y-wrapper';
import { aem2doc, getSchema, yDocToProsemirror } from 'da-parser';
import { formatDate } from '../utils.js';
import { getNx2Api, getPathLimiter, getPacedRetry } from '../../../scripts/utils.js';
import { AEM_ORIGIN } from '../constants.js';
import { formatVersions, formatLogEvents } from './helpers.js';
import { wrapTablesInWrappers } from './compare.js';

// shortcut: the admin log is site-wide with no path filter, so only the last
// 7 days are scanned, within LOG_BUDGET_MS; widen if audits need more.
const LOG_SINCE = '7d';
const LOG_MAX_PAGES = 10;
const LOG_BUDGET_MS = 2000;

// Preview/publish/unpreview/unpublish events for the doc from the admin audit log.
// Best effort: failures yield no events, and the scan stops at LOG_BUDGET_MS with
// what it has so far, so the version list never waits long on it.
export async function fetchLogEvents(path) {
  const entries = [];
  const signal = AbortSignal.timeout(LOG_BUDGET_MS);
  const scan = (async () => {
    const [{ daFetch, isHlx6, AEM_API }, limit] = await Promise.all([
      getNx2Api(), getPathLimiter(path)]);
    const retry = limit && await getPacedRetry({ limit });
    const call = (task) => (retry ? retry(task, { signal }) : task());
    const [, org, site] = path.split('/');
    const base = await isHlx6(org, site)
      ? `${AEM_API}/${org}/sites/${site}/log`
      : `${AEM_ORIGIN}/log/${org}/${site}/main`;
    let url = `${base}?since=${LOG_SINCE}`;
    for (let page = 0; url && page < LOG_MAX_PAGES && !signal.aborted; page += 1) {
      // eslint-disable-next-line no-await-in-loop, no-loop-func
      const resp = await call(() => daFetch({ url, opts: { method: 'GET', signal } }));
      if (!resp.ok) break;
      // eslint-disable-next-line no-await-in-loop
      const json = await resp.json();
      entries.push(...(json.entries ?? []));
      if (json.links?.next) url = new URL(json.links.next, base).href;
      else if (json.nextToken) url = `${base}?since=${LOG_SINCE}&nextToken=${encodeURIComponent(json.nextToken)}`;
      else url = null;
    }
  })().catch(() => {});
  const timedOut = new Promise((resolve) => { signal.addEventListener('abort', resolve, { once: true }); });
  await Promise.race([scan, timedOut]);
  return formatLogEvents(entries, path);
}

// Fetch and format the version list (plus publish log events) for a document path.
// Returns the formatted array on success, null on network/auth failure.
export async function fetchVersions(path) {
  try {
    const { versions } = await getNx2Api();
    const [resp, events] = await Promise.all([versions.list(path), fetchLogEvents(path)]);
    if (!resp.ok) return null;
    return formatVersions([...await resp.json(), ...events]);
  } catch {
    return null;
  }
}

export function newVersionEntry() {
  const { date, time } = formatDate();
  return { date, time, isVersion: true, users: [] };
}

// POST a new version to the server. Returns true on success (201).
export async function createVersion(path, label) {
  try {
    const { versions } = await getNx2Api();
    const res = await versions.create(path, label ? { comment: label } : {});
    return res.status === 201;
  } catch {
    return false;
  }
}

// Compute the versionId for a preview/restore dispatch from a list entry.
export function getVersionId(path, entry) {
  const [, org, site] = path.split('/');
  return entry.url
    ? entry.url.replace(`/versionsource/${org}/${site}/`, '')
    : entry.versionId;
}

// Fetch a version's HTML and parse it through the same schema-driven pipeline
// the live doc went through (aem2doc -> ProseMirror -> DOMSerializer), so the
// result is in the editor's authoring shape rather than raw stored/rendered
// markup — matching what docToHtml(view) produces for the current document.
// (Mirrors da-editor.js's fetchVersion/htmlToProse for the classic editor.)
// todo: extract to shared logic
export async function fetchVersionHtml(path, entry) {
  try {
    const { versions } = await getNx2Api();
    const versionId = getVersionId(path, entry);
    const resp = await versions.get(path, { versionId });
    if (!resp.ok) return null;
    const text = await resp.text();
    const ydoc = new Y.Doc();
    aem2doc(text, ydoc);
    const schema = getSchema();
    const pmDoc = yDocToProsemirror(schema, ydoc);
    const fragment = DOMSerializer.fromSchema(schema).serializeFragment(pmDoc.content);
    const dom = document.createElement('div');
    dom.append(fragment);
    wrapTablesInWrappers(dom);
    return dom;
  } catch {
    return null;
  }
}
