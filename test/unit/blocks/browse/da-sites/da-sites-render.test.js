/* eslint-disable no-underscore-dangle */
import { expect } from '@esm-bundle/chai';
import { render } from 'da-lit';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const nextFrame = () => new Promise((resolve) => { setTimeout(resolve, 0); });

const savedFetch = window.fetch;
window.fetch = () => Promise.resolve(new Response('', { status: 200 }));
await import('../../../../../blocks/browse/da-sites/da-sites.js');
window.fetch = savedFetch;

describe('da-sites render', () => {
  let el;

  async function fixture(siteList = []) {
    if (siteList.length) {
      localStorage.setItem('da-sites', JSON.stringify(siteList));
    } else {
      localStorage.removeItem('da-sites');
    }
    localStorage.removeItem('da-orgs');
    el = document.createElement('da-sites');
    document.body.appendChild(el);
    await nextFrame();
    await nextFrame();
    return el;
  }

  afterEach(() => {
    if (el && el.parentElement) el.remove();
    el = null;
    localStorage.removeItem('da-sites');
    localStorage.removeItem('da-orgs');
  });

  it('Renders the empty well when no recents are present', async () => {
    await fixture([]);
    expect(el.shadowRoot.querySelector('.da-no-site-well')).to.exist;
    expect(el.shadowRoot.querySelector('form')).to.exist;
  });

  it('offers Stage sign-in when the demo catalog requires authentication', async () => {
    await fixture([]);
    const savedIms = window.adobeIMS;
    const marker = localStorage.getItem('nx-ims');
    let signedIn = false;
    window.adobeIMS = { signIn: () => { signedIn = true; } };
    const container = document.createElement('div');
    try {
      el._catalogAuthRequired = true;
      render(el.renderCatalog(), container);
      expect(container.querySelector('[role="alert"]').textContent).to.contain('Sign in');
      expect(container.querySelector('button').textContent).to.equal('Sign in');
      await el.signInToDemo();
      expect(signedIn).to.equal(true);
    } finally {
      if (marker === null) localStorage.removeItem('nx-ims');
      else localStorage.setItem('nx-ims', marker);
      window.adobeIMS = savedIms;
    }
  });

  it('Renders site cards when there are recents', async () => {
    await fixture(['org/site1', 'org/site2']);
    const cards = el.shadowRoot.querySelectorAll('.da-site-outer');
    expect(cards.length).to.equal(2);
  });

  it('Renders the sandbox + add-new double cards', async () => {
    await fixture([]);
    const sandbox = el.shadowRoot.querySelector('.da-double-card-sandbox');
    const addNew = el.shadowRoot.querySelector('.da-double-card-add-new');
    expect(sandbox).to.exist;
    expect(addNew).to.exist;
  });

  it('uses the selected provider inventory, including non-openable metadata and org-aware links', async () => {
    const url = window.location.href;
    const { fetch } = window;
    const selected = new URL(url);
    selected.searchParams.set('da-source', 'da-rs');
    window.history.replaceState(null, '', selected);
    const calls = [];
    window.fetch = async (target) => {
      calls.push(target);
      if (target.endsWith('/site-admin/api/orgs')) {
        return new Response(JSON.stringify({
          items: [
            { name: 'alpha', canCreateSite: true }, { name: 'zeta', canCreateSite: false },
          ],
          nextCursor: null,
        }));
      }
      return new Response(JSON.stringify({
        items: target.includes('/zeta/') ? [
          { name: 'hidden', title: 'Imported', transport: 'legacy', contentProfile: 'aem-import', canOpen: false },
          { name: 'open', title: 'Open', transport: 'helix6', contentProfile: 'native-da', canOpen: true },
        ] : [],
        nextCursor: null,
      }));
    };
    try {
      el = document.createElement('da-sites');
      await el.loadCatalog();
      expect(el._selectedOrg).to.equal('alpha');
      expect(el._catalog).to.deep.equal([]);
      await el.loadOrg('zeta');
      const container = document.createElement('div');
      render(el.renderCatalog(), container);
      expect(container.querySelector('select').options.length).to.equal(2);
      expect(container.querySelectorAll('.da-site-outer a')).to.have.length(1);
      expect(container.querySelector('.da-site-outer a').getAttribute('href')).to.equal('#/zeta/open');
      expect(container.textContent).to.contain('aem-import · Not accessible');
      expect(calls.some((target) => target.includes('/list/'))).to.equal(false);
      const full = document.createElement('div');
      render(el.render(), full);
      expect(full.querySelector('.da-site-header button').textContent).to.equal('Site Admin');
    } finally {
      window.fetch = fetch;
      window.history.replaceState(null, '', url);
    }
  });

  it('ignores a stale org response after another org is selected', async () => {
    const url = window.location.href;
    const { fetch } = window;
    const selected = new URL(url);
    selected.searchParams.set('da-source', 'da-rs');
    window.history.replaceState(null, '', selected);
    let release;
    window.fetch = async (target) => {
      if (target.includes('/alpha/')) return new Promise((resolve) => { release = resolve; });
      return new Response(JSON.stringify({ items: [], nextCursor: null }));
    };
    try {
      el = document.createElement('da-sites');
      const pending = el.loadOrg('alpha');
      for (let i = 0; i < 50 && !release; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await nextFrame();
      }
      expect(release).to.be.a('function');
      await el.loadOrg('zeta');
      release(new Response(JSON.stringify({ items: [{ name: 'old', title: 'Old', transport: 'legacy', contentProfile: 'native-da', canOpen: true }], nextCursor: null })));
      await pending;
      expect(el._selectedOrg).to.equal('zeta');
      expect(el._catalog).to.deep.equal([]);
    } finally {
      window.fetch = fetch;
      window.history.replaceState(null, '', url);
    }
  });

  it('keeps Site Admin forms and their organization targets separate from browsing', async () => {
    const { href, fetch } = window.location;
    const url = new URL(href);
    url.searchParams.set('da-source', 'da-rs');
    url.searchParams.set('site-admin', '1');
    window.history.replaceState(null, '', url);
    const writes = [];
    window.fetch = async (target, options) => {
      const { pathname } = new URL(target);
      if (options.method === 'POST') {
        writes.push(pathname);
        return new Response(null, { status: pathname.endsWith('/layout-preview') ? 204 : 201 });
      }
      const items = pathname.endsWith('/orgs')
        ? [{ name: 'alpha', canCreateSite: true }, { name: 'zeta', canCreateSite: true }]
        : [{ name: 'existing', title: 'Existing', transport: 'helix6', contentProfile: 'native-da', canOpen: true }];
      return Response.json({ items, nextCursor: null });
    };
    try {
      el = document.createElement('da-sites');
      el._selectedOrg = 'browse-org';
      await el.loadCatalog();
      el._provisionOrg = 'zeta';
      const container = document.createElement('div');
      render(el.render(), container);
      expect(container.querySelector('.da-sites-list')).to.be.null;
      expect([...container.querySelectorAll('h2')].map((heading) => heading.textContent)).to.deep.equal([
        'Create an organization', 'Create a site', 'Configure an existing site',
      ]);
      const [, createSite, configure] = container.querySelectorAll('form');
      expect(createSite.elements.org.value).to.equal('zeta');
      expect(configure.elements.org.value).to.equal('alpha');
      createSite.elements.name.value = 'new-site';
      await el.submitSiteAdmin({ preventDefault() {}, currentTarget: createSite }, 'site');
      await el.submitSiteAdmin({ preventDefault() {}, currentTarget: configure }, 'preview');
      expect(writes).to.deep.equal([
        '/site-admin/api/orgs/zeta/sites', '/site-admin/api/orgs/alpha/sites/existing/layout-preview',
      ]);
      expect(el._selectedOrg).to.equal('browse-org');
      expect(el._settingsOrg).to.equal('alpha');
    } finally {
      window.fetch = fetch;
      window.history.replaceState(null, '', href);
    }
  });

  it('Renders the form alongside the recents list', async () => {
    await fixture(['org/site1']);
    const forms = el.shadowRoot.querySelectorAll('form');
    expect(forms.length).to.equal(1);
  });

  it('Marks the site URL input with the error class when _urlError is true', async () => {
    await fixture([]);
    el._urlError = true;
    el.requestUpdate();
    await nextFrame();
    expect(el.shadowRoot.querySelector('input.error')).to.exist;
  });

  it('Renders status toast when _status is set', async () => {
    await fixture([]);
    el._status = { type: 'info', text: 'Hi', description: 'desc' };
    el.requestUpdate();
    await nextFrame();
    expect(el.shadowRoot.querySelector('.da-list-status-toast')).to.exist;
    expect(el.shadowRoot.textContent).to.contain('Hi');
  });

  it('Status without description omits the description paragraph', async () => {
    await fixture([]);
    el._status = { type: 'success', text: 'Hi' };
    el.requestUpdate();
    await nextFrame();
    expect(el.shadowRoot.querySelector('.da-list-status-description')).to.equal(null);
  });

  it('handleFlip sets is-flipped class on the inner card', async () => {
    await fixture(['acme/site1']);
    const site = el._recents[0];
    el.handleFlip({ preventDefault: () => {}, stopPropagation: () => {} }, site);
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.da-site.is-flipped')).to.exist;
  });

  it('Renders share/hide back-action buttons', async () => {
    await fixture(['acme/site1']);
    const buttons = el.shadowRoot.querySelectorAll('.da-back-action');
    expect(buttons.length).to.be.at.least(2);
  });

  it('Splits recent name into label segments', async () => {
    await fixture(['acme/site1']);
    const card = el.shadowRoot.querySelector('.da-site-front');
    expect(card.textContent).to.contain('site1');
    expect(card.textContent).to.contain('acme');
  });
});
