import { expect } from '@esm-bundle/chai';
import { render } from 'da-lit';
import { setNx } from '../../../../scripts/utils.js';
import { DA_ORIGIN } from '../../../../blocks/shared/constants.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
await import('../../../../blocks/start/start.js');

describe('da-rs start route', () => {
  it('does not auto-submit or write, and links only to the configured Site Admin', async () => {
    const { href } = window.location;
    const { fetch } = window;
    const url = new URL(href);
    url.searchParams.set('da-source', 'da-rs');
    url.searchParams.set('org', 'org');
    url.searchParams.set('site', 'site');
    url.searchParams.set('return', 'https://evil.example/');
    window.history.replaceState(null, '', url);
    let calls = 0;
    window.fetch = async () => {
      calls += 1;
      return new Response('');
    };
    try {
      const el = document.createElement('da-start');
      const container = document.createElement('div');
      render(el.render(), container);
      const admin = new URL(container.querySelector('a').href);
      expect(admin.origin).to.equal(window.location.origin);
      expect(admin.pathname).to.equal('/');
      expect(admin.searchParams.get('site-admin')).to.equal('1');
      expect(admin.searchParams.get('da-source')).to.equal('da-rs');
      expect(admin.searchParams.has('return')).to.equal(false);
      await el.firstUpdated();
      await el.submitForm({ preventDefault() {}, target: { action: `${DA_ORIGIN}/source/org/site` } });
      await el.goToSite({ target: {} });
      expect(calls).to.equal(0);
    } finally {
      window.fetch = fetch;
      window.history.replaceState(null, '', href);
    }
  });

  it('cancels hosted onboarding before writing when the provider changes', async () => {
    const { href } = window.location;
    const { fetch, adobeIMS } = window;
    const url = new URL(href);
    url.searchParams.set('da-source', 'hosted');
    window.history.replaceState(null, '', url);
    window.adobeIMS = { isSignedInUser: () => true };
    const calls = [];
    let release;
    window.fetch = async (target, options = {}) => {
      calls.push({ target, method: options.method });
      return new Promise((resolve) => { release = resolve; });
    };
    try {
      const el = document.createElement('da-start');
      el.org = 'org';
      el.site = 'site';
      const pending = el.submitForm({ preventDefault() {}, target: { action: `${DA_ORIGIN}/source/org/site` } });
      for (let i = 0; i < 50 && !release; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
      expect(release).to.be.a('function');
      url.searchParams.set('da-source', 'da-rs');
      window.history.replaceState(null, '', url);
      release(new Response('', { status: 404 }));
      await pending;
      expect(calls).to.have.length(1);
      expect(calls[0].method).not.to.equal('PUT');
    } finally {
      window.fetch = fetch;
      window.adobeIMS = adobeIMS;
      window.history.replaceState(null, '', href);
    }
  });
});
