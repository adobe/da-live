/* eslint-disable no-underscore-dangle, max-len */
import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../../scripts/utils.js';

describe('DaNew', () => {
  let DaNew;

  before(async () => {
    setNx('/test/fixtures/nx', { hostname: 'example.com' });
    const mod = await import('../../../../../../blocks/browse/da-browse/da-new/da-new.js');
    DaNew = mod.default;
  });

  // Name validation/sanitization is covered by da-name-dialog's own test suite —
  // _handleCreate only ever receives an already-valid, sanitized name via the
  // da-name-submit event's detail.
  describe('_handleCreate', () => {
    it('closes the dialog immediately before async work (document type)', async () => {
      const el = new DaNew();
      el._createType = 'document';
      el.fullpath = '/org/repo';
      el.editor = '';
      el._createDialogOpen = true;

      const savedFetch = window.fetch;
      const NAV_SENTINEL = new Error('stop-before-nav');
      window.fetch = async (url) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        throw NAV_SENTINEL;
      };

      let caught;
      try {
        await el._handleCreate({ detail: { name: 'my-doc' } });
      } catch (e) {
        caught = e;
      } finally {
        window.fetch = savedFetch;
      }

      expect(caught).to.equal(NAV_SENTINEL);
      expect(el._createDialogOpen).to.be.false;
    });

    it('creates an empty HTML document via source.save before navigating (document type)', async () => {
      const el = new DaNew();
      el._createType = 'document';
      el.fullpath = '/org/repo';
      el.editor = '/edit#';

      const fetchCalls = [];
      const savedFetch = window.fetch;
      const NAV_SENTINEL = new Error('stop-before-nav');
      window.fetch = async (url, opts) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        const body = opts?.body instanceof FormData ? opts.body.get('data') : opts?.body;
        const bodyText = body && typeof body.text === 'function' ? await body.text() : body;
        fetchCalls.push({ url, method: opts?.method, bodyText });
        throw NAV_SENTINEL;
      };

      try {
        await el._handleCreate({ detail: { name: 'my-doc' } });
      } catch (e) {
        // expected NAV_SENTINEL
      } finally {
        window.fetch = savedFetch;
      }

      expect(fetchCalls).to.have.length(1);
      expect(fetchCalls[0].url).to.equal('https://admin.da.live/source/org/repo/my-doc.html');
      expect(fetchCalls[0].method).to.equal('POST');
      expect(fetchCalls[0].bodyText).to.equal(
        '<body><header></header><main><div></div></main><footer></footer></body>',
      );
    });

    it('POSTs to the trailing-slash folder URL via source.createFolder', async () => {
      const el = new DaNew();
      el._createType = 'folder';
      el.fullpath = '/org/repo';

      const fetchCalls = [];
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        fetchCalls.push({ url: String(url), method: opts?.method });
        return new Response('ok', { status: 200 });
      };

      const sendEvents = [];
      el.sendNewItem = (item) => sendEvents.push(item);

      try {
        await el._handleCreate({ detail: { name: 'my-folder' } });
      } finally {
        window.fetch = savedFetch;
      }

      expect(fetchCalls).to.have.length(1);
      // createFolder appends a trailing slash to signal directory creation
      expect(fetchCalls[0].url).to.equal('https://admin.da.live/source/org/repo/my-folder/');
      expect(fetchCalls[0].method).to.equal('POST');
      expect(sendEvents[0].name).to.equal('my-folder');
      expect(sendEvents[0].path).to.equal('/org/repo/my-folder');
    });

    it('saves an empty sheet JSON via source.save before navigating (sheet type)', async () => {
      const el = new DaNew();
      el._createType = 'sheet';
      el.fullpath = '/org/repo';
      el.editor = '';

      const fetchCalls = [];
      const savedFetch = window.fetch;
      const NAV_SENTINEL = new Error('stop-before-nav');
      window.fetch = async (url, opts) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        const body = opts?.body instanceof FormData ? opts.body.get('data') : opts?.body;
        const bodyText = body && typeof body.text === 'function' ? await body.text() : body;
        fetchCalls.push({ url: String(url), method: opts?.method, bodyText });
        throw NAV_SENTINEL;
      };

      try {
        await el._handleCreate({ detail: { name: 'my-sheet' } });
      } catch (e) {
        // expected NAV_SENTINEL
      } finally {
        window.fetch = savedFetch;
      }

      expect(fetchCalls).to.have.length(1);
      expect(fetchCalls[0].url).to.equal('https://admin.da.live/source/org/repo/my-sheet.json');
      expect(fetchCalls[0].method).to.equal('POST');
      const saved = JSON.parse(fetchCalls[0].bodyText);
      expect(saved[':type']).to.equal('sheet');
      expect(saved[':sheetname']).to.equal('data');
      expect(saved.data).to.deep.equal([]);
    });
  });

  describe('sendNewItem', () => {
    it('dispatches a newitem event with the item detail', () => {
      const el = new DaNew();
      let detail;
      el.dispatchEvent = (e) => { detail = e.detail; };
      el.sendNewItem({ name: 'foo', path: '/x', ext: 'html' });
      expect(detail).to.deep.equal({ item: { name: 'foo', path: '/x', ext: 'html' } });
    });
  });

  describe('handleNewType', () => {
    it('clicks the file input for media', () => {
      const el = new DaNew();
      let clicked = false;
      Object.defineProperty(el, 'shadowRoot', {
        configurable: true,
        value: { querySelector: () => ({ click: () => { clicked = true; } }) },
      });
      el.handleNewType({ detail: { id: 'media' } });
      expect(clicked).to.be.true;
    });

    it('reads type from e.target.dataset.type when e.detail is absent', () => {
      const el = new DaNew();
      el.handleNewType({ target: { dataset: { type: 'document' } } });
      expect(el._createDialogOpen).to.be.true;
      expect(el._createType).to.equal('document');
    });
  });

  describe('handleAddFile', () => {
    it('returns early when no file is selected', async () => {
      const el = new DaNew();
      const target = { files: [], value: '' };
      await el.handleAddFile({ target });
      expect(el._loading).to.not.be.ok;
    });

    it('strips trailing hyphen from the filename base', async () => {
      const el = new DaNew();
      el.fullpath = '/org/repo';

      const savedFetch = window.fetch;
      const sendEvents = [];
      el.sendNewItem = (item) => sendEvents.push(item);
      window.fetch = async (url, opts) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        if (opts?.method === 'HEAD') return new Response(null, { status: 404 });
        return new Response('ok', { status: 200 });
      };

      const target = { files: [{ name: 'hello world!.png' }], value: '' };
      try {
        await el.handleAddFile({ target });
      } finally {
        window.fetch = savedFetch;
      }

      expect(sendEvents).to.have.length(1);
      expect(sendEvents[0].name).to.equal('hello-world');
      expect(sendEvents[0].path).to.equal('/org/repo/hello-world.png');
      expect(sendEvents[0].ext).to.equal('png');
    });

    it('collapses consecutive invalid chars in the filename base', async () => {
      const el = new DaNew();
      el.fullpath = '/org/repo';

      const savedFetch = window.fetch;
      const sendEvents = [];
      el.sendNewItem = (item) => sendEvents.push(item);
      window.fetch = async (url, opts) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        if (opts?.method === 'HEAD') return new Response(null, { status: 404 });
        return new Response('ok', { status: 200 });
      };

      const target = { files: [{ name: 'foo!!bar.jpg' }], value: '' };
      try {
        await el.handleAddFile({ target });
      } finally {
        window.fetch = savedFetch;
      }

      expect(sendEvents[0].name).to.equal('foo-bar');
      expect(sendEvents[0].path).to.equal('/org/repo/foo-bar.jpg');
    });

    it('preserves internal dots while stripping trailing hyphens', async () => {
      const el = new DaNew();
      el.fullpath = '/org/repo';

      const savedFetch = window.fetch;
      const sendEvents = [];
      el.sendNewItem = (item) => sendEvents.push(item);
      window.fetch = async (url, opts) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        if (opts?.method === 'HEAD') return new Response(null, { status: 404 });
        return new Response('ok', { status: 200 });
      };

      // Base before ext is "my.file name!" -> "my.file-name-" -> "my.file-name"
      const target = { files: [{ name: 'my.file name!.html' }], value: '' };
      try {
        await el.handleAddFile({ target });
      } finally {
        window.fetch = savedFetch;
      }

      expect(sendEvents[0].name).to.equal('my.file-name');
      expect(sendEvents[0].path).to.equal('/org/repo/my.file-name.html');
    });

    it('resets the file input value after upload', async () => {
      const el = new DaNew();
      el.fullpath = '/org/repo';
      el.sendNewItem = () => {};

      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        if (opts?.method === 'HEAD') return new Response(null, { status: 404 });
        return new Response('ok', { status: 200 });
      };

      const target = { files: [{ name: 'test.png' }], value: 'test.png' };
      try {
        await el.handleAddFile({ target });
      } finally {
        window.fetch = savedFetch;
      }

      expect(target.value).to.equal('');
    });
  });

  describe('media replacement', () => {
    let el;
    let savedFetch;
    let requests;
    let items;
    let headStatus;
    let saveStatus;
    let lookupError;

    beforeEach(() => {
      el = new DaNew();
      el.fullpath = '/org/repo/shared-media';
      el.permissions = ['write'];
      requests = [];
      items = [];
      headStatus = 200;
      saveStatus = 200;
      lookupError = null;
      el.addEventListener('newitem', ({ detail }) => items.push(detail.item));
      savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        requests.push({ url: String(url), method: opts?.method, body: opts?.body });
        if (opts?.method === 'HEAD') {
          if (lookupError) throw lookupError;
          return new Response(null, { status: headStatus });
        }
        return new Response(null, { status: saveStatus });
      };
      document.body.append(el);
    });

    afterEach(() => {
      el.remove();
      window.fetch = savedFetch;
    });

    async function selectFile(name = 'ws-walkability.pdf') {
      const file = new File(['replacement PDF'], name, { type: 'application/pdf' });
      const target = { files: [file], value: name };
      await el.handleAddFile({ target });
      await el.updateComplete;
      return target;
    }

    it('asks before writing an existing PDF, even without a loaded folder listing', async () => {
      const target = await selectFile('WS Walkability!.pdf');
      expect(requests.map(({ method }) => method)).to.deep.equal(['HEAD']);
      expect(items).to.deep.equal([]);
      const dialog = el.shadowRoot.querySelector('da-confirm-dialog');
      expect(dialog).to.exist;
      expect(dialog.title).to.equal('Replace 1 existing item');
      expect(dialog.textContent).to.contain('ws-walkability.pdf');
      expect(dialog.textContent).to.contain('already exists and will be replaced');
      expect(el.shadowRoot.querySelector('.da-actions-new-button').disabled).to.be.true;
      expect(target.value).to.equal('');
    });

    it('uploads once to the checked destination only after Replace', async () => {
      await selectFile();
      const dialog = el.shadowRoot.querySelector('da-confirm-dialog');
      el.fullpath = '/org/repo/another-folder';
      await Promise.all([dialog.action.click(), dialog.action.click()]);
      await el.updateComplete;
      expect(requests.map(({ method }) => method)).to.deep.equal(['HEAD', 'POST']);
      expect(requests[1].url).to.equal('https://admin.da.live/source/org/repo/shared-media/ws-walkability.pdf');
      expect(await requests[1].body.get('data').text()).to.equal('replacement PDF');
      expect(items).to.deep.equal([{
        name: 'ws-walkability',
        path: '/org/repo/shared-media/ws-walkability.pdf',
        ext: 'pdf',
      }]);
      expect(el.shadowRoot.querySelector('da-confirm-dialog')).to.be.null;
    });

    it('does not upload on Cancel and allows selecting the same PDF again', async () => {
      await selectFile();
      const dialog = el.shadowRoot.querySelector('da-confirm-dialog');
      await dialog.updateComplete;
      dialog.shadowRoot.querySelector('.nx-form-btn-secondary').click();
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('da-confirm-dialog')).to.be.null;
      expect(el.shadowRoot.querySelector('.da-actions-new-button').disabled).to.be.false;
      expect(items).to.deep.equal([]);
      await selectFile();
      expect(requests.map(({ method }) => method)).to.deep.equal(['HEAD', 'HEAD']);
      expect(el.shadowRoot.querySelector('da-confirm-dialog')).to.exist;
    });

    it('checks the sanitized destination and uploads a new PDF only after a 404', async () => {
      headStatus = 404;
      await selectFile('WS Walkability!.pdf');
      expect(requests.map(({ method }) => method)).to.deep.equal(['HEAD', 'POST']);
      expect(requests.map(({ url }) => url)).to.deep.equal([
        'https://admin.da.live/source/org/repo/shared-media/ws-walkability.pdf',
        'https://admin.da.live/source/org/repo/shared-media/ws-walkability.pdf',
      ]);
      expect(items).to.have.length(1);
      expect(el.shadowRoot.querySelector('da-confirm-dialog')).to.be.null;
    });

    [401, 403, 500].forEach((status) => {
      it(`refuses to upload and shows an error when the existence check returns ${status}`, async () => {
        headStatus = status;
        await selectFile();
        expect(requests.map(({ method }) => method)).to.deep.equal(['HEAD']);
        expect(items).to.deep.equal([]);
        expect(el.shadowRoot.querySelector('[role="alert"]').textContent).to.contain(String(status));
        expect(el.shadowRoot.querySelector('.da-actions-new-button').disabled).to.be.false;
      });
    });

    it('surfaces network failures without uploading and clears the error on retry', async () => {
      lookupError = new TypeError('Failed to fetch');
      await selectFile();
      expect(requests.map(({ method }) => method)).to.deep.equal(['HEAD']);
      expect(el.shadowRoot.querySelector('[role="alert"]').textContent).to.contain('Failed to fetch');
      lookupError = null;
      headStatus = 404;
      await selectFile();
      expect(items).to.have.length(1);
      expect(el.shadowRoot.querySelector('[role="alert"]')).to.be.null;
    });

    it('does not announce success when replacing the PDF fails', async () => {
      await selectFile();
      saveStatus = 503;
      await el.shadowRoot.querySelector('da-confirm-dialog').action.click();
      await el.updateComplete;
      expect(items).to.deep.equal([]);
      expect(el.shadowRoot.querySelector('[role="alert"]').textContent).to.contain('503');
      expect(el.shadowRoot.querySelector('.da-actions-new-button').disabled).to.be.false;
    });
  });

  describe('_handleLinkSubmit', () => {
    let el;
    let savedFetch;
    let items;
    let respond;

    beforeEach(async () => {
      el = new DaNew();
      el.fullpath = '/org/repo';
      items = [];
      el.addEventListener('newitem', ({ detail }) => items.push(detail.item));
      savedFetch = window.fetch;
      window.fetch = async (url) => {
        if (String(url).includes('/ping/')) return new Response('', { status: 200 });
        return respond();
      };
      document.body.append(el);
      el._linkDialogOpen = true;
      await el.updateComplete;
    });

    afterEach(() => {
      el.remove();
      window.fetch = savedFetch;
    });

    const submit = async () => {
      await el._handleLinkSubmit({ detail: { href: 'https://example.com', text: 'My Link' } });
      await el.updateComplete;
    };

    it('adds the item and closes the dialog when the link is saved', async () => {
      respond = () => new Response(null, { status: 201 });
      await submit();
      expect(items).to.deep.equal([{ name: 'my-link', path: '/org/repo/my-link.link', ext: 'link' }]);
      expect(el._linkDialogOpen).to.be.false;
      expect(el.shadowRoot.querySelector('[role="alert"]')).to.be.null;
    });

    it('shows an error and adds no item when the server refuses the link', async () => {
      respond = () => new Response(null, { status: 415 });
      await submit();
      expect(items).to.deep.equal([]);
      expect(el._linkDialogOpen).to.be.false;
      expect(el.shadowRoot.querySelector('[role="alert"]').textContent).to.contain('415');
    });

    it('shows an error and adds no item when the request fails', async () => {
      respond = () => { throw new TypeError('Failed to fetch'); };
      await submit();
      expect(items).to.deep.equal([]);
      expect(el.shadowRoot.querySelector('[role="alert"]').textContent).to.contain('Failed to fetch');
    });
  });

  describe('create dialog labels', () => {
    it('titles the document dialog "New page"', () => {
      const el = new DaNew();
      el._createType = 'document';
      expect(el._createDialogTitle).to.equal('New page');
    });

    it('titles the structured content dialog', () => {
      const el = new DaNew();
      el._createType = 'structured-content';
      expect(el._createDialogTitle).to.equal('New structured content');
    });

    it('keeps "New sheet" and "New folder" titles unchanged', () => {
      const el = new DaNew();
      el._createType = 'sheet';
      expect(el._createDialogTitle).to.equal('New sheet');
      el._createType = 'folder';
      expect(el._createDialogTitle).to.equal('New folder');
    });
  });

  describe('_disabled getter', () => {
    it('disabled when no permissions provided', () => {
      const el = new DaNew();
      expect(el._disabled).to.be.true;
    });

    it('disabled when only read permission', () => {
      const el = new DaNew();
      el.permissions = ['read'];
      expect(el._disabled).to.be.true;
    });

    it('enabled when write permission is included', () => {
      const el = new DaNew();
      el.permissions = ['read', 'write'];
      expect(el._disabled).to.be.false;
    });
  });

  describe('render', () => {
    const menuIds = (el) => el.shadowRoot.querySelector('nx-menu').items.map(({ id }) => id);

    describe('options that depend on the site type', () => {
      let savedFetch;
      let el;

      beforeEach(() => {
        savedFetch = window.fetch;
        window.fetch = async (url) => {
          const headers = String(url).endsWith('/hlx6') ? { 'x-api-upgrade-available': 'true' } : {};
          return new Response('', { headers });
        };
      });

      afterEach(() => {
        el?.remove();
        window.fetch = savedFetch;
      });

      // Awaits the check `updated` starts. Calling it again makes this call the latest one,
      // so its result is the one the element keeps.
      const mount = async ({ fullpath, editor }) => {
        el = new DaNew();
        el.fullpath = fullpath;
        el.editor = editor;
        document.body.append(el);
        await el.updateComplete;
        await el._syncSiteType();
        await el.updateComplete;
      };

      it('does not offer structured content outside a form editor folder', async () => {
        await mount({ fullpath: '/sc-org/hlx6/forms', editor: '/edit#' });
        expect(menuIds(el)).to.not.include('structured-content');
      });

      it('offers structured content in a form editor folder on Helix 6', async () => {
        await mount({ fullpath: '/sc-org/hlx6/forms', editor: '/form#' });
        expect(menuIds(el)).to.include('structured-content');
      });

      it('does not offer structured content in a form editor folder on Helix 5', async () => {
        await mount({ fullpath: '/sc-org/hlx5/forms', editor: '/form#' });
        expect(menuIds(el)).to.not.include('structured-content');
      });

      it('does not offer Link on Helix 6', async () => {
        await mount({ fullpath: '/sc-org/hlx6/docs', editor: '/edit#' });
        expect(menuIds(el)).to.not.include('link');
      });

      it('offers Link on Helix 5', async () => {
        await mount({ fullpath: '/sc-org/hlx5/docs', editor: '/edit#' });
        expect(menuIds(el)).to.include('link');
      });

      it('offers Link again after moving from a Helix 6 site to a Helix 5 site', async () => {
        await mount({ fullpath: '/sc-org/hlx6/docs', editor: '/edit#' });
        el.fullpath = '/sc-org/hlx5/docs';
        await el.updateComplete;
        await el._syncSiteType();
        await el.updateComplete;
        expect(menuIds(el)).to.include('link');
      });
    });

    it('shows a visible New label in the trigger button', async () => {
      const el = new DaNew();
      el.variant = 'accent';
      document.body.appendChild(el);
      try {
        await el.updateComplete;
        const btn = el.shadowRoot.querySelector('.da-actions-new-button');
        expect(btn).to.exist;
        expect(btn.textContent).to.contain('New');
        expect(btn.classList.contains('nx-btn-accent')).to.be.true;
      } finally {
        el.remove();
      }
    });

    it('defaults to an icon-only trigger and shows the New label for the accent variant', async () => {
      const el = new DaNew();
      el.permissions = ['write'];
      document.body.append(el);
      try {
        await el.updateComplete;
        const button = el.shadowRoot.querySelector('.da-actions-new-button');
        expect(button.classList.contains('nx-action-btn-icon')).to.be.true;
        expect(button.querySelector('.da-actions-new-label')).to.be.null;
        el.variant = 'accent';
        await el.updateComplete;
        expect(button.classList.contains('nx-btn-accent')).to.be.true;
        expect(button.textContent).to.contain('New');
      } finally {
        el.remove();
      }
    });

    ['icon', 'accent'].forEach((variant) => {
      it(`uses the shared spinner and disables the ${variant} trigger while loading`, async () => {
        const el = new DaNew();
        el.variant = variant;
        el.permissions = ['write'];
        document.body.append(el);
        try {
          await el.updateComplete;
          const button = el.shadowRoot.querySelector('.da-actions-new-button');
          expect(button.disabled).to.be.false;
          el._loading = true;
          await el.updateComplete;
          expect(button.disabled).to.be.true;
          expect(button.querySelector('.nx-loading-spinner')).to.exist;
          expect(button.querySelector('svg')).to.be.null;
          expect(button.querySelector('.da-actions-new-label') !== null).to.equal(variant === 'accent');
        } finally {
          el.remove();
        }
      });
    });
  });
});
