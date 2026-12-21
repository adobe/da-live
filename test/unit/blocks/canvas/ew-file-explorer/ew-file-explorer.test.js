/* eslint-disable no-underscore-dangle */
import { expect } from '@esm-bundle/chai';
import { sendKeys } from '@web/test-runner-commands';
import { setNx } from '../../../../../scripts/utils.js';
import { clearFolderCache } from '../../../../../blocks/canvas/ew-file-explorer/folder-cache.js';
import { CHAT_EVENT } from '../../../../fixtures/nx/utils/chat.js';
import { axAll, axFocused, axTree } from '../../../helpers/ax-tree.js';
import { treegridCalls } from '../../../../fixtures/nx2/blocks/shared/utils/treegrid-nav.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

function listUrl(fullpath) {
  const [, org, site, ...rest] = fullpath.split('/');
  const tail = rest.length ? `/${rest.join('/')}` : '/';
  return `https://admin.da.live/list/${org}/${site}${tail}`;
}

function mockFetch(listingsByFullpath) {
  const savedFetch = window.fetch;
  const calls = [];
  window.fetch = async (url) => {
    const s = String(url);
    calls.push(s);
    if (s.includes('/ping/')) return new Response('', { status: 200 });
    const match = Object.entries(listingsByFullpath).find(([fp]) => s === listUrl(fp));
    if (!match) return new Response('', { status: 404 });
    return new Response(JSON.stringify(match[1]), { status: 200 });
  };
  return { calls, restore: () => { window.fetch = savedFetch; } };
}

function holdFetch(listingsByFullpath, held) {
  const savedFetch = window.fetch;
  const pending = [];
  const released = [];
  window.fetch = async (url) => {
    const s = String(url);
    if (s.includes('/ping/')) return new Response('', { status: 200 });
    const match = Object.entries(listingsByFullpath).find(([fp]) => s === listUrl(fp));
    const respond = () => (match
      ? new Response(JSON.stringify(match[1]), { status: 200 })
      : new Response('', { status: 404 }));
    const isHeld = (fp) => held.some((p) => fp.startsWith(p))
      && !released.some((p) => fp.startsWith(p));
    if (!match || !isHeld(match[0])) return respond();
    return new Promise((resolve) => {
      pending.push({ fp: match[0], go: () => resolve(respond()) });
    });
  };
  const settle = () => new Promise((r) => { setTimeout(r, 20); });
  return {
    release: async (prefix) => {
      released.push(prefix);
      pending.filter((p) => p.fp.startsWith(prefix)).forEach((p) => {
        pending.splice(pending.indexOf(p), 1);
        p.go();
      });
      await settle();
    },
    settle,
    restore: () => { window.fetch = savedFetch; },
  };
}

async function withRealCss(el) {
  const cssText = await (await fetch('/blocks/canvas/ew-file-explorer/ew-file-explorer.css')).text();
  const realSheet = new CSSStyleSheet();
  realSheet.replaceSync(cssText);
  el.shadowRoot.adoptedStyleSheets = [...el.shadowRoot.adoptedStyleSheets, realSheet];
}

describe('EwFileExplorer', () => {
  let el;

  beforeEach(async () => {
    clearFolderCache();
    await import('../../../../../blocks/canvas/ew-file-explorer/ew-file-explorer.js');
    el = document.createElement('ew-file-explorer');
    document.body.appendChild(el);
    await el.updateComplete;
  });

  afterEach(() => { el.remove(); });

  describe('chat turn completion', () => {
    it('refreshes cached folders, including collapsed folders, without changing expansion or selection', async () => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
      el._cache = { '/org/site': [], '/org/site/sub': [] };
      el._expanded = new Set(['org/site']);
      el._selectedPath = 'org/site/current';
      const listings = {
        '/org/site': [{ name: 'sub', path: '/org/site/sub' }],
        '/org/site/sub': [{ name: 'new.html', path: '/org/site/sub/new.html', ext: 'html' }],
      };
      const net = holdFetch(listings, ['/org/site']);
      try {
        document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail: { org: 'org', site: 'site', path: 'another/page', status: 'completed' } }));
        await net.settle();
        await net.release('/org/site');
        expect(el._cache).to.deep.equal(listings);
        expect([...el._expanded]).to.deep.equal(['org/site']);
        expect(el._selectedPath).to.equal('org/site/current');
      } finally {
        net.restore();
      }
    });

    it('ignores other sites and stops listening when disconnected', () => {
      el._org = 'org';
      el._site = 'site';
      let refreshes = 0;
      el._refreshFolders = () => { refreshes += 1; };
      const completeTurn = (detail) => {
        document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail }));
      };
      completeTurn({ org: 'other', site: 'site' });
      completeTurn({ org: 'org', site: 'other' });
      completeTurn(undefined);
      expect(refreshes).to.equal(0);
      completeTurn({ org: 'org', site: 'site' });
      expect(refreshes).to.equal(1);
      el.remove();
      completeTurn({ org: 'org', site: 'site' });
      expect(refreshes).to.equal(1);
    });

    it('restarts active search and category filtering with a fresh crawl', async () => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
      el._cache = {};
      el._category = 'page';
      el._searchTerm = 'new';
      const oldEntry = el._getCrawlEntry();
      let cancelled = false;
      oldEntry.cancelCrawl = () => { cancelled = true; };
      globalThis.__crawlMock = ({ callback }) => {
        callback({ name: 'new.html', path: '/org/site/new.html', ext: 'html' });
        return { results: Promise.resolve([]) };
      };
      try {
        document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail: { org: 'org', site: 'site' } }));
        await el.updateComplete;
        expect(cancelled).to.be.true;
        expect(el._searchResults.map((file) => file.name)).to.deep.equal(['new.html']);
        expect(el._matchingFolders.has('org/site')).to.be.true;
        expect(el._category).to.equal('page');
        expect(el._searchTerm).to.equal('new');
      } finally {
        delete globalThis.__crawlMock;
      }
    });
  });

  ['tree', 'search'].forEach((view) => {
    describe(`${view} file selection`, () => {
      beforeEach(async () => {
        const items = [
          { name: 'example', path: '/org/site/example' },
          ...['html', 'json', 'png'].map((ext) => ({ name: `example.${ext}`, path: `/org/site/example.${ext}`, ext })),
          { name: 'other.html', path: '/org/site/other.html', ext: 'html' },
        ];
        el._org = 'org';
        el._site = 'site';
        el._treeRoot = '/org/site';
        el._cache = { '/org/site': items };
        el._expanded = new Set(['org/site']);
        el._selectedPath = 'org/site/example';
        if (view === 'search') {
          el._searchTerm = 'example';
          el._searchResults = items.filter((item) => item.ext);
        }
        await el.updateComplete;
      });

      it('highlights only the open HTML page, not same-name files or folders', () => {
        const selected = [...el.shadowRoot.querySelectorAll('[role="row"].selected')];
        expect(selected).to.have.length(1);
        expect(selected[0].querySelector('.label').textContent.trim()).to.equal('example.html');
        if (view === 'tree') {
          expect(el.shadowRoot.querySelectorAll('[aria-selected="true"]')).to.have.length(1);
        }
      });

      it('does not highlight a same-name page in a different folder', async () => {
        el._selectedPath = 'org/site/elsewhere/example';
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('[role="row"].selected')).to.be.null;
      });

      it('updates the highlight when the open page changes', async () => {
        el._onHashChange({ org: 'org', site: 'site', path: 'other' });
        await el.updateComplete;
        const selected = [...el.shadowRoot.querySelectorAll('[role="row"].selected')];
        expect(selected).to.have.length(1);
        expect(selected[0].querySelector('.label').textContent.trim()).to.equal('other.html');
      });

      it('does not highlight any file when no page is open', async () => {
        el._selectedPath = undefined;
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('[role="row"].selected')).to.be.null;
      });
    });
  });

  it('handles shared search input with consumer debounce and clears pending searches', async () => {
    el._org = 'org';
    el._site = 'site';
    el._treeRoot = '/org/site';
    await el.updateComplete;
    const field = el.shadowRoot.querySelector('nx-search');
    const searches = [];
    let warmed = false;
    el._runSearch = (term) => searches.push(term);
    el._warmCrawl = () => { warmed = true; };
    field.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(warmed).to.be.true;
    field.value = '  plan  ';
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
    expect(el._searchTerm).to.equal('plan');
    expect(searches).to.deep.equal([]);
    await new Promise((resolve) => { setTimeout(resolve, 250); });
    expect(searches).to.deep.equal(['plan']);
    field.value = 'pending';
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
    field.value = '';
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
    expect(el._searchTerm).to.equal('');
    await new Promise((resolve) => { setTimeout(resolve, 250); });
    expect(searches).to.deep.equal(['plan']);
  });

  describe('_refreshPath', () => {
    beforeEach(() => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
    });

    it('fetches and caches the target, marking it expanded', async () => {
      el._cache = { '/org/site': [{ name: 'a', path: '/org/site/a' }] };
      el._expanded = new Set(['org/site']);

      const { calls, restore } = mockFetch({ '/org/site/a': [{ name: 'b.html', path: '/org/site/a/b.html', ext: 'html' }] });

      let ok;
      try {
        ok = await el._refreshPath('/org/site/a');
      } finally {
        restore();
      }

      expect(ok).to.be.true;
      expect(el._cache['/org/site/a']).to.deep.equal([
        { name: 'b.html', path: '/org/site/a/b.html', ext: 'html' },
      ]);
      expect(el._expanded.has('org/site/a')).to.be.true;
      expect(calls.filter((c) => c.includes('/list/'))).to.have.length(1);
    });

    it('marks the target expanded even if it was collapsed before the refresh', async () => {
      el._cache = { '/org/site': [{ name: 'a', path: '/org/site/a' }] };
      el._expanded = new Set(['org/site']);

      const { restore } = mockFetch({ '/org/site/a': [] });

      try {
        await el._refreshPath('/org/site/a');
      } finally {
        restore();
      }

      expect(el._expanded.has('org/site')).to.be.true;
      expect(el._expanded.has('org/site/a')).to.be.true;
    });

    it('returns false and leaves cache untouched when the fetch fails', async () => {
      el._cache = { '/org/site': [] };
      el._expanded = new Set(['org/site']);

      const savedFetch = window.fetch;
      window.fetch = async (url) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        return new Response('', { status: 500 });
      };

      let ok;
      try {
        ok = await el._refreshPath('/org/site/missing');
      } finally {
        window.fetch = savedFetch;
      }

      expect(ok).to.be.false;
      expect(el._cache['/org/site/missing']).to.be.undefined;
    });
  });

  describe('_expandToPath', () => {
    beforeEach(() => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
    });

    it('expands and loads ancestors between the root and the new path', async () => {
      el._cache = { '/org/site': [] };
      el._expanded = new Set(['org/site']);

      const { calls, restore } = mockFetch({ '/org/site/a': [{ name: 'b', path: '/org/site/a/b' }] });

      try {
        await el._expandToPath('a/b');
      } finally {
        restore();
      }

      expect(el._cache['/org/site/a']).to.deep.equal([{ name: 'b', path: '/org/site/a/b' }]);
      expect(el._expanded.has('org/site/a')).to.be.true;
      expect(calls.filter((c) => c.includes('/list/'))).to.have.length(1);
    });

    it('resets to "Not permitted" when the parent folder fetch fails', async () => {
      el._cache = { '/org/site': [] };
      el._expanded = new Set(['org/site']);

      const savedFetch = window.fetch;
      window.fetch = async (url) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        return new Response('', { status: 500 });
      };

      try {
        await el._expandToPath('a/b');
      } finally {
        window.fetch = savedFetch;
      }

      expect(el._error).to.equal('Not permitted');
      expect(el._treeRoot).to.be.null;
    });
  });

  describe('stale loads after a site change', () => {
    const A = {
      '/a/site': [{ name: 'sub', path: '/a/site/sub' }],
      '/a/site/sub': [{ name: 'x.html', path: '/a/site/sub/x.html', ext: 'html' }],
    };
    const B = { '/b/site': [{ name: 'y.html', path: '/b/site/y.html', ext: 'html' }] };
    const keys = () => Object.keys(el._cache);
    let net;

    afterEach(() => net?.restore());

    it('ignores a slow initial load from the previous site', async () => {
      net = holdFetch({ ...A, ...B }, ['/a/']);
      el._onHashChange({ org: 'a', site: 'site', path: 'sub/x' });
      el._onHashChange({ org: 'b', site: 'site', path: 'y' });
      await net.settle();
      await net.release('/a/');

      expect(el._treeRoot).to.equal('/b/site');
      expect(keys()).to.deep.equal(['/b/site']);
      expect([...el._expanded]).to.deep.equal(['b/site']);
      expect(el._loading).to.be.false;
    });

    it('keeps the new site loading while a previous site load finishes', async () => {
      net = holdFetch({ ...A, ...B }, ['/a/', '/b/']);
      el._onHashChange({ org: 'a', site: 'site', path: 'sub/x' });
      el._onHashChange({ org: 'b', site: 'site', path: 'y' });
      await net.release('/a/');

      expect(el._loading).to.be.true;
      expect(el._treeRoot).to.equal(null);
      await net.release('/b/');
      expect(el._treeRoot).to.equal('/b/site');
    });

    it('ignores folder loads, refreshes, agent updates and chat completions from the previous site', async () => {
      net = holdFetch({ ...A, ...B }, ['/a/site/sub']);
      el._onHashChange({ org: 'a', site: 'site' });
      await net.settle();
      el._expandToPath('sub/x');
      el._loadAndExpand('a/site/sub');
      el._refreshPath('/a/site/sub');
      el._cache = { ...el._cache, '/a/site/sub': [] };
      document.dispatchEvent(new CustomEvent(CHAT_EVENT.AGENT_CHANGE, { detail: { scope: 'file', paths: ['/a/site/sub'] } }));
      document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail: { org: 'a', site: 'site' } }));
      el._onHashChange({ org: 'b', site: 'site' });
      await net.settle();
      await net.release('/a/');

      expect(keys()).to.deep.equal(['/b/site']);
      expect([...el._expanded]).to.deep.equal(['b/site']);
      expect(el._loading).to.be.false;
    });
  });

  describe('_onRefreshClick', () => {
    it('refreshes the tree root and every expanded folder', async () => {
      el._treeRoot = '/org/site';
      el._expanded = new Set(['org/site', 'org/site/a']);

      const calls = [];
      el._refreshPath = async (fp) => {
        calls.push(fp);
        return true;
      };

      await el._onRefreshClick();

      expect(calls.sort()).to.deep.equal(['/org/site', '/org/site/a'].sort());
    });

    it('sets _refreshing while the operation is in flight and clears it after', async () => {
      el._treeRoot = '/org/site';
      el._expanded = new Set();

      let sawRefreshing = false;
      el._refreshPath = async () => {
        sawRefreshing = el._refreshing;
        return true;
      };

      await el._onRefreshClick();

      expect(sawRefreshing).to.be.true;
      expect(el._refreshing).to.be.false;
    });

    it('disables the header button and shows a spinner while refreshing, restores both after', async () => {
      el._treeRoot = '/org/site';
      el._expanded = new Set();

      const btn = el.getHeaderActions();

      let sawDisabled = false;
      let sawSpinner = false;
      el._refreshPath = async () => {
        sawDisabled = btn.disabled;
        sawSpinner = !!btn.querySelector('.nx-loading-spinner');
        return true;
      };

      await el._onRefreshClick();

      expect(sawDisabled).to.be.true;
      expect(sawSpinner).to.be.true;
      expect(btn.disabled).to.be.false;
      expect(btn.querySelector('.nx-loading-spinner')).to.be.null;
      expect(btn.querySelector('svg')).to.exist;
    });
  });

  describe('getHeaderActions', () => {
    it('returns the same cached button node on repeated calls', () => {
      const first = el.getHeaderActions();
      const second = el.getHeaderActions();

      expect(first).to.equal(second);
      expect(first.tagName).to.equal('BUTTON');
      expect(first.className).to.equal('nx-action-btn-icon nx-btn-sm');
    });

    it('clicking the returned button invokes _onRefreshClick', () => {
      const btn = el.getHeaderActions();

      let called = false;
      el._onRefreshClick = () => { called = true; };

      btn.click();

      expect(called).to.be.true;
    });
  });

  describe('create-page dialog', () => {
    beforeEach(() => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
    });

    describe('_openCreateDialog / _closeCreateDialog', () => {
      it('opens with the folder path, closes back to null', () => {
        const item = { type: 'directory', path: '/org/site/a', name: 'a' };
        const e = { stopPropagation: () => { }, preventDefault: () => { } };

        el._openCreateDialog(e, item);
        expect(el._createDialog).to.deep.equal({ folder: '/org/site/a', saving: false, error: null });

        el._closeCreateDialog();
        expect(el._createDialog).to.be.null;
      });
    });

    // Name validation/sanitization is covered by da-name-dialog's own test suite —
    // _handleCreateSubmit only ever receives an already-valid, sanitized name via
    // the da-name-submit event's detail.
    describe('_handleCreateSubmit', () => {
      it('creates the page and refreshes the folder on success', async () => {
        el._createDialog = { folder: '/org/site/a', saving: false, error: null };

        const fetchCalls = [];
        const savedFetch = window.fetch;
        window.fetch = async (url, opts) => {
          if (String(url).includes('/ping/')) return new Response('', { status: 200 });
          const body = opts?.body instanceof FormData ? opts.body.get('data') : opts?.body;
          const bodyText = body && typeof body.text === 'function' ? await body.text() : body;
          fetchCalls.push({ url: String(url), method: opts?.method, bodyText });
          return new Response('ok', { status: 200 });
        };

        let refreshedPath;
        el._refreshPath = async (fp) => {
          refreshedPath = fp;
          return true;
        };

        try {
          await el._handleCreateSubmit({ detail: { name: 'my-new-page' } });
        } finally {
          window.fetch = savedFetch;
        }

        expect(fetchCalls).to.have.length(1);
        expect(fetchCalls[0].url).to.equal('https://admin.da.live/source/org/site/a/my-new-page.html');
        expect(fetchCalls[0].method).to.equal('POST');
        expect(fetchCalls[0].bodyText).to.equal(
          '<body><header></header><main><div></div></main><footer></footer></body>',
        );
        expect(refreshedPath).to.equal('/org/site/a');
        expect(el._createDialog).to.be.null;
      });

      it('shows an inline error and keeps the dialog open when save fails', async () => {
        el._createDialog = { folder: '/org/site/a', saving: false, error: null };

        const savedFetch = window.fetch;
        window.fetch = async (url) => {
          if (String(url).includes('/ping/')) return new Response('', { status: 200 });
          return new Response('', { status: 500 });
        };

        let refreshCalled = false;
        el._refreshPath = async () => {
          refreshCalled = true;
          return true;
        };

        try {
          await el._handleCreateSubmit({ detail: { name: 'my-page' } });
        } finally {
          window.fetch = savedFetch;
        }

        expect(el._createDialog.error).to.be.a('string').and.not.empty;
        expect(el._createDialog.folder).to.equal('/org/site/a');
        expect(refreshCalled).to.be.false;
      });

      it('refreshes the folder and navigates to the new page when openAfter is true', async () => {
        // Regression: _expandToPath (run by the hash-change handler that fires
        // once the hash below is set) only re-fetches a folder that isn't
        // already cached — the folder you create in almost always already is
        // — so the refresh here must not be skipped in favor of relying on
        // that side effect, or the new page silently never appears.
        el._createDialog = { folder: '/org/site/a', saving: false, error: null };
        el._org = 'org';
        el._site = 'site';

        const savedFetch = window.fetch;
        window.fetch = async (url) => {
          if (String(url).includes('/ping/')) return new Response('', { status: 200 });
          return new Response('ok', { status: 200 });
        };

        let refreshedPath;
        el._refreshPath = async (fp) => {
          refreshedPath = fp;
          return true;
        };
        const savedHash = window.location.hash;

        try {
          await el._handleCreateSubmit({ detail: { name: 'my-new-page', openAfter: true } });

          expect(refreshedPath).to.equal('/org/site/a');
          expect(window.location.hash).to.equal('#/org/site/a/my-new-page');
          expect(el._createDialog).to.be.null;
        } finally {
          window.fetch = savedFetch;
          window.location.hash = savedHash;
        }
      });
    });
  });

  describe('_warmCrawl', () => {
    it('starts the crawl when a tree root is loaded', () => {
      el._treeRoot = '/org/site';
      let called = false;
      el._getCrawlEntry = () => { called = true; };

      el._warmCrawl();

      expect(called).to.be.true;
    });

    it('does nothing before a tree root is loaded', () => {
      el._treeRoot = null;
      let called = false;
      el._getCrawlEntry = () => { called = true; };

      el._warmCrawl();

      expect(called).to.be.false;
    });
  });

  describe('_runSearch category filter', () => {
    beforeEach(() => {
      el._treeRoot = '/org/site';
      el._crawlCache = {
        '/org/site': {
          files: [
            { name: 'foo.html', path: '/org/site/foo.html', ext: 'html' },
            { name: 'foo-data.json', path: '/org/site/foo-data.json', ext: 'json' },
            { name: 'foo-cta.html', path: '/org/site/fragments/foo-cta.html', ext: 'html' },
          ],
          done: true,
          listeners: new Set(),
        },
      };
    });

    it('matches on name only when category is "all"', () => {
      el._category = 'all';
      el._runSearch('foo');
      expect(el._searchResults.map((f) => f.name).sort()).to.deep.equal(
        ['foo-cta.html', 'foo-data.json', 'foo.html'].sort(),
      );
    });

    it('narrows to pages, excluding files under a fragments folder', () => {
      el._category = 'page';
      el._runSearch('foo');
      expect(el._searchResults.map((f) => f.name)).to.deep.equal(['foo.html']);
    });

    it('narrows to sheets', () => {
      el._category = 'sheet';
      el._runSearch('foo');
      expect(el._searchResults.map((f) => f.name)).to.deep.equal(['foo-data.json']);
    });

    it('narrows to fragments', () => {
      el._category = 'fragment';
      el._runSearch('foo');
      expect(el._searchResults.map((f) => f.name)).to.deep.equal(['foo-cta.html']);
    });

    it('accumulates matches across crawl flushes instead of losing earlier ones', () => {
      const entry = el._crawlCache['/org/site'];
      entry.done = false;
      el._category = 'all';

      el._runSearch('foo');
      expect(el._searchResults.map((f) => f.name).sort()).to.deep.equal(
        ['foo-cta.html', 'foo-data.json', 'foo.html'].sort(),
      );

      entry.files.push({ name: 'foo2.html', path: '/org/site/foo2.html', ext: 'html' });
      entry.files.push({ name: 'bar.html', path: '/org/site/bar.html', ext: 'html' });
      entry.listeners.forEach((fn) => fn());

      expect(el._searchResults.map((f) => f.name).sort()).to.deep.equal(
        ['foo-cta.html', 'foo-data.json', 'foo.html', 'foo2.html'].sort(),
      );
    });
  });

  describe('_onCategoryChange', () => {
    beforeEach(() => {
      el._treeRoot = '/org/site';
      el._crawlCache = {
        '/org/site': {
          files: [
            { name: 'foo.html', path: '/org/site/foo.html', ext: 'html' },
            { name: 'foo-data.json', path: '/org/site/foo-data.json', ext: 'json' },
            { name: 'bar.json', path: '/org/site/sub/bar.json', ext: 'json' },
          ],
          done: true,
          listeners: new Set(),
        },
      };
    });

    it('re-runs the search against the active term', () => {
      el._searchTerm = 'foo';
      el._category = 'all';

      el._onCategoryChange({ detail: { value: 'sheet' } });

      expect(el._category).to.equal('sheet');
      expect(el._searchResults.map((f) => f.name)).to.deep.equal(['foo-data.json']);
    });

    it('kicks off the crawl and builds matching folders even with no active search term', () => {
      el._searchTerm = '';
      el._category = 'all';

      el._onCategoryChange({ detail: { value: 'sheet' } });

      expect(el._category).to.equal('sheet');
      expect(el._searchResults).to.not.exist;
      expect(el._categoryCrawling).to.be.false;
      expect([...el._matchingFolders].sort()).to.deep.equal(['org', 'org/site', 'org/site/sub']);
    });

    it('resets crawl state when the category goes back to "all"', () => {
      el._onCategoryChange({ detail: { value: 'sheet' } });
      expect(el._matchingFolders).to.exist;

      el._onCategoryChange({ detail: { value: 'all' } });

      expect(el._matchingFolders).to.be.null;
      expect(el._categoryCrawling).to.be.false;
    });

    it('accumulates matching folders across crawl flushes instead of losing earlier ones', () => {
      const entry = el._crawlCache['/org/site'];
      entry.done = false;

      el._onCategoryChange({ detail: { value: 'sheet' } });
      expect([...el._matchingFolders].sort()).to.deep.equal(['org', 'org/site', 'org/site/sub']);

      entry.files.push({ name: 'baz.json', path: '/org/site/other/baz.json', ext: 'json' });
      entry.listeners.forEach((fn) => fn());

      expect([...el._matchingFolders].sort()).to.deep.equal(
        ['org', 'org/site', 'org/site/other', 'org/site/sub'],
      );
    });
  });

  describe('_onItemClick', () => {
    let opened;
    let savedOpen;
    let savedHash;
    const confs = ['/org/site/forms=https://da.live/form#'];

    beforeEach(() => {
      opened = [];
      savedOpen = window.open;
      savedHash = window.location.hash;
      window.open = (url) => { opened.push(url); };
      el._org = 'org';
      el._site = 'site';
      el._editorContext = { editorConfs: confs };
    });

    afterEach(() => {
      window.open = savedOpen;
      window.location.hash = savedHash;
    });

    it('opens a page in a form editor folder in the form editor', () => {
      el._onItemClick({ name: 'doc', path: '/org/site/forms/doc.html', ext: 'html' });
      expect(opened).to.deep.equal(['https://da.live/form#/org/site/forms/doc']);
    });

    it('opens other pages in the canvas', () => {
      el._onItemClick({ name: 'page', path: '/org/site/blog/page.html', ext: 'html' });
      expect(opened).to.deep.equal([]);
      expect(window.location.hash).to.equal('#/org/site/blog/page');
    });

    it('opens .json in a form editor folder in the form editor', () => {
      el._onItemClick({ name: 'doc', path: '/org/site/forms/doc.json', ext: 'json' });
      expect(opened).to.deep.equal(['https://da.live/form#/org/site/forms/doc']);
    });

    it('opens other .json files in the sheet editor', () => {
      el._onItemClick({ name: 'data', path: '/org/site/blog/data.json', ext: 'json' });
      expect(opened).to.deep.equal(['/sheet#/org/site/blog/data']);
    });

    it('shows file rows only after the editor rules load', async () => {
      const net = mockFetch({ '/org/site': [{ name: 'doc.html', path: '/org/site/forms/doc.html', ext: 'html' }] });
      let resolveContext;
      el._editorContext = undefined;
      el._loadEditorContext = () => new Promise((r) => { resolveContext = r; });
      try {
        const load = el._loadFromLeaves('org', 'site');
        await new Promise((r) => { setTimeout(r, 20); });
        expect(el._treeRoot).to.equal(null);

        resolveContext({ editorConfs: confs });
        await load;
      } finally {
        net.restore();
      }
      expect(el._treeRoot).to.equal('/org/site');
      el._onItemClick({ name: 'doc', path: '/org/site/forms/doc.html', ext: 'html' });
      expect(opened).to.deep.equal(['https://da.live/form#/org/site/forms/doc']);
    });
  });

  describe('_rowTitle', () => {
    it('shows the AEM URL for a page', () => {
      const title = el._rowTitle({ path: '/org/site/blog/foo.html', ext: 'html' });
      expect(title).to.equal('https://main--site--org.aem.page/blog/foo');
    });

    it('shows the AEM URL for a sheet', () => {
      const title = el._rowTitle({ path: '/org/site/blog/data.json', ext: 'json' });
      expect(title).to.equal('https://main--site--org.aem.page/blog/data.json');
    });

    it('is empty for a directory', () => {
      expect(el._rowTitle({ path: '/org/site/blog' })).to.equal('');
    });

    it('is empty for a non-copyable file', () => {
      expect(el._rowTitle({ path: '/org/site/a.png', ext: 'png' })).to.equal('');
    });
  });

  describe('_relativeParentPath', () => {
    it('omits the org/site root prefix', () => {
      el._treeRoot = '/org/site';
      const path = el._relativeParentPath({ path: '/org/site/blog/foo.html' });
      expect(path).to.equal('blog');
    });

    it('returns an empty string for a file directly in the root', () => {
      el._treeRoot = '/org/site';
      const path = el._relativeParentPath({ path: '/org/site/foo.html' });
      expect(path).to.equal('');
    });

    it('omits a deeper, permission-scoped root prefix', () => {
      el._treeRoot = '/org/site/a/b';
      const path = el._relativeParentPath({ path: '/org/site/a/b/c/foo.html' });
      expect(path).to.equal('c');
    });
  });

  describe('_buildMatchingFolders', () => {
    it('collects every ancestor folder pathKey of a matching file', () => {
      el._category = 'sheet';
      const folders = el._buildMatchingFolders([
        { name: 'foo.html', path: '/org/site/foo.html', ext: 'html' },
        { name: 'bar.json', path: '/org/site/a/b/bar.json', ext: 'json' },
      ]);
      expect([...folders].sort()).to.deep.equal(['org', 'org/site', 'org/site/a', 'org/site/a/b']);
    });
  });

  describe('_visibleChildren', () => {
    const children = [
      { type: 'directory', name: 'sub', path: '/org/site/sub', pathKey: 'org/site/sub', children: [] },
      { type: 'file', name: 'a.html', path: '/org/site/a.html', pathKey: 'org/site/a.html', ext: 'html' },
      { type: 'file', name: 'a.json', path: '/org/site/a.json', pathKey: 'org/site/a.json', ext: 'json' },
      {
        type: 'file',
        name: 'b.html',
        path: '/org/site/fragments/b.html',
        pathKey: 'org/site/fragments/b.html',
        ext: 'html',
      },
    ];

    it('returns everything when category is "all"', () => {
      el._category = 'all';
      expect(el._visibleChildren(children)).to.deep.equal(children);
    });

    it('hides folders while no crawl data is available yet, narrowing files regardless', () => {
      el._category = 'sheet';
      el._matchingFolders = null;
      expect(el._visibleChildren(children).map((c) => c.name)).to.deep.equal(['a.json']);
    });

    it('hides a folder once the crawl proves it has no matching descendant', () => {
      el._category = 'sheet';
      el._matchingFolders = new Set();
      expect(el._visibleChildren(children).map((c) => c.name)).to.deep.equal(['a.json']);
    });

    it('keeps a folder once the crawl proves it contains a matching descendant', () => {
      el._category = 'fragment';
      el._matchingFolders = new Set(['org/site/fragments']);
      expect(el._visibleChildren(children).map((c) => c.name)).to.deep.equal(['b.html']);
    });

    it('keeps a directory child whose own pathKey is proven to contain a match', () => {
      el._category = 'page';
      el._matchingFolders = new Set(['org/site/sub']);
      expect(el._visibleChildren(children).map((c) => c.name)).to.deep.equal(['sub', 'a.html']);
    });
  });

  describe('category persistence across hash changes', () => {
    it('resets to "all" when the org/site root changes', () => {
      el._org = 'org';
      el._site = 'site';
      el._category = 'sheet';
      el._loadFromLeaves = async () => { };

      el._onHashChange({ org: 'org', site: 'other-site', path: '' });

      expect(el._category).to.equal('all');
    });

    it('resets to "all" when navigating away from a site', () => {
      el._org = 'org';
      el._site = 'site';
      el._category = 'sheet';

      el._onHashChange({ org: '', site: '', path: '' });

      expect(el._category).to.equal('all');
    });
  });

  describe('.action-btn row controls', () => {
    beforeEach(async () => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
      el._cache = { '/org/site': [{ name: 'a', path: '/org/site/a' }] };
      el._expanded = new Set(['org/site']);
      await el.updateComplete;
    });

    it('is hidden by default', async () => {
      await withRealCss(el);

      const firstRow = el.shadowRoot.querySelector('[role="row"]');
      const btn = firstRow.querySelector('.action-btn');
      expect(getComputedStyle(btn).visibility).to.equal('hidden');
    });

    it('becomes visible when the row itself receives real focus, and hides again on blur', async () => {
      await withRealCss(el);

      const firstRow = el.shadowRoot.querySelector('[role="row"]');
      const btn = firstRow.querySelector('.action-btn');
      expect(getComputedStyle(btn).visibility).to.equal('hidden');

      firstRow.focus();
      expect(getComputedStyle(btn).visibility).to.equal('visible');

      firstRow.blur();
      expect(getComputedStyle(btn).visibility).to.equal('hidden');
    });

    it('does not let Enter/Space on the button bubble into toggling the row', async () => {
      const btn = el.shadowRoot.querySelector('[role="row"] .action-btn');
      const expandedBefore = new Set(el._expanded);

      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      btn.dispatchEvent(event);

      expect(el._expanded).to.deep.equal(expandedBefore);
    });

    it('keeps row controls out of the tab order', async () => {
      el._cache = { '/org/site': [{ name: 'a.html', path: '/org/site/a.html', ext: 'html' }] };
      await el.updateComplete;
      const grid = () => axTree('ew-file-explorer >>> [role="treegrid"]');
      expect(axAll(await grid(), 'button').map((b) => b.name))
        .to.deep.equal(['New page in site', 'Copy URL for a.html']);

      el.shadowRoot.querySelector('[role="row"]').focus();
      await sendKeys({ press: 'Tab' });
      expect(axFocused(await grid())).to.equal(undefined);
    });

    it('does not show the copied checkmark just from focusing the button', async () => {
      el._cache = { '/org/site': [{ name: 'a.html', path: '/org/site/a.html', ext: 'html' }] };
      await el.updateComplete;
      await withRealCss(el);

      const row = el.shadowRoot.querySelector('.row.file');
      row.focus();
      const copyBtn = row.querySelector('.copy-url');
      copyBtn.focus();

      const checkmark = copyBtn.querySelector('.icon-checkmark');
      expect(getComputedStyle(checkmark).display).to.equal('none');
    });

    it('shows the copied checkmark only after an actual copy click', async () => {
      el._cache = { '/org/site': [{ name: 'a.html', path: '/org/site/a.html', ext: 'html' }] };
      await el.updateComplete;
      await withRealCss(el);

      const copyBtn = el.shadowRoot.querySelector('.copy-url');
      const savedWriteText = navigator.clipboard.writeText;
      navigator.clipboard.writeText = async () => { };
      try {
        copyBtn.click();
        await new Promise((r) => { setTimeout(r, 0); });

        const checkmark = copyBtn.querySelector('.icon-checkmark');
        expect(getComputedStyle(checkmark).display).to.equal('block');
      } finally {
        navigator.clipboard.writeText = savedWriteText;
      }
    });
  });

  describe('file treegrid', () => {
    const GRID = 'ew-file-explorer >>> [role="treegrid"]';
    const rowEl = (text) => [...el.shadowRoot.querySelectorAll('[role="row"]')]
      .find((r) => r.querySelector('.label').textContent.trim() === text);
    const axRows = async () => axAll(await axTree(GRID), 'row')
      .map(({ name, level, expanded, selected }) => ({ name, level, expanded, selected }));
    const press = (target, key) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    };

    beforeEach(async () => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
      el._cache = {
        '/org/site': [
          { name: 'sub', path: '/org/site/sub' },
          { name: 'b.html', path: '/org/site/b.html', ext: 'html' },
        ],
        '/org/site/sub': [{ name: 'child.html', path: '/org/site/sub/child.html', ext: 'html' }],
      };
      el._expanded = new Set(['org/site']);
      el._selectedPath = 'org/site/b';
      await el.updateComplete;
    });

    it('exposes a named treegrid with levelled, named rows and one gridcell each', async () => {
      const tree = await axTree(GRID);
      expect(tree).to.include({ role: 'treegrid', name: 'Files' });
      expect(await axRows()).to.deep.equal([
        { name: 'site', level: 1, expanded: true, selected: false },
        { name: 'sub', level: 2, expanded: false, selected: false },
        { name: 'b.html', level: 2, expanded: undefined, selected: true },
      ]);
      const rows = axAll(tree, 'row');
      expect(rows.every((r) => r.children.length === 1 && r.children[0].role === 'gridcell')).to.be.true;
      expect(axAll(rows[1], 'button').map((b) => b.name)).to.deep.equal(['New page in sub']);
    });

    it('delegates keyboard, focus and tab stop handling to treegrid-nav on its shadow root', async () => {
      treegridCalls.length = 0;
      el._selectedPath = 'org/site/sub';
      await el.updateComplete;
      const sub = rowEl('sub');
      sub.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
      const event = press(sub, 'ArrowDown');

      const last = (name) => treegridCalls.filter((c) => c.name === name).at(-1).args;
      expect(last('ensureTabStop')[0]).to.equal(el.shadowRoot);
      expect(last('focusIn')[1].root).to.equal(el.shadowRoot);
      const [keyEvent, opts] = last('keydown');
      expect(keyEvent).to.equal(event);
      expect(opts.root).to.equal(el.shadowRoot);
    });

    it('toggles a folder row on click, which treegrid-nav uses to expand and collapse', async () => {
      const sub = rowEl('sub');

      sub.click();
      await el.updateComplete;
      expect(await axRows()).to.deep.include.members([
        { name: 'sub', level: 2, expanded: true, selected: false },
        { name: 'child.html', level: 3, expanded: undefined, selected: false },
      ]);

      sub.click();
      await el.updateComplete;
      expect((await axRows()).map((r) => r.name)).to.deep.equal(['site', 'sub', 'b.html']);
    });

    it('shows an "Empty folder" note when an empty folder is expanded, not as a row', async () => {
      el._cache = {
        ...el._cache,
        '/org/site': [
          { name: 'empty', path: '/org/site/empty' },
          ...el._cache['/org/site'],
        ],
        '/org/site/empty': [],
      };
      await el.updateComplete;

      rowEl('empty').click();
      await el.updateComplete;

      const note = el.shadowRoot.querySelector('.empty-note');
      expect(note.textContent.trim()).to.equal('Empty folder');
      expect(note.getAttribute('aria-hidden')).to.equal('true');
      expect(note.matches('[role="row"], [role="row"] *')).to.be.false;
      const axFolder = axAll(await axTree(GRID), 'row').find((r) => r.name === 'empty');
      expect(axFolder).to.include({ expanded: true, description: 'Empty folder' });
      expect((await axRows()).map((r) => r.name)).to.deep.equal(['site', 'empty', 'sub', 'b.html']);
    });

    it('shows no placeholder for a collapsed or still-loading folder', async () => {
      el._cache = {
        ...el._cache,
        '/org/site': [...el._cache['/org/site'], { name: 'unloaded', path: '/org/site/unloaded' }],
      };
      el._expanded = new Set(['org/site', 'org/site/unloaded']);
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('.empty-note')).to.equal(null);
    });

    it('says "No matching files" when the filter hides everything in an expanded folder', async () => {
      el._category = 'sheet';
      el._matchingFolders = new Set();
      el._categoryCrawling = false;
      await el.updateComplete;

      expect(el.shadowRoot.querySelector('.empty-note').textContent.trim()).to.equal('No matching files');
      const axSite = axAll(await axTree(GRID), 'row').find((r) => r.name === 'site');
      expect(axSite.description).to.equal('No matching files');

      el._categoryCrawling = true;
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('.empty-note')).to.equal(null);
    });

    it('opens a file row on click, which treegrid-nav uses to activate', async () => {
      const savedHash = window.location.hash;
      try {
        rowEl('b.html').click();
        expect(window.location.hash).to.equal('#/org/site/b');
      } finally {
        window.location.hash = savedHash;
      }
    });
  });

  describe('search results treegrid', () => {
    const GRID = 'ew-file-explorer >>> [role="treegrid"]';

    beforeEach(async () => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
      el._cache = { '/org/site': [] };
      el._searchTerm = 'foo';
      el._searchResults = [
        { name: 'foo.html', path: '/org/site/a/foo.html', ext: 'html' },
        { name: 'foo.json', path: '/org/site/foo.json', ext: 'json' },
      ];
      el._searching = false;
      await el.updateComplete;
    });

    it('exposes results as flat treegrid rows, not a list', async () => {
      const tree = await axTree(GRID);
      expect(tree).to.include({ role: 'treegrid', name: 'Search results' });
      expect(axAll(tree, 'list')).to.be.empty;
      expect(axAll(tree, 'row').map(({ name, level }) => ({ name, level }))).to.deep.equal([
        { name: 'foo.html, a', level: 1 },
        { name: 'foo.json', level: 1 },
      ]);
    });

    it('delegates keyboard handling to treegrid-nav', async () => {
      treegridCalls.length = 0;
      const [first] = el.shadowRoot.querySelectorAll('[role="row"]');
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
      expect(treegridCalls.filter((c) => c.name === 'keydown').at(-1).args[1].root).to.equal(el.shadowRoot);
    });
  });

  describe('pick mode', () => {
    let picked;

    beforeEach(async () => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
      el._cache = {
        '/org/site': [
          { name: 'docs', path: '/org/site/docs' },
          { name: 'page.html', path: '/org/site/page.html', ext: 'html' },
          { name: 'data.json', path: '/org/site/data.json', ext: 'json' },
        ],
        '/org/site/docs': [
          { name: 'index.html', path: '/org/site/docs/index.html', ext: 'html' },
        ],
      };
      el._expanded = new Set(['org/site', 'org/site/docs']);
      picked = [];
      el.onPick = (href) => picked.push(href);
      await el.updateComplete;
    });

    const row = (name) => [...el.shadowRoot.querySelectorAll('[role="row"]')]
      .find((r) => r.querySelector('.label').textContent.trim() === name);

    async function startPick(pickTarget) {
      el.pickTarget = pickTarget;
      Object.assign(el, { _pickTargetLoad: null, _pickReady: false, _pickFocused: false });
      el.requestUpdate();
      await el.updateComplete;
      await el._pickTargetLoad;
      await el.updateComplete;
    }

    it('picks pages as root-relative URLs instead of opening them', () => {
      const { hash } = window.location;
      row('page.html').click();
      row('index.html').click();
      expect(picked).to.deep.equal(['/page', '/docs/']);
      expect(window.location.hash).to.equal(hash);
    });

    it('ignores non-page files and keeps folders expandable', () => {
      expect(row('data.json').getAttribute('aria-disabled')).to.equal('true');
      row('data.json').click();
      row('docs').click();
      expect(picked).to.deep.equal([]);
      expect(el._expanded.has('org/site/docs')).to.be.false;
    });

    it('hides the copy and new-page actions', () => {
      expect(el.shadowRoot.querySelector('.copy-url')).to.be.null;
      expect(el.shadowRoot.querySelector('.new-page-btn')).to.be.null;
    });

    it('focuses the open page in the tree without warming the crawl', async () => {
      let warmed = false;
      el._warmCrawl = () => { warmed = true; };
      el._selectedPath = 'org/site/page';
      await startPick();
      expect(el.shadowRoot.activeElement).to.equal(row('page.html'));
      row('docs').focus();
      el.requestUpdate();
      await el.updateComplete;
      expect(el.shadowRoot.activeElement).to.equal(row('docs'));
      expect(warmed).to.be.false;
    });

    describe('selecting the current link', () => {
      let net;
      let scrolled;
      const savedScroll = Element.prototype.scrollIntoView;

      beforeEach(() => {
        el._selectedPath = 'org/site/page';
        net = mockFetch({
          '/org/site': [
            ...el._cache['/org/site'],
            { name: 'blog', path: '/org/site/blog' },
            { name: 'misc', path: '/org/site/misc' },
          ],
          '/org/site/blog': [{ name: 'post.html', path: '/org/site/blog/post.html', ext: 'html' }],
          '/org/site/docs': el._cache['/org/site/docs'],
        });
        scrolled = [];
        Element.prototype.scrollIntoView = function scroll() { scrolled.push(this); };
      });

      afterEach(() => {
        net.restore();
        Element.prototype.scrollIntoView = savedScroll;
      });

      const listed = () => net.calls.filter((url) => url.includes('/list/'));

      it('expands to the linked page, listing only its folders, and scrolls it into view', async () => {
        await startPick('/blog/post#top');
        const selected = [...el.shadowRoot.querySelectorAll('[role="row"].selected')];
        expect(selected).to.deep.equal([row('post.html')]);
        expect(el.shadowRoot.activeElement).to.equal(row('post.html'));
        expect(scrolled).to.deep.equal([row('post.html')]);
        expect(listed()).to.deep.equal([
          'https://admin.da.live/list/org/site/',
          'https://admin.da.live/list/org/site/blog',
        ]);
      });

      it('selects a folder index for a trailing-slash link', async () => {
        await startPick('/docs/');
        expect(el.shadowRoot.querySelector('[role="row"].selected')).to.equal(row('index.html'));
      });

      it('keeps the open page selected when the link matches no page', async () => {
        for (const target of ['/blog/missing', '/nope/page', 'https://example.com/blog/post', '']) {
          // eslint-disable-next-line no-await-in-loop
          await startPick(target);
          expect(el.shadowRoot.querySelector('[role="row"].selected'), target).to.equal(row('page.html'));
        }
      });
    });

    it('searches pages only, with the category picker locked', async () => {
      el._category = 'all';
      globalThis.__crawlMock = ({ callback }) => {
        callback({ name: 'about.html', path: '/org/site/about.html', ext: 'html' });
        callback({ name: 'about.html', path: '/org/site/fragments/about.html', ext: 'html' });
        callback({ name: 'about.json', path: '/org/site/about.json', ext: 'json' });
        return { results: Promise.resolve([]), cancelCrawl: () => {} };
      };
      try {
        el._clearCrawlCache();
        el._searchTerm = 'about';
        el._runSearch('about');
        await el.updateComplete;
        expect(el._searchResults.map((f) => f.path)).to.deep.equal(['/org/site/about.html']);
        const picker = el.shadowRoot.querySelector('nx-picker');
        expect(picker.value).to.equal('page');
        expect(picker.inert).to.be.true;
      } finally {
        delete globalThis.__crawlMock;
        el._clearSearch();
      }
    });
  });

  describe('search status aria-live', () => {
    it('announces search result count changes to screen readers', async () => {
      el._org = 'org';
      el._site = 'site';
      el._treeRoot = '/org/site';
      el._cache = { '/org/site': [] };
      el._searchTerm = 'foo';
      el._searchResults = [];
      el._searching = false;
      await el.updateComplete;

      const status = el.shadowRoot.querySelector('.search-status');
      expect(status.getAttribute('aria-live')).to.equal('polite');
    });
  });
});
