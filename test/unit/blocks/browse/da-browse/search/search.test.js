/* eslint-disable no-underscore-dangle */
import { expect } from '@esm-bundle/chai';
import { stub, spy, useFakeTimers } from 'sinon';
import { getMatchContext } from '../../../../../../blocks/browse/da-browse/search/utils.js';

// Setup for dynamic imports
const { setNx, getNx2Api, getPathPause } = await import('../../../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });
const { AEM_API, daFetch } = await getNx2Api();
const RATE_SITES = Array.from({ length: 20 }, (_, i) => `h6rate${i}`);

const { default: SearchEngine } = await import('../../../../../../blocks/browse/da-browse/search/search.js');

// nx2 api.js pings `/ping/{org}/{site}` to detect hlx6 before every source
// op and caches the result in a module-level closure. Pre-warm the cache
// (legacy unless the upgrade header is passed) so individual tests don't need
// to mock the ping in their fetch stubs and can keep one-fetch-per-call assertions.
async function primeHlx6Cache(orgSitePairs, headers = {}) {
  const tempStub = stub(window, 'fetch').callsFake(async () => new Response('', { status: 200, headers }));
  try {
    const { isHlx6 } = await getNx2Api();
    await Promise.all(orgSitePairs.map(([org, site]) => isHlx6(org, site)));
  } finally {
    tempStub.restore();
  }
}

const CONTENT = { filenameMatch: false, snippets: [{ text: 'old', matches: [] }] };

describe('SearchEngine', () => {
  let searchEngine;
  let fetchStub;

  before(async () => {
    await primeHlx6Cache([['myorg', 'mysite'], ['org', 'site']]);
    await primeHlx6Cache(
      [['h6org', 'h6site'], ...RATE_SITES.map((name) => ['h6org', name])],
      { 'x-api-upgrade-available': 'true' },
    );
  });

  beforeEach(() => {
    searchEngine = new SearchEngine();
    fetchStub = stub(window, 'fetch');
  });

  afterEach(() => {
    searchEngine.cancelSearch();
    fetchStub.restore();
  });

  describe('match context', () => {
    it('retains original casing and uses literal, case-aware matches', () => {
      const text = '<p>Old old OLD a.b aXb A.B</p>';
      const context = getMatchContext({ text, filename: 'old.html', term: 'old', caseSensitive: false });
      const snippet = context.snippets[0];
      expect(snippet.text).to.equal('<p>Old old OLD a.b aXb A.B');
      expect(snippet.matches.map(({ start, end }) => snippet.text.slice(start, end)))
        .to.deep.equal(['Old', 'old', 'OLD']);
      expect(context.filenameMatch).to.be.true;
      const sensitive = getMatchContext({ text, filename: 'OLD.html', term: 'old', caseSensitive: true });
      expect(sensitive.snippets[0].matches).to.have.length(1);
      expect(sensitive.filenameMatch).to.be.false;
      const literal = getMatchContext({ text, filename: 'aXb.html', term: 'a.b', caseSensitive: false });
      expect(literal.snippets[0].matches.map(({ start, end }) => text.slice(start, end)))
        .to.deep.equal(['a.b', 'A.B']);
      expect(literal.filenameMatch).to.be.false;
    });

    it('distinguishes filename-only matches and non-matching files', () => {
      expect(getMatchContext({ text: 'unrelated', filename: 'old.html', term: 'old', caseSensitive: true })).to.deep.equal({ filenameMatch: true, snippets: [], hasMore: false, moreCount: 0 });
      expect(getMatchContext({ text: 'unrelated', filename: 'other.html', term: 'old', caseSensitive: true })).to.deep.equal({ filenameMatch: false, snippets: [], hasMore: false, moreCount: 0 });
    });

    it('preserves Unicode source and its UTF-16 match offsets', () => {
      const text = 'A \u{1F600} old \u{1F600} B';
      const context = getMatchContext({
        text,
        filename: 'page.html',
        term: '\u{1F600}',
        caseSensitive: true,
      });
      const snippet = context.snippets[0];
      expect(snippet.text).to.equal(text);
      expect(snippet.matches).to.have.length(2);
      snippet.matches.forEach(({ start, end }) => {
        expect(end - start).to.equal(2);
        expect(snippet.text.slice(start, end)).to.equal('\u{1F600}');
      });
    });

    it('bounds retained source excerpts and keeps the first three windows and counts the rest', () => {
      const text = `${'x'.repeat(200)}needle`.repeat(12);
      const context = getMatchContext({ text, filename: 'page.html', term: 'needle', caseSensitive: true });
      expect(context.snippets).to.have.length(3);
      expect(context.hasMore).to.be.true;
      expect(context.moreCount).to.equal(9);
      context.snippets.forEach((snippet) => {
        expect(snippet.text.length).to.be.at.most(160);
        expect(snippet.text)
          .to.equal(text.slice(snippet.offset, snippet.offset + snippet.text.length));
        expect(snippet.truncatedStart).to.be.true;
        expect(snippet.truncatedEnd).to.be.true;
        expect(snippet.matches.map(({ start, end }) => snippet.text.slice(start, end)))
          .to.deep.equal(['needle']);
      });
      expect(JSON.stringify(context).length).to.be.lessThan(1000);
      const term = 'a'.repeat(500);
      const longMatch = getMatchContext({ text: term, filename: 'page.html', term, caseSensitive: true }).snippets[0];
      expect(longMatch.text.length).to.equal(160);
      expect(longMatch.matches).to.deep.equal([{ start: 0, end: 160 }]);
      expect(longMatch.truncatedEnd).to.be.true;
    });

    it('groups nearby matches without overlapping source windows', () => {
      const context = getMatchContext({ text: 'a'.repeat(1000), filename: 'page.html', term: 'a', caseSensitive: true });
      expect(context.snippets).to.have.length(3);
      expect(context.hasMore).to.be.true;
      context.snippets.forEach((snippet, index) => {
        expect(snippet.text.length).to.be.at.most(160);
        expect(snippet.matches).to.have.length(snippet.text.length);
        if (index) {
          const previous = context.snippets[index - 1];
          expect(snippet.offset).to.equal(previous.offset + previous.text.length);
        }
        snippet.matches.forEach(({ start, end }) => {
          expect(snippet.text.slice(start, end)).to.equal('a');
        });
      });
    });

    it('does not present the truncated tail of a previous match as unchanged context', () => {
      const term = 'a'.repeat(120);
      const context = getMatchContext({
        text: `b${term.repeat(3)}`,
        filename: 'page.html',
        term,
        caseSensitive: true,
      });
      expect(context.snippets).to.have.length(2);
      expect(context.snippets[0].matches).to.have.length(2);
      expect(context.snippets[1].offset).to.equal(241);
      expect(context.snippets[1].matches).to.deep.equal([{ start: 0, end: 120 }]);
    });

    it('does not expose failed source response bodies as match previews', async () => {
      const previous = globalThis.__crawlMock;
      const file = { path: '/org/site/page.html', name: 'page', ext: 'html' };
      stub(searchEngine, 'getSearchScope').resolves({ paths: ['/org/site'], files: [file] });
      globalThis.__crawlMock = ({ callback }) => ({ results: callback(file) });
      fetchStub.resolves(new Response('old', { status: 403 }));
      try {
        await searchEngine.getMatches('/org/site', 'old');
        expect(fetchStub.called).to.be.true;
        expect(searchEngine._items).to.deep.equal([]);
      } finally {
        globalThis.__crawlMock = previous;
      }
    });
  });

  describe('constructor', () => {
    it('initializes with default values', () => {
      const search = new SearchEngine();
      expect(search).to.be.instanceOf(EventTarget);
      expect(search).not.to.be.instanceOf(HTMLElement);
      expect(customElements.get('da-search')).to.equal(undefined);
      expect(search._items).to.deep.equal([]);
    });
  });

  describe('setDefault', () => {
    it('resets all state properties', () => {
      searchEngine._items = [{ path: '/test' }];

      searchEngine.setDefault();

      expect(searchEngine._items).to.deep.equal([]);
    });
  });

  describe('nav search support', () => {
    it('cancels the crawl and invalidates its callbacks', () => {
      const cancel = spy();
      searchEngine._cancelCrawl = cancel;
      searchEngine.cancelSearch();
      expect(cancel.calledOnce).to.be.true;
      expect(searchEngine._searchRun).to.equal(undefined);
    });

    it('does not start a crawl after cancellation during scope resolution', async () => {
      let finish;
      const scope = new Promise((resolve) => { finish = resolve; });
      stub(searchEngine, 'getSearchScope').returns(scope);
      const pending = searchEngine.getMatches('/org/site', 'term');
      searchEngine.cancelSearch();
      finish({ paths: [], files: [] });
      await pending;
      expect(searchEngine._cancelCrawl).to.equal(undefined);
      expect(searchEngine._items).to.deep.equal([]);
      expect(fetchStub.called).to.be.false;
    });
  });

  describe('updateList', () => {
    it('dispatches updated event with items', () => {
      const eventSpy = spy();
      searchEngine.addEventListener('updated', eventSpy);
      searchEngine._items = [{ path: '/test.html' }];

      searchEngine.updateList();

      expect(eventSpy.calledOnce).to.be.true;
      expect(eventSpy.firstCall.args[0].detail.items).to.deep.equal([{ path: '/test.html' }]);
    });

    it('event bubbles and is composed', () => {
      let eventDetails;
      searchEngine.addEventListener('updated', (e) => {
        eventDetails = { bubbles: e.bubbles, composed: e.composed };
      });

      searchEngine.updateList();

      expect(eventDetails.bubbles).to.be.true;
      expect(eventDetails.composed).to.be.true;
    });
  });

  describe('getSearchScope', () => {
    it('returns startPath for non-site folder (depth > 3)', async () => {
      const startPath = '/myorg/mysite/folder1/folder2';
      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal([startPath]);
      expect(result.files).to.deep.equal([]);
      expect(fetchStub.called).to.be.false;
    });

    it('returns startPath for non-site folder (depth < 3)', async () => {
      const startPath = '/myorg';
      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal([startPath]);
      expect(result.files).to.deep.equal([]);
      expect(fetchStub.called).to.be.false;
    });

    it('returns startPath when translate.json fetch fails', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({ ok: false });

      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal([startPath]);
      expect(result.files).to.deep.equal([]);
      expect(fetchStub.calledOnce).to.be.true;
      expect(fetchStub.firstCall.args[0]).to.include('/source/myorg/mysite/.da/translate.json');
    });

    it('returns startPath when no locales are configured', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({}),
      });

      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal([startPath]);
      expect(result.files).to.deep.equal([]);
    });

    it('returns startPath when browseItems is empty', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({
          languages: {
            data: [
              { locales: 'en, fr' },
            ],
          },
        }),
      });
      searchEngine.browseItems = [];

      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal([startPath]);
      expect(result.files).to.deep.equal([]);
    });

    it('filters out locale folders from paths', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({
          languages: {
            data: [
              { locales: 'en, fr, de' },
            ],
          },
        }),
      });
      searchEngine.browseItems = [
        { name: 'en', path: '/myorg/mysite/en' },
        { name: 'fr', path: '/myorg/mysite/fr' },
        { name: 'docs', path: '/myorg/mysite/docs' },
        { name: 'assets', path: '/myorg/mysite/assets' },
      ];

      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal([
        '/myorg/mysite/docs',
        '/myorg/mysite/assets',
      ]);
      expect(result.files).to.deep.equal([]);
    });

    it('filters out locale folders with leading slash', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({
          languages: {
            data: [
              { locales: '/en, /fr' },
            ],
          },
        }),
      });
      searchEngine.browseItems = [
        { name: 'en', path: '/myorg/mysite/en' },
        { name: 'fr', path: '/myorg/mysite/fr' },
        { name: 'content', path: '/myorg/mysite/content' },
      ];

      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal(['/myorg/mysite/content']);
      expect(result.files).to.deep.equal([]);
    });

    it('filters out langstore folder by default', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({
          languages: {
            data: [
              { locales: 'en' },
            ],
          },
        }),
      });
      searchEngine.browseItems = [
        { name: 'langstore', path: '/myorg/mysite/langstore' },
        { name: 'en', path: '/myorg/mysite/en' },
        { name: 'content', path: '/myorg/mysite/content' },
      ];

      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal(['/myorg/mysite/content']);
      expect(result.files).to.deep.equal([]);
    });

    it('separates files from paths', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({
          languages: {
            data: [
              { locales: 'en' },
            ],
          },
        }),
      });
      const file1 = { name: 'doc1', path: '/myorg/mysite/doc1.html', ext: 'html' };
      const file2 = { name: 'readme', path: '/myorg/mysite/readme.md', ext: 'md' };
      searchEngine.browseItems = [
        { name: 'en', path: '/myorg/mysite/en' },
        file1,
        { name: 'content', path: '/myorg/mysite/content' },
        file2,
      ];

      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal(['/myorg/mysite/content']);
      expect(result.files).to.deep.equal([file1, file2]);
    });

    it('handles multiple languages with comma-separated locales', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({
          languages: {
            data: [
              { locales: 'en, fr' },
              { locales: 'de, es, it' },
            ],
          },
        }),
      });
      searchEngine.browseItems = [
        { name: 'en', path: '/myorg/mysite/en' },
        { name: 'fr', path: '/myorg/mysite/fr' },
        { name: 'de', path: '/myorg/mysite/de' },
        { name: 'es', path: '/myorg/mysite/es' },
        { name: 'it', path: '/myorg/mysite/it' },
        { name: 'content', path: '/myorg/mysite/content' },
      ];

      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal(['/myorg/mysite/content']);
      expect(result.files).to.deep.equal([]);
    });

    it('handles locales with extra whitespace', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({
          languages: {
            data: [
              { locales: '  en  ,   fr   ' },
            ],
          },
        }),
      });
      searchEngine.browseItems = [
        { name: 'en', path: '/myorg/mysite/en' },
        { name: 'fr', path: '/myorg/mysite/fr' },
        { name: 'content', path: '/myorg/mysite/content' },
      ];

      const result = await searchEngine.getSearchScope(startPath);

      expect(result.paths).to.deep.equal(['/myorg/mysite/content']);
      expect(result.files).to.deep.equal([]);
    });

    it('handles undefined languages data', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({ languages: { data: undefined } }),
      });
      searchEngine.browseItems = [
        { name: 'content', path: '/myorg/mysite/content' },
      ];

      const result = await searchEngine.getSearchScope(startPath);

      // When languages.data is undefined, locales will only have DEFAULT_LOCALES (langstore)
      // Since 'content' is not in DEFAULT_LOCALES, it should be included in paths
      expect(result.paths).to.deep.equal(['/myorg/mysite/content']);
      expect(result.files).to.deep.equal([]);
    });

    it('handles missing locales property', async () => {
      const startPath = '/myorg/mysite';
      fetchStub.resolves({
        ok: true,
        json: async () => ({
          languages: {
            data: [
              { name: 'English' },
            ],
          },
        }),
      });
      searchEngine.browseItems = [
        { name: 'content', path: '/myorg/mysite/content' },
      ];

      const result = await searchEngine.getSearchScope(startPath);

      // When locales property is missing, only DEFAULT_LOCALES is used
      // Since 'content' is not in DEFAULT_LOCALES, it should be included in paths
      expect(result.paths).to.deep.equal(['/myorg/mysite/content']);
      expect(result.files).to.deep.equal([]);
    });
  });

  describe('browseItems property', () => {
    it('accepts and stores browseItems property', () => {
      const items = [
        { name: 'folder1', path: '/org/site/folder1' },
        { name: 'file1', path: '/org/site/file1.html', ext: 'html' },
      ];
      searchEngine.browseItems = items;

      expect(searchEngine.browseItems).to.equal(items);
    });

    it('defaults to undefined if not set', () => {
      expect(searchEngine.browseItems).to.be.undefined;
    });
  });

  describe('search', () => {
    beforeEach(() => {
      searchEngine.fullpath = '/org/site/folder';
      stub(searchEngine, 'getMatches').resolves();
    });

    it('sets term', async () => {
      await searchEngine.search('/org/site/folder', 'my search');

      expect(searchEngine._term).to.equal('my search');
    });

    it('calls getMatches with path and term', async () => {
      await searchEngine.search('/org/site/folder', 'test');

      expect(searchEngine.getMatches.calledOnce).to.be.true;
      expect(searchEngine.getMatches.firstCall.args).to.deep.equal(['/org/site/folder', 'test']);
    });
  });

  describe('case-aware replacement', () => {
    beforeEach(() => {
      searchEngine._term = 'old';
      searchEngine._items = [{ path: '/org/site/file.html', ext: 'html', matchContext: CONTENT }];
    });

    function mockSource(text, writes) {
      fetchStub.callsFake(async (href, opts) => {
        if (opts?.body) {
          const blob = opts.body instanceof Blob
            ? opts.body : [...opts.body.values()].find((value) => value instanceof Blob);
          writes.push({ href, blob });
          return new Response('', { status: 200 });
        }
        return new Response(text, { status: 200 });
      });
    }

    it('replaces literal case-insensitive matches and preserves replacement dollar characters', async () => {
      searchEngine._term = 'a.b';
      searchEngine.caseSensitive = false;
      const writes = [];
      mockSource('A.B a.b axb', writes);
      const result = await searchEngine.replaceMatches({ replacement: '$&' });
      expect(result).to.deep.equal({ replaced: 1, skipped: 0, errors: [] });
      expect(writes).to.have.length(1);
      expect(await writes[0].blob.text()).to.equal('$& $& axb');
    });

    it('respects match case and supports deliberately empty replacements', async () => {
      const writes = [];
      mockSource('OLD old', writes);
      const result = await searchEngine.replaceMatches({ replacement: '' });
      expect(result.replaced).to.equal(1);
      expect(await writes[0].blob.text()).to.equal('OLD ');
    });

    it('does not re-read or save filename-only matches', async () => {
      searchEngine._items = [
        { path: '/org/site/old.html', ext: 'html', matchContext: { filenameMatch: true, snippets: [] } },
      ];
      const writes = [];
      mockSource('old content', writes);
      const result = await searchEngine.replaceMatches({ replacement: 'new' });
      expect(result).to.deep.equal({ replaced: 0, skipped: 0, errors: [] });
      expect(fetchStub.called).to.be.false;
      expect(writes).to.have.length(0);
    });

    it('skips content matches whose text no longer matches', async () => {
      const writes = [];
      mockSource('unrelated content', writes);
      const result = await searchEngine.replaceMatches({ replacement: 'new' });
      expect(result).to.deep.equal({ replaced: 0, skipped: 1, errors: [] });
      expect(writes).to.have.length(0);
    });

    it('replaces in JSON and SVG sources', async () => {
      searchEngine._items = [
        { path: '/org/site/file.json', ext: 'json', matchContext: CONTENT },
        { path: '/org/site/file.svg', ext: 'svg', matchContext: CONTENT },
      ];
      const writes = [];
      mockSource('old', writes);
      const result = await searchEngine.replaceMatches({ replacement: 'new' });
      expect(result.replaced).to.equal(2);
      expect(await Promise.all(writes.map(({ blob }) => blob.text()))).to.deep.equal(['new', 'new']);
    });

    it('reports read and save failures and never saves an unreadable file', async () => {
      searchEngine._items = [
        { path: '/org/site/denied.html', ext: 'html', matchContext: CONTENT },
        { path: '/org/site/failing.html', ext: 'html', matchContext: CONTENT },
      ];
      const writes = [];
      fetchStub.callsFake(async (href, opts) => {
        if (opts?.body) {
          writes.push(href);
          return new Response('', { status: 500 });
        }
        return new Response('old', { status: href.includes('denied') ? 403 : 200 });
      });
      const result = await searchEngine.replaceMatches({ replacement: 'new' });
      expect(result.replaced).to.equal(0);
      expect(result.errors.map(({ error }) => error))
        .to.have.members(['Could not read file (403).', 'Could not save file (500).']);
      expect(writes).to.have.length(1);
      expect(writes[0]).to.contain('failing.html');
    });

    it('does not save when the search is cancelled while source is being read', async () => {
      let finish;
      let start;
      const started = new Promise((resolve) => { start = resolve; });
      const writes = [];
      fetchStub.callsFake(async (href, opts) => {
        if (opts?.body) {
          writes.push(href);
          return new Response('', { status: 200 });
        }
        return new Promise((resolve) => {
          finish = resolve;
          start();
        });
      });
      const pending = searchEngine.replaceMatches({ replacement: 'new' });
      await started;
      searchEngine.cancelSearch();
      finish(new Response('old', { status: 200 }));
      expect(await pending).to.deep.equal({ cancelled: true });
      expect(writes).to.have.length(0);
    });
  });

  describe('Helix 6 rate limit', () => {
    const tooMany = (seconds = 60) => new Response('', { status: 429, headers: { 'retry-after': `${seconds}` } });
    let clock;
    let site;
    let file;
    let previousCrawl;
    const crawlFile = (conf) => ({ results: conf.callback(file), getListErrors: () => [] });
    const sourceUrl = (name) => `${AEM_API}${site.replace('/h6org/', '/h6org/sites/')}/source/${name}`;
    const settle = async (promise) => {
      let outcome;
      promise.then(
        (value) => { outcome = { value }; },
        (error) => { outcome = { error }; },
      );
      while (!outcome) {
        // eslint-disable-next-line no-await-in-loop
        await clock.tickAsync(10000);
      }
      if (outcome.error) throw outcome.error;
      return outcome.value;
    };
    // Gets the site a 429 from another call, so it pauses for the given seconds.
    const pauseSite = async (seconds) => {
      fetchStub.callsFake(async () => tooMany(seconds));
      await daFetch({ url: sourceUrl('other.html'), maxWaitMs: 0 });
      fetchStub.resetHistory();
    };

    beforeEach(() => {
      site = `/h6org/${RATE_SITES.shift()}`;
      file = { path: `${site}/page.html`, name: 'page', ext: 'html' };
      clock = useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      previousCrawl = globalThis.__crawlMock;
      stub(searchEngine, 'getSearchScope').resolves({ paths: [site], files: [] });
    });

    afterEach(() => {
      clock.restore();
      globalThis.__crawlMock = previousCrawl;
    });

    it('reads files through the nx2 source and lists four folders at a time', async () => {
      const files = ['page', 'other'].map((name) => ({ path: `${site}/${name}.html`, name, ext: 'html' }));
      let crawlConf;
      globalThis.__crawlMock = (conf) => {
        crawlConf = conf;
        const results = Promise.all(files.map((f) => conf.callback(f)));
        return { results, getListErrors: () => [] };
      };
      fetchStub.callsFake(async () => new Response('old text', { status: 200 }));
      await settle(searchEngine.getMatches(site, 'old'));
      expect(fetchStub.args.map(([href]) => href))
        .to.have.members([sourceUrl('page.html'), sourceUrl('other.html')]);
      expect(crawlConf.concurrent).to.equal(4);
      expect(searchEngine._items.map((item) => item.path))
        .to.have.members(files.map((f) => f.path));
    });

    it('reads the translation config and says when the site stays busy', async () => {
      searchEngine.getSearchScope.restore();
      globalThis.__crawlMock = crawlFile;
      fetchStub.callsFake(async () => tooMany());
      let error;
      try {
        await settle(searchEngine.getMatches(site, 'old'));
      } catch (e) {
        error = e;
      }
      expect(fetchStub.firstCall.args[0]).to.equal(sourceUrl('.da/translate.json'));
      expect(fetchStub.callCount).to.equal(3);
      expect(error?.message).to.equal('Site busy, try again in a minute.');
    });

    it('reports a translation config that fails to fetch as failed, not busy', async () => {
      searchEngine.getSearchScope.restore();
      globalThis.__crawlMock = crawlFile;
      fetchStub.callsFake(async () => { throw new TypeError('Failed to fetch'); });
      let error;
      try {
        await settle(searchEngine.getMatches(site, 'old'));
      } catch (e) {
        error = e;
      }
      expect(fetchStub.callCount).to.equal(1);
      expect(error?.message).to.equal('Failed to fetch');
    });

    it('still searches the whole legacy site when its translation config gets a 429', async () => {
      searchEngine.getSearchScope.restore();
      let crawlConf;
      globalThis.__crawlMock = (conf) => {
        crawlConf = conf;
        return { results: Promise.resolve([]), getListErrors: () => [] };
      };
      fetchStub.callsFake(async () => tooMany());
      await settle(searchEngine.getMatches('/org/site', 'old'));
      expect(crawlConf.path).to.deep.equal(['/org/site']);
    });

    it('does not list a result twice when it resumes a half-listed folder', async () => {
      let crawls = 0;
      globalThis.__crawlMock = (conf) => {
        crawls += 1;
        const first = crawls === 1;
        return {
          results: conf.callback(file),
          getListErrors: () => (first ? [{ path: site, status: 429 }] : []),
        };
      };
      fetchStub.callsFake(async () => new Response('old text', { status: 200 }));
      await settle(searchEngine.getMatches(site, 'old'));
      await settle(searchEngine.resume());
      expect(crawls).to.equal(2);
      expect(searchEngine._items.map((item) => item.path)).to.deep.equal([file.path]);
    });

    it('pauses on a 429, says so and goes on', async () => {
      const details = [];
      searchEngine.addEventListener('updated', ({ detail }) => details.push(detail));
      globalThis.__crawlMock = crawlFile;
      fetchStub.onFirstCall().resolves(tooMany());
      fetchStub.onSecondCall().resolves(new Response('old text', { status: 200 }));
      const start = Date.now();
      await settle(searchEngine.getMatches(site, 'old'));
      expect(details.some((detail) => detail.pausedFor > 0)).to.be.true;
      expect(Date.now() - start).to.be.at.least(60000);
      expect(searchEngine._items).to.have.length(1);
      expect(searchEngine.unread).to.equal(undefined);
    });

    it('says the site is busy while it waits for a pause it did not start', async () => {
      await pauseSite(30);
      const details = [];
      searchEngine.addEventListener('updated', ({ detail }) => details.push(detail));
      globalThis.__crawlMock = crawlFile;
      fetchStub.resolves(new Response('old text', { status: 200 }));
      const start = Date.now();
      await settle(searchEngine.getMatches(site, 'old'));
      expect(details.some((detail) => detail.pausedFor > 0)).to.be.true;
      expect(Date.now() - start).to.be.at.least(30000);
      expect(searchEngine._items).to.have.length(1);
    });

    it('says the site is busy while a folder list waits out a 429', async () => {
      const { source } = await getNx2Api();
      const details = [];
      searchEngine.addEventListener('updated', ({ detail }) => details.push(detail));
      globalThis.__crawlMock = () => ({
        results: source.list(site).then(() => []),
        getListErrors: () => [],
      });
      fetchStub.onFirstCall().resolves(tooMany());
      fetchStub.onSecondCall().resolves(new Response('[]', { status: 200 }));
      await settle(searchEngine.getMatches(site, 'old'));
      expect(fetchStub.callCount).to.equal(2);
      expect(details.some((detail) => detail.pausedFor > 0)).to.be.true;
    });

    it('reports the files and folders it could not read', async () => {
      const details = [];
      searchEngine.addEventListener('updated', ({ detail }) => details.push(detail));
      globalThis.__crawlMock = (conf) => ({
        results: conf.callback(file),
        getListErrors: () => [{ path: `${site}/busy`, status: 429 }],
      });
      fetchStub.callsFake(async () => tooMany());
      await settle(searchEngine.getMatches(site, 'old'));
      expect(fetchStub.callCount).to.equal(3);
      expect(searchEngine.unread).to.deep.equal({ files: 1, folders: 1, busy: true });
      expect(details.at(-1).unread).to.deep.equal({ files: 1, folders: 1, busy: true });
    });

    it('reports files and folders that fail to fetch as unread, not busy', async () => {
      globalThis.__crawlMock = (conf) => ({
        results: conf.callback(file),
        getListErrors: () => [{ path: `${site}/offline`, status: 0 }],
      });
      fetchStub.callsFake(async () => { throw new TypeError('Failed to fetch'); });
      await settle(searchEngine.getMatches(site, 'old'));
      expect(fetchStub.callCount).to.equal(1);
      expect(searchEngine.unread).to.deep.equal({ files: 1, folders: 1, busy: false });
    });

    it('resumes with the files and folders it could not read', async () => {
      const deep = { path: `${site}/busy/deep.html`, name: 'deep', ext: 'html' };
      const crawled = [];
      globalThis.__crawlMock = (conf) => {
        crawled.push(conf.path);
        const first = crawled.length === 1;
        return {
          results: first ? conf.callback(file) : conf.callback(deep),
          getListErrors: () => (first ? [{ path: `${site}/busy`, status: 429 }] : []),
        };
      };
      let reads = 0;
      fetchStub.callsFake(async () => {
        reads += 1;
        return reads <= 3 ? tooMany() : new Response('old text', { status: 200 });
      });
      searchEngine._term = 'old';
      await settle(searchEngine.getMatches(site, 'old'));
      expect(searchEngine.unread).to.deep.equal({ files: 1, folders: 1, busy: true });
      await settle(searchEngine.resume());
      expect(crawled).to.deep.equal([[site], [`${site}/busy`]]);
      expect(searchEngine._items.map((item) => item.path)).to.have.members([file.path, deep.path]);
      expect(searchEngine.unread).to.equal(undefined);
    });

    it('stops waiting when the search is cancelled during a pause', async () => {
      await pauseSite(60);
      globalThis.__crawlMock = crawlFile;
      fetchStub.resolves(new Response('old text', { status: 200 }));
      const searching = searchEngine.getMatches(site, 'old');
      await clock.tickAsync(1000);
      searchEngine.cancelSearch();
      await settle(searching);
      await clock.tickAsync(60000);
      expect(fetchStub.called).to.be.false;
      expect(searchEngine._items).to.deep.equal([]);
      expect(searchEngine.unread).to.equal(undefined);
    });

    it('stops saying the site is busy once the search ends', async () => {
      globalThis.__crawlMock = crawlFile;
      fetchStub.resolves(new Response('old text', { status: 200 }));
      await settle(searchEngine.getMatches(site, 'old'));
      const details = [];
      searchEngine.addEventListener('updated', ({ detail }) => details.push(detail));
      await pauseSite(30);
      await clock.tickAsync(30000);
      expect(details).to.deep.equal([]);
    });

    it('says the site is busy while a resumed search waits', async () => {
      const deep = { path: `${site}/busy/deep.html`, name: 'deep', ext: 'html' };
      let crawls = 0;
      globalThis.__crawlMock = (conf) => {
        crawls += 1;
        const first = crawls === 1;
        return {
          results: first ? conf.callback(file) : conf.callback(deep),
          getListErrors: () => (first ? [{ path: `${site}/busy`, status: 429 }] : []),
        };
      };
      fetchStub.resolves(new Response('old text', { status: 200 }));
      await settle(searchEngine.getMatches(site, 'old'));
      await pauseSite(30);
      fetchStub.resolves(new Response('old text', { status: 200 }));
      const details = [];
      searchEngine.addEventListener('updated', ({ detail }) => details.push(detail));
      const start = Date.now();
      await settle(searchEngine.resume());
      expect(details.some((detail) => detail.pausedFor > 0)).to.be.true;
      expect(Date.now() - start).to.be.at.least(30000);
    });

    it('keeps legacy sites unpaced and reports files it could not read', async () => {
      const legacyFile = { path: '/org/site/page.html', name: 'page', ext: 'html' };
      searchEngine.getSearchScope.resolves({ paths: ['/org/site'], files: [] });
      let crawlConf;
      globalThis.__crawlMock = (conf) => {
        crawlConf = conf;
        return { results: conf.callback(legacyFile), getListErrors: () => [] };
      };
      fetchStub.resolves(new Response('', { status: 500 }));
      await searchEngine.getMatches('/org/site', 'old');
      expect(crawlConf.concurrent).to.equal(undefined);
      expect(fetchStub.callCount).to.equal(5);
      expect(searchEngine.unread).to.deep.equal({ files: 1, folders: 0, busy: false });
    });

    it('waits out a 429 on a replace read, then saves', async () => {
      const url = sourceUrl('page.html');
      searchEngine._pause = await getPathPause(site);
      searchEngine._term = 'old';
      searchEngine._items = [{ ...file, matchContext: CONTENT }];
      const requests = [];
      fetchStub.callsFake(async (href, opts) => {
        requests.push({ href, method: opts?.method ?? 'GET', body: opts?.body });
        if (opts?.body) return new Response('', { status: 200 });
        return requests.length === 1 ? tooMany() : new Response('old text', { status: 200 });
      });
      const start = Date.now();
      const result = await settle(searchEngine.replaceMatches({ replacement: 'new' }));
      expect(result).to.deep.equal({ replaced: 1, skipped: 0, errors: [] });
      expect(requests.map(({ href, method }) => [href, method])).to.deep.equal([
        [url, 'GET'], [url, 'GET'], [url, 'POST'],
      ]);
      expect(requests[2].body instanceof Blob).to.equal(true);
      expect(Date.now() - start).to.be.at.least(60000);
    });

    it('stops saying the site is busy once a replace ends', async () => {
      searchEngine._pause = await getPathPause(site);
      searchEngine._term = 'old';
      searchEngine._items = [{ ...file, matchContext: CONTENT }];
      fetchStub.callsFake(async (href, opts) => new Response(opts?.body ? '' : 'old text', { status: 200 }));
      await settle(searchEngine.replaceMatches({ replacement: 'new' }));
      const details = [];
      searchEngine.addEventListener('updated', ({ detail }) => details.push(detail));
      await pauseSite(30);
      await clock.tickAsync(30000);
      expect(details).to.deep.equal([]);
    });

    it('does not save after a cancel while the save waits for the site', async () => {
      searchEngine._pause = await getPathPause(site);
      searchEngine._term = 'old';
      searchEngine._items = [{ ...file, matchContext: CONTENT }];
      const posts = [];
      fetchStub.callsFake(async (href, opts) => {
        if (href.includes('other.html')) return tooMany();
        if (opts?.body) {
          posts.push(href);
          return new Response('', { status: 200 });
        }
        await daFetch({ url: sourceUrl('other.html'), maxWaitMs: 1000 });
        return new Response('old text', { status: 200 });
      });
      const replacing = searchEngine.replaceMatches({ replacement: 'new' });
      await clock.tickAsync(1000);
      searchEngine.cancelSearch();
      expect(await settle(replacing)).to.deep.equal({ cancelled: true });
      await clock.tickAsync(61000);
      expect(posts).to.deep.equal([]);
    });
  });

  describe('integration scenarios', () => {
    it('complete search flow updates state correctly', async () => {
      searchEngine.fullpath = '/org/site';
      stub(searchEngine, 'getMatches').callsFake(async () => {
        searchEngine._items = [
          { path: '/org/site/a.html', matchContext: CONTENT },
          { path: '/org/site/b.html', matchContext: CONTENT },
          { path: '/org/site/c.html', matchContext: CONTENT },
        ];
      });

      await searchEngine.search('/org/site', 'test');

      expect(searchEngine._term).to.equal('test');

      expect(searchEngine._items.length).to.equal(3);
    });

    it('handles search with no matches', async () => {
      stub(searchEngine, 'getMatches').callsFake(async () => {
        searchEngine._items = [];
      });

      await searchEngine.search('/org/site', 'nonexistent');

      expect(searchEngine._items).to.deep.equal([]);
    });
  });
});
