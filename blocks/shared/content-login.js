import { getNx2Api, sanitizePathParts } from '../../scripts/utils.js';
import { CON_ORIGIN } from './constants.js';
import { contentLogin } from './utils.js';

/**
 * Checks whether legacy DA content login is still needed for the site.
 * @param {string} owner The DA org.
 * @param {string} repo The DA site.
 * @returns {Promise<boolean>} Whether the site still uses legacy DA content.
 */
export async function needsContentLogin(owner, repo) {
  try {
    const { isHlx6 } = await getNx2Api();
    return !(await isHlx6(owner, repo));
  } catch {
    return true;
  }
}

let login;

/**
 * Helix 6 pages open without DA content login, but can still show DA content, e.g. a block just
 * added from a legacy library. Logs in for such a url; legacy pages have logged in when they open.
 * @param {string} url The url to show.
 * @returns {Promise<boolean>} Whether it logged in.
 */
export async function loginForContentUrl(url) {
  if (!url?.startsWith?.(`${CON_ORIGIN}/`)) return false;
  if (await needsContentLogin(...sanitizePathParts(window.location.hash.slice(1)))) return false;
  const [, owner, repo] = new URL(url).pathname.split('/');
  login ??= contentLogin(owner, repo).finally(() => { login = undefined; });
  await login;
  return true;
}

const reloaded = new WeakSet();

/** Capture-phase `error` listener for a shadow root: logs in and loads a DA content image again. */
export async function loadContentImage({ target }) {
  if (reloaded.has(target) || !(await loginForContentUrl(target.src))) return;
  reloaded.add(target);
  target.setAttribute('src', target.getAttribute('src'));
}
