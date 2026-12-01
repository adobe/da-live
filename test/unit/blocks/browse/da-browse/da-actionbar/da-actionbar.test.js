/* eslint-disable no-underscore-dangle */
import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../../scripts/utils.js';

describe('DaActionBar', () => {
  let DaActionBar;

  before(async () => {
    setNx('/test/fixtures/nx', { hostname: 'example.com' });
    const mod = await import('../../../../../../blocks/browse/da-browse/da-actionbar/da-actionbar.js');
    DaActionBar = mod.default;
  });

  describe('update', () => {
    it('Resets copying/moving/deleting flags when items go empty', async () => {
      const el = new DaActionBar();
      el._isCopying = true;
      el._isMoving = true;
      el._isDeleting = true;
      el.items = [];
      // call internal update directly with property change marker
      const props = new Map([['items', [{ path: '/a/b' }]]]);
      // Stub super.update to avoid LitElement render side effects
      const originalUpdate = Object.getPrototypeOf(Object.getPrototypeOf(el)).update;
      Object.getPrototypeOf(Object.getPrototypeOf(el)).update = () => {};
      try {
        await el.update(props);
      } finally {
        Object.getPrototypeOf(Object.getPrototypeOf(el)).update = originalUpdate;
      }
      expect(el._isCopying).to.be.false;
      expect(el._isMoving).to.be.false;
      expect(el._isDeleting).to.be.false;
    });
  });

  describe('handleShortcut', () => {
    it('uses the rendered Copy, Cut and Paste actions and their availability', async () => {
      const el = new DaActionBar();
      el.items = [{ path: '/org/site/file.html' }];
      el.permissions = ['write'];
      el.currentPath = '/org/site/destination';
      document.body.append(el);
      try {
        await el.updateComplete;
        el.shadowRoot.querySelectorAll('button').forEach((button) => {
          expect(button.getAttribute('aria-label')).to.equal(button.textContent.trim()
            || 'Unselect items');
          expect(button.title).to.equal(button.getAttribute('aria-label'));
        });
        expect(el.handleShortcut('v')).to.be.false;
        expect(el.handleShortcut('c')).to.be.true;
        await el.updateComplete;
        expect(el._isCopying).to.be.true;
        expect(el.handleShortcut('c')).to.be.false;
        let move;
        el.addEventListener('onpaste', (e) => { move = e.detail.move; });
        expect(el.handleShortcut('v')).to.be.true;
        expect(move).not.to.be.true;

        el._isCopying = false;
        await el.updateComplete;
        el.permissions = ['read'];
        await el.updateComplete;
        expect(el.handleShortcut('x')).to.be.false;
        el.permissions = ['write'];
        await el.updateComplete;
        expect(el.handleShortcut('x')).to.be.true;
        await el.updateComplete;
        expect(el.handleShortcut('v')).to.be.true;
        expect(move).to.be.true;
      } finally {
        el.remove();
      }
    });
  });

  describe('inNewDir', () => {
    it('Returns false when item directory matches currentPath', () => {
      const el = new DaActionBar();
      el.items = [{ path: '/org/repo/folder/page' }];
      el.currentPath = '/org/repo/folder';
      expect(el.inNewDir()).to.be.false;
    });

    it('Returns true when item directory differs from currentPath', () => {
      const el = new DaActionBar();
      el.items = [{ path: '/org/repo/folder/page' }];
      el.currentPath = '/org/repo/other';
      expect(el.inNewDir()).to.be.true;
    });
  });

  describe('_canWrite', () => {
    it('Returns false when no permissions set', () => {
      const el = new DaActionBar();
      expect(el._canWrite).to.be.false;
    });

    it('Returns false when read-only', () => {
      const el = new DaActionBar();
      el.permissions = ['read'];
      expect(el._canWrite).to.be.false;
    });

    it('Returns true when permissions include write', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      expect(el._canWrite).to.be.true;
    });
  });

  describe('_canPreflight', () => {
    it('Allows read-only users when a page is selected', () => {
      const el = new DaActionBar();
      el.preflightEnabled = true;
      el.permissions = ['read'];
      el.items = [{ path: '/o/s/a.html', ext: 'html' }];
      expect(el._canPreflight).to.be.true;
    });

    it('Returns false when no page is selected', () => {
      const el = new DaActionBar();
      el.preflightEnabled = true;
      el.permissions = ['read', 'write'];
      el.items = [{ path: '/o/s/a.json', ext: 'json' }];
      expect(el._canPreflight).to.be.false;
    });

    it('Returns false when the site has not opted in to canvas', () => {
      const el = new DaActionBar();
      el.permissions = ['read'];
      el.items = [{ path: '/o/s/a.html', ext: 'html' }];
      expect(el._canPreflight).to.be.false;
    });
  });

  describe('_requirePreflight', () => {
    it('Is true only when preflight is enabled and enforced', () => {
      const el = new DaActionBar();
      el.enforcePreflight = true;
      expect(el._requirePreflight).to.be.false;
      el.preflightEnabled = true;
      expect(el._requirePreflight).to.be.true;
      el.enforcePreflight = false;
      expect(el._requirePreflight).to.be.false;
    });
  });

  describe('Preflight required indicator', () => {
    async function renderPublish(items) {
      const el = new DaActionBar();
      el.preflightEnabled = true;
      el.enforcePreflight = true;
      el.permissions = ['read', 'write'];
      el.items = items;
      document.body.append(el);
      await el.updateComplete;
      const button = el.shadowRoot.querySelector('.publish-button');
      const result = {
        label: button.getAttribute('aria-label'),
        title: button.title,
        dot: !!button.querySelector('.da-preflight-dot'),
      };
      el.remove();
      return result;
    }

    it('Is hidden when no page is selected', async () => {
      const result = await renderPublish([{ path: '/o/s/a.json', ext: 'json' }]);
      expect(result).to.deep.equal({ label: 'Publish', title: 'Publish', dot: false });
    });

    it('Shows and is named in the Publish label when a page is selected', async () => {
      const result = await renderPublish([{ path: '/o/s/a.html', ext: 'html' }]);
      expect(result).to.deep.equal({
        label: 'Publish (preflight required)',
        title: 'Publish (preflight required)',
        dot: true,
      });
    });
  });

  describe('_canDelete', () => {
    it('Defaults to true when user can write', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      expect(el._canDelete).to.be.true;
    });

    it('Returns false when user cannot write', () => {
      const el = new DaActionBar();
      el.permissions = ['read'];
      expect(el._canDelete).to.be.false;
    });

    it('Returns false when write but not in the allowlist', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      el.canDelete = false;
      expect(el._canDelete).to.be.false;
    });
  });

  describe('_canRename', () => {
    it('Returns true when user can write and site is not HLX6', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      el.isHlx6 = false;
      el.items = [{ path: '/org/site/folder' }]; // folder (no ext)
      expect(el._canRename).to.be.true;
    });

    it('Returns false for folders on HLX6', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      el.isHlx6 = true;
      el.items = [{ path: '/org/site/folder' }]; // folder (no ext)
      expect(el._canRename).to.be.false;
    });

    it('Returns true for files on HLX6', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      el.isHlx6 = true;
      el.items = [{ path: '/org/site/page.html', ext: 'html' }];
      expect(el._canRename).to.be.true;
    });

    it('Returns false when user cannot write', () => {
      const el = new DaActionBar();
      el.permissions = ['read'];
      el.isHlx6 = false;
      el.items = [{ path: '/org/site/page.html', ext: 'html' }];
      expect(el._canRename).to.be.false;
    });
  });

  describe('_canCut', () => {
    it('Returns true when user can write and site is not HLX6', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      el.isHlx6 = false;
      expect(el._canCut).to.be.true;
    });

    it('Returns false when site is HLX6, even with write permission', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      el.isHlx6 = true;
      expect(el._canCut).to.be.false;
    });

    it('Returns false when user cannot write', () => {
      const el = new DaActionBar();
      el.permissions = ['read'];
      el.isHlx6 = false;
      expect(el._canCut).to.be.false;
    });
  });

  describe('_hidePublish / _canPublish', () => {
    it('_hidePublish is false when hidePublishConfs is empty', () => {
      const el = new DaActionBar();
      el.items = [{ ext: 'html', path: '/org/site/blog/page.html' }];
      expect(el._hidePublish).to.be.false;
    });

    it('_hidePublish is true when a selected item path matches a prefix', () => {
      const el = new DaActionBar();
      el.items = [{ ext: 'html', path: '/org/site/blog/page.html' }];
      el.hidePublishConfs = ['/org/site/blog'];
      expect(el._hidePublish).to.be.true;
    });

    it('_hidePublish is false when no selected item path matches any prefix', () => {
      const el = new DaActionBar();
      el.items = [{ ext: 'html', path: '/org/site/news/page.html' }];
      el.hidePublishConfs = ['/org/site/blog'];
      expect(el._hidePublish).to.be.false;
    });

    it('_canPublish is false when hidden, even with write permission', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      el.items = [{ ext: 'html', path: '/org/site/blog/page.html' }];
      el.hidePublishConfs = ['/org/site/blog'];
      expect(el._canPublish).to.be.false;
    });

    it('_canPublish is true when not hidden and _canAemAction is true', () => {
      const el = new DaActionBar();
      el.permissions = ['read', 'write'];
      el.items = [{ ext: 'html', path: '/org/site/news/page.html' }];
      el.hidePublishConfs = ['/org/site/blog'];
      expect(el._canPublish).to.be.true;
    });
  });

  describe('_canShare', () => {
    it('Returns false when no items have a non-link extension', () => {
      const el = new DaActionBar();
      el.items = [{ ext: 'link' }, {}];
      expect(el._canShare).to.be.false;
    });

    it('Returns true for files (with ext) when not copying', () => {
      const el = new DaActionBar();
      el.items = [{ ext: 'html' }];
      expect(el._canShare).to.be.true;
    });

    it('Returns false while copying', () => {
      const el = new DaActionBar();
      el.items = [{ ext: 'html' }];
      el._isCopying = true;
      expect(el._canShare).to.be.false;
    });
  });

  describe('handleCopy / handleMove', () => {
    it('handleCopy sets _isCopying only', () => {
      const el = new DaActionBar();
      el.handleCopy();
      expect(el._isCopying).to.be.true;
      expect(el._isMoving).to.equal(undefined);
    });

    it('handleMove sets both _isCopying and _isMoving', () => {
      const el = new DaActionBar();
      el.handleMove();
      expect(el._isCopying).to.be.true;
      expect(el._isMoving).to.be.true;
    });
  });

  describe('handleClear', () => {
    it('Resets state and dispatches clearselection', () => {
      const el = new DaActionBar();
      let dispatched;
      el.dispatchEvent = (event) => { dispatched = event; };
      el._isCopying = true;
      el._isMoving = true;
      el._isDeleting = true;
      el.handleClear();
      expect(el._isCopying).to.be.false;
      expect(el._isMoving).to.be.false;
      expect(el._isDeleting).to.be.false;
      expect(dispatched.type).to.equal('clearselection');
    });
  });

  describe('handlePaste', () => {
    it('Falls back to handleClear when moving and not in a new dir', () => {
      const el = new DaActionBar();
      el._isMoving = true;
      el.items = [{ path: '/a/b/page' }];
      el.currentPath = '/a/b';
      let cleared = false;
      el.dispatchEvent = (e) => { if (e.type === 'clearselection') cleared = true; };
      el.handlePaste();
      expect(cleared).to.be.true;
    });

    it('Dispatches onpaste with move detail when moving across dirs', () => {
      const el = new DaActionBar();
      el._isMoving = true;
      el.items = [{ path: '/a/b/page' }];
      el.currentPath = '/a/c';
      let event;
      el.dispatchEvent = (e) => { event = e; };
      el.handlePaste();
      expect(event.type).to.equal('onpaste');
      expect(event.detail).to.deep.equal({ move: true });
    });

    it('Dispatches onpaste with move=false when only copying', () => {
      const el = new DaActionBar();
      el._isMoving = false;
      el.items = [{ path: '/a/b/page' }];
      el.currentPath = '/a/c';
      let event;
      el.dispatchEvent = (e) => { event = e; };
      el.handlePaste();
      expect(event.detail).to.deep.equal({ move: false });
    });
  });

  describe('currentAction', () => {
    it('Pluralizes for multiple items', () => {
      const el = new DaActionBar();
      el.items = [{ path: '/a' }, { path: '/b' }];
      expect(el.currentAction).to.equal('2 items selected');
    });

    it('Switches to paste-into message when copying with write permission', () => {
      const el = new DaActionBar();
      el.items = [{ path: '/a' }];
      el._isCopying = true;
      el.permissions = ['write'];
      el.currentPath = '/org/repo/folder';
      expect(el.currentAction).to.equal('Paste 1 item into folder');
    });
  });

  describe('handleRename', () => {
    it('Dispatches a rename event', () => {
      const el = new DaActionBar();
      let dispatched;
      el.dispatchEvent = (e) => { dispatched = e; };
      el.handleRename();
      expect(dispatched.type).to.equal('rename');
      expect(dispatched.bubbles).to.be.true;
      expect(dispatched.composed).to.be.true;
    });
  });

  describe('Ask Coworker', () => {
    it('offers the action only when available and requests the existing chat panel', async () => {
      const el = new DaActionBar();
      el.items = [{ path: '/org/site/page.html' }];
      document.body.append(el);
      try {
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('[aria-label="Ask Coworker"]')).to.be.null;
        el.canAskCoworker = true;
        await el.updateComplete;
        let event;
        el.addEventListener('askcoworker', (e) => { event = e; });
        el.shadowRoot.querySelector('[aria-label="Ask Coworker"]').click();
        expect(event.bubbles).to.be.true;
        expect(event.composed).to.be.true;
        el.canAskCoworker = false;
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('[aria-label="Ask Coworker"]')).to.be.null;
      } finally {
        el.remove();
      }
    });
  });

  describe('handleFavorite', () => {
    it('describes whether the favorite action adds or removes a favorite', async () => {
      const el = new DaActionBar();
      el.items = [{ path: '/org/site/page.html' }];
      document.body.append(el);
      try {
        await el.updateComplete;
        const button = el.shadowRoot.querySelector('.favorite-button');
        expect(button.getAttribute('aria-label')).to.equal('Favorite');
        el.isFavorite = true;
        await el.updateComplete;
        expect(button.getAttribute('aria-label')).to.equal('Remove favorite');
      } finally {
        el.remove();
      }
    });

    it('Dispatches an onfavorite event', () => {
      const el = new DaActionBar();
      let dispatched;
      el.dispatchEvent = (e) => { dispatched = e; };
      el.handleFavorite();
      expect(dispatched.type).to.equal('onfavorite');
      expect(dispatched.bubbles).to.be.true;
      expect(dispatched.composed).to.be.true;
    });
  });

  describe('handleDelete', () => {
    it('Dispatches an ondelete event', () => {
      const el = new DaActionBar();
      let dispatched;
      el.dispatchEvent = (e) => { dispatched = e; };
      el.handleDelete();
      expect(dispatched.type).to.equal('ondelete');
    });
  });

  describe('handlePreview', () => {
    it('Dispatches an onpreview event', () => {
      const el = new DaActionBar();
      let dispatched;
      el.dispatchEvent = (e) => { dispatched = e; };
      el.handlePreview();
      expect(dispatched.type).to.equal('onpreview');
    });
  });

  describe('handlePublish', () => {
    it('Dispatches an onpublish event', () => {
      const el = new DaActionBar();
      let dispatched;
      el.dispatchEvent = (e) => { dispatched = e; };
      el.handlePublish();
      expect(dispatched.type).to.equal('onpublish');
    });
  });

  describe('handleShare', () => {
    it('Imports the helper module, runs items2Clipboard, and dispatches onshare', async () => {
      const el = new DaActionBar();
      el.items = [{ ext: 'html', path: '/org/repo/page.html' }];

      const events = [];
      el.dispatchEvent = (e) => { events.push(e); };

      const RealClipboard = navigator.clipboard;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { write: () => Promise.resolve() },
      });
      try {
        await el.handleShare();
      } finally {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: RealClipboard });
      }
      expect(events.find((e) => e.type === 'onshare')).to.exist;
    });
  });
});
