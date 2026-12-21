import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import { getNx } from '../../../../../scripts/utils.js';
import { CON_ORIGIN } from '../../../../../blocks/shared/constants.js';
import { getPreviewOrigin } from '../../../../../blocks/shared/preview-url.js';
import { loadPreviewOrigin } from '../../../../../blocks/form/utils/preview.js';

const { setImsResult } = await import(`${getNx()}/utils/ims.js`);

const legacySite = { owner: 'example', repo: 'legacy-preview-site' };
const hlx6Site = { owner: 'example', repo: 'hlx6-preview-site' };

describe('form preview origin', () => {
  let requests;
  let savedFetch;
  let savedIms;
  let savedWarn;

  beforeEach(() => {
    requests = [];
    savedFetch = window.fetch;
    savedIms = window.adobeIMS;
    savedWarn = console.warn;
    console.warn = () => {};
    setImsResult({ accessToken: { token: 'token' } });
    window.fetch = async (href, opts) => {
      const url = String(href);
      requests.push({ href: url, authorization: opts?.headers?.Authorization });
      const headers = url.includes(`/ping/${hlx6Site.owner}/${hlx6Site.repo}`)
        ? { 'x-api-upgrade-available': 'true' }
        : {};
      return new Response('', { status: 200, headers });
    };
  });

  afterEach(() => {
    window.fetch = savedFetch;
    window.adobeIMS = savedIms;
    console.warn = savedWarn;
    setImsResult(undefined);
    localStorage.removeItem('nx-ims');
    localStorage.removeItem('hlx6-sites');
  });

  it('returns the preview origin without signing in when signed out', async () => {
    const origin = await loadPreviewOrigin(legacySite);

    expect(origin).to.equal(getPreviewOrigin(legacySite.owner, legacySite.repo));
    expect(requests).to.deep.equal([]);
  });

  it('signs in to both live preview and legacy DA content on Helix 5', async () => {
    localStorage.setItem('nx-ims', true);
    window.adobeIMS = { getAccessToken: () => ({ token: 'token' }) };

    const origin = await loadPreviewOrigin(legacySite);

    const loginRequests = requests.filter(({ href }) => href.includes('gimme_cookie'));
    expect(origin).to.equal(getPreviewOrigin(legacySite.owner, legacySite.repo));
    expect(loginRequests).to.deep.equal([
      {
        href: `${getPreviewOrigin(legacySite.owner, legacySite.repo)}/gimme_cookie`,
        authorization: 'Bearer token',
      },
      {
        href: `${CON_ORIGIN}/${legacySite.owner}/${legacySite.repo}/.gimme_cookie`,
        authorization: 'Bearer token',
      },
    ]);
  });

  it('signs in to the preview origin and skips legacy contentLogin on Helix 6', async () => {
    localStorage.setItem('nx-ims', true);
    window.adobeIMS = { getAccessToken: () => ({ token: 'token' }) };

    const origin = await loadPreviewOrigin(hlx6Site);

    const loginRequests = requests.filter(({ href }) => href.includes('gimme_cookie'));
    expect(origin).to.equal(getPreviewOrigin(hlx6Site.owner, hlx6Site.repo));
    expect(loginRequests).to.deep.equal([
      {
        href: `${getPreviewOrigin(hlx6Site.owner, hlx6Site.repo)}/gimme_cookie`,
        authorization: 'Bearer token',
      },
    ]);
  });
});
