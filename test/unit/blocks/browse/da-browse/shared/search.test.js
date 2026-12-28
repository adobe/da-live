import { expect } from '@esm-bundle/chai';
import { stub, useFakeTimers } from 'sinon';
import { setNx, getNx2Api } from '../../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
const { getLocales, getSearchScope, timeoutWrapper, SITE_BUSY } = await import('../../../../../../blocks/browse/da-browse/shared/search.js');

describe('shared browse search helpers', () => {
  describe('getLocales', () => {
    it('always excludes langstore without configured languages', () => {
      [undefined, {}, { languages: { data: [{}] } }].forEach((translate) => {
        expect([...getLocales(translate)]).to.deep.equal(['langstore']);
      });
    });

    it('extracts unique top-level locale directories and ignores empty entries', () => {
      const translate = {
        languages: {
          data: [
            { locales: ' /en/products, /fr/, , /en/other' },
            { locales: '/de_DE, /langstore' },
            {},
          ],
        },
      };
      expect([...getLocales(translate)]).to.deep.equal(['langstore', 'en', 'fr', 'de_DE']);
    });
  });

  describe('getSearchScope', () => {
    let fetchStub;

    before(async () => {
      const initialFetch = stub(window, 'fetch').resolves(new Response('', { status: 200 }));
      try {
        const { isHlx6 } = await getNx2Api();
        await isHlx6('org', 'site');
      } finally {
        initialFetch.restore();
      }
    });

    beforeEach(() => {
      fetchStub = stub(window, 'fetch');
    });

    afterEach(() => {
      fetchStub.restore();
    });

    const listings = () => fetchStub.args.map(([url]) => url).filter((url) => url.includes('/list/'));

    // Answers with this translate.json and the pages of the site's listing.
    function stubSite(translate, ...pages) {
      fetchStub.callsFake(async (url, opts) => {
        if (url.endsWith('/translate.json')) return new Response(translate);
        const page = Number(opts?.headers?.['da-continuation-token'] ?? 0);
        const headers = pages[page + 1] ? { 'da-continuation-token': `${page + 1}` } : {};
        return new Response(JSON.stringify(pages[page]), { headers });
      });
    }

    async function failure(args) {
      try {
        await getSearchScope(args);
      } catch (error) {
        return error;
      }
      return undefined;
    }

    it('does not fetch configuration or list outside a site root', async () => {
      await Promise.all(['/org', '/org/site/folder'].map(async (startPath) => {
        const scope = await getSearchScope({ startPath });
        expect(scope).to.deep.equal({ paths: [startPath], files: [] });
      }));
      expect(fetchStub.called).to.be.false;
    });

    it('retains the root fallback when translation configuration is unavailable', async () => {
      fetchStub.resolves(new Response('', { status: 404 }));
      expect(await getSearchScope({ startPath: '/org/site' })).to.deep.equal({ paths: ['/org/site'], files: [] });
      expect(listings()).to.deep.equal([]);
    });

    it('excludes locale folders and separates crawl paths from individual files', async () => {
      const items = [
        { name: 'langstore', path: '/org/site/langstore' },
        { name: 'en', path: '/org/site/en' },
        { name: 'fr', path: '/org/site/fr' },
        { name: 'products', path: '/org/site/products' },
        { name: 'index', path: '/org/site/index.html', ext: 'html' },
      ];
      stubSite(JSON.stringify({ languages: { data: [{ locales: '/en, /fr' }] } }), items);
      expect(await getSearchScope({ startPath: '/org/site' }))
        .to.deep.equal({ paths: ['/org/site/products'], files: [items[4]] });
      expect(listings()).to.deep.equal(['https://admin.da.live/list/org/site/']);
    });

    it('lists every page of the site', async () => {
      stubSite(
        '{}',
        [{ name: 'products', path: '/org/site/products' }],
        [{ name: 'zoo', path: '/org/site/zoo' }],
      );
      expect(await getSearchScope({ startPath: '/org/site' }))
        .to.deep.equal({ paths: ['/org/site/products', '/org/site/zoo'], files: [] });
      expect(listings().length).to.equal(2);
    });

    it('searches a folder once that two pages of the listing both have', async () => {
      const zoo = { name: 'zoo', path: '/org/site/zoo' };
      stubSite('{}', [zoo], [zoo]);
      expect(await getSearchScope({ startPath: '/org/site' }))
        .to.deep.equal({ paths: ['/org/site/zoo'], files: [] });
    });

    it('finds nothing to search in an empty site', async () => {
      stubSite('{}', []);
      expect(await getSearchScope({ startPath: '/org/site' })).to.deep.equal({ paths: [], files: [] });
    });

    it('fails when the site cannot be listed rather than silently broadening the scope', async () => {
      fetchStub.callsFake(async (url) => (url.endsWith('/translate.json')
        ? new Response('{}')
        : new Response('', { status: 500 })));
      expect((await failure({ startPath: '/org/site' }))?.message).to.equal('Could not list /org/site (500).');
    });

    it('says a paced site is busy when its listing still gets a 429', async () => {
      const pacedSource = {
        get: async () => new Response('{}'),
        list: async () => ({ ok: false, items: [], status: 429 }),
      };
      expect((await failure({ startPath: '/org/site', pacedSource }))?.message).to.equal(SITE_BUSY);
    });

    it('propagates invalid configuration rather than silently broadening the scope', async () => {
      stubSite('{invalid', []);
      expect(await failure({ startPath: '/org/site' }) instanceof SyntaxError).to.be.true;
      expect(listings()).to.deep.equal([]);
    });
  });

  describe('timeoutWrapper', () => {
    let clock;

    beforeEach(() => {
      clock = useFakeTimers();
    });

    afterEach(() => {
      clock.restore();
    });

    it('returns successful results unchanged and clears the timer', async () => {
      const result = { path: '/org/site/page.html' };
      const fn = stub().resolves(result);
      expect(await timeoutWrapper({ fn })).to.equal(result);
      expect(fn.calledOnce).to.be.true;
      expect(clock.countTimers()).to.equal(0);
    });

    it('preserves the default 30-second timeout boundary', async () => {
      let settled = false;
      const pending = timeoutWrapper({ fn: () => new Promise(() => {}) });
      pending.then(() => { settled = true; });
      await clock.tickAsync(29999);
      expect(settled).to.be.false;
      await clock.tickAsync(1);
      expect(await pending).to.deep.equal({ error: 'timeout' });
    });

    it('honors explicit timeouts without changing a result that arrives later', async () => {
      let finish;
      const operation = new Promise((resolve) => { finish = resolve; });
      const pending = timeoutWrapper({ fn: () => operation, timeout: 100 });
      await clock.tickAsync(100);
      expect(await pending).to.deep.equal({ error: 'timeout' });
      finish({ path: '/org/site/late.html' });
      await clock.tickAsync(0);
      expect(await pending).to.deep.equal({ error: 'timeout' });
      expect(clock.countTimers()).to.equal(0);
    });

    it('preserves rejected-operation results and clears the timer', async () => {
      expect(await timeoutWrapper({ fn: () => Promise.reject(new Error('fetch failed')) })).to.deep.equal({ error: 'bad result' });
      expect(clock.countTimers()).to.equal(0);
    });

    it('propagates synchronous callback errors without starting a timer', async () => {
      const error = new Error('invalid callback');
      let failure;
      try {
        await timeoutWrapper({ fn: () => { throw error; } });
      } catch (caught) {
        failure = caught;
      }
      expect(failure).to.equal(error);
      expect(clock.countTimers()).to.equal(0);
    });
  });
});

describe('withRetry', () => {
  let calls;
  const failing = async () => {
    calls += 1;
    return { error: 'x' };
  };
  beforeEach(() => { calls = 0; });

  it('retries failures up to the limit then returns the last result', async () => {
    const { withRetry } = await import('../../../../../../blocks/browse/da-browse/shared/search.js');
    const result = await withRetry({ fn: failing, path: '/a.html', retries: 2 });
    expect(calls).to.equal(3);
    expect(result.error).to.equal('x');
  });

  it('stops once shouldRetry is false or the run is cancelled', async () => {
    const { withRetry } = await import('../../../../../../blocks/browse/da-browse/shared/search.js');
    await withRetry({ fn: failing, path: '/a', shouldRetry: () => false });
    expect(calls).to.equal(1);
    calls = 0;
    await withRetry({ fn: failing, path: '/a', isCancelled: () => true });
    expect(calls).to.equal(1);
  });
});
