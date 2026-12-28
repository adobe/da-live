import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

await import('../../../../../../../../blocks/edit/da-prepare/actions/preflight/views/link.js');

describe('pf-link site token', () => {
  let savedFetch;
  let calls;

  const checkLink = async ({ site, hlx6 }) => {
    calls = [];
    window.fetch = async (url, opts) => {
      calls.push({ url, opts });
      if (url.includes('/ping/')) {
        return new Response('', { headers: hlx6 ? { 'x-api-upgrade-available': 'true' } : {} });
      }
      if (url.endsWith('/auth/adobe/exchange')) return new Response('{"siteToken":"site-token"}');
      return new Response('', { status: 200 });
    };
    const el = document.createElement('pf-link');
    el.details = { org: 'org', site };
    return el.checkLink(new URL(`https://main--${site}--org.aem.live/target`));
  };

  beforeEach(() => { savedFetch = window.fetch; });

  afterEach(() => {
    window.fetch = savedFetch;
    localStorage.removeItem('hlx6-upgrade');
  });

  it('checks a link with the site token from the Helix 6 API on a Helix 6 site', async () => {
    const reason = await checkLink({ site: 'link-h6', hlx6: true });

    expect(reason.badge).to.equal('success');
    expect(calls[0].url).to.equal('https://admin.hlx.page/ping/org/link-h6');
    expect(calls[1].url).to.equal('https://api.aem.live/auth/adobe/exchange');
    expect(calls[2].url).to.contain('/cors?url=');
    expect(calls[2].opts.headers.Authorization).to.equal('token site-token');
  });

  it('checks a link with the site token from the legacy admin on a legacy site', async () => {
    const reason = await checkLink({ site: 'link-legacy', hlx6: false });

    expect(reason.badge).to.equal('success');
    expect(calls[0].url).to.equal('https://admin.hlx.page/ping/org/link-legacy');
    expect(calls[1].url).to.equal('https://admin.hlx.page/auth/adobe/exchange');
    expect(calls[2].url).to.contain('/cors?url=');
    expect(calls[2].opts.headers.Authorization).to.equal('token site-token');
  });
});
