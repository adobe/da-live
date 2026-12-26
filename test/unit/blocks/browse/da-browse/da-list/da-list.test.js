/* eslint-disable no-underscore-dangle */
import { expect } from '@esm-bundle/chai';
import { stub, useFakeTimers } from 'sinon';
import { setNx, getNx2, getNx2Api } from '../../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
const { getSiteLimiter } = await import(`${getNx2()}/utils/rate-limit.js`);

const { default: DaList } = await import('../../../../../../blocks/browse/da-browse/da-list/da-list.js');
const { MAX_PREFLIGHT_COUNT } = await import('../../../../../../blocks/browse/da-browse/da-list-base/da-list-base.js');

function makeList() {
  const el = new DaList();
  el.dispatchEvent = () => {};
  return el;
}

describe('DaList helpers', () => {
  describe('handleItemAction pagination', () => {
    let el;
    let item;
    let responses;
    let requests;
    let fetchStub;

    beforeEach(() => {
      el = makeList();
      item = {
        path: '/pagination-org/pagination-site/folder',
        destination: '/pagination-org/pagination-site/.trash/folder',
        name: 'folder',
        isChecked: true,
      };
      el._listItems = [item];
      el._listItemPaths = new Set([item.path]);
      el._itemErrors = [];
      responses = [];
      requests = [];
      fetchStub = stub(window, 'fetch').callsFake(async (url, opts = {}) => {
        if (!/^https:\/\/admin\.da\.live\/(source|copy|move)\//.test(url)) {
          return new Response('{}');
        }
        requests.push({ url, opts });
        expect(el._listItems).to.include(item);
        expect(item.isChecked).to.be.true;
        if (!responses.length) throw new Error('Unexpected additional mutation request');
        return responses.shift();
      });
    });

    afterEach(() => fetchStub.restore());

    ['delete', 'copy', 'move'].forEach((type) => {
      it(`continues ${type} through every 206 page before updating the list`, async () => {
        responses.push(
          new Response(JSON.stringify({ continuationToken: 'page-2' }), { status: 206 }),
          new Response(JSON.stringify({ continuationToken: 'page-3' }), { status: 206 }),
          new Response(null, { status: 204 }),
        );

        await el.handleItemAction({ item, type });

        expect(requests).to.have.length(3);
        expect(requests.map(({ opts }) => opts.body?.get('continuation-token') ?? null))
          .to.deep.equal([null, 'page-2', 'page-3']);
        const route = type === 'delete' ? 'source' : type;
        const suffix = type === 'delete' ? '/' : '';
        requests.forEach(({ url, opts }) => {
          expect(url).to.equal(`https://admin.da.live/${route}${item.path}${suffix}`);
          expect(opts.method).to.equal(type === 'delete' ? 'DELETE' : 'POST');
          if (type !== 'delete') expect(opts.body.get('destination')).to.equal(item.destination);
        });
        expect(el._itemErrors).to.have.length(0);
        expect(item.isChecked).to.be.false;
        expect(el._listItems.includes(item)).to.equal(type === 'copy');
      });
    });

    ['{}', '{"continuationToken":""}', '{"continuationToken":42}', 'null', 'invalid JSON'].forEach((body) => {
      it(`keeps a partial deletion visible when its token is invalid: ${body}`, async () => {
        responses.push(new Response(body, { status: 206 }));

        await el.handleItemAction({ item, type: 'delete' });

        expect(requests).to.have.length(1);
        expect(el._listItems).to.include(item);
        expect(item.isChecked).to.be.true;
        expect(el._itemErrors).to.have.length(1);
        expect(el._itemErrors[0].message).to.equal("Couldn't delete item");
      });
    });

    it('keeps the item visible when a continuation request fails', async () => {
      responses.push(
        new Response(JSON.stringify({ continuationToken: 'page-2' }), { status: 206 }),
        new Response('Delete failed', { status: 500 }),
      );

      await el.handleItemAction({ item, type: 'delete' });

      expect(requests).to.have.length(2);
      expect(requests[1].opts.body.get('continuation-token')).to.equal('page-2');
      expect(el._listItems).to.include(item);
      expect(item.isChecked).to.be.true;
      expect(el._itemErrors).to.have.length(1);
    });

    it('falls back to deleting the source when the initial move returns 403', async () => {
      responses.push(
        new Response('Forbidden', { status: 403 }),
        new Response(null, { status: 204 }),
      );

      await el.handleItemAction({ item, type: 'move' });

      expect(requests.map(({ opts }) => opts.method)).to.deep.equal(['POST', 'DELETE']);
      expect(requests[1].url).to.equal(`https://admin.da.live/source${item.path}/`);
      expect(el._itemErrors).to.have.length(0);
      expect(el._listItems).not.to.include(item);
      expect(item.isChecked).to.be.false;
    });

    [1, 2].forEach((completedPages) => {
      it(`does not delete the source when move returns 403 after ${completedPages} completed pages`, async () => {
        responses.push(
          ...Array.from({ length: completedPages }, (_, index) => new Response(
            JSON.stringify({ continuationToken: `page-${index + 2}` }),
            { status: 206 },
          )),
          new Response('Forbidden', { status: 403 }),
          new Response(null, { status: 204 }),
        );

        await el.handleItemAction({ item, type: 'move' });

        expect(requests).to.have.length(completedPages + 1);
        expect(requests.every(({ opts }) => opts.method === 'POST')).to.be.true;
        expect(el._listItems).to.include(item);
        expect(item.isChecked).to.be.true;
        expect(el._itemErrors).to.have.length(1);
        expect(el._itemErrors[0].message).to.equal("Couldn't move item");
      });
    });

    it('does not parse an empty 204 response', async () => {
      const response = new Response(null, { status: 204 });
      const json = stub(response, 'json').throws(new Error('204 has no JSON body'));
      responses.push(response);

      await el.handleItemAction({ item, type: 'delete' });

      expect(json.called).to.be.false;
      expect(requests).to.have.length(1);
      expect(el._itemErrors).to.have.length(0);
      expect(el._listItems).not.to.include(item);
    });
  });

  describe('handleItemAction copy on Helix 6', () => {
    let el;
    let source;
    let origFetch;
    beforeEach(async () => {
      origFetch = window.fetch;
      window.fetch = async (url) => {
        const upgraded = String(url).includes('/ping/copy-org/copy-site');
        return new Response('{}', { headers: upgraded ? { 'x-api-upgrade-available': 'true' } : {} });
      };
      el = makeList();
      ({ source } = await getNx2Api());
      stub(source, 'copy').resolves(new Response('', { status: 200 }));
      stub(source, 'copyFolder').resolves(new Response('', { status: 200 }));
    });
    afterEach(() => {
      window.fetch = origFetch;
      source.copy.restore();
      source.copyFolder.restore();
    });

    it('Copies a folder to its path in the site', async () => {
      const item = {
        name: 'folder',
        path: '/copy-org/copy-site/a/folder',
        destination: '/copy-org/copy-site/b/folder',
      };
      await el.handleItemAction({ item, type: 'copy' });
      expect(source.copy.called).to.be.false;
      const [path, args] = source.copyFolder.firstCall.args;
      expect(path).to.equal('/copy-org/copy-site/a/folder');
      expect(args.destination).to.equal('/b/folder');
      expect(el._listItems[0].path).to.equal('/copy-org/copy-site/b/folder');
    });

    it('Copies a file with the file copy', async () => {
      const item = {
        name: 'page',
        ext: 'html',
        path: '/copy-org/copy-site/a/page.html',
        destination: '/copy-org/copy-site/b/page.html',
      };
      await el.handleItemAction({ item, type: 'copy' });
      expect(source.copyFolder.called).to.be.false;
      expect(source.copy.firstCall.args[1].destination).to.equal('/copy-org/copy-site/b/page.html');
    });

    it('Does not use the folder copy for a folder from another site', async () => {
      const item = {
        name: 'folder',
        path: '/copy-org/copy-site/a/folder',
        destination: '/copy-org/copy-site-2/a/folder',
      };
      await el.handleItemAction({ item, type: 'copy' });
      expect(source.copyFolder.called).to.be.false;
    });

    it('Does not use the folder copy on a legacy site', async () => {
      el._isHlx6 = true;
      const item = {
        name: 'folder',
        path: '/copy-org/legacy-site/a/folder',
        destination: '/copy-org/legacy-site/b/folder',
      };
      await el.handleItemAction({ item, type: 'copy' });
      expect(source.copyFolder.called).to.be.false;
      expect(source.copy.firstCall.args[1].destination).to.equal('/copy-org/legacy-site/b/folder');
    });
  });

  describe('handlePaste with a taken name on Helix 6', () => {
    let el;
    let pasted;
    let origFetch;
    const folder = { name: 'folder', path: '/paste-org/paste-site/a/folder' };
    const page = { name: 'page', ext: 'html', path: '/paste-org/paste-site/a/page.html' };
    const submit = (name) => el.handlePasteName({ detail: { name } });

    beforeEach(() => {
      origFetch = window.fetch;
      window.fetch = async (url) => {
        const upgraded = String(url).includes('/ping/paste-org/paste-site');
        return new Response('{}', { headers: upgraded ? { 'x-api-upgrade-available': 'true' } : {} });
      };
      el = makeList();
      el.fullpath = '/paste-org/paste-site/a';
      el._listItems = [folder, page];
      pasted = [];
      el.handleItemAction = async ({ item, type }) => {
        pasted.push([type, item.name, item.destination]);
      };
    });
    afterEach(() => { window.fetch = origFetch; });

    it('Asks for a name before it copies', async () => {
      el._selectedItems = [folder];
      await el.handlePaste({ detail: {} });
      expect(pasted).to.deep.equal([]);
      expect(el._paste.item.name).to.equal('folder-copy');
    });

    it('Copies a folder to the given name', async () => {
      el._selectedItems = [folder];
      await el.handlePaste({ detail: {} });
      await submit('renamed');
      expect(pasted).to.deep.equal([['copy', 'renamed', '/paste-org/paste-site/a/renamed']]);
      expect(el._paste).to.equal(null);
    });

    it('Copies a file to the given name and keeps its extension', async () => {
      el._selectedItems = [page];
      await el.handlePaste({ detail: {} });
      await submit('renamed');
      expect(pasted).to.deep.equal([['copy', 'renamed', '/paste-org/paste-site/a/renamed.html']]);
    });

    it('Removes leading hyphens from the name', async () => {
      el._selectedItems = [folder];
      await el.handlePaste({ detail: {} });
      await submit('-renamed');
      expect(pasted).to.deep.equal([['copy', 'renamed', '/paste-org/paste-site/a/renamed']]);
    });

    it('Asks again when the given name is taken', async () => {
      el._selectedItems = [folder];
      await el.handlePaste({ detail: {} });
      await submit('folder');
      expect(pasted).to.deep.equal([]);
      expect(el._paste.error).to.include('already exists');
    });

    it('Copies once when the name is submitted twice', async () => {
      el._selectedItems = [folder];
      await el.handlePaste({ detail: {} });
      await Promise.all([submit('renamed'), submit('renamed')]);
      expect(pasted).to.have.length(1);
    });

    it('Does not ask when the name is free', async () => {
      el.fullpath = '/paste-org/paste-site/b';
      el._listItems = [];
      el._selectedItems = [folder];
      await el.handlePaste({ detail: {} });
      expect(pasted).to.deep.equal([['copy', 'folder', '/paste-org/paste-site/b/folder']]);
    });

    it('Does not ask for several items', async () => {
      el._selectedItems = [folder, page];
      await el.handlePaste({ detail: {} });
      expect(pasted.map(([, name]) => name)).to.deep.equal(['folder-copy', 'page-copy']);
    });

    it('Does not ask on a legacy site', async () => {
      const item = { name: 'folder', path: '/paste-org/legacy-site/a/folder' };
      el.fullpath = '/paste-org/legacy-site/a';
      el._listItems = [item];
      el._selectedItems = [item];
      await el.handlePaste({ detail: {} });
      expect(pasted.map(([, name]) => name)).to.deep.equal(['folder-copy']);
    });
  });

  describe('getDirectorySnapshot', () => {
    it('waits for initial metadata without changing rows or pagination', async () => {
      const el = makeList();
      Object.defineProperty(el, 'updateComplete', { value: Promise.resolve(true) });
      let finish;
      el._directoryReady = new Promise((resolve) => { finish = resolve; });
      el.fullpath = '/o/r';
      const pending = el.getDirectorySnapshot();
      const items = [{ path: '/o/r/a.html', name: 'a', ext: 'html', isChecked: true }];
      el._listItems = items;
      el._continuationToken = 'next';
      el._allPagesLoaded = false;
      finish();
      const snapshot = await pending;
      expect(snapshot).to.deep.equal({ fullpath: '/o/r', items, version: items, continuationToken: 'next', complete: false });
      expect(el._listItems).to.equal(items);
      expect(el._continuationToken).to.equal('next');
    });

    it('reports an initial listing error instead of calling an empty list complete', async () => {
      const el = makeList();
      Object.defineProperty(el, 'updateComplete', { value: Promise.resolve(true) });
      el._directoryError = 'Not permitted to list filenames';
      try {
        await el.getDirectorySnapshot();
        expect.fail('Expected listing error');
      } catch (error) {
        expect(error.message).to.equal('Not permitted to list filenames');
      }
    });
  });

  describe('mergeUniqueItemsByPath', () => {
    it('Returns existing items when nothing is incoming', () => {
      const el = makeList();
      const result = el.mergeUniqueItemsByPath([{ path: '/a' }], []);
      expect(result).to.deep.equal([{ path: '/a' }]);
    });

    it('Filters duplicates that share a path', () => {
      const el = makeList();
      const result = el.mergeUniqueItemsByPath(
        [{ path: '/a' }],
        [{ path: '/a' }, { path: '/b' }],
      );
      expect(result.map((i) => i.path)).to.deep.equal(['/a', '/b']);
    });

    it('Skips items without a path', () => {
      const el = makeList();
      const result = el.mergeUniqueItemsByPath([], [null, { path: '' }, { path: '/x' }]);
      expect(result).to.deep.equal([{ path: '/x' }]);
    });

    it('Updates the provided pathIndex set', () => {
      const el = makeList();
      const seen = new Set();
      el.mergeUniqueItemsByPath([], [{ path: '/x' }], seen);
      expect(seen.has('/x')).to.be.true;
    });
  });

  describe('resetListItemPaths', () => {
    it('Rebuilds the path Set from the list', () => {
      const el = makeList();
      el.resetListItemPaths([{ path: '/a' }, { path: '/b' }, null]);
      expect([...el._listItemPaths]).to.deep.equal(['/a', '/b']);
    });

    it('Defaults to an empty list', () => {
      const el = makeList();
      el.resetListItemPaths();
      expect([...el._listItemPaths]).to.deep.equal([]);
    });
  });

  describe('setStatus', () => {
    it('Sets a status object with type/text/description', () => {
      const el = makeList();
      el.setStatus('Hi', 'desc', 'success');
      expect(el._status).to.deep.equal({ type: 'success', text: 'Hi', description: 'desc' });
    });

    it('Clears the status when text is omitted', () => {
      const el = makeList();
      el._status = { type: 'info', text: 'x', description: '' };
      el.setStatus();
      expect(el._status).to.equal(null);
    });
  });

  describe('handlePermissions', () => {
    it('Tracks permissions and dispatches onpermissions', () => {
      const el = makeList();
      let received;
      el.dispatchEvent = (e) => { received = e; };
      el.handlePermissions(['read', 'write']);
      expect(el._permissions).to.deep.equal(['read', 'write']);
      expect(received.type).to.equal('onpermissions');
      expect(received.detail).to.deep.equal(['read', 'write']);
    });

    it('Dispatches the same detail array passed in', () => {
      const el = makeList();
      const perms = ['read'];
      let received;
      el.dispatchEvent = (e) => { received = e.detail; };
      el.handlePermissions(perms);
      expect(received).to.equal(perms);
    });
  });

  describe('handleClear', () => {
    it('Resets selection and toggles state', () => {
      const el = makeList();
      el._selectedItems = [{}];
      el._listItems = [{ isChecked: true }, { isChecked: false }];
      el.handleClear();
      expect(el._selectedItems).to.deep.equal([]);
      expect(el._listItems[0].isChecked).to.be.false;
    });
  });

  describe('handleErrorClose / handleConfirmClose', () => {
    it('handleErrorClose clears _itemErrors', () => {
      const el = makeList();
      el._itemErrors = [{}, {}];
      el.handleErrorClose();
      expect(el._itemErrors).to.deep.equal([]);
    });

    it('handleConfirmClose clears _confirm/_confirmText/_unpublish', () => {
      const el = makeList();
      el._confirm = { open: true };
      el._confirmText = 'YES';
      el._unpublish = true;
      el.handleConfirmClose();
      expect(el._confirm).to.equal(null);
      expect(el._confirmText).to.equal(null);
      expect(el._unpublish).to.equal(null);
    });
  });

  describe('wait', () => {
    it('Returns a promise that resolves after the given milliseconds', async () => {
      const el = makeList();
      const start = Date.now();
      await el.wait(20);
      const elapsed = Date.now() - start;
      expect(elapsed).to.be.at.least(15);
    });
  });

  describe('getSortFn', () => {
    it('Builds an ascending sort comparator on a string property', () => {
      const el = makeList();
      const fn = el.getSortFn(1, -1, 'name');
      const items = [{ name: 'b' }, { name: 'a' }, { name: 'c' }];
      items.sort(fn);
      expect(items.map((i) => i.name)).to.deep.equal(['a', 'b', 'c']);
    });

    it('Builds a descending sort comparator', () => {
      const el = makeList();
      const fn = el.getSortFn(-1, 1, 'name');
      const items = [{ name: 'b' }, { name: 'a' }, { name: 'c' }];
      items.sort(fn);
      expect(items.map((i) => i.name)).to.deep.equal(['c', 'b', 'a']);
    });

    it('Defaults missing lastModified values to "" so they sort consistently', () => {
      const el = makeList();
      const fn = el.getSortFn(1, -1, 'lastModified');
      const items = [{}, { lastModified: 'a' }];
      items.sort(fn);
      // Both items now have a lastModified property; "" < "a" so empty comes first.
      expect(items[0].lastModified).to.equal('');
      expect(items[1].lastModified).to.equal('a');
    });
  });

  describe('handleSort', () => {
    let storageDescriptor;

    beforeEach(() => {
      storageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
      Object.defineProperty(window, 'localStorage', { configurable: true, value: sessionStorage });
      localStorage.removeItem('da-browse-settings');
    });

    afterEach(() => {
      localStorage.removeItem('da-browse-settings');
      Object.defineProperty(window, 'localStorage', storageDescriptor);
    });

    it('does not touch browse settings itself', async () => {
      const el = makeList();
      el.sort = true;
      localStorage.setItem('da-browse-settings', '{"groupByType":true}');
      await el.setSort('name', 'ascending');
      expect(localStorage.getItem('da-browse-settings')).to.equal('{"groupByType":true}');
    });

    it('reports no sort before a user chooses a column', () => {
      expect(makeList().sortState).to.deep.equal({ property: null, direction: 'none', loading: false });
    });

    it('applies all four explicit sorts while keeping favorites first', async () => {
      const el = makeList();
      el._listItems = [
        { name: 'z', lastModified: 5, isFavorited: true },
        { name: 'b', lastModified: 20 },
        { name: 'a', lastModified: 10 },
      ];
      for (const [property, direction, names] of [
        ['name', 'ascending', ['z', 'a', 'b']],
        ['name', 'descending', ['z', 'b', 'a']],
        ['lastModified', 'descending', ['z', 'b', 'a']],
        ['lastModified', 'ascending', ['z', 'a', 'b']],
      ]) {
        // eslint-disable-next-line no-await-in-loop
        await el.setSort(property, direction);
        expect(el._listItems.map((item) => item.name)).to.deep.equal(names);
        expect(el.sortState).to.deep.equal({ property, direction, loading: false });
      }
    });

    it('does not claim sorting completed while pagination is still loading', async () => {
      const el = makeList();
      el._listItems = [{ name: 'b' }, { name: 'a' }];
      let finish;
      el.ensureAllPagesLoadedForSort = () => new Promise((resolve) => { finish = resolve; });
      const pending = el.setSort('name', 'ascending');
      expect(el.sortState).to.deep.equal({ property: null, direction: 'none', loading: true });
      finish();
      await pending;
      expect(el.sortState).to.deep.equal({ property: 'name', direction: 'ascending', loading: false });
    });

    it('reports incomplete pagination without labeling a partial list as sorted', async () => {
      const el = makeList();
      el._continuationToken = 'next';
      el.ensureAllPagesLoadedForSort = async () => {};
      await el.setSort('name', 'ascending');
      expect(el.sortState.property).to.be.null;
      expect(el._status.type).to.equal('error');
    });

    it('does not apply a pending sort to a different folder', async () => {
      const el = makeList();
      el.fullpath = '/org/site/one';
      el.ensureAllPagesLoadedForSort = async () => { el.fullpath = '/org/site/two'; };
      await el.setSort('name', 'ascending');
      expect(el.sortState.property).to.be.null;
    });

    it('keeps sorting after creating and renaming an item', async () => {
      const el = makeList();
      el._listItems = [{ path: '/b', name: 'b' }, { path: '/d', name: 'd' }];
      await el.setSort('name', 'ascending');
      el.newItem = { path: '/c', name: 'c' };
      el.handleNewItem();
      expect(el._listItems.map((item) => item.name)).to.deep.equal(['b', 'c', 'd']);
      el.handleRenameCompleted({ detail: { oldPath: '/d', path: '/a', name: 'a' } });
      expect(el._listItems.map((item) => item.name)).to.deep.equal(['a', 'b', 'c']);
      expect(el.sortState.direction).to.equal('ascending');
    });

    it('ascending sorts a → z', () => {
      const el = makeList();
      el._listItems = [{ name: 'b' }, { name: 'a' }];
      el.handleSort('ascending', 'name');
      expect(el._listItems.map((i) => i.name)).to.deep.equal(['a', 'b']);
    });

    it('descending sorts z → a', () => {
      const el = makeList();
      el._listItems = [{ name: 'a' }, { name: 'b' }];
      el.handleSort('descending', 'name');
      expect(el._listItems.map((i) => i.name)).to.deep.equal(['b', 'a']);
    });
  });

  describe('filteredItems getter', () => {
    it('Returns full list when no filter is active', () => {
      const el = makeList();
      el._listItems = [{ name: 'alpha' }, { name: 'beta' }];
      expect(el.filteredItems).to.deep.equal(el._listItems);
    });

    it('Returns only items whose type is visible', () => {
      const el = makeList();
      el._listItems = [{ name: 'alpha', ext: 'html' }, { name: 'beta', ext: 'json' }, { name: 'alphabet', ext: 'html' }];
      el._hiddenTypes = new Set(['Sheet']);
      expect(el.filteredItems.map((i) => i.name)).to.deep.equal(['alpha', 'alphabet']);
    });

    it('Returns empty array when no items match the filter', () => {
      const el = makeList();
      el._listItems = [{ name: 'alpha', ext: 'html' }, { name: 'beta', ext: 'html' }];
      el._hiddenTypes = new Set(['Page']);
      expect(el.filteredItems).to.deep.equal([]);
    });
  });

  describe('isSelectAll getter', () => {
    it('Is true when every list item is selected', () => {
      const el = makeList();
      el._listItems = [{ isChecked: true }, { isChecked: true }];
      expect(el.isSelectAll).to.be.true;
    });

    it('Is false when some items are unchecked', () => {
      const el = makeList();
      el._listItems = [{ isChecked: false }, { isChecked: true }];
      expect(el.isSelectAll).to.be.false;
    });

    it('Is false when there are no items', () => {
      const el = makeList();
      el._listItems = [];
      expect(el.isSelectAll).to.be.false;
    });

    it('Is true when all filtered items are checked, even if unfiltered items are not', () => {
      const el = makeList();
      el._listItems = [
        { name: 'alpha', ext: 'html', isChecked: true },
        { name: 'beta', ext: 'json', isChecked: false },
      ];
      el._hiddenTypes = new Set(['Sheet']);
      expect(el.isSelectAll).to.be.true;
    });

    it('Is false when some filtered items are unchecked', () => {
      const el = makeList();
      el._listItems = [
        { name: 'alpha', ext: 'html', isChecked: true },
        { name: 'alphabet', ext: 'html', isChecked: false },
        { name: 'beta', ext: 'json', isChecked: true },
      ];
      el._hiddenTypes = new Set(['Sheet']);
      expect(el.isSelectAll).to.be.false;
    });
  });

  describe('_itemString getter', () => {
    it('Pluralizes for >1 selected item', () => {
      const el = makeList();
      el._selectedItems = [{}, {}];
      expect(el._itemString).to.equal('items');
    });

    it('Singular for 1 selected item', () => {
      const el = makeList();
      el._selectedItems = [{}];
      expect(el._itemString).to.equal('item');
    });
  });

  describe('hasPaginationStateChanges', () => {
    it('Returns true when _isLoadingMore changed', () => {
      const el = makeList();
      const props = new Map([['_isLoadingMore', false]]);
      expect(el.hasPaginationStateChanges(props)).to.be.true;
    });

    it('Returns false for unrelated property changes', () => {
      const el = makeList();
      const props = new Map([['_canDelete', false]]);
      expect(el.hasPaginationStateChanges(props)).to.be.false;
    });

    it('Returns true when _listItems changed length', () => {
      const el = makeList();
      el._listItems = [{}, {}, {}];
      const props = new Map([['_listItems', [{}, {}]]]);
      expect(el.hasPaginationStateChanges(props)).to.be.true;
    });
  });

  describe('handleNewItem', () => {
    it('Pushes a newItem entry into _listItems and clears it', () => {
      const el = makeList();
      el._listItems = [];
      el._listItemPaths = new Set();
      el.newItem = { name: 'new', path: '/n', ext: 'html' };
      el.handleNewItem();
      expect(el._listItems[0]).to.deep.include({ name: 'new', path: '/n' });
      expect(el.newItem).to.equal(null);
      expect([...el._listItemPaths]).to.deep.equal(['/n']);
    });

    it('Does not add to path set when item has no path', () => {
      const el = makeList();
      el._listItems = [];
      el._listItemPaths = new Set();
      el.newItem = { name: 'orphan' };
      el.handleNewItem();
      expect(el._listItemPaths.size).to.equal(0);
    });

    it('Skips unshift when path already exists in _listItemPaths (dedup)', () => {
      const el = makeList();
      const existing = { name: 'doc', path: '/n', ext: 'html' };
      el._listItems = [existing];
      el._listItemPaths = new Set(['/n']);
      el.newItem = { name: 'doc', path: '/n', ext: 'html' };
      el.handleNewItem();
      expect(el._listItems.length).to.equal(1);
      expect(el.newItem).to.equal(null);
    });
  });

  describe('handleRenameCompleted', () => {
    it('Updates the matching item and refreshes the path set', () => {
      const el = makeList();
      el._listItems = [{ path: '/a' }, { path: '/b' }];
      el._listItemPaths = new Set(['/a', '/b']);
      el.handleRenameCompleted({ detail: { oldPath: '/a', path: '/c', name: 'c', date: 1 } });
      expect(el._listItems[0]).to.deep.include({ path: '/c', name: 'c', lastModified: 1 });
      expect(el._listItemPaths.has('/c')).to.be.true;
      expect(el._listItemPaths.has('/a')).to.be.false;
    });

    it('Returns early when the old path is not in the list', () => {
      const el = makeList();
      el._listItems = [{ path: '/a' }];
      el._listItemPaths = new Set(['/a']);
      el.handleRenameCompleted({ detail: { oldPath: '/missing', path: '/x' } });
      expect(el._listItems[0]).to.deep.equal({ path: '/a' });
    });
  });

  describe('setDropMessage', () => {
    it('Reports the count of in-progress imports', () => {
      const el = makeList();
      el._dropFiles = [{ imported: false }, { imported: false }, { imported: true }];
      el.setDropMessage();
      expect(el._dropMessage).to.equal('Importing - 2  items');
    });

    it('Reports the empty drop message when no files are pending', () => {
      const el = makeList();
      el._dropFiles = [{ imported: true }];
      el.setDropMessage();
      expect(el._dropMessage).to.equal('Drop content here');
    });
  });

  describe('dragover', () => {
    it('preventDefaults the event', () => {
      const el = makeList();
      let prevented = false;
      el.dragover({ preventDefault: () => { prevented = true; } });
      expect(prevented).to.be.true;
    });
  });

  describe('handleItemChecked', () => {
    it('does not select filtered-out items between shift-click endpoints', () => {
      const el = makeList();
      el._listItems = [
        { name: 'alpha', ext: 'html', isChecked: false },
        { name: 'hidden', ext: 'json', isChecked: false },
        { name: 'also-visible', ext: 'html', isChecked: false },
      ];
      el._hiddenTypes = new Set(['Sheet']);
      el.handleSelectionState = () => {};
      el.handleItemChecked({ detail: { checked: true } }, el._listItems[0], 0);
      el.handleItemChecked({ detail: { checked: true, shiftKey: true } }, el._listItems[2], 2);
      expect(el._listItems.map((item) => item.isChecked)).to.deep.equal([true, false, true]);
      el._listItems.forEach((item) => { item.isChecked = false; });
      el.handleItemChecked({ detail: { checked: true, shiftKey: true } }, el._listItems[0], 0);
      expect(el._listItems.map((item) => item.isChecked)).to.deep.equal([true, false, true]);
    });

    it('Toggles a single item check state and tracks the last checked index', () => {
      const el = makeList();
      el._listItems = [{ isChecked: false }, { isChecked: false }];
      el.handleSelectionState = () => {};
      const item = el._listItems[0];
      el.handleItemChecked({ detail: { checked: true, shiftKey: false } }, item, 0);
      expect(item.isChecked).to.be.true;
      expect(el._lastCheckedIndex).to.equal(0);
    });

    it('Range-checks items when shift-clicking', () => {
      const el = makeList();
      el._listItems = [
        { isChecked: false }, { isChecked: false }, { isChecked: false }, { isChecked: false },
      ];
      el.handleSelectionState = () => {};
      el._lastCheckedIndex = 0;
      el.handleItemChecked({ detail: { checked: true, shiftKey: true } }, el._listItems[2], 2);
      expect(el._listItems.slice(0, 3).every((i) => i.isChecked)).to.be.true;
      expect(el._listItems[3].isChecked).to.be.false;
    });

    it('Resets last checked index when unchecking without shift', () => {
      const el = makeList();
      el._listItems = [{ isChecked: true }];
      el.handleSelectionState = () => {};
      el._lastCheckedIndex = 0;
      el.handleItemChecked({ detail: { checked: false, shiftKey: false } }, el._listItems[0], 0);
      expect(el._lastCheckedIndex).to.equal(null);
      expect(el._listItems[0].rename).to.be.false;
    });
  });

  describe('handleRename', () => {
    it('Marks the selected item for rename', () => {
      const el = makeList();
      el._listItems = [{ isChecked: false }, { isChecked: true }];
      el._selectedItems = [el._listItems[1]];
      el.handleRename();
      expect(el._listItems[1].rename).to.be.true;
    });

    it('Skips checked items outside the active selection', () => {
      const el = makeList();
      el._listItems = [{ isChecked: true }, { isChecked: true }];
      el._selectedItems = [el._listItems[1]];
      el.handleRename();
      expect(el._listItems[0].rename).not.to.be.true;
      expect(el._listItems[1].rename).to.be.true;
    });

    it('Does nothing without an active selection', () => {
      const el = makeList();
      el._listItems = [{ isChecked: true }];
      el._selectedItems = [];
      el.handleRename();
      expect(el._listItems[0].rename).not.to.be.true;
    });
  });

  describe('getList', () => {
    let savedFetch;
    beforeEach(() => { savedFetch = window.fetch; });
    afterEach(() => { window.fetch = savedFetch; });

    it('Returns items array from the response', async () => {
      window.fetch = () => Promise.resolve(new Response(
        JSON.stringify([{ path: '/a' }, { path: '/b' }]),
        { status: 200 },
      ));
      const el = makeList();
      el.fullpath = '/org/repo';
      const items = await el.getList();
      expect(items).to.deep.equal([{ path: '/a', isFavorited: false }, { path: '/b', isFavorited: false }]);
      expect([...el._listItemPaths]).to.deep.equal(['/a', '/b']);
      expect(el._allPagesLoaded).to.be.true;
    });

    it('Tracks continuation token from response headers', async () => {
      window.fetch = () => Promise.resolve(new Response(
        JSON.stringify([{ path: '/a' }]),
        { status: 200, headers: { 'da-continuation-token': 'tok-1' } },
      ));
      const el = makeList();
      el.fullpath = '/org/repo';
      await el.getList();
      expect(el._continuationToken).to.equal('tok-1');
      expect(el._allPagesLoaded).to.be.false;
    });

    it('Returns [] and sets emptyMessage on fetch failure', async () => {
      window.fetch = () => Promise.reject(new Error('boom'));
      const el = makeList();
      el.fullpath = '/org/repo';
      const items = await el.getList();
      expect(items).to.deep.equal([]);
      expect(el._emptyMessage).to.equal('Not permitted');
    });
  });

  describe('getList on a busy Helix 6 site', () => {
    let savedFetch;
    let listResponse;
    beforeEach(() => {
      savedFetch = window.fetch;
      listResponse = () => new Response('', { status: 429, headers: { 'retry-after': '60' } });
      window.fetch = async (url) => {
        if (url.includes('/ping/')) {
          return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
        }
        return listResponse();
      };
    });
    afterEach(() => {
      window.fetch = savedFetch;
      localStorage.removeItem('hlx6-upgrade');
    });

    it('Shows site busy with the seconds left on a 429 and pauses the site', async () => {
      const el = makeList();
      el.fullpath = '/busyorg/busy429';
      const items = await el.getList();
      expect(items).to.deep.equal([]);
      expect(el._emptyMessage).to.match(/^Site busy, trying again in \d+ s$/);
      const limit = await getSiteLimiter({ org: 'busyorg', site: 'busy429' });
      expect(limit.pausedFor()).to.be.above(50000);
      el.disconnectedCallback();
    });

    it('Shows site busy on a TypeError', async () => {
      listResponse = () => { throw new TypeError('Failed to fetch'); };
      const el = makeList();
      el.fullpath = '/busyorg/busytype';
      await el.getList();
      expect(el._emptyMessage).to.match(/^Site busy, trying again in \d+ s$/);
      el.disconnectedCallback();
    });

    it('Lists again when the pause ends', async () => {
      const limit = await getSiteLimiter({ org: 'busyorg', site: 'busyend' });
      limit.pause(100);
      listResponse = () => new Response(JSON.stringify([{ name: 'a.html', 'content-type': 'text/html' }]), { status: 200 });
      const el = makeList();
      el.fullpath = '/busyorg/busyend';
      await el.getList();
      expect(el._emptyMessage).to.match(/^Site busy, trying again in \d+ s$/);
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      expect(el._listItems.map((item) => item.path)).to.deep.equal(['/busyorg/busyend/a.html']);
    });

    it('Applies the sort when it lists again after the pause', async () => {
      const limit = await getSiteLimiter({ org: 'busyorg', site: 'busysort' });
      limit.pause(100);
      listResponse = () => new Response(JSON.stringify([{ name: 'a.html', 'content-type': 'text/html' }]), { status: 200 });
      const el = makeList();
      el.fullpath = '/busyorg/busysort';
      el.sort = true;
      el.sortPreference = { property: 'name', direction: 'ascending' };
      const sorts = [];
      el.setSort = async (property, direction) => { sorts.push(`${property} ${direction}`); };
      await el.getList();
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      expect(sorts).to.deep.equal(['name ascending']);
    });

    it('Ignores a 429 for a folder the author has left', async () => {
      let respond;
      let start;
      const started = new Promise((resolve) => { start = resolve; });
      listResponse = () => new Promise((resolve) => {
        respond = resolve;
        start();
      });
      const el = makeList();
      el.fullpath = '/busyorg/busyleft';
      const listing = el.getList();
      await started;
      el.fullpath = '/busyorg/busyleft/other';
      respond(new Response('', { status: 429, headers: { 'retry-after': '60' } }));
      await listing;
      expect(el._busyTimer).to.equal(undefined);
      expect(el._emptyMessage).to.equal('Empty');
    });

    it('Does not count a pause it did not cause', async () => {
      const limit = await getSiteLimiter({ org: 'busyorg', site: 'busywait' });
      limit.pause(100);
      const el = makeList();
      el.fullpath = '/busyorg/busywait';
      el._busy = { path: '/busyorg/busywait', tries: 2 };
      await el.getList();
      expect(el._emptyMessage).to.match(/^Site busy, trying again in \d+ s$/);
      el.disconnectedCallback();
    });

    it('Starts counting again in another folder', async () => {
      const el = makeList();
      el.fullpath = '/busyorg/busyfresh';
      el._busy = { path: '/busyorg/other', tries: 2 };
      await el.getList();
      expect(el._emptyMessage).to.match(/^Site busy, trying again in \d+ s$/);
      el.disconnectedCallback();
    });

    it('Stops trying again after three busy answers', async () => {
      const el = makeList();
      el.fullpath = '/busyorg/busyrepeat';
      el._busy = { path: '/busyorg/busyrepeat', tries: 2 };
      await el.getList();
      expect(el._emptyMessage).to.equal('Site busy, try again later');
      expect(el._busyTimer).to.equal(undefined);
    });

    it('Still says Not permitted on a 403', async () => {
      listResponse = () => new Response('', { status: 403 });
      const el = makeList();
      el.fullpath = '/busyorg/busy403';
      await el.getList();
      expect(el._emptyMessage).to.equal('Not permitted');
    });
  });

  describe('handleDelete count', () => {
    let previousCrawl;
    let savedFetch;
    beforeEach(() => {
      previousCrawl = globalThis.__crawlMock;
      savedFetch = window.fetch;
      window.fetch = async () => new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
    });
    afterEach(() => {
      globalThis.__crawlMock = previousCrawl;
      window.fetch = savedFetch;
      localStorage.removeItem('hlx6-upgrade');
    });

    it('Keeps the count of a folder it is not permitted to list', async () => {
      globalThis.__crawlMock = () => ({
        results: Promise.resolve([{ path: '/busyorg/busydel/folder/a.html' }]),
        getListErrors: () => [{ path: '/busyorg/busydel/folder/private', status: 403 }],
      });
      const el = makeList();
      el.fullpath = '/busyorg/busydel';
      el._selectedItems = [{ name: 'folder', path: '/busyorg/busydel/folder' }];
      el.checkCanUnpublish = async () => {};
      await el.handleDelete();
      expect(el._deleteCount).to.equal(1);
      expect(el._deleteCountIncomplete).to.equal(false);
    });

    it('Notes an incomplete count when folders could not be listed', async () => {
      let crawlConf;
      globalThis.__crawlMock = (conf) => {
        crawlConf = conf;
        return {
          results: Promise.resolve([{ path: '/busyorg/busydel/folder/a.html' }]),
          getListErrors: () => [{ path: '/busyorg/busydel/folder/sub', status: 429 }],
        };
      };
      const el = makeList();
      el.fullpath = '/busyorg/busydel';
      el._selectedItems = [{ name: 'folder', path: '/busyorg/busydel/folder' }];
      el.checkCanUnpublish = async () => {};
      await el.handleDelete();
      expect(crawlConf.path).to.deep.equal(['/busyorg/busydel/folder']);
      let waited;
      const listed = { ok: true, items: [] };
      await crawlConf.limit(async () => listed, { signal: new AbortController().signal, cost: 2 });
      const before = Date.now();
      const timed = async () => {
        waited = Date.now() - before;
        return listed;
      };
      await crawlConf.limit(timed, { signal: new AbortController().signal, cost: 2 });
      expect(waited).to.be.at.least(350);
      expect(el._deleteCount).to.equal(1);
      expect(el._deleteCountIncomplete).to.equal(true);
    });

    it('Says the count takes longer while it waits for a pause it did not start', async () => {
      const limit = await getSiteLimiter({ org: 'busyorg', site: 'busywait' });
      limit.pause(100);
      globalThis.__crawlMock = (conf) => ({
        results: conf.limit(async () => ({ ok: true, items: [] }), {}).then(() => []),
        getListErrors: () => [],
      });
      const el = makeList();
      el.fullpath = '/busyorg/busywait';
      el._selectedItems = [{ name: 'folder', path: '/busyorg/busywait/folder' }];
      el.checkCanUnpublish = async () => {};
      await el.handleDelete();
      expect(el._deleteCountBusy).to.equal(true);
    });
  });

  describe('loadMore', () => {
    let savedFetch;
    beforeEach(() => { savedFetch = window.fetch; });
    afterEach(() => { window.fetch = savedFetch; });

    it('Returns 0 added when already loading', async () => {
      const el = makeList();
      el._isLoadingMore = true;
      const result = await el.loadMore();
      expect(result.added).to.equal(0);
    });

    it('Returns 0 added when no continuation token', async () => {
      const el = makeList();
      el._continuationToken = null;
      const result = await el.loadMore();
      expect(result.added).to.equal(0);
    });

    it('Returns 0 added when all pages already loaded', async () => {
      const el = makeList();
      el._continuationToken = 'tok';
      el._allPagesLoaded = true;
      const result = await el.loadMore();
      expect(result.added).to.equal(0);
    });

    it('Reads next page and merges unique items', async () => {
      const el = makeList();
      el.fullpath = '/o/r';
      el._listItems = [{ path: '/a' }];
      el._continuationToken = 'tok';
      el._allPagesLoaded = false;
      el._listItemPaths = new Set(['/a']);
      window.fetch = () => Promise.resolve(new Response(
        JSON.stringify([{ path: '/b' }, { path: '/a' }]),
        { status: 200, headers: { 'da-continuation-token': 'tok-2' } },
      ));
      const result = await el.loadMore();
      expect(result.added).to.equal(1);
      expect(el._listItems.map((i) => i.path)).to.deep.equal(['/a', '/b']);
      expect(el._continuationToken).to.equal('tok-2');
    });

    it('Marks all pages loaded when no further token', async () => {
      const el = makeList();
      el.fullpath = '/o/r';
      el._continuationToken = 'tok';
      el._allPagesLoaded = false;
      el._listItems = [];
      el._listItemPaths = new Set();
      window.fetch = () => Promise.resolve(new Response(
        JSON.stringify({ items: [{ path: '/x' }] }),
        { status: 200 },
      ));
      await el.loadMore();
      expect(el._allPagesLoaded).to.be.true;
    });

    it('Quietly returns on fetch error', async () => {
      const el = makeList();
      el.fullpath = '/o/r';
      el._continuationToken = 'tok';
      window.fetch = () => Promise.reject(new Error('boom'));
      const result = await el.loadMore();
      expect(result.added).to.equal(0);
      expect(el._isLoadingMore).to.be.false;
    });
  });

  describe('loadMore on a busy Helix 6 site', () => {
    let savedFetch;
    let clock;
    let listResponse;
    let requests;
    const tooMany = () => new Response('', { status: 429, headers: { 'retry-after': '60' } });
    const nextPage = () => new Response(
      JSON.stringify([{ name: 'b.html', 'content-type': 'text/html' }]),
      { status: 200, headers: { 'da-continuation-token': 'tok-2' } },
    );
    const makeBusyList = (site) => {
      const el = makeList();
      el.fullpath = `/busyorg/${site}`;
      el._isHlx6 = true;
      el._listItems = [{ path: `/busyorg/${site}/a.html` }];
      el._listItemPaths = new Set([`/busyorg/${site}/a.html`]);
      el._continuationToken = 'tok';
      el._allPagesLoaded = false;
      return el;
    };
    const tickUntilDone = async (loading) => {
      let result;
      loading.then((value) => { result = value; });
      while (!result) {
        // eslint-disable-next-line no-await-in-loop
        await clock.tickAsync(10000);
      }
      return result;
    };
    beforeEach(() => {
      savedFetch = window.fetch;
      clock = useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      requests = [];
      window.fetch = async (url, opts) => {
        if (url.includes('/ping/')) {
          return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
        }
        requests.push(opts?.headers?.['da-continuation-token']);
        return listResponse(requests.length);
      };
    });
    afterEach(() => {
      clock.restore();
      window.fetch = savedFetch;
      localStorage.removeItem('hlx6-upgrade');
    });

    it('Waits out a 429 on a later page and loads it with the same token', async () => {
      listResponse = (call) => (call === 1 ? tooMany() : nextPage());
      const el = makeBusyList('busypage');
      const start = Date.now();
      const result = await tickUntilDone(el.loadMore());
      expect(Date.now() - start).to.be.at.least(60000);
      expect(requests).to.deep.equal(['tok', 'tok']);
      expect(result.added).to.equal(1);
      expect(el._listItems.map((item) => item.path))
        .to.deep.equal(['/busyorg/busypage/a.html', '/busyorg/busypage/b.html']);
      expect(el._continuationToken).to.equal('tok-2');
    });

    it('Keeps its token while the site stays busy', async () => {
      listResponse = () => tooMany();
      const el = makeBusyList('busystay');
      expect(await tickUntilDone(el.loadMore())).to.deep.equal({ added: 0, token: 'tok' });
      expect(requests).to.deep.equal(['tok', 'tok', 'tok']);
      expect(el._continuationToken).to.equal('tok');
      expect(el._emptyMessage).to.equal('Empty');
    });

    it('Keeps its token when every try fails to fetch', async () => {
      listResponse = () => { throw new TypeError('Failed to fetch'); };
      const el = makeBusyList('busyfetch');
      expect(await tickUntilDone(el.loadMore())).to.deep.equal({ added: 0, token: 'tok' });
      expect(requests).to.deep.equal(['tok', 'tok', 'tok']);
      expect(el._continuationToken).to.equal('tok');
    });

    it('Stops waiting for the pause when the folder changes', async () => {
      const limit = await getSiteLimiter({ org: 'busyorg', site: 'busyaway' });
      limit.pause(60000);
      listResponse = () => new Response('[]', { status: 200 });
      const el = makeBusyList('busyaway');
      const loading = el.loadMore();
      el.fullpath = '/busyorg2/away';
      await el.getList();
      expect(await loading).to.deep.equal({ added: 0, token: null });
      expect(requests).to.deep.equal([undefined]);
      expect(el._isLoadingMore).to.equal(false);
    });

    it('Ignores a page that comes back after the folder changed', async () => {
      let respond;
      let start;
      const started = new Promise((resolve) => { start = resolve; });
      listResponse = () => new Promise((resolve) => {
        respond = resolve;
        start();
      });
      const el = makeBusyList('busylate');
      const loading = el.loadMore();
      await started;
      el.fullpath = '/busyorg2/late';
      listResponse = () => new Response('[]', { status: 200 });
      await el.getList();
      respond(nextPage());
      expect(await loading).to.deep.equal({ added: 0, token: null });
      expect(el._listItems.map((item) => item.path)).to.deep.equal(['/busyorg/busylate/a.html']);
      expect(el._continuationToken).to.equal(null);
    });
  });

  describe('handleDelete', () => {
    let origFetch;
    let urls;
    beforeEach(() => {
      origFetch = window.fetch;
      urls = [];
      window.fetch = async (url) => {
        urls.push(String(url));
        if (String(url).includes('/ping/del-org/offline-site')) throw new TypeError('Failed to fetch');
        const upgraded = String(url).includes('/ping/del-org/hlx6-site');
        return new Response('[]', { status: 200, headers: upgraded ? { 'x-api-upgrade-available': 'true' } : {} });
      };
    });
    afterEach(() => { window.fetch = origFetch; });

    it('Sets _confirm to "delete"', () => {
      const el = makeList();
      el.handleDelete();
      expect(el._confirm).to.deep.equal({ type: 'delete' });
    });

    it('Refuses to delete a Helix 6 site and says why', async () => {
      const el = makeList();
      el.fullpath = '/del-org';
      el._selectedItems = [{ name: 'hlx6-site', path: '/del-org/hlx6-site' }];
      await el.handleDelete();
      expect(el._confirm).to.not.be.ok;
      expect(el._status.type).to.equal('error');
      expect(el._status.description).to.include('hlx6-site');
      expect(urls.filter((url) => !url.includes('/ping/'))).to.deep.equal([]);
    });

    it('Opens the delete confirm for a legacy site', async () => {
      const el = makeList();
      el.fullpath = '/del-org';
      el._selectedItems = [{ name: 'legacy-site', path: '/del-org/legacy-site' }];
      await el.handleDelete();
      expect(el._confirm).to.deep.equal({ type: 'delete' });
      expect(el._status).to.not.be.ok;
    });

    it('Opens the delete confirm when the Helix 6 check fails', async () => {
      const el = makeList();
      el.fullpath = '/del-org';
      el._selectedItems = [{ name: 'offline-site', path: '/del-org/offline-site' }];
      await el.handleDelete();
      expect(el._confirm).to.deep.equal({ type: 'delete' });
      expect(el._status).to.not.be.ok;
    });
  });

  describe('handlePreview', () => {
    it('Sets _confirm to preview type', () => {
      const el = makeList();
      el.handlePreview();
      expect(el._confirm).to.deep.equal({ type: 'preview' });
    });
  });

  describe('handlePublish', () => {
    it('Sets _confirm to publish type', () => {
      const el = makeList();
      el.handlePublish();
      expect(el._confirm).to.deep.equal({ type: 'publish' });
    });
  });

  describe('preflight', () => {
    const page = { name: 'a', ext: 'html', path: '/o/s/a.html' };
    const json = { name: 'd', ext: 'json', path: '/o/s/d.json' };
    const folder = { name: 'f', path: '/o/s/f' };

    it('Gates publish behind preflight with all publishable items when enforced', async () => {
      const el = makeList();
      el.preflightEnabled = true;
      el.enforcePreflight = true;
      el._selectedItems = [page, json, folder];
      await el.handlePublish();
      expect(el._confirm).to.not.be.ok;
      expect(el._preflight).to.deep.equal({ items: [page, json], publish: true });
    });

    it('Uses the normal confirm when enforced but no page is selected', () => {
      const el = makeList();
      el.preflightEnabled = true;
      el.enforcePreflight = true;
      el._selectedItems = [json];
      el.handlePublish();
      expect(el._preflight).to.not.be.ok;
      expect(el._confirm).to.deep.equal({ type: 'publish' });
    });

    it('Ignores enforcement and the Preflight button when the site has not opted in to canvas', () => {
      const el = makeList();
      el.enforcePreflight = true;
      el._selectedItems = [page];
      el.handleOpenPreflight();
      expect(el._preflight).to.not.be.ok;
      el.handlePublish();
      expect(el._preflight).to.not.be.ok;
      expect(el._confirm).to.deep.equal({ type: 'publish' });
    });

    const overCap = () => Array.from({ length: MAX_PREFLIGHT_COUNT + 1 }, (_, i) => ({ ext: 'html', path: `/o/s/${i}.html` }));

    it('Refuses to open over the page cap', async () => {
      const el = makeList();
      el.preflightEnabled = true;
      el._selectedItems = overCap();
      await el.handleOpenPreflight();
      expect(el._preflight).to.not.be.ok;
      expect(el._status).to.deep.equal({
        type: 'info',
        text: 'Too many pages',
        description: `Select at most ${MAX_PREFLIGHT_COUNT} pages to run preflight.`,
      });
    });

    it('Says publishing was refused when enforced Publish is over the page cap', async () => {
      const el = makeList();
      el.preflightEnabled = true;
      el.enforcePreflight = true;
      el._selectedItems = overCap();
      await el.handlePublish();
      expect(el._preflight).to.not.be.ok;
      expect(el._confirm).to.not.be.ok;
      expect(el._status.type).to.equal('error');
      expect(el._status.description).to.contain('Publishing requires preflight');
    });

    it('Keeps unpublished items selected after Publish Passing', () => {
      const el = makeList();
      const failed = { ...page, path: '/o/s/b.html', isChecked: true };
      el._listItems = [{ ...page, isChecked: true }, failed, { ...json, isChecked: true }];
      Object.defineProperty(el, 'actionBar', { value: {} });
      el.deselectItems([page, json]);
      expect(el._selectedItems.map((i) => i.path)).to.deep.equal([failed.path]);
    });
  });

  describe('handlePublishPassing', () => {
    let savedFetch;
    let releaseSchedule;
    beforeEach(() => {
      savedFetch = window.fetch;
      const gate = new Promise((resolve) => { releaseSchedule = resolve; });
      window.fetch = async (url) => {
        if (url.includes('snapshot-scheduler')) {
          return new Response(JSON.stringify(await gate), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      };
    });
    afterEach(() => { window.fetch = savedFetch; });

    const doc = { name: 'doc', ext: 'html', path: '/org/site/doc.html' };

    it('Keeps the preflight dialog open as "checking" until the schedule check resolves', async () => {
      const el = makeList();
      const runAemQueue = stub(el, 'runAemQueue').resolves();
      el._preflight = { items: [doc], publish: true };
      const pending = el.handlePublishPassing([doc]);
      expect(el._preflight).to.deep.include({ checking: true, publish: true });

      await el.handlePublishPassing([doc]);
      releaseSchedule({ scheduled: false });
      await pending;
      expect(el._preflight).to.equal(null);
      expect(runAemQueue.calledOnce).to.be.true;
    });

    it('Closes the preflight dialog when the scheduled-override confirm opens', async () => {
      const el = makeList();
      el._preflight = { items: [doc], publish: true };
      const pending = el.handlePublishPassing([doc]);
      releaseSchedule({ scheduled: true, scheduledPublish: '2026-12-31T00:00:00Z' });
      await pending;
      expect(el._preflight).to.equal(null);
      expect(el._confirm.scheduled).to.have.length(1);
    });

    it('Clears "checking" when publishing fails before the dialog closes', async () => {
      const el = makeList();
      stub(el, 'publishItems').rejects(new Error('schedule lookup failed'));
      el._preflight = { items: [doc], publish: true };
      let error;
      try {
        await el.handlePublishPassing([doc]);
      } catch (e) {
        error = e;
      }
      expect(error?.message).to.equal('schedule lookup failed');
      expect(el._preflight).to.deep.include({ checking: false, publish: true });
    });
  });

  describe('Publish Passing end to end', () => {
    let savedFetch;
    let api;
    let origCreate;
    let published;
    let scheduledPaths;

    const pass = { name: 'pass', ext: 'html', path: '/org/site/pass.html' };
    const fail = { name: 'fail', ext: 'html', path: '/org/site/fail.html' };
    const data = { name: 'data', ext: 'json', path: '/org/site/data.json' };

    before(async () => {
      api = await getNx2Api();
      origCreate = api.versions.create;
    });

    beforeEach(() => {
      savedFetch = window.fetch;
      api.versions.create = async () => {};
      published = [];
      scheduledPaths = [];
      window.fetch = (url, opts = {}) => {
        if (url.includes('snapshot-scheduler')) {
          const path = new URL(url).searchParams.get('path');
          const body = scheduledPaths.includes(path)
            ? { scheduled: true, scheduledPublish: '2026-12-31T00:00:00Z' } : { scheduled: false };
          return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
        }
        if (url.includes('admin.hlx.page/live') && opts.method === 'POST') {
          published.push(new URL(url).pathname);
          return Promise.resolve(new Response(JSON.stringify({ live: { url: 'https://x' } }), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify({ preview: { url: 'https://x' } }), { status: 200 }));
      };
    });

    afterEach(() => {
      window.fetch = savedFetch;
      api.versions.create = origCreate;
    });

    function listWithSelection() {
      const el = makeList();
      el._itemErrors = [];
      el._listItems = [pass, fail, data].map((item) => ({ ...item, isChecked: true }));
      Object.defineProperty(el, 'actionBar', { value: {} });
      el._preflight = { items: [pass, fail, data], publish: true };
      return el;
    }

    it('Publishes only the passing items and keeps the failed page selected', async () => {
      const el = listWithSelection();
      await el.handlePublishPassing([pass, data]);
      expect(published).to.have.length(2);
      expect(published.some((p) => p.endsWith('/pass'))).to.be.true;
      expect(published.some((p) => p.endsWith('/data.json'))).to.be.true;
      expect(published.some((p) => p.includes('fail'))).to.be.false;
      expect(el._selectedItems.map((i) => i.path)).to.deep.equal([fail.path]);
    });

    it('Carries the passing items through the scheduled-override confirm', async () => {
      scheduledPaths.push('/pass');
      const el = listWithSelection();
      await el.handlePublishPassing([pass, data]);
      expect(published).to.have.length(0);
      expect(el._confirm).to.deep.include({ items: [pass, data], keepUnpublished: true });

      let action;
      el.renderDialog = (opts) => { action = opts.action; };
      el.renderAemConfirm();
      expect(action.label).to.equal('Confirm Publish');
      await action.click();
      expect(published).to.have.length(2);
      expect(published.some((p) => p.includes('fail'))).to.be.false;
      expect(el._selectedItems.map((i) => i.path)).to.deep.equal([fail.path]);
    });

    it('Clears the whole selection after a normal publish', async () => {
      const el = listWithSelection();
      const handleClear = stub(el, 'handleClear');
      const deselectItems = stub(el, 'deselectItems');
      await el.runAemQueue('publish', { skipSchedule: true, items: [pass] });
      expect(handleClear.calledOnce).to.be.true;
      expect(deselectItems.called).to.be.false;
    });
  });

  describe('handleConfirmPublish', () => {
    let savedFetch;
    beforeEach(() => { savedFetch = window.fetch; });
    afterEach(() => { window.fetch = savedFetch; });

    it('Populates _confirm.scheduled when items have an existing schedule', async () => {
      window.fetch = (url) => {
        if (url.includes('snapshot-scheduler')) {
          return Promise.resolve(new Response(
            JSON.stringify({ scheduled: true, scheduledPublish: '2026-12-31T00:00:00Z', userId: 'user@example.com' }),
            { status: 200 },
          ));
        }
        return Promise.resolve(new Response('{}', { status: 200 }));
      };
      const el = makeList();
      el._selectedItems = [{ name: 'doc', ext: 'html', path: '/org/site/doc.html' }];
      await el.handleConfirmPublish();
      expect(el._confirm.type).to.equal('publish');
      expect(el._confirm.scheduled).to.have.length(1);
      expect(el._confirm.scheduled[0].name).to.equal('doc');
      expect(el._confirm.scheduled[0].scheduledPublish).to.equal('2026-12-31T00:00:00Z');
      expect(el._confirm.scheduled[0].userId).to.equal('user@example.com');
    });

    it('Closes the dialog and starts the queue when no items have a scheduled publish', async () => {
      window.fetch = (url) => {
        if (url.includes('snapshot-scheduler')) {
          return Promise.resolve(new Response(
            JSON.stringify({ scheduled: false }),
            { status: 200 },
          ));
        }
        return Promise.resolve(new Response('{}', { status: 200 }));
      };
      const el = makeList();
      el._selectedItems = [{ name: 'doc', ext: 'html', path: '/org/site/doc.html' }];
      await el.handleConfirmPublish();
      expect(el._confirm).to.equal(null);
    });

    it('Skips folders and link items when checking schedules', async () => {
      let schedulerCallCount = 0;
      window.fetch = (url) => {
        if (url.includes('snapshot-scheduler')) {
          schedulerCallCount += 1;
          const body = JSON.stringify({ scheduled: false });
          return Promise.resolve(new Response(body, { status: 200 }));
        }
        return Promise.resolve(new Response('{}', { status: 200 }));
      };
      const el = makeList();
      el._selectedItems = [
        { name: 'doc', ext: 'html', path: '/org/site/doc.html' },
        { name: 'folder', path: '/org/site/folder' },
        { name: 'link', ext: 'link', path: '/org/site/link.link' },
      ];
      await el.handleConfirmPublish();
      expect(schedulerCallCount).to.equal(1);
    });
  });

  describe('handleShare', () => {
    it('Sets a copied status and clears it after 3s', async () => {
      const el = makeList();
      el.handleShare();
      expect(el._status.text).to.equal('Copied');
      // We don't wait the full 3s, but verify the function ran without error.
    });
  });

  describe('handleConfirmDelete', () => {
    let savedFetch;
    beforeEach(() => { savedFetch = window.fetch; });
    afterEach(() => { window.fetch = savedFetch; });

    it('Falls through with no items selected (queue resolves immediately)', async () => {
      const el = makeList();
      el._selectedItems = [];
      el._unpublish = false;
      el._itemErrors = [];
      // We need a queue from nx; the fixture mock returns a class.
      window.fetch = () => Promise.resolve(new Response('{}', { status: 200 }));
      // handleConfirmDelete uses queue.push but with empty list nothing happens.
      await el.handleConfirmDelete();
      expect(el._itemsRemaining).to.equal(0);
    });

    it('Unpublishes HTML items by their extensionless path', async () => {
      const { aem, source } = await getNx2Api();
      const origUnPreview = aem.unPreview;
      const origUnPublish = aem.unPublish;
      const origMove = source.move;
      const unpublished = [];
      aem.unPreview = (path) => {
        unpublished.push(path);
        return { ok: true };
      };
      aem.unPublish = (path) => {
        unpublished.push(path);
        return { ok: true };
      };
      source.move = () => ({ ok: true });

      try {
        const el = makeList();
        el._itemErrors = [];
        el._listItems = [];
        el._listItemPaths = new Set();
        el._unpublish = true;
        el._confirmText = 'YES';
        el._selectedItems = [{ name: 'doc', ext: 'html', path: '/org/site/doc.html' }];

        await el.handleConfirmDelete();

        expect(unpublished).to.deep.equal(['/org/site/doc', '/org/site/doc']);
        expect(el._itemErrors).to.deep.equal([]);
      } finally {
        aem.unPreview = origUnPreview;
        aem.unPublish = origUnPublish;
        source.move = origMove;
      }
    });

    it('Unpublishes non-HTML items with their extension intact', async () => {
      const { aem, source } = await getNx2Api();
      const origUnPreview = aem.unPreview;
      const origUnPublish = aem.unPublish;
      const origMove = source.move;
      const unpublished = [];
      aem.unPreview = (path) => {
        unpublished.push(path);
        return { ok: true };
      };
      aem.unPublish = (path) => {
        unpublished.push(path);
        return { ok: true };
      };
      source.move = () => ({ ok: true });

      try {
        const el = makeList();
        el._itemErrors = [];
        el._listItems = [];
        el._listItemPaths = new Set();
        el._unpublish = true;
        el._confirmText = 'YES';
        el._selectedItems = [{ name: 'data', ext: 'json', path: '/org/site/data.json' }];

        await el.handleConfirmDelete();

        expect(unpublished).to.deep.equal(['/org/site/data.json', '/org/site/data.json']);
        expect(el._itemErrors).to.deep.equal([]);
      } finally {
        aem.unPreview = origUnPreview;
        aem.unPublish = origUnPublish;
        source.move = origMove;
      }
    });

    it('Does not record a 404 from unpreview/unpublish as an error', async () => {
      const { aem, source } = await getNx2Api();
      const origUnPreview = aem.unPreview;
      const origUnPublish = aem.unPublish;
      const origMove = source.move;
      aem.unPreview = () => ({ ok: false, status: 404 });
      aem.unPublish = () => ({ ok: false, status: 404 });
      source.move = () => ({ ok: true });

      try {
        const el = makeList();
        el._itemErrors = [];
        el._listItems = [];
        el._listItemPaths = new Set();
        el._unpublish = true;
        el._confirmText = 'YES';
        el._selectedItems = [{ name: 'doc', ext: 'html', path: '/org/site/doc.html' }];

        await el.handleConfirmDelete();

        expect(el._itemErrors).to.deep.equal([]);
      } finally {
        aem.unPreview = origUnPreview;
        aem.unPublish = origUnPublish;
        source.move = origMove;
      }
    });

    it('Still records a non-404 failure from unpreview/unpublish as an error', async () => {
      const { aem, source } = await getNx2Api();
      const origUnPreview = aem.unPreview;
      const origUnPublish = aem.unPublish;
      const origMove = source.move;
      aem.unPreview = () => ({ ok: false, status: 500 });
      aem.unPublish = () => ({ ok: false, status: 500 });
      source.move = () => ({ ok: true });

      try {
        const el = makeList();
        el._itemErrors = [];
        el._listItems = [];
        el._listItemPaths = new Set();
        el._unpublish = true;
        el._confirmText = 'YES';
        el._selectedItems = [{ name: 'doc', ext: 'html', path: '/org/site/doc.html' }];

        await el.handleConfirmDelete();

        expect(el._itemErrors).to.have.length(2);
      } finally {
        aem.unPreview = origUnPreview;
        aem.unPublish = origUnPublish;
        source.move = origMove;
      }
    });
  });

  describe('runAemQueue', () => {
    let savedFetch;
    let api;
    let origCreate;

    before(async () => {
      api = await getNx2Api();
      origCreate = api.versions.create;
    });

    beforeEach(() => {
      savedFetch = window.fetch;
      // Stub aemAction's preview fetch to return a valid response
      window.fetch = (url) => {
        if (url.includes('admin.hlx.page/preview')) {
          return Promise.resolve(new Response(
            JSON.stringify({ preview: { url: 'https://example.com/preview/page' } }),
            { status: 200 },
          ));
        }
        return Promise.resolve(new Response('{}', { status: 200 }));
      };
    });

    afterEach(() => {
      window.fetch = savedFetch;
      api.versions.create = origCreate;
    });

    function stubVersionCreate() {
      const versioned = [];
      api.versions.create = async (path) => { versioned.push(path); };
      return versioned;
    }

    // flush fire-and-forget createVersion (not awaited in callback)
    const flush = () => new Promise((r) => { setTimeout(r, 0); });

    it('Calls createVersion for html items', async () => {
      const versioned = stubVersionCreate();
      const el = makeList();
      el._selectedItems = [{ name: 'page', ext: 'html', path: '/org/site/page.html' }];
      el._itemErrors = [];
      await el.runAemQueue('preview');
      await flush();
      expect(versioned.length).to.equal(1);
    });

    it('Calls createVersion for json items', async () => {
      const versioned = stubVersionCreate();
      const el = makeList();
      el._selectedItems = [{ name: 'data', ext: 'json', path: '/org/site/data.json' }];
      el._itemErrors = [];
      await el.runAemQueue('preview');
      await flush();
      expect(versioned.length).to.equal(1);
    });

    it('Skips createVersion for svg items', async () => {
      const versioned = stubVersionCreate();
      const el = makeList();
      el._selectedItems = [{ name: 'icon', ext: 'svg', path: '/org/site/icon.svg' }];
      el._itemErrors = [];
      await el.runAemQueue('preview');
      await flush();
      expect(versioned.length).to.equal(0);
    });

    it('Skips createVersion for pdf items', async () => {
      const versioned = stubVersionCreate();
      const el = makeList();
      el._selectedItems = [{ name: 'doc', ext: 'pdf', path: '/org/site/doc.pdf' }];
      el._itemErrors = [];
      await el.runAemQueue('preview');
      await flush();
      expect(versioned.length).to.equal(0);
    });

    it('Skips createVersion for image items (png, jpg, gif, webp)', async () => {
      const versioned = stubVersionCreate();
      const el = makeList();
      el._selectedItems = [
        { name: 'a', ext: 'png', path: '/org/site/a.png' },
        { name: 'b', ext: 'jpg', path: '/org/site/b.jpg' },
        { name: 'c', ext: 'gif', path: '/org/site/c.gif' },
        { name: 'd', ext: 'webp', path: '/org/site/d.webp' },
      ];
      el._itemErrors = [];
      await el.runAemQueue('preview');
      await flush();
      expect(versioned.length).to.equal(0);
    });

    it('Versions html but not media in a mixed selection', async () => {
      const versioned = stubVersionCreate();
      const el = makeList();
      el._selectedItems = [
        { name: 'page', ext: 'html', path: '/org/site/page.html' },
        { name: 'img', ext: 'png', path: '/org/site/img.png' },
        { name: 'icon', ext: 'svg', path: '/org/site/icon.svg' },
      ];
      el._itemErrors = [];
      await el.runAemQueue('preview');
      await flush();
      expect(versioned.length).to.equal(1);
    });
  });

  describe('drop flow', () => {
    let panel;
    function attachShadow(el) {
      panel = document.createElement('div');
      panel.className = 'da-browse-panel';
      Object.defineProperty(el, 'shadowRoot', {
        configurable: true,
        value: { querySelector: (sel) => (sel.includes('da-browse-panel') ? panel : null) },
      });
    }

    it('drop bails when dataTransfer.items is missing', async () => {
      const el = makeList();
      attachShadow(el);
      panel.classList.add('is-dragged-over');
      await el.drop({ preventDefault: () => {}, dataTransfer: {} });
      expect(panel.classList.contains('is-dragged-over')).to.be.false;
    });

    it('drop bails when no entries can be extracted', async () => {
      const el = makeList();
      attachShadow(el);
      panel.classList.add('is-dragged-over');
      const items = [{ webkitGetAsEntry: () => null }];
      await el.drop({ preventDefault: () => {}, dataTransfer: { items } });
      expect(panel.classList.contains('is-dragged-over')).to.be.false;
    });

    it('drop with valid entries triggers processDropFiles', async () => {
      const el = makeList();
      attachShadow(el);
      el.fullpath = '/o/r';
      el._listItems = [];
      el._listItemPaths = new Set();
      const goodEntry = {
        isDirectory: false,
        fullPath: '/foo.html',
        file: (cb) => cb(new File(['x'], 'foo.html', { type: 'text/html' })),
      };
      const items = [{ webkitGetAsEntry: () => goodEntry }];
      const savedFetch = window.fetch;
      window.fetch = () => Promise.resolve(new Response('', { status: 200 }));
      try {
        await el.drop({ preventDefault: () => {}, dataTransfer: { items } });
      } finally {
        window.fetch = savedFetch;
      }
      expect(el._dropFiles).to.deep.equal([]);
    });

    it('drop with conflicts captures _dropConflicts and skips upload', async () => {
      const el = makeList();
      attachShadow(el);
      el.fullpath = '/o/r';
      el._listItems = [{ name: 'foo', ext: 'html' }];
      el._listItemPaths = new Set();
      const goodEntry = {
        isDirectory: false,
        fullPath: '/foo.html',
        file: (cb) => cb(new File(['x'], 'foo.html', { type: 'text/html' })),
      };
      const items = [{ webkitGetAsEntry: () => goodEntry }];
      let uploaded = false;
      const savedFetch = window.fetch;
      window.fetch = () => {
        uploaded = true;
        return Promise.resolve(new Response('', { status: 200 }));
      };
      try {
        await el.drop({ preventDefault: () => {}, dataTransfer: { items } });
      } finally {
        window.fetch = savedFetch;
      }
      expect(el._dropConflicts).to.deep.equal(['foo.html']);
      expect(uploaded).to.be.false;
    });

    it('handleDropConfirm clears conflicts and runs processDropFiles', async () => {
      const el = makeList();
      attachShadow(el);
      el.fullpath = '/o/r';
      el._listItems = [];
      el._listItemPaths = new Set();
      el._dropFiles = [{
        data: new File(['x'], 'foo.html', { type: 'text/html' }),
        name: 'foo.html',
        type: 'text/html',
        ext: 'html',
        path: '/foo.html',
      }];
      el._dropConflicts = ['foo.html'];
      const savedFetch = window.fetch;
      window.fetch = () => Promise.resolve(new Response('', { status: 200 }));
      try {
        await el.handleDropConfirm();
      } finally {
        window.fetch = savedFetch;
      }
      expect(el._dropConflicts).to.equal(null);
      expect(el._dropFiles).to.deep.equal([]);
    });

    it('handleDropCancel clears conflicts and dropFiles', () => {
      const el = makeList();
      attachShadow(el);
      el._dropFiles = [{}];
      el._dropConflicts = ['x'];
      el.handleDropCancel();
      expect(el._dropConflicts).to.equal(null);
      expect(el._dropFiles).to.deep.equal([]);
    });

    it('processDropFiles uploads each file, updating listItems', async () => {
      const el = makeList();
      attachShadow(el);
      el.fullpath = '/o/r';
      el._listItems = [];
      el._listItemPaths = new Set();
      el._dropFiles = [
        {
          data: new File(['x'], 'a.html', { type: 'text/html' }),
          name: 'a.html',
          type: 'text/html',
          ext: 'html',
          path: '/a.html',
        },
        {
          data: new File(['y'], 'b.html', { type: 'text/html' }),
          name: 'b.html',
          type: 'text/html',
          ext: 'html',
          path: '/b.html',
        },
      ];
      const savedFetch = window.fetch;
      window.fetch = () => Promise.resolve(new Response('', { status: 200 }));
      try {
        await el.processDropFiles();
      } finally {
        window.fetch = savedFetch;
      }
      expect(el._listItems.map((i) => i.name).sort()).to.deep.equal(['a', 'b']);
    });
  });

  describe('handleCheckAll', () => {
    it('Toggles every item to checked when isSelectAll is false', async () => {
      const el = makeList();
      el._listItems = [{ isChecked: false, path: '/a' }, { isChecked: false, path: '/b' }];
      el._continuationToken = null;
      el.handleSelectionState = () => {};
      await el.handleCheckAll();
      expect(el._listItems.every((i) => i.isChecked)).to.be.true;
    });

    it('Toggles every item to unchecked when isSelectAll is true', async () => {
      const el = makeList();
      el._listItems = [{ isChecked: true }, { isChecked: true }];
      el._continuationToken = null;
      el.handleSelectionState = () => {};
      await el.handleCheckAll();
      expect(el._listItems.every((i) => i.isChecked === false)).to.be.true;
    });

    it('With filter active, only checks matching items and leaves others unchecked', async () => {
      const el = makeList();
      const alpha = { name: 'alpha', ext: 'html', isChecked: false };
      const beta = { name: 'beta', ext: 'json', isChecked: false };
      el._listItems = [alpha, beta];
      el._hiddenTypes = new Set(['Sheet']);
      el._continuationToken = null;
      el.handleSelectionState = () => {};
      await el.handleCheckAll();
      expect(alpha.isChecked).to.be.true;
      expect(beta.isChecked).to.be.false;
    });

    it('With filter active, unchecks only matching items when all filtered are already checked', async () => {
      const el = makeList();
      const alpha = { name: 'alpha', ext: 'html', isChecked: true };
      const beta = { name: 'beta', ext: 'json', isChecked: true };
      el._listItems = [alpha, beta];
      el._hiddenTypes = new Set(['Sheet']);
      el._continuationToken = null;
      el.handleSelectionState = () => {};
      await el.handleCheckAll();
      expect(alpha.isChecked).to.be.false;
      expect(beta.isChecked).to.be.true;
    });
  });

  describe('handlePaste', () => {
    it('Builds destination paths and dispatches handleItemAction copies', async () => {
      const el = makeList();
      el.fullpath = '/org/repo/dest';
      el._selectedItems = [{ path: '/org/repo/src/d1.html', ext: 'html', name: 'd1', isChecked: true }];
      el._listItems = [];
      el._listItemPaths = new Set();

      const calls = [];
      el.handleItemAction = async (args) => { calls.push(args); };
      el.setStatus = () => {};
      el.handleClear = () => {};

      await el.handlePaste({});
      expect(calls.length).to.equal(1);
      expect(calls[0].type).to.equal('copy');
      expect(calls[0].item.destination).to.equal('/org/repo/dest/d1.html');
    });

    it('Appends -copy when destination already exists', async () => {
      const el = makeList();
      el.fullpath = '/org/repo/dest';
      el._selectedItems = [{ path: '/org/repo/src/d1.html', ext: 'html', name: 'd1', isChecked: true }];
      el._listItems = [{ path: '/org/repo/dest/d1.html', name: 'd1' }];
      el._listItemPaths = new Set();
      const calls = [];
      el.handleItemAction = async (args) => { calls.push(args); };
      el.setStatus = () => {};
      el.handleClear = () => {};
      await el.handlePaste({});
      expect(calls[0].item.destination).to.equal('/org/repo/dest/d1-copy.html');
    });

    it('Uses move type when detail.move is set', async () => {
      const el = makeList();
      el.fullpath = '/org/repo/dest';
      el._selectedItems = [{ path: '/org/repo/src/d1.html', ext: 'html', name: 'd1', isChecked: true }];
      el._listItems = [];
      const calls = [];
      el.handleItemAction = async (args) => { calls.push(args); };
      el.setStatus = () => {};
      el.handleClear = () => {};
      await el.handlePaste({ detail: { move: true } });
      expect(calls[0].type).to.equal('move');
    });
  });
});

const fileItem = (name = 'doc') => ({ name, ext: 'html', path: `/org/site/${name}.html` });
const folderItem = (name = 'folder') => ({ name, path: `/org/site/${name}` });

async function mountWithSelection(items, opts = {}) {
  const {
    unpublish = false,
    deleteCount = items.length,
    deleteCountLoading = false,
    canUnpublish = true,
  } = opts;
  const el = new DaList();
  // Pre-seed _listItems so the dialog can render without invoking getList(),
  // which fetches /list/{fullpath} and would hang in a test environment.
  el._listItems = items;
  el._selectedItems = items;
  el._confirm = { type: 'delete' };
  el._deleteCount = deleteCount;
  el._deleteCountLoading = deleteCountLoading;
  el._unpublish = unpublish;
  el._canUnpublish = canUnpublish;
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

const getDialog = (el) => el.shadowRoot.querySelector('da-confirm-dialog');
const getYesInput = (el) => getDialog(el)?.querySelector('input[placeholder="YES"]') || null;
const getHeading = (el) => getDialog(el)?.querySelector('.da-actionbar-modal-confirmation .sl-heading-m')?.textContent ?? null;

function typeInto(input, value) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
}

function getDisabled(el) {
  const dialog = getDialog(el);
  return dialog?.action?.disabled ?? null;
}

describe('DaList delete confirmation', () => {
  afterEach(() => {
    document.querySelectorAll('da-list').forEach((n) => n.remove());
  });

  it('incomplete count: blocks the delete and says why', async () => {
    const el = await mountWithSelection([folderItem('busy')], { deleteCount: 2 });
    el._deleteCountIncomplete = true;
    el.requestUpdate();
    await el.updateComplete;
    const dialog = getDialog(el);
    expect(dialog.title).to.equal("Couldn't count the items to delete");
    expect(getDisabled(el)).to.equal(true);
    expect(getYesInput(el)).to.equal(null);
    expect(dialog.textContent).to.include("Site busy, so some folders couldn't be listed.");
  });

  it('below threshold, no unpublish: no YES input, button enabled, lead question shown alongside the checkbox', async () => {
    const el = await mountWithSelection([fileItem('a'), fileItem('b')]);
    const dialog = getDialog(el);
    expect(getYesInput(el)).to.equal(null);
    expect(getDisabled(el)).to.equal(false);
    expect(dialog.querySelector('p').textContent.trim()).to.equal('Are you sure you want to delete this content?');
    expect(dialog.querySelector('input[name="confirm-unpublish"]')).to.not.equal(null);
  });

  it('at threshold, no unpublish: YES input gates the button with delete-only heading', async () => {
    const items = Array.from({ length: 10 }, (_, i) => fileItem(`a${i}`));
    const el = await mountWithSelection(items);
    const input = getYesInput(el);
    expect(input).to.not.equal(null);
    expect(getHeading(el)).to.equal('Are you sure you want to delete 10 items?');
    expect(getDisabled(el)).to.equal(true);

    typeInto(input, 'YES');
    await el.updateComplete;
    expect(el._confirmText).to.equal('YES');
    expect(getDisabled(el)).to.equal(false);
  });

  it('at MAX_DELETE_COUNT, no unpublish: YES input still gates the button', async () => {
    const el = await mountWithSelection([fileItem()], { deleteCount: 1000 });
    const input = getYesInput(el);
    expect(input).to.not.equal(null);
    expect(getDisabled(el)).to.equal(true);

    typeInto(input, 'YES');
    await el.updateComplete;
    expect(getDisabled(el)).to.equal(false);
  });

  it('above MAX_DELETE_COUNT: blocked branch, no YES input, button disabled', async () => {
    const el = await mountWithSelection([fileItem()], { deleteCount: 1001 });
    expect(getYesInput(el)).to.equal(null);
    expect(getDisabled(el)).to.equal(true);
  });

  it('combined unpublish + threshold: single YES gate with combined heading', async () => {
    const items = Array.from({ length: 10 }, (_, i) => fileItem(`a${i}`));
    const el = await mountWithSelection(items, { unpublish: true });

    // Only one YES input should exist.
    expect(getDialog(el).querySelectorAll('input[placeholder="YES"]').length).to.equal(1);
    expect(getHeading(el)).to.equal('Are you sure you want to unpublish and delete 10 items?');
    expect(getDisabled(el)).to.equal(true);

    typeInto(getYesInput(el), 'YES');
    await el.updateComplete;
    expect(getDisabled(el)).to.equal(false);
  });

  it('unpublish only (small selection) keeps existing "unpublish?" heading', async () => {
    const el = await mountWithSelection([fileItem()], { unpublish: true });
    expect(getHeading(el)).to.equal('Are you sure you want to unpublish?');
  });

  it('shows inline feedback for invalid confirmation and clears it when corrected', async () => {
    const el = await mountWithSelection([fileItem()], { unpublish: true });
    const input = getYesInput(el);
    const error = getDialog(el).querySelector('#confirm-error');

    expect(error.textContent).to.equal('');
    expect(input.getAttribute('aria-invalid')).to.equal('false');
    expect(getDisabled(el)).to.equal(true);

    typeInto(input, 'yes');
    await el.updateComplete;
    expect(input.value).to.equal('yes');
    expect(getDisabled(el)).to.equal(true);
    expect(input.getAttribute('aria-invalid')).to.equal('true');
    expect(input.getAttribute('aria-describedby')).to.equal(error.id);
    expect(error.textContent).to.equal('Type YES in uppercase.');
    expect(input.closest('.nx-field-error')).to.not.equal(null);

    typeInto(input, 'YE');
    await el.updateComplete;
    expect(getDisabled(el)).to.equal(true);
    expect(input.getAttribute('aria-invalid')).to.equal('false');
    expect(input.hasAttribute('aria-describedby')).to.equal(false);
    expect(error.textContent).to.equal('');

    typeInto(input, 'YES');
    await el.updateComplete;
    expect(getDisabled(el)).to.equal(false);
    expect(input.getAttribute('aria-invalid')).to.equal('false');
    expect(input.hasAttribute('aria-describedby')).to.equal(false);
    expect(error.textContent).to.equal('');

    typeInto(input, '');
    await el.updateComplete;
    expect(getDisabled(el)).to.equal(true);
    expect(input.getAttribute('aria-invalid')).to.equal('false');
    expect(error.textContent).to.equal('');
  });

  it('requires exact uppercase YES for the delete-only big-selection gate too', async () => {
    const items = Array.from({ length: 10 }, (_, i) => fileItem(`a${i}`));
    const el = await mountWithSelection(items);
    const input = getYesInput(el);

    typeInto(input, 'yes');
    await el.updateComplete;

    expect(input.value).to.equal('yes');
    expect(el._confirmText).to.equal('yes');
    expect(getDisabled(el)).to.equal(true);
    expect(input.getAttribute('aria-invalid')).to.equal('true');
  });

  it('does not rewrite already-uppercase value (caret-stable guard)', async () => {
    const el = await mountWithSelection([fileItem()], { unpublish: true });
    const input = getYesInput(el);

    let writes = 0;
    let stored = '';
    Object.defineProperty(input, 'value', {
      get: () => stored,
      set: (v) => { stored = v; writes += 1; },
      configurable: true,
    });

    input.value = 'YES'; // initial set: 1
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;

    expect(stored).to.equal('YES');
    expect(writes).to.equal(1);
    expect(el._confirmText).to.equal('YES');
  });

  it('YES input has autofocus when shown', async () => {
    const items = Array.from({ length: 10 }, (_, i) => fileItem(`a${i}`));
    const el = await mountWithSelection(items, { unpublish: true });
    expect(getYesInput(el).hasAttribute('autofocus')).to.equal(true);
  });

  it('handleConfirmClose clears the confirmation text', async () => {
    const el = await mountWithSelection([fileItem()], { unpublish: true });
    el._confirmText = 'YES';

    el.handleConfirmClose();

    expect(el._confirmText).to.equal(null);
    expect(el._unpublish).to.equal(null);
    expect(el._confirm).to.equal(null);
    expect(el._deleteCount).to.equal(null);
    expect(el._deleteCountLoading).to.equal(false);
  });

  it('folder-only branch with threshold consolidates the question into a single lead and drops the redundant heading', async () => {
    const el = await mountWithSelection([folderItem('big')], { deleteCount: 50 });
    const dialog = getDialog(el);
    const lead = dialog.querySelector('p');
    expect(lead.textContent.trim()).to.equal('Are you sure you want to delete 50 items? Published items will remain live.');
    expect(getYesInput(el)).to.not.equal(null);
    expect(getHeading(el)).to.equal(null);
    expect(getDisabled(el)).to.equal(true);
  });

  it('folder-only branch below threshold keeps the generic "this content" lead', async () => {
    const el = await mountWithSelection([folderItem('small')], { deleteCount: 3 });
    const lead = getDialog(el).querySelector('p');
    expect(lead.textContent.trim()).to.equal('Are you sure you want to delete this content? Published items will remain live.');
    expect(getYesInput(el)).to.equal(null);
  });

  it('loading state still shows the generic confirm question alongside the "Crawling…" footer message', async () => {
    const el = await mountWithSelection([folderItem('big')], {
      deleteCount: null,
      deleteCountLoading: true,
    });
    const dialog = getDialog(el);
    const lead = dialog.querySelector('p');
    expect(lead.textContent.trim()).to.equal('Are you sure you want to delete this content? Published items will remain live.');
    expect(getYesInput(el)).to.equal(null);
    expect(dialog.message).to.equal('Crawling selected folders…');
    expect(getDisabled(el)).to.equal(true);
  });

  it('single unpublished item: no checkbox, no "remain live" suffix', async () => {
    const el = await mountWithSelection([fileItem()], { canUnpublish: false });
    const dialog = getDialog(el);
    expect(dialog.querySelector('input[name="confirm-unpublish"]')).to.equal(null);
    const lead = dialog.querySelector('p');
    expect(lead.textContent.trim()).to.equal('Are you sure you want to delete this content?');
  });

  it('single previously-published item: checkbox is offered as before', async () => {
    const el = await mountWithSelection([fileItem()], { canUnpublish: true });
    const dialog = getDialog(el);
    expect(dialog.querySelector('input[name="confirm-unpublish"]')).to.not.equal(null);
  });

  it('while checking publish status: lead text renders immediately, no checkbox, button disabled', async () => {
    const el = await mountWithSelection([fileItem()], { canUnpublish: null });
    const dialog = getDialog(el);
    const lead = dialog.querySelector('p');
    expect(lead.textContent.trim()).to.equal('Are you sure you want to delete this content?');
    expect(dialog.querySelector('input[name="confirm-unpublish"]')).to.equal(null);
    expect(getDisabled(el)).to.equal(true);
    expect(dialog.message).to.equal('Checking publish status…');
  });
});

describe('DaList checkCanUnpublish', () => {
  let savedFetch;
  beforeEach(() => { savedFetch = window.fetch; });
  afterEach(() => { window.fetch = savedFetch; });

  it('skips the status check and leaves unpublish available for multi-item selections', async () => {
    window.fetch = () => { throw new Error('should not fetch for multi-select'); };
    const el = makeList();
    el._selectedItems = [fileItem('a'), fileItem('b')];
    await el.checkCanUnpublish();
    expect(el._canUnpublish).to.equal(true);
  });

  it('skips the status check for folders, links, and trashed items', async () => {
    window.fetch = () => { throw new Error('should not fetch for a folder'); };
    const el = makeList();
    el._selectedItems = [folderItem()];
    await el.checkCanUnpublish();
    expect(el._canUnpublish).to.equal(true);
  });

  it('sets _canUnpublish to false when the page was never previewed or published', async () => {
    window.fetch = () => Promise.resolve(new Response(JSON.stringify({
      preview: { status: 404 },
      live: { status: 404 },
    }), { status: 200 }));
    const el = makeList();
    el._confirm = { type: 'delete' };
    el._selectedItems = [fileItem()];
    await el.checkCanUnpublish();
    expect(el._canUnpublish).to.equal(false);
  });

  it('sets _canUnpublish to true when the page has been previewed', async () => {
    window.fetch = () => Promise.resolve(new Response(JSON.stringify({
      preview: { status: 200 },
      live: { status: 404 },
    }), { status: 200 }));
    const el = makeList();
    el._confirm = { type: 'delete' };
    el._selectedItems = [fileItem()];
    await el.checkCanUnpublish();
    expect(el._canUnpublish).to.equal(true);
  });

  it('sets _canUnpublish to true when the page has been published', async () => {
    window.fetch = () => Promise.resolve(new Response(JSON.stringify({
      preview: { status: 404 },
      live: { status: 200 },
    }), { status: 200 }));
    const el = makeList();
    el._confirm = { type: 'delete' };
    el._selectedItems = [fileItem()];
    await el.checkCanUnpublish();
    expect(el._canUnpublish).to.equal(true);
  });

  it('does not block unpublishing if the status check itself fails', async () => {
    window.fetch = () => Promise.resolve(new Response('', { status: 500 }));
    const el = makeList();
    el._confirm = { type: 'delete' };
    el._selectedItems = [fileItem()];
    await el.checkCanUnpublish();
    expect(el._canUnpublish).to.equal(true);
  });
});
