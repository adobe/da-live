import { expect } from '@esm-bundle/chai';
import { stub } from 'sinon';
import '../../setup-nx.js';
import checkLegacySites from '../../helpers/legacy-site.js';
import { fetchLibrarySource } from '../../../../blocks/shared/library-source.js';

describe('library source fetching', () => {
  let savedFetch;
  let savedIMS;
  let storage;
  let calls;

  before(() => checkLegacySites('org/site'));

  beforeEach(() => {
    savedFetch = window.fetch;
    savedIMS = window.adobeIMS;
    storage = stub(Storage.prototype, 'getItem').callThrough();
    storage.withArgs('nx-ims').returns('true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'library-token' }) };
    calls = [];
    window.fetch = async (url, opts) => {
      calls.push({ url, opts });
      return new Response('');
    };
  });

  afterEach(() => {
    window.fetch = savedFetch;
    if (savedIMS === undefined) delete window.adobeIMS; else window.adobeIMS = savedIMS;
    storage.restore();
  });

  [
    'https://feat--site--org.aem.live/library/page',
    'https://feat--site--org.aem.page/library/page.html',
    'https://feat--site--org.aem.page/library/page.plain.html',
    'https://feat--site--org.hlx.page/library/page',
    'https://feat--site--org.preview.da.live/library/page',
    'https://feat--site--org.stage-preview.da.live/library/page',
    'https://content.da.live/org/site/library/page',
    'https://stage-content.da.live/org/site/library/page',
    'https://admin.da.live/source/org/site/library/page.html',
    'https://stage-admin.da.live/source/org/site/library/page.html',
    '/library/page',
  ].forEach((input) => {
    it(`loads authenticated source HTML for ${input}`, async () => {
      await fetchLibrarySource(input, { context: { org: 'org', site: 'site' } });
      expect(calls.map(({ url }) => url)).to.deep.equal([
        'https://admin.da.live/source/org/site/library/page.html',
      ]);
      expect(calls[0].opts.headers.Authorization).to.equal('Bearer library-token');
      expect(calls[0].opts.credentials).to.equal(undefined);
    });
  });

  [401, 403, 500].forEach((status) => {
    it(`does not fall back or redirect on an Admin ${status}`, async () => {
      window.fetch = async (url, opts) => {
        calls.push({ url, opts });
        return new Response('', { status });
      };
      const { resp, usedFallback } = await fetchLibrarySource('https://main--site--org.aem.live/library.json');
      expect(resp.status).to.equal(status);
      expect(usedFallback).to.be.false;
      expect(calls).to.have.lengthOf(1);
      expect(calls[0].opts.noRedirect).to.be.true;
    });
  });

  it('falls back to an AEM-only index on 404 without sending the DA bearer to AEM', async () => {
    window.fetch = async (url, opts) => {
      calls.push({ url, opts });
      return new Response('', { status: calls.length === 1 ? 404 : 200 });
    };
    const input = 'https://main--site--org.aem.live/library.json?sheet=blocks';
    const { resp, usedFallback } = await fetchLibrarySource(input);
    expect(resp.ok).to.be.true;
    expect(usedFallback).to.be.true;
    expect(calls.map(({ url }) => url)).to.deep.equal([
      'https://admin.da.live/source/org/site/library.json?sheet=blocks', input,
    ]);
    expect(calls[0].opts.headers.Authorization).to.equal('Bearer library-token');
    expect(calls[1].opts.headers.Authorization).to.equal(undefined);
    expect(calls[1].opts.credentials).to.equal(undefined);
  });

  describe('on Helix 6 sites', () => {
    const SOURCE = 'https://api.aem.live/org/sites/hlx6-library/source';
    const isPing = (url) => url.startsWith('https://admin.hlx.page/ping/');
    const requests = () => calls.map(({ url }) => url).filter((url) => !isPing(url));
    let respond;

    beforeEach(() => {
      respond = () => new Response('');
      window.fetch = async (url, opts) => {
        calls.push({ url, opts });
        if (!isPing(url)) return respond(url);
        const headers = url.endsWith('/org/hlx6-library') ? { 'x-api-upgrade-available': 'true' } : {};
        return new Response('', { headers });
      };
    });

    [
      'https://feat--hlx6-library--org.aem.live/library/page',
      'https://feat--hlx6-library--org.aem.page/library/page.plain.html',
      'https://feat--hlx6-library--org.preview.da.live/library/page',
      'https://content.da.live/org/hlx6-library/library/page',
      'https://admin.da.live/source/org/hlx6-library/library/page.html',
      'https://main--hlx6-library--org.aem.page/Library/Page?sheet=blocks',
      'https://content.da.live/Org/Hlx6-Library/library/page',
      'https://stage-content.da.live/org/hlx6-library/library/page',
    ].forEach((input) => {
      it(`loads the source from the Helix 6 API for ${input}`, async () => {
        const { resp, usedFallback, contentUrl } = await fetchLibrarySource(input);
        expect(resp.ok).to.be.true;
        expect(usedFallback).to.be.false;
        expect(contentUrl).to.equal('https://main--hlx6-library--org.aem.page/library/page.html');
        expect(requests()).to.deep.equal([`${SOURCE}/library/page.html`]);
        expect(calls.at(-1).opts.headers.Authorization).to.match(/^Bearer /);
      });
    });

    it('checks the site of the library, not the site of the open page', async () => {
      await fetchLibrarySource('https://main--hlx6-library--org.aem.live/blocks.json', { context: { org: 'org', site: 'site' } });
      await fetchLibrarySource('https://main--site--org.aem.live/blocks.json', { context: { org: 'org', site: 'hlx6-library' } });
      expect(requests()).to.deep.equal([
        `${SOURCE}/blocks.json`,
        'https://admin.da.live/source/org/site/blocks.json',
      ]);
    });

    it('resolves a site path against the open Helix 6 site', async () => {
      await fetchLibrarySource('/library/page', { context: { org: 'org', site: 'hlx6-library' } });
      expect(requests()).to.deep.equal([`${SOURCE}/library/page.html`]);
    });

    describe('for Helix 6 source URLs', () => {
      [
        [`${SOURCE}/library/page.html`, '/library/page.html'],
        [`${SOURCE}/library/page`, '/library/page.html'],
        [`${SOURCE}/library/page.plain.html?a=1#b`, '/library/page.html'],
        [`${SOURCE}/Library/v1.2.html`, '/library/v1.2.html'],
        [`${SOURCE}/library/blocks.json`, '/library/blocks.json'],
      ].forEach(([input, path]) => {
        [false, true].forEach((skipRewrite) => {
          it(`loads ${input} without a site check${skipRewrite ? ' when its index is AEM-only' : ''}`, async () => {
            const opts = { context: { org: 'org', site: 'site' }, skipRewrite };
            const { resp, usedFallback, contentUrl } = await fetchLibrarySource(input, opts);
            expect(resp.ok).to.be.true;
            expect(usedFallback).to.be.false;
            expect(contentUrl).to.equal(`https://main--hlx6-library--org.aem.page${path}`);
            expect(calls.map(({ url }) => url)).to.deep.equal([`${SOURCE}${path}`]);
            expect(calls[0].opts.headers.Authorization).to.equal('Bearer library-token');
            expect(calls[0].opts.noRedirect).to.be.true;
          });
        });
      });

      [401, 403, 404, 429, 500].forEach((status) => {
        it(`reports a ${status} without another request`, async () => {
          respond = () => new Response('', { status });
          const { resp, usedFallback } = await fetchLibrarySource(`${SOURCE}/library/page.html`);
          expect(resp.status).to.equal(status);
          expect(usedFallback).to.be.false;
          expect(calls.map(({ url }) => url)).to.deep.equal([`${SOURCE}/library/page.html`]);
        });
      });

      it('loads other Helix 6 API URLs as they are', async () => {
        const input = 'https://api.aem.live/org/sites/hlx6-library/config/editor/da.json';
        await fetchLibrarySource(input);
        expect(calls.map(({ url }) => url)).to.deep.equal([input]);
      });
    });

    it('falls back to an AEM-only index on 404', async () => {
      respond = (url) => new Response('', { status: url.startsWith(SOURCE) ? 404 : 200 });
      const input = 'https://main--hlx6-library--org.aem.live/library.json';
      const { resp, usedFallback, contentUrl } = await fetchLibrarySource(input);
      expect(resp.ok).to.be.true;
      expect(usedFallback).to.be.true;
      expect(contentUrl).to.equal(input);
      expect(requests()).to.deep.equal([`${SOURCE}/library.json`, input]);
    });

    [
      'https://content.da.live/org/hlx6-library/library/page',
      'https://stage-content.da.live/org/hlx6-library/library/page',
      'https://admin.da.live/source/org/hlx6-library/library/page.html',
    ].forEach((input) => {
      it(`reports a missing document without going back to ${input}`, async () => {
        respond = () => new Response('', { status: 404 });
        const { resp, usedFallback } = await fetchLibrarySource(input);
        expect(resp.status).to.equal(404);
        expect(usedFallback).to.be.false;
        expect(requests()).to.deep.equal([`${SOURCE}/library/page.html`]);
      });

      it(`loads ${input} from the Helix 6 API when its index is AEM-only`, async () => {
        await fetchLibrarySource(input, { skipRewrite: true });
        expect(requests()).to.deep.equal([`${SOURCE}/library/page.html`]);
      });
    });

    it('loads AEM items of an AEM-only index directly', async () => {
      const input = 'https://main--hlx6-library--org.aem.live/library/page.plain.html';
      const { usedFallback } = await fetchLibrarySource(input, { skipRewrite: true });
      expect(usedFallback).to.be.true;
      expect(calls.map(({ url }) => url)).to.deep.equal([input]);
    });

    it('loads DA items of an AEM-only index of a legacy site directly', async () => {
      const input = 'https://content.da.live/org/site/library/page';
      const { usedFallback } = await fetchLibrarySource(input, { skipRewrite: true });
      expect(usedFallback).to.be.true;
      expect(requests()).to.deep.equal([input]);
    });

    [401, 403, 429, 500].forEach((status) => {
      it(`does not fall back on a Helix 6 API ${status}`, async () => {
        respond = () => new Response('', { status });
        const { resp, usedFallback } = await fetchLibrarySource('https://main--hlx6-library--org.aem.live/library.json');
        expect(resp.status).to.equal(status);
        expect(usedFallback).to.be.false;
        expect(requests()).to.deep.equal([`${SOURCE}/library.json`]);
      });
    });

    [
      ['a network error', 'ping-offline', () => { throw new TypeError('Failed to fetch'); }],
      ['a 503', 'ping-503', () => new Response('', { status: 503 })],
    ].forEach(([label, site, ping]) => {
      it(`loads from DA Admin when the site check ends in ${label}, and stores no result`, async () => {
        window.fetch = async (url, opts) => {
          calls.push({ url, opts });
          return isPing(url) ? ping() : new Response('');
        };
        const { resp, usedFallback, contentUrl } = await fetchLibrarySource(`https://main--${site}--org.aem.live/library/page`);
        expect(resp.ok).to.be.true;
        expect(usedFallback).to.be.false;
        expect(contentUrl).to.equal(`https://content.da.live/org/${site}/library/page.html`);
        expect(requests()).to.deep.equal([`https://admin.da.live/source/org/${site}/library/page.html`]);
        expect(calls.some(({ url }) => isPing(url))).to.be.true;
        expect(localStorage.getItem('hlx6-upgrade') ?? '').to.not.include(site);
      });
    });
  });
});
