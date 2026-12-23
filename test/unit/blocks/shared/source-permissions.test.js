import { expect } from '@esm-bundle/chai';

const { setNx } = await import('../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { readWithPermissions } = await import('../../../../blocks/shared/source-permissions.js');

describe('readWithPermissions', () => {
  let savedFetch;
  let calls;

  beforeEach(() => { savedFetch = window.fetch; });
  afterEach(() => { window.fetch = savedFetch; });

  // isHlx6 keeps its answer per site, so Helix 6 and DA cases use their own site
  function stubFetch(status) {
    calls = [];
    window.fetch = async (url) => {
      const href = String(url);
      if (href.includes('/ping/')) {
        const headers = href.includes('/helix') ? { 'x-api-upgrade-available': 'true' } : {};
        return new Response('', { headers });
      }
      calls.push(href);
      return status();
    };
  }

  const source = (status = 200, permissions = ['read', 'write']) => async () => (
    Object.assign(new Response('stored', { status }), { permissions })
  );
  const helix = { org: 'readperm', site: 'helix', path: '/docs/page.html' };

  it('takes the permissions of a Helix 6 source from its status', async () => {
    stubFetch(() => Response.json({ preview: { permissions: ['list', 'read'] } }));
    const viewer = await readWithPermissions(helix, source());
    expect(viewer.permissions).to.deep.equal(['list', 'read']);
    expect(await viewer.text()).to.equal('stored');
    expect(calls).to.deep.equal(['https://api.aem.live/readperm/sites/helix/status/docs/page']);

    stubFetch(() => Response.json({ preview: { permissions: ['list', 'read', 'write'] } }));
    expect((await readWithPermissions(helix, source())).permissions).to.include('write');
  });

  it('grants no write when the status has no preview permissions', async () => {
    stubFetch(() => Response.json({ preview: { status: 403, error: 'forbidden' } }));
    expect((await readWithPermissions(helix, source())).permissions).to.deep.equal(['read']);
  });

  it('grants no write on a path whose status is about another document', async () => {
    stubFetch(() => Response.json({ preview: { permissions: ['list', 'read', 'write'] } }));
    const resp = await readWithPermissions({ ...helix, path: '/docs/page.md.html' }, source());
    expect(resp.permissions).to.deep.equal(['read']);
    expect(await resp.text()).to.equal('stored');
    expect(calls).to.deep.equal([]);
  });

  it('reports a status it cannot read instead of a permission', async () => {
    const failures = [
      [() => new Response('', { status: 429 }), 'Could not load the document (429)'],
      [() => new Response('', { status: 404 }), 'Could not load the document (404)'],
      [() => new Response('<html>'), 'Could not load the document (200)'],
      [() => { throw new TypeError('Failed to fetch'); }, 'Could not load the document'],
    ];
    for (const [status, message] of failures) {
      stubFetch(status);
      // eslint-disable-next-line no-await-in-loop
      const resp = await readWithPermissions(helix, source());
      expect(resp.ok).to.equal(false);
      // a 404 would offer to create the document
      expect(resp.status).to.equal(503);
      expect(resp.loadError).to.equal(message);
      expect(resp.permissions).to.deep.equal(['read']);
    }
  });

  it('answers a refused status and a failed source as they are', async () => {
    stubFetch(() => new Response('', { status: 403 }));
    expect((await readWithPermissions(helix, source())).status).to.equal(403);

    stubFetch(() => new Response('', { status: 429 }));
    const failed = await readWithPermissions(helix, source(500));
    expect(failed.status).to.equal(500);
    expect(failed.loadError).to.equal(undefined);
  });

  it('takes the permissions of a missing Helix 6 source from its status', async () => {
    stubFetch(() => Response.json({ preview: { status: 404, permissions: ['list', 'read'] } }));
    const missing = await readWithPermissions(helix, source(404));
    expect(missing.status).to.equal(404);
    expect(missing.permissions).to.deep.equal(['list', 'read']);
  });

  it('leaves DA sources alone', async () => {
    stubFetch(() => { throw new Error('no status on DA'); });
    const resp = await readWithPermissions({ org: 'readperm', site: 'da', path: '/page.html' }, source(200, ['read']));
    expect(resp.permissions).to.deep.equal(['read']);
    expect(calls).to.deep.equal([]);
  });
});
