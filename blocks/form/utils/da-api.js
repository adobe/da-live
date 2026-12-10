import { getNx2, getPathLimiter, getPacedRetry } from '../../../scripts/utils.js';

const { source, asText, isHlx6 } = await import(`${getNx2()}/utils/api.js`);

// DA source operations for the form block, rewritten onto the nx2 api. The
// `sourceUrl`/`path` args are DA locator strings (`/org/site/rest`); the nx2
// `source.*` methods accept that string form directly. They return
// `{ html }` / `{ text }` / `{ json }` / `{ ok }` on success, `{ error, status }`
// on failure.

const SITE_BUSY_STATUS = 429;
// How long the API blocks a site that goes over its limit.
const SITE_BUSY_PAUSE_MS = 60000;

/**
 * Checks if a read failed because the Helix 6 site is rate limited.
 * @param {{ status?: number }} result The result of a read.
 * @returns {boolean} True when the site is busy.
 */
export const isSiteBusy = (result) => result?.status === SITE_BUSY_STATUS;

/**
 * Runs a read right away, outside the pacer, unless the pacer is paused.
 * @param {Function} limit The request pacer of the site.
 * @param {() => Promise<object>} read The read.
 * @returns {Promise<object|undefined>} The response, or undefined when the read must go
 *   through the pacer.
 */
async function burstRead(limit, read) {
  if (limit.pausedFor() > 0) return undefined;
  try {
    const resp = await read();
    if (!isSiteBusy(resp)) return resp;
  } catch (error) {
    // A 429 on the preflight reaches fetch as a TypeError.
    if (!(error instanceof TypeError)) throw error;
  }
  limit.pause(SITE_BUSY_PAUSE_MS);
  return undefined;
}

/**
 * Runs a read on the request pacer of a Helix 6 site, which every view of the site shares and
 * which waits out a 429. Legacy DA sites are not paced.
 * @param {string} locator The DA locator of the read.
 * @param {() => Promise<object>} read The read.
 * @param {{ burst?: boolean }} [options] With `burst`, the read runs right away, and goes
 *   through the pacer only when the site is busy. The caller caps its burst reads, so they
 *   fit in the share of the site limit that the pacer leaves free.
 * @returns {Promise<object>} The response of the read; a 429 response when the site stays busy.
 */
async function paced(locator, read, { burst = false } = {}) {
  const limit = await getPathLimiter(locator);
  if (!limit) return read();
  if (burst) {
    const resp = await burstRead(limit, read);
    if (resp) return resp;
  }
  const retry = await getPacedRetry({ limit });
  try {
    // A call to the API costs two requests: the preflight and the call.
    return await retry(read, { cost: 2 });
  } catch (error) {
    // A 429 on the preflight reaches fetch as a TypeError.
    if (error instanceof TypeError) return new Response(null, { status: SITE_BUSY_STATUS });
    throw error;
  }
}

/**
 * Reads the text of a DA source document.
 * @param {string} locator The DA locator of the document.
 * @param {{ missingError: string, failedError: string, burst?: boolean }} options The error
 *   messages for a missing locator and a failed read, and whether the read may skip the pacer.
 * @returns {Promise<{ text: string }|{ error: string, status?: number, cause?: string }>}
 *   The text, or the error.
 */
async function fetchSource(locator, { missingError, failedError, burst }) {
  if (!locator) return { error: missingError };

  try {
    const read = () => source.get(locator);
    const { ok, data, status } = await asText(paced(locator, read, { burst }));
    if (!ok) return { error: failedError, status };
    return { text: data };
  } catch (error) {
    return { error: failedError, cause: error?.message ?? String(error) };
  }
}

/**
 * Returns the text of a source read under the `html` key, the shape HTML callers expect.
 * @param {{ text?: string }} result The result of `fetchSource`.
 * @returns {object} The HTML, or the error.
 */
function asHtmlResult({ text, ...result }) {
  return text === undefined ? result : { html: text };
}

export async function fetchSourceHtml({ sourceUrl }) {
  return asHtmlResult(await fetchSource(sourceUrl, {
    missingError: 'Missing source URL.',
    failedError: 'Could not load source document.',
  }));
}

export async function fetchSourceByPath({ path, burst }) {
  return asHtmlResult(await fetchSource(path, {
    missingError: 'Missing source path.',
    failedError: 'Could not load source path.',
    burst,
  }));
}

export async function fetchSourceText({ path }) {
  return fetchSource(path, {
    missingError: 'Missing source path.',
    failedError: 'Could not load source document.',
  });
}

export async function listPath({ path }) {
  if (!path) return { error: 'Missing list path.' };

  try {
    const { ok, items, status } = await paced(path, () => source.list(path));
    // A Helix 6 site has no empty folders: a missing folder lists with a 404.
    if (status === 404) return { json: [] };
    if (!ok) return { error: 'Could not list path.', status };
    return { json: items };
  } catch (error) {
    return { error: 'Could not list path.', cause: error?.message ?? String(error) };
  }
}

export async function checkHelix6({ owner, repo }) {
  try {
    return { hlx6: await isHlx6(owner, repo) };
  } catch (error) {
    return { error: 'Could not check the site.', cause: error?.message ?? String(error) };
  }
}

/**
 * Saves the body of a DA source document, its HTML or its JSON text.
 * @param {{ path: string, body: string }} options The document path and its body.
 * @returns {Promise<{ ok: true }|{ error: string, status?: number, cause?: string }>} Whether
 *   the save succeeded, or the error.
 */
export async function saveSource({ path, body }) {
  if (!path || typeof body !== 'string') return { error: 'Invalid save input.' };

  try {
    const response = await source.save(path, { body });
    if (!response?.ok) return { error: 'Could not save source document.', status: response?.status };
    return { ok: true };
  } catch (error) {
    return { error: 'Could not save source document.', cause: error?.message ?? String(error) };
  }
}
