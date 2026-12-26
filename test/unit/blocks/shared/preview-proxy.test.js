import { expect } from '@esm-bundle/chai';
import { ensurePreviewProxySession, getPreviewProxyDetails, proxyApiIcons, toPreviewProxyUrl } from '../../../../blocks/shared/preview-proxy.js';

describe('getPreviewProxyDetails', () => {
  it('rewrites a relative path using fallback org/site/branch', () => {
    const details = getPreviewProxyDetails('/tools/plugins/tool/index.html', { org: 'org', site: 'site', branch: 'feat' });
    expect(details.url).to.equal('https://feat--site--org.preview.da.live/tools/plugins/tool/index.html');
    expect(details.org).to.equal('org');
    expect(details.site).to.equal('site');
    expect(details.branch).to.equal('feat');
    expect(details.pathname).to.equal('/tools/plugins/tool/index.html');
  });

  it('defaults branch to main when no fallback branch is given', () => {
    const details = getPreviewProxyDetails('/x', { org: 'org', site: 'site' });
    expect(details.url).to.equal('https://main--site--org.preview.da.live/x');
  });

  it('returns the raw input for a relative path with no org/site fallback', () => {
    const details = getPreviewProxyDetails('/tools/plugins/tool/index.html');
    expect(details.url).to.equal('/tools/plugins/tool/index.html');
    expect(details.org).to.be.undefined;
  });

  it('rewrites an aem.live URL, preserving query and hash', () => {
    const details = getPreviewProxyDetails('https://main--site--org.aem.live/path?a=1#frag');
    expect(details.url).to.equal('https://main--site--org.preview.da.live/path?a=1#frag');
    expect(details.org).to.equal('org');
    expect(details.site).to.equal('site');
    expect(details.branch).to.equal('main');
  });

  it('rewrites an aem.page URL', () => {
    const details = getPreviewProxyDetails('https://feat--site--org.aem.page/path');
    expect(details.url).to.equal('https://feat--site--org.preview.da.live/path');
  });

  it('rewrites an aem.live URL', () => {
    const details = getPreviewProxyDetails('https://feat--site--org.aem.live/path');
    expect(details.url).to.equal('https://feat--site--org.preview.da.live/path');
  });

  it('parses an already-proxied preview.da.live URL', () => {
    const details = getPreviewProxyDetails('https://main--site--org.preview.da.live/path');
    expect(details.org).to.equal('org');
    expect(details.site).to.equal('site');
    expect(details.branch).to.equal('main');
    expect(details.pathname).to.equal('/path');
  });

  it('parses an already-proxied stage-preview.da.live URL', () => {
    const details = getPreviewProxyDetails('https://main--site--org.stage-preview.da.live/path');
    expect(details.org).to.equal('org');
    expect(details.site).to.equal('site');
    expect(details.branch).to.equal('main');
  });

  it('does not parse a lookalike preview host', () => {
    const input = 'https://main--site--org.preview.da.live.attacker.example/path';
    expect(getPreviewProxyDetails(input).url).to.equal(input);
  });

  it('rewrites a content.da.live URL', () => {
    const details = getPreviewProxyDetails('https://content.da.live/org/site/path/to/page?a=1', { branch: 'feat' });
    expect(details.url).to.equal('https://feat--site--org.preview.da.live/path/to/page?a=1');
    expect(details.org).to.equal('org');
    expect(details.site).to.equal('site');
  });

  it('does not rewrite a lookalike content host', () => {
    const input = 'https://content.da.live.attacker.example/org/site/path';
    expect(getPreviewProxyDetails(input).url).to.equal(input);
  });

  it('rewrites a stage-content.da.live URL', () => {
    const details = getPreviewProxyDetails('https://stage-content.da.live/org/site/path', { branch: 'feat' });
    expect(details.url).to.equal('https://feat--site--org.preview.da.live/path');
  });

  it('rewrites an admin.da.live URL', () => {
    const details = getPreviewProxyDetails('https://admin.da.live/source/org/site/path/to/page', { branch: 'feat' });
    expect(details.url).to.equal('https://feat--site--org.preview.da.live/path/to/page');
    expect(details.org).to.equal('org');
    expect(details.site).to.equal('site');
  });

  it('does not rewrite a lookalike admin host', () => {
    const input = 'https://admin.da.live.attacker.example/source/org/site/path';
    expect(getPreviewProxyDetails(input).url).to.equal(input);
  });

  it('rewrites a stage-admin.da.live URL', () => {
    const details = getPreviewProxyDetails('https://stage-admin.da.live/source/org/site/path', { branch: 'feat' });
    expect(details.url).to.equal('https://feat--site--org.preview.da.live/path');
  });

  it('uses a custom getUrl origin builder when provided', () => {
    const getUrl = (org, site, branch) => `https://${branch}--${site}--${org}.custom-domain.test`;
    const details = getPreviewProxyDetails('https://main--site--org.aem.live/path?a=1', { getUrl });
    expect(details.url).to.equal('https://main--site--org.custom-domain.test/path?a=1');
  });

  it('rewrites a Helix 6 source URL to its page, without the .html of the source', () => {
    const details = getPreviewProxyDetails('https://api.aem.live/org/sites/site/source/path/to/page.html?a=1#frag', { branch: 'feat' });
    expect(details).to.deep.equal({
      url: 'https://feat--site--org.preview.da.live/path/to/page?a=1#frag',
      org: 'org',
      site: 'site',
      branch: 'feat',
      pathname: '/path/to/page',
    });
  });

  it('keeps other extensions of a Helix 6 source URL', () => {
    const details = getPreviewProxyDetails('https://api.aem.live/org/sites/site/source/icons/logo.svg');
    expect(details.url).to.equal('https://main--site--org.preview.da.live/icons/logo.svg');
  });

  it('lowercases a Helix 6 source URL, because DA stored its paths in lowercase', () => {
    const details = getPreviewProxyDetails('https://api.aem.live/Org/sites/Site/source/Library/Hero.html');
    expect(details.url).to.equal('https://main--site--org.preview.da.live/library/hero');
    expect(details.pathname).to.equal('/library/hero');
  });

  [
    'https://api.aem.live/org/sites/site/config/editor/da.json',
    'https://api.aem.live/org/sites/site/media/image.png',
    'https://api.aem.live/org/source/site/page.html',
    'https://api.aem.live.attacker.example/org/sites/site/source/page.html',
  ].forEach((input) => {
    it(`does not rewrite ${input}`, () => {
      expect(getPreviewProxyDetails(input)).to.deep.equal({ url: input });
    });
  });

  it('returns the raw input for a hash-only reference', () => {
    expect(getPreviewProxyDetails('#S2_Icon_Foo').url).to.equal('#S2_Icon_Foo');
  });

  it('returns the raw input for an svg fragment reference', () => {
    expect(getPreviewProxyDetails('/icons/foo.svg#icon').url).to.equal('/icons/foo.svg#icon');
  });

  it('returns the raw input for non-string or empty input', () => {
    expect(getPreviewProxyDetails(undefined).url).to.be.undefined;
    expect(getPreviewProxyDetails('').url).to.equal('');
  });

  it('returns the raw input for an unrecognized absolute URL', () => {
    const details = getPreviewProxyDetails('https://example.com/path');
    expect(details.url).to.equal('https://example.com/path');
  });

  it('returns the raw input for an unparsable URL', () => {
    const details = getPreviewProxyDetails('not a url');
    expect(details.url).to.equal('not a url');
  });

  it('proxies same-org URLs when currentOrg is set (case-insensitive)', () => {
    const details = getPreviewProxyDetails('https://main--tools--org.aem.live/p', { currentOrg: 'ORG' });
    expect(details.url).to.equal('https://main--tools--org.preview.da.live/p');
    expect(details.org).to.equal('org');
  });

  it('leaves cross-org URLs unchanged when currentOrg is set', () => {
    const input = 'https://main--site--other.aem.live/p';
    expect(getPreviewProxyDetails(input, { currentOrg: 'org' })).to.deep.equal({ url: input });
    const content = 'https://content.da.live/other/site/p';
    expect(getPreviewProxyDetails(content, { currentOrg: 'org' })).to.deep.equal({ url: content });
  });

  it('returns the preview of a cross-org Helix 6 source URL when currentOrg is set', () => {
    const page = 'https://api.aem.live/other/sites/site/source/library/p.html?a=1#frag';
    expect(getPreviewProxyDetails(page, { currentOrg: 'org' }))
      .to.deep.equal({ url: 'https://main--site--other.aem.page/library/p?a=1#frag' });
    const icon = 'https://api.aem.live/other/sites/site/source/icons/logo.svg';
    expect(getPreviewProxyDetails(icon, { currentOrg: 'org' }))
      .to.deep.equal({ url: 'https://main--site--other.aem.page/icons/logo.svg' });
  });

  it('always proxies relative paths against the fallback org', () => {
    const details = getPreviewProxyDetails('/p', { org: 'org', site: 'site', currentOrg: 'org' });
    expect(details.url).to.equal('https://main--site--org.preview.da.live/p');
  });
});

describe('toPreviewProxyUrl', () => {
  it('returns just the rewritten url', () => {
    const url = toPreviewProxyUrl('https://main--site--org.aem.live/path');
    expect(url).to.equal('https://main--site--org.preview.da.live/path');
  });
});

describe('ensurePreviewProxySession', () => {
  let savedAdobeIMS;
  let savedFetch;

  beforeEach(() => {
    savedAdobeIMS = window.adobeIMS;
    savedFetch = window.fetch;
    window.localStorage.removeItem('nx-ims');
  });

  afterEach(() => {
    window.fetch = savedFetch;
    window.localStorage.removeItem('nx-ims');
    if (savedAdobeIMS === undefined) delete window.adobeIMS; else window.adobeIMS = savedAdobeIMS;
  });

  it('is a no-op when the url cannot be resolved to an org/site', async () => {
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    let called = false;
    window.fetch = async () => {
      called = true;
      return new Response('', { status: 200 });
    };

    await ensurePreviewProxySession('https://example.com/path');

    expect(called).to.be.false;
  });

  it('does not request a cookie for a cross-org url', async () => {
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    let called = false;
    window.fetch = async () => {
      called = true;
      return new Response('', { status: 200 });
    };

    await ensurePreviewProxySession('https://main--site--other.aem.live/path', { currentOrg: 'org' });

    expect(called).to.be.false;
  });

  it('is a no-op when there is no IMS token', async () => {
    delete window.adobeIMS;
    let called = false;
    window.fetch = async () => {
      called = true;
      return new Response('', { status: 200 });
    };

    expect(await ensurePreviewProxySession('https://main--site--org.aem.live/path')).to.equal(false);

    expect(called).to.be.false;
  });

  it('authenticates the origin resolved from an absolute AEM URL', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    const calls = [];
    window.fetch = async (url, opts) => {
      calls.push({ url, headers: opts?.headers });
      return new Response('', { status: 200 });
    };

    expect(await ensurePreviewProxySession('https://feat--site--org.aem.live/path')).to.equal(true);

    expect(calls).to.have.lengthOf(1);
    expect(calls[0].url).to.equal('https://feat--site--org.preview.da.live/gimme_cookie');
    expect(calls[0].headers.Authorization).to.equal('Bearer T1');
  });

  it('reports cookie refusal so callers can avoid caching a failed session', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    window.fetch = async () => new Response('', { status: 403 });
    expect(await ensurePreviewProxySession('https://feat--site--org.aem.live/path')).to.equal(false);
  });

  it('authenticates a relative path using fallback org/site/branch', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    const calls = [];
    window.fetch = async (url) => {
      calls.push(url);
      return new Response('', { status: 200 });
    };

    await ensurePreviewProxySession('/tools/plugins/tool/index.html', { org: 'org', site: 'site', branch: 'feat' });

    expect(calls).to.deep.equal(['https://feat--site--org.preview.da.live/gimme_cookie']);
  });

  it('is a no-op for a relative path with no org/site fallback', async () => {
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    let called = false;
    window.fetch = async () => {
      called = true;
      return new Response('', { status: 200 });
    };

    await ensurePreviewProxySession('/tools/plugins/tool/index.html');

    expect(called).to.be.false;
  });

  it('uses a custom getUrl origin builder when provided', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    const calls = [];
    window.fetch = async (url) => {
      calls.push(url);
      return new Response('', { status: 200 });
    };
    const getUrl = (org, site, branch) => `https://${branch}--${site}--${org}.stage-preview.da.live`;

    await ensurePreviewProxySession('https://feat--site--org.aem.live/path', { getUrl });

    expect(calls).to.deep.equal(['https://feat--site--org.stage-preview.da.live/gimme_cookie']);
  });

  it('gets one cookie per site before it returns icons on the proxy', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    const calls = [];
    window.fetch = async (url) => {
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      calls.push(url);
      return new Response('', { status: 200 });
    };
    const icons = ['a/sites/lib/source/1.svg', 'a/sites/lib/source/2.svg', 'b/sites/lib/source/3.svg']
      .map((path) => ({ icon: `https://api.aem.live/${path}` }));

    const rows = await proxyApiIcons([...icons, { icon: 5 }, { key: 'none' }]);

    expect(calls.sort()).to.deep.equal([
      'https://main--lib--a.preview.da.live/gimme_cookie',
      'https://main--lib--b.preview.da.live/gimme_cookie',
    ]);
    expect(rows).to.deep.equal([
      { icon: 'https://main--lib--a.preview.da.live/1.svg' },
      { icon: 'https://main--lib--a.preview.da.live/2.svg' },
      { icon: 'https://main--lib--b.preview.da.live/3.svg' },
      { icon: 5 },
      { key: 'none' },
    ]);
  });
});
