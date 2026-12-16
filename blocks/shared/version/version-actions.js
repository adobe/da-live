import { DOMSerializer, Y } from 'da-y-wrapper';
import { aem2doc, getSchema, yDocToProsemirror } from 'da-parser';
import { formatDate } from '../utils.js';
import { getNx2Api } from '../../../scripts/utils.js';
import { AEM_ORIGIN } from '../constants.js';
import { formatVersions, formatLogEvents } from './helpers.js';
import { wrapTablesInWrappers } from './compare.js';

// shortcut: the admin log is site-wide with no path filter, so only the last
// 7 days (and at most LOG_MAX_PAGES pages) are scanned; widen if audits need more.
const LOG_SINCE = '7d';
const LOG_MAX_PAGES = 10;

// Preview/publish/unpreview/unpublish events for the doc from the admin audit log.
// Best effort: any failure (no permission, network) yields no events.
export async function fetchLogEvents(path) {
  try {
    const { daFetch, isHlx6, AEM_API } = await getNx2Api();
    const [, org, site] = path.split('/');
    const base = await isHlx6(org, site)
      ? `${AEM_API}/${org}/sites/${site}/log`
      : `${AEM_ORIGIN}/log/${org}/${site}/main`;
    const entries = [];
    let url = `${base}?since=${LOG_SINCE}`;
    for (let page = 0; url && page < LOG_MAX_PAGES; page += 1) {
      // eslint-disable-next-line no-await-in-loop
      const resp = await daFetch({ url });
      if (!resp.ok) break;
      // eslint-disable-next-line no-await-in-loop
      const json = await resp.json();
      entries.push(...(json.entries ?? []));
      if (json.links?.next) url = new URL(json.links.next, base).href;
      else if (json.nextToken) url = `${base}?since=${LOG_SINCE}&nextToken=${encodeURIComponent(json.nextToken)}`;
      else url = null;
    }
    return formatLogEvents(entries, path);
  } catch {
    return [];
  }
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
