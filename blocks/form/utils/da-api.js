import { getNx2 } from '../../../scripts/utils.js';

const { source, asText, isHlx6 } = await import(`${getNx2()}/utils/api.js`);

// DA source operations for the form block, rewritten onto the nx2 api. The
// `sourceUrl`/`path` args are DA locator strings (`/org/site/rest`); the nx2
// `source.*` methods accept that string form directly. Return shapes are kept
// identical to the legacy nx da-api so context/schemas/persistence are
// unchanged: `{ html }` / `{ json }` / `{ ok }` on success, `{ error, status }`
// on failure.

export async function fetchSourceHtml({ sourceUrl }) {
  if (!sourceUrl) return { error: 'Missing source URL.' };

  try {
    const { ok, data, status } = await asText(source.get(sourceUrl));
    if (!ok) return { error: 'Could not load source document.', status };
    return { html: data };
  } catch (e) {
    return { error: 'Could not load source document.', cause: e?.message ?? String(e) };
  }
}

export async function fetchSourceByPath({ path }) {
  if (!path) return { error: 'Missing source path.' };

  try {
    const { ok, data, status } = await asText(source.get(path));
    if (!ok) return { error: 'Could not load source path.', status };
    return { html: data };
  } catch (e) {
    return { error: 'Could not load source path.', cause: e?.message ?? String(e) };
  }
}

export async function fetchSourceText({ path }) {
  if (!path) return { error: 'Missing source path.' };

  try {
    const { ok, data, status } = await asText(source.get(path));
    if (!ok) return { error: 'Could not load source document.', status };
    return { text: data };
  } catch (e) {
    return { error: 'Could not load source document.', cause: e?.message ?? String(e) };
  }
}

export async function listPath({ path }) {
  if (!path) return { error: 'Missing list path.' };

  try {
    const { ok, items, status } = await source.list(path);
    // A Helix 6 site has no empty folders: a missing folder lists with a 404.
    if (status === 404) return { json: [] };
    if (!ok) return { error: 'Could not list path.' };
    return { json: items };
  } catch (e) {
    return { error: 'Could not list path.', cause: e?.message ?? String(e) };
  }
}

export async function checkHelix6({ owner, repo }) {
  try {
    return { hlx6: await isHlx6(owner, repo) };
  } catch (error) {
    return { error: 'Could not check the site.', cause: error?.message ?? String(error) };
  }
}

export async function saveSourceHtml({ path, html }) {
  if (!path || typeof html !== 'string') return { error: 'Invalid save input.' };

  try {
    const resp = await source.save(path, { body: html });
    if (!resp?.ok) return { error: 'Could not save source document.', status: resp?.status };
    return { ok: true };
  } catch (e) {
    return { error: 'Could not save source document.', cause: e?.message ?? String(e) };
  }
}

export async function saveSourceJson({ path, json }) {
  if (!path || typeof json !== 'string') return { error: 'Invalid save input.' };

  try {
    const resp = await source.save(path, { body: json });
    if (!resp?.ok) return { error: 'Could not save source document.', status: resp?.status };
    return { ok: true };
  } catch (e) {
    return { error: 'Could not save source document.', cause: e?.message ?? String(e) };
  }
}
