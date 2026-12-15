/* eslint-disable no-underscore-dangle */
import { expect } from '@esm-bundle/chai';
import { spy } from 'sinon';
import { setViewport, executeServerCommand } from '@web/test-runner-commands';

const { setNx } = await import('../../../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

await import('../../../../../../blocks/browse/da-browse/da-list/da-list.js');

async function updateList(el, change) {
  const update = spy(el, 'update');
  try {
    change();
    await el.updateComplete;
    await update.firstCall.returnValue;
    await el.updateComplete;
  } finally {
    update.restore();
  }
}

describe('da-list render', () => {
  let el;
  let scrollContainer;
  let savedFetch;
  let storageDescriptor;
  let initialFavorites;

  beforeEach(() => {
    storageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, value: sessionStorage });
    initialFavorites = localStorage.getItem('da-favorites');
    localStorage.removeItem('da-favorites');
    savedFetch = window.fetch;
    localStorage.removeItem('da-browse-settings');
    // Stub fetch to avoid real network calls during getList()
    window.fetch = () => Promise.resolve(new Response('[]', { status: 200 }));
  });

  afterEach(() => {
    window.fetch = savedFetch;
    if (el && el.parentElement) el.remove();
    el = null;
    scrollContainer?.remove();
    scrollContainer = null;
    localStorage.removeItem('da-browse-settings');
    if (initialFavorites === null) localStorage.removeItem('da-favorites');
    else localStorage.setItem('da-favorites', initialFavorites);
    Object.defineProperty(window, 'localStorage', storageDescriptor);
  });

  async function fixture(props = {}, parent = document.body) {
    el = document.createElement('da-list');
    Object.assign(el, props);
    await updateList(el, () => parent.appendChild(el));
    return el;
  }

  async function rerender() {
    el.requestUpdate();
    await el.updateComplete;
  }

  ['list', 'card'].forEach((view) => {
    it(`restores focus to the last selected item after clearing ${view} selection`, async () => {
      await fixture({
        view,
        select: true,
        listItems: [
          { path: '/org/site/a.html', name: 'a', ext: 'html' },
          { path: '/org/site/b.html', name: 'b', ext: 'html', isChecked: true },
        ],
      });
      el._lastCheckedIndex = 1;
      el._selectedItems = [el._listItems[1]];
      await rerender();
      const row = el.shadowRoot.querySelectorAll('da-file-item')[1];
      await row.updateComplete;
      const card = row.shadowRoot.querySelector('nx-card');
      const focus = card ? spy(card, 'focus') : null;
      await el.handleClearSelection();
      if (card) {
        expect(focus.calledOnce).to.equal(true);
      } else {
        expect(row.shadowRoot.activeElement)
          .to.equal(row.shadowRoot.querySelector('input[type="checkbox"]'));
      }
      expect(el._selectedItems).to.deep.equal([]);
      expect(el._listItems[1].isChecked).to.equal(false);
    });
  });

  it('persists favorite changes without changing order or selection', async () => {
    const savedFavorites = localStorage.getItem('da-favorites');
    try {
      localStorage.removeItem('da-favorites');
      await fixture({ fullpath: '/org/site' });
      const first = { path: '/org/site/a.html', name: 'a', ext: 'html', isChecked: true };
      const second = { path: '/org/site/b.html', name: 'b', ext: 'html' };
      el._listItems = [first, second];
      el._selectedItems = [first];
      el.toggleItemFavorite(second);
      expect(second.isFavorited).to.be.true;
      expect(el._listItems).to.deep.equal([first, second]);
      expect(el._selectedItems).to.deep.equal([first]);
      expect(JSON.parse(localStorage.getItem('da-favorites'))['/org/site'])
        .to.deep.equal([second.path]);
      el.toggleItemFavorite(second);
      expect(second.isFavorited).to.be.false;
      expect(localStorage.getItem('da-favorites')).to.be.null;
      expect(el._listItems).to.deep.equal([first, second]);
    } finally {
      if (savedFavorites === null) localStorage.removeItem('da-favorites');
      else localStorage.setItem('da-favorites', savedFavorites);
    }
  });

  it('applies the sort preference on initial load and applies it again when changing folders', async () => {
    el = document.createElement('da-list');
    el.sort = true;
    el.sortPreference = { property: 'name', direction: 'ascending' };
    el.getList = async () => [
      { path: `${el.fullpath}/b.html`, name: 'b', ext: 'html' },
      { path: `${el.fullpath}/a.html`, name: 'a', ext: 'html' },
    ];
    el.updateDeletePermission = async () => { };
    el.fullpath = '/org/site/one';
    await updateList(el, () => document.body.append(el));
    expect(el._listItems.map((item) => item.name)).to.deep.equal(['a', 'b']);
    expect(el.sortState.property).to.equal('name');
    await updateList(el, () => { el.fullpath = '/org/site/two'; });
    expect(el._listItems.map((item) => item.path)).to.deep.equal([
      '/org/site/two/a.html', '/org/site/two/b.html',
    ]);
    expect(el.shadowRoot.querySelector('[data-column="name"]').getAttribute('aria-sort')).to.equal('ascending');
  });

  it('uses default ordering for an invalid stored sort', async () => {
    localStorage.setItem('da-browse-settings', '{"sort":{"property":"unknown","direction":"ascending"}}');
    await fixture({ fullpath: '/o/r', sort: true });
    await el.updateComplete;
    expect(el.sortState.direction).to.equal('none');
  });

  [375, 768, 1200].forEach((width) => ['list', 'card'].forEach((view) => {
    it(`renders sorted ${view} rows at ${width}px while the final GET is pending`, async () => {
      await setViewport({ width, height: 800 });
      el = document.createElement('da-list');
      el.view = view;
      el.sort = true;
      el.select = true;
      el.sortPreference = { property: 'name', direction: 'ascending' };
      el.fullpath = '/org/site/large';
      el.updateDeletePermission = async () => {};
      let respond;
      let start;
      const started = new Promise((resolve) => { start = resolve; });
      window.fetch = (url, opts = {}) => {
        if (url.includes('/ping/')) return Promise.resolve(new Response(''));
        if (!opts.headers?.['da-continuation-token']) {
          return Promise.resolve(new Response(JSON.stringify([
            { path: `${el.fullpath}/z.html`, name: 'z', ext: 'html' },
            { path: `${el.fullpath}/b.html`, name: 'b', ext: 'html' },
          ]), { status: 200, headers: { 'da-continuation-token': 'next' } }));
        }
        return new Promise((resolve) => {
          respond = resolve;
          start();
        });
      };
      await updateList(el, () => document.body.append(el));
      await started;
      const pending = el._sortLoading.promise;
      const rows = () => [...el.shadowRoot.querySelectorAll('da-file-item')].map((row) => row.name);
      expect(rows()).to.deep.equal(['b', 'z']);
      expect(el.shadowRoot.querySelector('.da-list-loading').textContent).to.include('Sorted order may change');
      expect(el.shadowRoot.querySelector('#select-all').disabled).to.be.false;
      respond(new Response(JSON.stringify([
        { path: `${el.fullpath}/a.html`, name: 'a', ext: 'html' },
      ]), { status: 200 }));
      await pending;
      await el.updateComplete;
      expect(rows()).to.deep.equal(['a', 'b', 'z']);
      expect(el.shadowRoot.querySelector('.da-list-loading')).to.be.null;
      expect(el.sortState.loading).to.be.false;
      await setViewport({ width: 1200, height: 800 });
    });
  }));

  it('does not let an old background GET change a new folder or its loading state', async () => {
    el = document.createElement('da-list');
    el.sort = true;
    el.sortPreference = { property: 'name', direction: 'ascending' };
    el.fullpath = '/org/site/one';
    el.updateDeletePermission = async () => {};
    const responses = [];
    const starts = [];
    const started = [0, 1].map(() => new Promise((resolve) => { starts.push(resolve); }));
    window.fetch = (url, opts = {}) => {
      if (url.includes('/ping/')) return Promise.resolve(new Response(''));
      if (!opts.headers?.['da-continuation-token']) {
        return Promise.resolve(new Response(JSON.stringify([
          { path: `${el.fullpath}/b.html`, name: 'b', ext: 'html' },
        ]), { status: 200, headers: { 'da-continuation-token': 'next' } }));
      }
      return new Promise((resolve) => {
        responses.push(resolve);
        starts[responses.length - 1]();
      });
    };
    await updateList(el, () => document.body.append(el));
    await started[0];
    const oldLoading = el._sortLoading.promise;
    await updateList(el, () => { el.fullpath = '/org/site/two'; });
    await started[1];
    const newLoading = el._sortLoading.promise;
    expect(responses).to.have.length(2);
    responses[0](new Response(JSON.stringify([
      { path: '/org/site/one/a.html', name: 'a', ext: 'html' },
    ]), { status: 200 }));
    await oldLoading;
    expect(el._listItems.map((item) => item.path)).to.deep.equal(['/org/site/two/b.html']);
    expect(el._sorting).to.be.true;
    expect(el._isLoadingMore).to.be.true;
    responses[1](new Response(JSON.stringify([
      { path: '/org/site/two/c.html', name: 'c', ext: 'html' },
    ]), { status: 200 }));
    await newLoading;
    await el.updateComplete;
    expect(el._listItems.map((item) => item.name)).to.deep.equal(['b', 'c']);
    expect(el._sorting).to.be.false;
  });

  [
    ['list', 375, 's'], ['list', 768, 'm'], ['list', 1200, 'l'],
    ['card', 375, 's'], ['card', 768, 'm'], ['card', 1200, 'l'],
    ['grouped', 1200, 'm'],
  ].forEach(([view, width, size]) => {
    it(`windows 10,000 ${view} items at ${width}px when sorting and selecting`, async function test() {
      this.timeout(20000);
      // Chrome suspends the virtualizer's animation frames in background test tabs.
      await executeServerCommand('focus-page');
      scrollContainer = document.createElement('main');
      scrollContainer.style.cssText = 'height: 600px; overflow: auto;';
      document.body.append(scrollContainer);
      await fixture({
        style: `display: block; width: ${width - 16}px;`,
        select: true,
        sort: true,
        view: view === 'card' ? 'card' : 'list',
        groupByType: view === 'grouped',
        listItems: Array.from({ length: 10000 }, (_, index) => ({
          path: `/org/site/${index}.html`,
          name: String(index).padStart(5, '0'),
          ext: view === 'grouped' && index >= 5000 ? 'json' : 'html',
          lastModified: 1704067200000 + index * 60000,
        })),
      }, scrollContainer);
      const rows = () => [...el.shadowRoot.querySelectorAll('da-file-item')];
      const settle = async (name) => {
        for (let frame = 0; frame < 100; frame += 1) {
          if (rows().some((row) => row.name === name)) return;
          // eslint-disable-next-line no-await-in-loop
          await new Promise(requestAnimationFrame);
        }
        expect(rows().map((row) => row.name)).to.include(name);
      };
      const sheet = new CSSStyleSheet();
      const css = await (await savedFetch('/blocks/browse/da-browse/da-list/da-list.css')).text();
      sheet.replaceSync(`${css}
        .da-virtual-list da-file-item {
          display: block; min-height: var(--da-list-min-height); margin: 0;
        }`);
      el.setAttribute('size', size);
      el.shadowRoot.adoptedStyleSheets = [...el.shadowRoot.adoptedStyleSheets, sheet];
      el.requestUpdate();
      await el.updateComplete;
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      await settle('00000');
      expect(rows().length).to.be.greaterThan(0).and.lessThan(200);
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
      await settle('09999');
      expect(rows().length).to.be.lessThan(200);
      scrollContainer.scrollTop = 0;
      await settle('00000');
      await el.toggleSort('name');
      const firstDescending = view === 'grouped' ? '04999' : '09999';
      await settle(firstDescending);
      expect(rows().length).to.be.lessThan(200);
      expect(rows()[0].name).to.equal(firstDescending);
      await el.toggleSort('name');
      await settle('00000');
      expect(rows()[0].name).to.equal('00000');
      el.toggleAllTypesVisibility();
      await el.updateComplete;
      expect(rows()).to.have.length(0);
      el.toggleAllTypesVisibility();
      await settle('00000');
      if (view === 'grouped') {
        el.toggleTypeGroup('Page');
        el.toggleTypeGroup('Sheet');
        await el.updateComplete;
        expect(rows()).to.have.length(0);
        el.toggleTypeGroup('Page');
        el.toggleTypeGroup('Sheet');
        await settle('00000');
      }
      const first = el._listItems[0];
      el.handleItemChecked({ detail: { checked: true } }, first, 0);
      await el.revealItem(9999);
      expect(rows().some((row) => row.path === el._listItems[9999].path)).to.be.true;
      expect(rows().length).to.be.lessThan(200);
      await el.handleRename();
      const renamedRow = rows().find((row) => row.idx === 0);
      expect(renamedRow).to.exist;
      await renamedRow.updateComplete;
      expect(renamedRow.rename).to.be.true;
      first.rename = false;
      el.requestUpdate();
      await el.updateComplete;
      await el.revealItem(9999);
      const selection = { detail: { checked: true, shiftKey: true } };
      el.handleItemChecked(selection, el._listItems[9999], 9999);
      expect(el._selectedItems).to.have.length(10000);
      const selectedRow = rows().find((row) => row.idx === 9999);
      await selectedRow.updateComplete;
      const card = selectedRow.shadowRoot.querySelector('nx-card');
      const focus = card && spy(card, 'focus');
      try {
        await el.handleClearSelection();
        expect(el._selectedItems).to.have.length(0);
        const last = rows().find((row) => row.idx === 9999);
        expect(last).to.exist;
        if (card) expect(focus.calledOnce).to.be.true;
        else expect(last.shadowRoot.activeElement).to.exist;
      } finally {
        focus?.restore();
      }
    });
  });

  ['list', 'card'].forEach((view) => {
    it(`follows nested scrolling after navigating into a large folder in ${view} view`, async function test() {
      this.timeout(20000);
      await executeServerCommand('focus-page');
      scrollContainer = document.createElement('main');
      scrollContainer.style.cssText = 'height: 600px; overflow: auto;';
      document.body.append(scrollContainer);
      window.fetch = () => Promise.resolve(new Response(JSON.stringify([
        { path: '/org/site/large', name: 'large' },
      ]), { status: 200 }));
      await fixture({
        style: 'display: block; width: 1000px;',
        fullpath: '/org/site',
        view,
        updateDeletePermission: async () => {},
      }, scrollContainer);
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(await (await savedFetch('/blocks/browse/da-browse/da-list/da-list.css')).text());
      el.shadowRoot.adoptedStyleSheets = [...el.shadowRoot.adoptedStyleSheets, sheet];
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      await el.updateComplete;

      let respond;
      let start;
      const started = new Promise((resolve) => { start = resolve; });
      window.fetch = (url) => {
        if (url.includes('/ping/')) return Promise.resolve(new Response(''));
        return new Promise((resolve) => {
          respond = resolve;
          start();
        });
      };
      const navigation = updateList(el, () => { el.fullpath = '/org/site/large'; });
      await started;
      await el.updateComplete;
      respond(new Response(JSON.stringify(Array.from({ length: 260 }, (_, index) => ({
        path: `/org/site/large/${index}.html`,
        name: String(index).padStart(3, '0'),
        ext: 'html',
      }))), { status: 200 }));
      await navigation;

      const rows = () => [...el.shadowRoot.querySelectorAll('da-file-item')];
      const settle = async (name) => {
        for (let frame = 0; frame < 100; frame += 1) {
          if (rows().some((row) => row.name === name)) return;
          // eslint-disable-next-line no-await-in-loop
          await new Promise(requestAnimationFrame);
        }
        expect(rows().map((row) => row.name)).to.include(name);
      };
      await settle('000');
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      expect(rows().length).to.be.lessThan(200);
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
      await settle('259');
      expect(rows().length).to.be.lessThan(200);
      scrollContainer.scrollTop = 0;
      await settle('000');
    });
  });

  it('Renders an empty list message when no items', async () => {
    await fixture({ fullpath: '/o/r' });
    el._listItems = [];
    el._continuationToken = null;
    el._allPagesLoaded = true;
    el._emptyMessage = 'Nothing here';
    await rerender();
    expect(el.shadowRoot.querySelector('.empty-list')).to.exist;
    expect(el.shadowRoot.querySelector('.empty-list h3').textContent).to.equal('Nothing here');
  });

  it('Renders the shared Not permitted message with Open Profile', async () => {
    await fixture({ fullpath: '/o/r' });
    el._listItems = [];
    el._continuationToken = null;
    el._allPagesLoaded = true;
    el._emptyMessage = 'Not permitted';
    await rerender();
    expect(el.shadowRoot.querySelector('.empty-list h3').textContent).to.equal('Not permitted');
    expect(el.shadowRoot.querySelectorAll('.empty-list .empty-list-action').length).to.equal(1);
  });

  it('labels folders as sites only at the org root', async () => {
    await fixture({ fullpath: '/org', select: true, groupByType: true });
    el._listItems = [
      { path: '/org/first', name: 'first', ext: '' },
      { path: '/org/second', name: 'second', ext: '' },
    ];
    await rerender();
    expect(el.shadowRoot.querySelector('.da-list-group-label').textContent).to.equal('Sites');
    expect(el.shadowRoot.querySelector('.da-list-types-options .da-list-types-row span').textContent).to.equal('Site');
    expect(el.shadowRoot.querySelector('input[aria-label="Select all sites"]')).to.exist;

    el._listItems = el._listItems.slice(0, 1);
    await rerender();
    expect(el.shadowRoot.querySelector('.da-list-group-label').textContent).to.equal('Site');

    await updateList(el, () => { el.fullpath = '/org/site'; });
    el._listItems = [{ path: '/org/site/folder', name: 'folder', ext: '' }];
    await rerender();
    expect(el.shadowRoot.querySelector('.da-list-group-label').textContent).to.equal('Folder');
    expect(el.shadowRoot.querySelector('.da-list-types-options .da-list-types-row span').textContent).to.equal('Folder');
  });

  it('Renders the list when items are present', async () => {
    await fixture({ fullpath: '/o/r' });
    el._listItems = [
      { path: '/o/r/page.html', name: 'page', ext: 'html', lastModified: 1704067200000 },
      { path: '/o/r/img.png', name: 'img', ext: 'png', lastModified: 1704067200000 },
    ];
    el.select = true;
    await rerender();
    const items = el.shadowRoot.querySelectorAll('da-file-item');
    expect(items.length).to.equal(2);
  });

  it('uses the editor configured for each result path', async () => {
    await fixture({
      editor: '/canvas#',
      defaultEditor: '/canvas#',
      editorConfs: ['/o/r/forms=https://da.live/form#'],
      listItems: [
        { path: '/o/r/forms/contact.html', name: 'contact', ext: 'html' },
        { path: '/o/r/page.html', name: 'page', ext: 'html' },
      ],
    });

    const items = el.shadowRoot.querySelectorAll('da-file-item');
    expect(items[0].getAttribute('editor')).to.equal('https://da.live/form#');
    expect(items[1].getAttribute('editor')).to.equal('/canvas#');
    await Promise.all([...items].map((item) => item.updateComplete));
    expect(items[0].shadowRoot.querySelector('a.da-item-list-item-title').getAttribute('href'))
      .to.equal('https://da.live/form#/o/r/forms/contact');
    expect(items[1].shadowRoot.querySelector('a.da-item-list-item-title').getAttribute('href'))
      .to.equal('/canvas#/o/r/page');
  });

  it('opts into Folder instead of Type and forwards caller-owned destinations', async () => {
    const getList = spy();
    await fixture({
      getList,
      showFolder: true,
      listItems: [
        { path: '/o/r/nested/a.html', name: 'a', ext: 'html', href: '/canvas?nx=test#/o/r/nested/a', folderHref: '/?landing=home#/o/r/nested' },
        { path: '/o/r/b.html', name: 'b', ext: 'html' },
      ],
    });
    const rows = [...el.shadowRoot.querySelectorAll('da-file-item')];
    await Promise.all(rows.map((row) => row.updateComplete));
    expect(el.shadowRoot.querySelector('[data-column="folder"]').textContent).to.equal('Folder');
    expect(el.shadowRoot.querySelector('[data-column="type"]')).to.equal(null);
    const folder = rows[0].shadowRoot.querySelector('[data-column="folder"] a');
    expect(folder.textContent).to.equal('/nested');
    expect(folder.getAttribute('href')).to.equal('/?landing=home#/o/r/nested');
    expect(rows[0].shadowRoot.querySelector('[data-column="name"]').getAttribute('href'))
      .to.equal('/canvas?nx=test#/o/r/nested/a');
    expect(rows[1].folder).to.deep.equal({ path: '/o/r', label: '/', href: '#/o/r' });
    expect(el.shadowRoot.querySelector('input[name="select-all"]')).to.equal(null);
    expect(el.shadowRoot.querySelector('da-actionbar').dataset.visible).to.equal('false');
    expect(getList.called).to.equal(false);
    await updateList(el, () => { el.showFolder = false; });
    await Promise.all(rows.map((row) => row.updateComplete));
    expect(el.shadowRoot.querySelector('[data-column="type"]').textContent).to.equal('Type');
    expect(rows[0].shadowRoot.querySelector('[data-column="folder"]')).to.equal(null);
  });

  it('preserves external order and favorite flags and delegates favorite persistence once', async () => {
    const items = [
      { path: '/o/r/a.html', name: 'a', ext: 'html', isFavorited: false },
      { path: '/o/r/b.html', name: 'b', ext: 'html', isFavorited: true },
    ];
    await fixture({ listItems: items });
    const events = [];
    el.addEventListener('favoritechange', ({ detail }) => events.push(detail));
    const rows = [...el.shadowRoot.querySelectorAll('da-file-item')];
    await Promise.all(rows.map((row) => row.updateComplete));
    expect(rows.map((row) => row.path)).to.deep.equal(items.map((item) => item.path));
    expect(rows[1].isFavorited).to.equal(true);
    rows[0].requestFavorite();
    expect(events).to.deep.equal([{ item: items[0] }]);
    expect(items[0].isFavorited).to.equal(false);
    expect(el._selectedItems).to.deep.equal([]);
  });
  it('Renders the load-more sentinel when continuationToken is set', async () => {
    // Mock fetch to return continuation header
    window.fetch = () => Promise.resolve(new Response('[]', {
      status: 200,
      headers: { 'da-continuation-token': 'tok' },
    }));
    await fixture({ fullpath: '/o/r' });
    el._listItems = [{ path: '/o/r/a', name: 'a', ext: 'html' }];
    await rerender();
    expect(el.shadowRoot.querySelector('.da-list-sentinel')).to.exist;
  });

  it('Filters items by type without a Name text filter', async () => {
    await fixture({ fullpath: '/o/r' });
    el._listItems = [
      { path: '/o/r/alpha', name: 'alpha', ext: 'html' },
      { path: '/o/r/beta', name: 'beta', ext: 'json' },
    ];
    el._hiddenTypes = new Set(['Sheet']);
    await rerender();
    const items = el.shadowRoot.querySelectorAll('da-file-item');
    expect(items.length).to.equal(1);
    expect(items[0].getAttribute('name')).to.equal('alpha');
  });

  it('Renders the status toast when _status is set', async () => {
    await fixture({ fullpath: '/o/r' });
    el._status = { type: 'success', text: 'Hello', description: 'desc' };
    await rerender();
    const toast = el.shadowRoot.querySelector('.da-list-status');
    expect(toast).to.exist;
    expect(toast.textContent).to.contain('Hello');
    expect(toast.textContent).to.contain('desc');
  });

  it('Renders the drop-conflicts dialog when _dropConflicts is set', async () => {
    await fixture({ fullpath: '/o/r' });
    el._dropConflicts = ['a.html', 'b.html'];
    await rerender();
    const dialog = el.shadowRoot.querySelector('da-confirm-dialog');
    expect(dialog).to.exist;
    expect(dialog.title).to.contain('Replace 2');
    const items = dialog.querySelectorAll('.da-drop-conflicts li');
    expect(items.length).to.equal(2);
  });

  it('Renders singular text when there is exactly 1 conflict', async () => {
    await fixture({ fullpath: '/o/r' });
    el._dropConflicts = ['a.html'];
    await rerender();
    const dialog = el.shadowRoot.querySelector('da-confirm-dialog');
    expect(dialog.title).to.contain('1 existing item');
  });

  it('Renders the errors dialog when _itemErrors has entries', async () => {
    await fixture({ fullpath: '/o/r' });
    el._itemErrors = [{ name: 'a', message: 'Failed' }];
    await rerender();
    const dialog = el.shadowRoot.querySelector('da-confirm-dialog');
    expect(dialog).to.exist;
    expect(dialog.textContent).to.contain('Failed');
    expect(dialog.textContent).to.contain('a');
  });

  it('Renders the confirm dialog when _confirm is set', async () => {
    await fixture({ fullpath: '/o/r' });
    el._selectedItems = [{ path: '/o/r/x.html', ext: 'html' }];
    el._confirm = { type: 'delete' };
    el._itemsRemaining = 0;
    await rerender();
    const dialog = el.shadowRoot.querySelector('da-confirm-dialog');
    expect(dialog).to.exist;
    expect(dialog.title).to.contain('Deleting');
  });

  it('Swaps Cancel for a close button only in the preview/publish results dialog', async () => {
    await fixture({ fullpath: '/o/r' });
    const getDialog = async () => {
      await customElements.whenDefined('da-confirm-dialog');
      const dialog = el.shadowRoot.querySelector('da-confirm-dialog');
      await dialog.updateComplete;
      return dialog;
    };
    const cancelButton = async () => [...(await getDialog()).shadowRoot.querySelectorAll('button')]
      .find((btn) => btn.textContent.trim() === 'Cancel');
    const closeButton = async () => (await getDialog()).shadowRoot.querySelector('button[aria-label="Close"]');

    el._selectedItems = [{ path: '/o/r/x.html', ext: 'html' }];
    el._confirm = { type: 'publish' };
    await rerender();
    expect(await cancelButton()).to.exist;
    expect(await closeButton()).to.not.exist;

    el._aemActionState = { verb: 'Publish', results: [{ name: 'x', url: 'https://example.com/x' }] };
    el._confirm = { type: 'results' };
    await rerender();
    expect(await cancelButton()).to.not.exist;
    expect(await closeButton()).to.exist;
  });

  it('Copies result URLs: a row marks its button, Copy URLs closes the dialog with a toast', async () => {
    await fixture({ fullpath: '/o/r' });
    const savedWriteText = navigator.clipboard.writeText;
    const written = [];
    navigator.clipboard.writeText = async (text) => { written.push(text); };
    try {
      el._aemActionState = {
        verb: 'Publish',
        results: [{ name: 'x', url: 'https://example.com/x' }, { name: 'y', url: 'https://example.com/y' }],
      };
      el._confirm = { type: 'results' };
      await rerender();

      const rowBtn = el.shadowRoot.querySelector('button[aria-label="Copy URL for x"]');
      rowBtn.click();
      await new Promise((resolve) => { setTimeout(resolve); });
      expect(written).to.deep.equal(['https://example.com/x']);
      expect(rowBtn.classList.contains('copied')).to.be.true;

      await customElements.whenDefined('da-confirm-dialog');
      const dialog = el.shadowRoot.querySelector('da-confirm-dialog');
      await dialog.updateComplete;
      const copyAll = [...dialog.shadowRoot.querySelectorAll('button')]
        .find((btn) => btn.textContent.trim() === 'Copy URLs');
      window.daTestToasts = [];
      copyAll.click();
      await new Promise((resolve) => { setTimeout(resolve); });
      await rerender();
      expect(written[1]).to.equal('https://example.com/x\nhttps://example.com/y');
      expect(el.shadowRoot.querySelector('da-confirm-dialog')).to.not.exist;
      expect(el._aemActionState).to.be.null;
      for (let i = 0; i < 50 && !window.daTestToasts?.length; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, 10); });
      }
      expect(window.daTestToasts.at(-1).text).to.equal('URLs copied to clipboard.');
      expect(el._status).to.not.exist;
    } finally {
      navigator.clipboard.writeText = savedWriteText;
    }
  });

  it('Renders the drop area when drag is enabled', async () => {
    await fixture({ fullpath: '/o/r' });
    el._listItems = [];
    el._continuationToken = null;
    el.drag = true;
    el._dropMessage = 'Drop here';
    await rerender();
    expect(el.shadowRoot.querySelector('.da-drop-area')).to.exist;
  });

  it('Keeps Name sorting without a filter input or toggle', async () => {
    await fixture({ fullpath: '/o/r' });
    el._listItems = [];
    await rerender();
    expect(el.shadowRoot.querySelector('button.da-browse-filter')).to.be.null;
    expect(el.shadowRoot.querySelector('input[name="filter"]')).to.be.null;
    expect(el.shadowRoot.querySelector('.da-browse-header-cell-name button').textContent).to.contain('Name');
  });

  it('Renders a table-style header with Name, Type, and Modified columns', async () => {
    await fixture({ fullpath: '/o/r' });
    el._listItems = [{ path: '/o/r/page.html', name: 'page', ext: 'html', lastModified: 1704067200000 }];
    await rerender();
    const header = el.shadowRoot.querySelector('.da-browse-table-header');
    expect(header).to.exist;
    const columns = [...header.querySelectorAll('[data-column]')].map((node) => node.getAttribute('data-column'));
    expect(columns).to.deep.equal(['select', 'name', 'type', 'modified', 'actions']);
    expect(header.textContent).to.contain('Name');
    expect(header.textContent).to.contain('Type');
    expect(header.textContent).to.contain('Modified');
  });

  it('sortDirectionFor returns the active direction or "none"', async () => {
    await fixture({ fullpath: '/o/r' });
    el._sort = { property: 'name', direction: 'ascending' };
    expect(el.sortDirectionFor('name')).to.equal('ascending');
    expect(el.sortDirectionFor('lastModified')).to.equal('none');
    el._sort = undefined;
    expect(el.sortDirectionFor('name')).to.equal('none');
  });

  it('retains the sentinel when a grouped, filtered page has no visible items', async () => {
    await fixture();
    el.loadMore = () => { };
    el._bulkLoading = true;
    el.groupByType = true;
    el._listItems = [{ path: '/o/r/page.html', name: 'page', ext: 'html' }];
    el._hiddenTypes = new Set(['Page']);
    el._continuationToken = 'next';
    el._allPagesLoaded = false;
    await rerender();
    expect(el.shadowRoot.querySelector('da-file-item')).to.be.null;
    expect(el.shadowRoot.querySelector('.da-list-sentinel')).to.exist;
  });

  it('renders Sheet labels in groups and the type filter', async () => {
    await fixture();
    el.groupByType = true;
    el._listItems = [{ path: '/o/r/data.json', name: 'data', ext: 'json' }];
    await rerender();
    expect(el.shadowRoot.querySelector('.da-list-group-label').textContent).to.equal('Sheet');
    expect(el.shadowRoot.querySelector('.da-list-group-count').textContent).to.equal('1');
    const labels = [...el.shadowRoot.querySelectorAll('.da-list-types-row')];
    const sheet = labels.find((label) => label.textContent.trim() === 'Sheet');
    expect(sheet).to.exist;
  });

  it('filters by type and restores all types', async () => {
    await fixture();
    el._listItems = [
      { path: '/o/r/page.html', name: 'page', ext: 'html' },
      { path: '/o/r/data.json', name: 'data', ext: 'json' },
    ];
    el.toggleTypeVisibility('Page');
    await rerender();
    expect(el.filteredItems.map((item) => item.ext)).to.deep.equal(['json']);
    el.toggleAllTypesVisibility();
    await rerender();
    expect(el.filteredItems.length).to.equal(2);
  });

  it('collapses and expands type groups without changing the data', async () => {
    await fixture();
    el.groupByType = true;
    el._listItems = [{ path: '/o/r/page.html', name: 'page', ext: 'html' }];
    el.toggleTypeGroup('Page');
    await rerender();
    expect(el.shadowRoot.querySelector('da-file-item')).to.be.null;
    expect(el.shadowRoot.querySelector('.da-list-group-toggle').getAttribute('aria-expanded')).to.equal('false');
    el.toggleTypeGroup('Page');
    await rerender();
    expect(el.shadowRoot.querySelector('da-file-item')).to.exist;
  });

  it('loads remaining pages before presenting the complete type selection', async () => {
    await fixture();
    el._continuationToken = 'next';
    el._allPagesLoaded = false;
    el.loadAllPages = async () => {
      el._listItems = [{ path: '/o/r/data.json', name: 'data', ext: 'json' }];
      el._allPagesLoaded = true;
      el._continuationToken = null;
    };
    await el.toggleTypesPopover(document.createElement('button'));
    expect(el.allTypeLabels).to.deep.equal(['Sheet']);
    expect(el._bulkLoading).to.be.false;
  });

  it('Hides the action bar when no items are selected', async () => {
    await fixture({ fullpath: '/o/r' });
    el._selectedItems = [];
    await rerender();
    const bar = el.shadowRoot.querySelector('da-actionbar');
    expect(bar.getAttribute('data-visible')).to.equal('false');
  });

  it('Shows the action bar when items are selected', async () => {
    await fixture({ fullpath: '/o/r' });
    el._selectedItems = [{ path: '/x' }];
    await rerender();
    const bar = el.shadowRoot.querySelector('da-actionbar');
    expect(bar.getAttribute('data-visible')).to.equal('true');
  });

  it('Forwards hidePublishConfs to the action bar', async () => {
    await fixture({ fullpath: '/o/r', hidePublishConfs: ['/o/r/blog'] });
    await rerender();
    const bar = el.shadowRoot.querySelector('da-actionbar');
    expect(bar.hidePublishConfs).to.deep.equal(['/o/r/blog']);
  });

  it('renders supplied items in a card grid with select-all', async () => {
    await fixture({
      select: true,
      view: 'card',
      listItems: [
        { path: '/org/site/a.html', name: 'a', ext: 'html' },
        { path: '/org/site/b.png', name: 'b', ext: 'png' },
      ],
    });
    const items = el.shadowRoot.querySelectorAll('.da-card-grid da-file-item');
    expect(items).to.have.length(2);
    expect(items[0].getAttribute('view')).to.equal('card');
    expect(el.shadowRoot.querySelector('.da-browse-table-header').classList.contains('is-card')).to.be.true;
    expect(el.shadowRoot.querySelector('input[name="select-all"]')).to.exist;
    el.view = 'list';
    await rerender();
    expect(el.shadowRoot.querySelector('.da-card-grid')).to.be.null;
    expect(el.shadowRoot.querySelector('da-file-item').hasAttribute('view')).to.be.false;
  });

  it('shows the card sort control only for an active sort', async () => {
    await fixture({ view: 'card', listItems: [] });
    expect(el.shadowRoot.querySelector('.da-card-sort')).to.be.null;
    el._sort = { property: 'lastModified', direction: 'descending' };
    await rerender();
    expect(el.shadowRoot.querySelector('.da-card-sort button').textContent.trim())
      .to.equal('Modified');
    expect(el.shadowRoot.querySelector('.da-card-sort').getAttribute('aria-sort'))
      .to.equal('descending');
    el._sort = { property: 'name', direction: 'none' };
    await rerender();
    expect(el.shadowRoot.querySelector('.da-card-sort')).to.be.null;
    el.view = 'list';
    await rerender();
    expect(el.shadowRoot.querySelector('.da-card-grid')).to.be.null;
    expect(el.shadowRoot.querySelector('.da-card-sort')).to.be.null;
  });
});

describe('da-list pagination observer', () => {
  let el;
  let savedFetch;

  beforeEach(async () => {
    // Setting _continuationToken in tests below renders the sentinel, which
    // the IntersectionObserver may immediately consider intersecting and
    // trigger loadMore() → fetch. Stub fetch so it stays in-process.
    savedFetch = window.fetch;
    window.fetch = () => Promise.resolve(new Response('[]', { status: 200 }));
    el = document.createElement('da-list');
    // Initialize so renderCheckBox()/isSelectAll don't throw on first render
    el._listItems = [];
    const initialized = spy(el, 'firstUpdated');
    try {
      document.body.appendChild(el);
      await el.updateComplete;
      await initialized.firstCall.returnValue;
    } finally {
      initialized.restore();
    }
  });

  afterEach(() => {
    if (el.parentElement) el.remove();
    window.fetch = savedFetch;
  });

  it('setupObserver creates an IntersectionObserver only once', () => {
    el.setupObserver();
    const first = el._observer;
    el.setupObserver();
    expect(el._observer).to.equal(first);
  });

  it('checkLoadMore is callable without throwing', async () => {
    el._continuationToken = 'tok';
    el._allPagesLoaded = false;
    el._isLoadingMore = false;
    // checkLoadMore looks at intersection state via _observer — without an
    // observer/sentinel it's a no-op. Just verify it doesn't throw.
    expect(() => el.checkLoadMore()).not.to.throw();
  });

  it('disconnectedCallback disconnects the observer', () => {
    el.setupObserver();
    let disconnected = false;
    el._observer.disconnect = () => { disconnected = true; };
    el.disconnectedCallback();
    expect(disconnected).to.be.true;
  });
});
