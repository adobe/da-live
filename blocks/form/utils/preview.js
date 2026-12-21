import { getNx2Api } from '../../../scripts/utils.js';
import { getPreviewOrigin } from '../../shared/preview-url.js';
import { contentLogin, getAuthToken, livePreviewLogin } from '../../shared/utils.js';

/**
 * Checks whether legacy DA content login is still needed for the site.
 * @param {string} owner The DA org.
 * @param {string} repo The DA site.
 * @returns {Promise<boolean>} Whether the site still uses legacy DA content.
 */
async function needsContentLogin(owner, repo) {
  try {
    const { isHlx6 } = await getNx2Api();
    return !(await isHlx6(owner, repo));
  } catch {
    return true;
  }
}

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
