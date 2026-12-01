import { expect } from '@esm-bundle/chai';
import { setNx, getNx2Api } from '../../../../scripts/utils.js';
import { DA_ORIGIN } from '../../../../blocks/shared/constants.js';
import { validateDaRsDemoConfig, loadDaRsDemoState, isDaRsSelected } from '../../../../blocks/shared/da-rs-bootstrap.js';
import { discoverDaRsCapabilities, getDaRsDemoConfig, invalidateDaRsDiscovery, siteItemCapabilities } from '../../../../blocks/shared/da-rs-provider.js';
import { createDaRsOrg, createDaRsSite, listDaRsCatalog, listDaRsOrgs, setDaRsSitePreview } from '../../../../blocks/shared/da-rs-api.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const IMPORTED = {
  apiVersion: 1, transport: 'helix6', contentProfile: 'aem-import', readOnly: true, openKinds: ['page', 'image', 'sheet'], collaboration: false, branching: false, generation: 'g-test',
};
const NATIVE = {
  apiVersion: 1, transport: 'helix6', contentProfile: 'native-da', readOnly: false, openKinds: ['page', 'sheet', 'image', 'asset'], collaboration: true, branching: true, generation: null,
};
const DEMO = { apiVersion: 1, provider: 'da-rs', org: 'demo', adminEnv: 'local', collabEnv: 'local' };

describe('da-rs demo bootstrap', () => {
  const at = { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost:3000' };
  const loader = (response) => loadDaRsDemoState(at, async () => response());

  it('accepts only the allowed keys and environments', () => {
    expect(validateDaRsDemoConfig(DEMO)).to.deep.equal(DEMO);
    [
      { ...DEMO, token: 'secret' },
      { ...DEMO, adminEnv: 'https://evil.example' },
      { ...DEMO, provider: 'hosted' },
      { ...DEMO, org: 'Demo/../x' },
      { ...DEMO, apiVersion: 2 },
      null,
      [],
    ].forEach((bad) => expect(() => validateDaRsDemoConfig(bad)).to.throw());
  });

  it('accepts and freezes an optional map of layout preview origins', () => {
    const layoutPreviews = {
      harbor: 'http://localhost:3002',
      'site-one': 'http://127.0.0.1:8080',
      site_two: 'http://[::1]:8080',
      secure: 'https://shell.example',
    };
    const config = validateDaRsDemoConfig({ ...DEMO, layoutPreviews });
    expect(config.layoutPreviews).to.deep.equal(layoutPreviews);
    expect(Object.isFrozen(config.layoutPreviews)).to.equal(true);
    const empty = validateDaRsDemoConfig({ ...DEMO, layoutPreviews: {} });
    expect(empty.layoutPreviews).to.deep.equal({});
  });

  it('rejects invalid layout preview maps, names, and origins', () => {
    [
      undefined, null, [], 'http://localhost:3002', new Date(),
      { Harbor: 'http://localhost:3002' },
      { 'harbor~draft': 'http://localhost:3002' },
      { 'test/../test-site': 'http://localhost:3003' },
      ...[
        false, 3002, '/preview', 'localhost:3002', 'file://localhost',
        'http://shell.example', 'http://127.1', 'http://sub.localhost:3002',
        'http://localhost:65536', 'http://localhost:3002/',
        'https://shell.example/a/..',
        'https://shell.example?', 'https://shell.example#', 'https://user@shell.example',
        'https://shell.example\\path',
      ].map((value) => ({ harbor: value })),
    ].forEach((layoutPreviews) => {
      expect(() => validateDaRsDemoConfig({ ...DEMO, layoutPreviews }))
        .to.throw('Invalid da-rs demo config');
    });
  });

  it('keeps native behavior on local 404 and fails closed on a bad local config', async () => {
    expect((await loader(() => new Response('', { status: 404 }))).status).to.equal('absent');
    const ready = await loader(() => new Response(JSON.stringify(DEMO)));
    expect(ready.status).to.equal('ready');
    expect(ready.config.org).to.equal('demo');
    expect((await loader(() => new Response('', { status: 503 }))).status).to.equal('failed');
    expect((await loader(() => new Response('{not json'))).status).to.equal('failed');
    const invalidLayout = { ...DEMO, layoutPreviews: { harbor: 'http://shell.example' } };
    expect((await loader(() => Response.json(invalidLayout))).status).to.equal('failed');
    expect((await loader(() => { throw new Error('offline'); })).status).to.equal('failed');
    expect((await loadDaRsDemoState({ protocol: 'file:', origin: 'null' })).status).to.equal('absent');
  });

  it('lets an explicit da-source override the default', () => {
    expect(isDaRsSelected('https://da.example/?da-source=da-rs')).to.equal(true);
    expect(isDaRsSelected('https://da.example/?da-source=hosted')).to.equal(false);
  });

  it('returns no demo config when none is deployed', async () => {
    expect(await getDaRsDemoConfig()).to.equal(null);
  });
});

describe('siteItemCapabilities', () => {
  const imported = Object.freeze(IMPORTED);
  const READ_ONLY = { canWrite: false, collaboration: false, branching: false, readOnly: true };

  it('opens imported folders, images and sheets read-only, and nothing else', () => {
    expect(siteItemCapabilities(imported, 'folder', ['read', 'write'])).to.deep.equal({ ...READ_ONLY, canOpen: true, view: 'browse' });
    expect(siteItemCapabilities(imported, 'image', ['read', 'write'])).to.deep.equal({ ...READ_ONLY, canOpen: true, view: 'media' });
    expect(siteItemCapabilities(imported, 'sheet', ['write'])).to.deep.equal({ ...READ_ONLY, canOpen: true, view: 'sheet-readonly' });
    expect(siteItemCapabilities(imported, 'page', ['write'])).to.deep.equal({ ...READ_ONLY, canOpen: true, view: 'page-readonly' });
    expect(siteItemCapabilities({ ...imported, openKinds: ['image'] }, 'page', [])).to.include({ view: 'none' });
    ['asset', 'bogus'].forEach((kind) => {
      expect(siteItemCapabilities(imported, kind, ['write'])).to.deep.equal({ ...READ_ONLY, canOpen: false, view: 'none' });
    });
    expect(siteItemCapabilities({ ...imported, openKinds: [] }, 'image', [])).to.include({ view: 'none' });
  });

  it('keeps native sites writable only with permission', () => {
    expect(siteItemCapabilities(NATIVE, 'page', ['read', 'write'])).to.include({ canOpen: true, canWrite: true, collaboration: true, branching: true, readOnly: false });
    expect(siteItemCapabilities(NATIVE, 'page', ['read'])).to.include({ canWrite: false, readOnly: true });
    expect(siteItemCapabilities(NATIVE, 'folder', ['read'])).to.include({ view: 'browse', collaboration: false });
  });

  it('treats unbound as unchanged native routing, not a grant', () => {
    expect(siteItemCapabilities(null, 'page', ['read'])).to.include({ canOpen: true, canWrite: false, readOnly: true });
    expect(siteItemCapabilities(null, 'page', ['read', 'write'])).to.include({ canWrite: true });
    expect(siteItemCapabilities(null, 'folder', undefined)).to.include({ view: 'browse', canWrite: false });
  });
});

describe('da-rs capability discovery and catalog', () => {
  let url;
  let savedFetch;
  let calls;
  let capabilities;
  beforeEach(() => {
    url = window.location.href;
    savedFetch = window.fetch;
    calls = [];
    capabilities = () => new Response(JSON.stringify(IMPORTED));
    const selected = new URL(url);
    selected.searchParams.set('da-source', 'da-rs');
    selected.hash = '#/demo/wknd';
    window.history.replaceState(null, '', selected);
    invalidateDaRsDiscovery();
    window.fetch = async (target, options = {}) => {
      calls.push({ target, options });
      if (target.includes('/ping/')) return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      if (target.endsWith('/source-capabilities')) return capabilities();
      return new Response(JSON.stringify([
        { name: 'articles/', 'content-type': 'application/folder', 'x-da-display-name': 'Articles', 'x-da-kind': 'folder' },
        { name: 'machine _96017153.v2.jpeg', 'content-type': 'image/jpeg', size: 512, 'x-da-display-name': 'Machine _96017153.v2.jpeg', 'x-da-kind': 'image' },
        { name: 'offers.json', 'content-type': 'application/json', 'x-da-display-name': 'Offers', 'x-da-kind': 'sheet' },
        { name: 'brochure.pdf', 'content-type': 'application/pdf', 'x-da-kind': 'asset' },
      ]));
    };
  });
  afterEach(() => {
    window.fetch = savedFetch;
    window.history.replaceState(null, '', url);
    invalidateDaRsDiscovery();
  });

  it('preserves the catalog HTTP status for the sign-in flow', async () => {
    window.fetch = async () => new Response('', { status: 401 });
    const error = await listDaRsCatalog('demo').catch((e) => e);
    expect(error.status).to.equal(401);
  });

  it('discovers and caches imported capabilities for the same context', async () => {
    const [one, two] = await Promise.all([
      discoverDaRsCapabilities('demo', 'wknd'),
      discoverDaRsCapabilities('demo', 'wknd'),
    ]);
    expect(one).to.equal(two);
    expect(one).to.include({ contentProfile: 'aem-import', readOnly: true, generation: 'g-test' });
    expect(calls.map(({ target }) => target)).to.deep.equal([
      `${DA_ORIGIN}/ping/demo/wknd`,
      `${DA_ORIGIN}/demo/sites/wknd/source-capabilities`,
    ]);
    expect(calls[1].options.redirect).to.equal('error');
    invalidateDaRsDiscovery();
    await discoverDaRsCapabilities('demo', 'wknd');
    expect(calls).to.have.length(4);
  });

  it('fails closed on errors and incoherent responses, without caching them', async () => {
    capabilities = () => new Response('', { status: 503 });
    let failed = 0;
    try {
      await discoverDaRsCapabilities('demo', 'wknd');
    } catch {
      failed += 1;
    }
    capabilities = () => new Response(JSON.stringify({ ...IMPORTED, readOnly: false }));
    try {
      await discoverDaRsCapabilities('demo', 'wknd');
    } catch {
      failed += 1;
    }
    capabilities = () => new Response(JSON.stringify({ ...IMPORTED, openKinds: ['video'] }));
    try {
      await discoverDaRsCapabilities('demo', 'wknd');
    } catch {
      failed += 1;
    }
    expect(failed).to.equal(3);
    capabilities = () => new Response(JSON.stringify(NATIVE));
    expect((await discoverDaRsCapabilities('demo', 'wknd')).contentProfile).to.equal('native-da');
  });

  it('fails closed when a confirmed H6 site has no capabilities endpoint, even with an explicit URL', async () => {
    capabilities = () => new Response('', { status: 404 });
    let failed = false;
    try {
      await discoverDaRsCapabilities('demo', 'wknd');
    } catch {
      failed = true;
    }
    expect(failed).to.equal(true);
  });

  it('still returns null for a genuinely legacy site outside a configured demo', async () => {
    window.fetch = async (target, options = {}) => {
      calls.push({ target, options });
      return new Response('');
    };
    expect(await discoverDaRsCapabilities('demo', 'wknd')).to.equal(null);
    expect(calls).to.have.length(1);
  });

  it('returns null when no provider is selected', async () => {
    window.history.replaceState(null, '', url.split('?')[0]);
    invalidateDaRsDiscovery();
    expect(await discoverDaRsCapabilities('demo', 'wknd')).to.equal(null);
    expect(calls).to.have.length(0);
  });

  it('drops a response that arrives after the context changed', async () => {
    let release;
    capabilities = () => new Promise((resolve) => {
      release = () => resolve(new Response(JSON.stringify(IMPORTED)));
    });
    const pending = discoverDaRsCapabilities('demo', 'wknd');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    window.history.replaceState(null, '', `${window.location.pathname}?da-source=da-rs&da-admin=stage#/demo/wknd`);
    release();
    let failed = false;
    try {
      await pending;
    } catch {
      failed = true;
    }
    expect(failed).to.equal(true);
  });

  it('normalizes imported listings, keeping display names, kinds and last-dot basenames', async () => {
    const { source } = await getNx2Api();
    const { items } = await source.list('/demo/wknd');
    const byPath = Object.fromEntries(items.map((item) => [item.path, item]));
    const image = byPath['/demo/wknd/machine _96017153.v2.jpeg'];
    expect(image).to.include({
      name: 'machine _96017153.v2', ext: 'jpeg', kind: 'image', size: 512, displayName: 'Machine _96017153.v2.jpeg', contentType: 'image/jpeg',
    });
    expect(image.capabilities).to.include({ view: 'media', canWrite: false, readOnly: true });
    expect(byPath['/demo/wknd/articles']).to.include({ kind: 'folder', name: 'articles', displayName: 'Articles', contentProfile: 'aem-import' });
    expect(byPath['/demo/wknd/offers.json'].capabilities.view).to.equal('sheet-readonly');
    expect(byPath['/demo/wknd/brochure.pdf'].capabilities.view).to.equal('none');
  });

  it('encodes Source URLs, but not normalized listing paths, for a decoded alias directory', async () => {
    const { source } = await getNx2Api();
    const { items } = await source.list('/demo/wknd/café_offers.v2/Package MyBarista');
    const expected = `${DA_ORIGIN}/demo/sites/wknd/source/caf%C3%A9_offers.v2/Package%20MyBarista/`;
    expect(calls.some(({ target }) => target === expected)).to.equal(true);
    const alias = '/demo/wknd/café_offers.v2/Package MyBarista/machine _96017153.v2.jpeg';
    expect(items.some(({ path }) => path === alias)).to.equal(true);
    await source.get(alias);
    expect(calls.at(-1).target).to.equal(`${expected}machine%20_96017153.v2.jpeg`);
  });

  it('does not reinterpret URL-encoded aliases passed to the decoded Source API', async () => {
    const { source } = await getNx2Api();
    const badPaths = ['machine%20_96017153.jpeg', 'file%252F.png', 'a//file.png', 'a/../file.png', 'file\n.png'];
    const outcomes = await Promise.allSettled(badPaths.map((alias) => source.get(`/demo/wknd/${alias}`)));
    expect(outcomes.map(({ status }) => status)).to.deep.equal(badPaths.map(() => 'rejected'));
    expect(calls).to.deep.equal([]);
  });

  it('lists the catalog with continuation, sorted, and fails closed on bad records', async () => {
    const pages = [
      { items: [{ name: 'wknd', title: 'wknd', transport: 'helix6', contentProfile: 'aem-import', canOpen: false }, { name: 'harbor', title: 'Harbor Night Market', transport: 'helix6', contentProfile: 'native-da', canOpen: true }], nextCursor: 'next +/' },
      { items: [{ name: 'dam', title: 'dam', transport: 'legacy', contentProfile: 'aem-import', canOpen: true }], nextCursor: null },
    ];
    window.fetch = async (target, options = {}) => {
      calls.push({ target, options });
      const page = pages[calls.length - 1];
      return new Response(JSON.stringify(page));
    };
    const catalog = await listDaRsCatalog('demo');
    expect(catalog.map(({ name }) => name)).to.deep.equal(['dam', 'harbor', 'wknd']);
    expect(catalog[1]).to.deep.equal({ name: 'harbor', title: 'Harbor Night Market', transport: 'helix6', contentProfile: 'native-da', canOpen: true });
    expect(catalog[2].canOpen).to.equal(false);
    expect(calls[0].target).to.equal(`${DA_ORIGIN}/site-admin/api/orgs/demo/sites`);
    expect(new URL(calls[1].target).searchParams.get('cursor')).to.equal('next +/');
    expect(calls[0].options.cache).to.equal('no-store');
    expect(calls[0].options.redirect).to.equal('error');

    window.fetch = async () => new Response(JSON.stringify({ items: [{ name: 'x', title: 't', transport: 'ftp', contentProfile: 'aem-import', canOpen: true }], nextCursor: null }));
    let failed = false;
    try {
      await listDaRsCatalog('demo');
    } catch {
      failed = true;
    }
    expect(failed).to.equal(true);
    window.fetch = async () => new Response('', { status: 403 });
    failed = false;
    try {
      await listDaRsCatalog('demo');
    } catch {
      failed = true;
    }
    expect(failed).to.equal(true);
  });

  it('lists all org pages and rejects malformed or looping cursors', async () => {
    const pages = [
      { items: [{ name: 'owned', canCreateSite: true }], nextCursor: 'next' },
      { items: [{ name: 'admin', canCreateSite: false }], nextCursor: null },
    ];
    window.fetch = async (target, options) => {
      calls.push({ target, options });
      return new Response(JSON.stringify(pages[calls.length - 1]));
    };
    expect(await listDaRsOrgs()).to.deep.equal([{ name: 'admin', canCreateSite: false }, { name: 'owned', canCreateSite: true }]);
    expect(calls[0].target).to.equal(`${DA_ORIGIN}/site-admin/api/orgs`);
    window.fetch = async () => new Response(JSON.stringify({ items: [], nextCursor: 'same' }));
    expect((await listDaRsOrgs().catch((e) => e)).message).to.include('cursor');
    window.fetch = async () => new Response(JSON.stringify({ items: [{ name: 'x' }], nextCursor: null }));
    expect((await listDaRsOrgs().catch((e) => e)).message).to.include('record');
  });

  it('sends the live IMS bearer to the bound origin for Site Admin', async () => {
    const savedIms = window.adobeIMS;
    const marker = localStorage.getItem('nx-ims');
    localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'test-token' }) };
    try {
      window.fetch = async (target, options) => {
        calls.push({ target, options });
        if (options.method === 'POST') return new Response(null, { status: 201 });
        return new Response(JSON.stringify({ items: [], nextCursor: null }));
      };
      await listDaRsOrgs();
      expect(await createDaRsOrg('example')).to.equal(201);
      expect(await createDaRsSite('example', 'first-site', 'First Site', 'http://localhost:3003')).to.equal(201);
      expect(await setDaRsSitePreview('example', 'first-site', '')).to.equal(201);
      expect(calls.map(({ target }) => target)).to.deep.equal([
        `${DA_ORIGIN}/site-admin/api/orgs`,
        `${DA_ORIGIN}/site-admin/api/orgs`,
        `${DA_ORIGIN}/site-admin/api/orgs/example/sites`,
        `${DA_ORIGIN}/site-admin/api/orgs/example/sites/first-site/layout-preview`,
      ]);
      expect(calls.every(({ options }) => options.headers.Authorization === 'Bearer test-token'))
        .to.equal(true);
      expect(JSON.parse(calls[1].options.body)).to.deep.equal({ name: 'example' });
      expect(JSON.parse(calls[2].options.body)).to.deep.equal({ name: 'first-site', title: 'First Site', previewOrigin: 'http://localhost:3003' });
      expect(JSON.parse(calls[3].options.body)).to.deep.equal({ previewOrigin: null });
    } finally {
      window.adobeIMS = savedIms;
      if (marker === null) localStorage.removeItem('nx-ims');
      else localStorage.setItem('nx-ims', marker);
    }
  });

  it('discards catalog results if context changes while parsing JSON', async () => {
    window.fetch = async () => ({
      ok: true,
      redirected: false,
      json: async () => {
        window.history.replaceState(null, '', '#/other');
        return { items: [], nextCursor: null };
      },
    });
    expect((await listDaRsOrgs().catch((e) => e)).message).to.include('context changed');
  });
});
