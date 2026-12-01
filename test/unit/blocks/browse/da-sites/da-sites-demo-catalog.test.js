import { expect } from '@esm-bundle/chai';
import { render } from 'da-lit';

const { fetch } = window;
window.fetch = async (target) => {
  if (String(target).endsWith('/da-rs-demo.json')) {
    return new Response(JSON.stringify({ apiVersion: 1, provider: 'da-rs', org: 'demo', adminEnv: 'local', collabEnv: 'local' }));
  }
  return new Response('');
};
const { setNx } = await import('../../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });
await import('../../../../../blocks/browse/da-sites/da-sites.js');
window.fetch = fetch;

describe('implicit demo site catalog', () => {
  it('shows all local demo sites but only links to sites in the Source catalog', async () => {
    const savedFetch = window.fetch;
    const requests = [];
    const record = (name) => ({ name, title: name, transport: 'helix6', contentProfile: 'native-da' });
    window.fetch = async (target, options) => {
      requests.push(new URL(target).pathname + new URL(target).search);
      if (target.endsWith('/site-admin/api/orgs')) return new Response('', { status: 503 });
      expect(options.method).to.be.undefined;
      if (target.endsWith('/list/demo')) {
        return Response.json(['dam', 'frescopa', 'harbor', 'wknd'].map((name) => ({ name })));
      }
      expect(target).to.equal('http://localhost:8787/list/demo?view=source-catalog');
      if (options.headers['da-continuation-token'] === 'page-2') {
        return Response.json([record('harbor')]);
      }
      return Response.json([record('frescopa')], { headers: { 'da-continuation-token': 'page-2' } });
    };
    try {
      const el = document.createElement('da-sites');
      await el.loadCatalog();
      const container = document.createElement('div');
      render(el.render(), container);
      expect(requests).to.deep.equal([
        '/site-admin/api/orgs', '/list/demo', '/list/demo?view=source-catalog', '/list/demo?view=source-catalog',
      ]);
      expect(container.querySelectorAll('.da-site-outer')).to.have.length(4);
      expect([...container.querySelectorAll('.da-catalog-unavailable')]
        .map((card) => card.querySelector('span').textContent)).to.deep.equal(['dam', 'wknd']);
      expect([...container.querySelectorAll('.da-site-outer a')].map((link) => link.getAttribute('href')))
        .to.deep.equal(['#/demo/frescopa', '#/demo/harbor']);
      expect(container.querySelector('button.da-site-admin-button').textContent).to.equal('Site Admin');
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('does not fall back for an explicitly selected da-rs provider', async () => {
    const { href } = window.location;
    const savedFetch = window.fetch;
    const requests = [];
    const url = new URL(href);
    url.searchParams.set('da-source', 'da-rs');
    window.history.replaceState(null, '', url);
    window.fetch = async (target) => {
      requests.push(new URL(target).pathname);
      return new Response('', { status: 503 });
    };
    try {
      const el = document.createElement('da-sites');
      await el.loadCatalog();
      const container = document.createElement('div');
      render(el.renderCatalog(), container);
      expect(requests).to.deep.equal(['/site-admin/api/orgs']);
      expect(container.textContent).to.contain('da-rs catalog unavailable (503)');
    } finally {
      window.fetch = savedFetch;
      window.history.replaceState(null, '', href);
    }
  });

  it('keeps legacy inventory non-navigable without weakening H6 or import discovery', async () => {
    const { href } = window.location;
    const originalFetch = window.fetch;
    const url = new URL(href);
    url.searchParams.delete('da-source');
    window.history.replaceState(null, '', url);
    const records = [
      { name: 'legacy', title: 'Legacy', transport: 'legacy', contentProfile: 'native-da', canOpen: true },
      { name: 'legacy-import', title: 'Legacy import', transport: 'legacy', contentProfile: 'aem-import', canOpen: true },
      { name: 'native', title: 'Native', transport: 'helix6', contentProfile: 'native-da', canOpen: true },
      { name: 'imported', title: 'Imported', transport: 'helix6', contentProfile: 'aem-import', canOpen: true },
      { name: 'restricted', title: 'Restricted', transport: 'helix6', contentProfile: 'native-da', canOpen: false },
    ];
    window.fetch = async () => new Response(JSON.stringify({ items: records, nextCursor: null }));
    try {
      const el = document.createElement('da-sites');
      await el.loadOrg('demo');
      const container = document.createElement('div');
      render(el.renderCatalog(), container);
      const links = [...container.querySelectorAll('.da-site-outer a')];
      expect(links.map((link) => link.getAttribute('href'))).to.deep.equal([
        '#/demo/imported', '#/demo/native',
      ]);
      expect(links.map((link) => link.lastElementChild.textContent)).to.deep.equal([
        'aem-import', 'native-da',
      ]);
      expect(container.textContent).to.contain('native-da · Inventory only in demo');
      expect(container.textContent).to.contain('aem-import · Inventory only in demo');
      expect(container.textContent).to.contain('Not accessible');

      url.searchParams.set('da-source', 'da-rs');
      window.history.replaceState(null, '', url);
      await el.loadOrg('demo');
      render(el.renderCatalog(), container);
      expect([...container.querySelectorAll('.da-site-outer a')]
        .map((link) => link.getAttribute('href'))).to.include('#/demo/legacy');
    } finally {
      window.fetch = originalFetch;
      window.history.replaceState(null, '', href);
    }
  });
});
