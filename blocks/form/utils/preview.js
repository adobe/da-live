import { needsContentLogin } from '../../shared/content-login.js';
import { getPreviewOrigin } from '../../shared/preview-url.js';
import { contentLogin, getAuthToken, livePreviewLogin } from '../../shared/utils.js';

/**
 * Signs in to the hosts that serve uploaded images and returns the origin that
 * relative Media Bus hrefs resolve against. Media Bus images load from the live
 * preview, and legacy DA uploads load from DA content.
 * @param {object} options The repository coordinates.
 * @param {string} options.owner The DA org.
 * @param {string} options.repo The DA site.
 * @returns {Promise<string>} The live preview origin of the site.
 */
export async function loadPreviewOrigin({ owner, repo }) {
  if (await getAuthToken()) {
    const logins = [livePreviewLogin(owner, repo, 'main', getPreviewOrigin)];
    if (await needsContentLogin(owner, repo)) {
      logins.push(contentLogin(owner, repo));
    }
    await Promise.all(logins);
  }
  return getPreviewOrigin(owner, repo);
}
