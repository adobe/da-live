import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setNx, getNx, getNx2Api, getNxEWFlags } from '../../../../scripts/utils.js';
import { canvasBus } from '../../../../blocks/canvas/utils/canvas-bus.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { notifyCanvasEditorActive, default: decorate } = await import('../../../../blocks/canvas/canvas.js');
const { hashChange } = await import(`${getNx()}/utils/utils.js`);
const { PANEL_EVENT, setPanelMocks } = await import(`${getNx()}/utils/panel.js`);
const { setChatAvailability } = await getNxEWFlags();
const { config: configApi } = await getNx2Api();

describe('canvas editor view visibility', () => {
  let doc;
  let wysiwyg;

  beforeEach(async () => {
    doc = document.createElement('ew-editor-doc');
    wysiwyg = document.createElement('ew-editor-wysiwyg');
    document.body.append(doc, wysiwyg);
    await Promise.all([doc.updateComplete, wysiwyg.updateComplete]);
  });

  describe('canvas viewport selection', () => {
    const stylesheet = new CSSStyleSheet();
    const canvasStylesheet = new CSSStyleSheet();
    let header;
    let preview;
    let iframe;

    before(async () => {
      const [componentCss, canvasCss] = await Promise.all([
        fetch('/blocks/canvas/ew-editor-wysiwyg/ew-editor-wysiwyg.css').then((response) => response.text()),
        fetch('/blocks/canvas/canvas.css').then((response) => response.text()),
      ]);
      stylesheet.replaceSync(componentCss);
      canvasStylesheet.replaceSync(canvasCss);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, canvasStylesheet];
    });

    after(() => {
      document.adoptedStyleSheets = document.adoptedStyleSheets
        .filter((sheet) => sheet !== canvasStylesheet);
    });

    beforeEach(async () => {
      canvasBus.viewportState.emit({ viewport: 'desktop' });
      notifyCanvasEditorActive('layout');
      header = document.createElement('ew-canvas-header');
      preview = wysiwyg;
      sinon.stub(preview, '_iframeSrc').get(() => 'about:blank');
      sinon.stub(preview, '_onIframeLoad');
      preview.ctx = { org: 'org', repo: 'site', path: 'org/site/page' };
      preview.style.cssText = 'width: 1000px; height: 400px;';
      document.body.append(header);
      await Promise.all([header.updateComplete, preview.updateComplete]);
      preview.shadowRoot.adoptedStyleSheets = [stylesheet];
      const loaded = new Promise((resolve) => {
        preview.shadowRoot.addEventListener('load', resolve, { capture: true, once: true });
      });
      preview._cookieReady = true;
      await preview.updateComplete;
      iframe = preview.shadowRoot.querySelector('iframe');
      await loaded;
    });

    afterEach(() => {
      header.remove();
      sinon.restore();
      canvasBus.viewportState.emit({ viewport: 'desktop' });
      notifyCanvasEditorActive('layout');
    });

    function selectViewport(viewport) {
      header.shadowRoot.querySelector('nx-segmented-btn').dispatchEvent(new CustomEvent('change', { detail: { value: viewport } }));
    }

    it('resizes the actual iframe viewport without replacing or reloading it', async () => {
      const originalDocument = iframe.contentDocument;
      originalDocument.body.textContent = 'Unsaved content';
      expect(iframe.contentWindow.innerWidth).to.equal(1000);
      [['mobile', 390], ['tablet', 768], ['desktop', 1000]].forEach(([viewport, width]) => {
        selectViewport(viewport);
        expect(iframe.getBoundingClientRect().width).to.equal(width);
        expect(iframe.contentWindow.innerWidth).to.equal(width);
      });
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      expect(preview.shadowRoot.querySelector('iframe')).to.equal(iframe);
      expect(iframe.contentDocument).to.equal(originalDocument);
      expect(iframe.contentDocument.body.textContent).to.equal('Unsaved content');
      expect(iframe.getAttribute('src')).to.equal('about:blank');
      expect(preview._onIframeLoad.callCount).to.equal(1);
    });

    it('leaves Split full-width and restores the selected width on returning to Layout', () => {
      selectViewport('mobile');
      notifyCanvasEditorActive('split');
      expect(preview.hidden).to.be.false;
      expect(iframe.contentWindow.innerWidth).to.equal(1000);
      notifyCanvasEditorActive('content');
      expect(preview.hidden).to.be.true;
      notifyCanvasEditorActive('layout');
      expect(preview.hidden).to.be.false;
      expect(iframe.contentWindow.innerWidth).to.equal(390);
    });

    it('allows horizontal scrolling without shrinking device previews on narrow canvases', () => {
      [
        ['mobile', 320, 390],
        ['tablet', 600, 768],
      ].forEach(([viewport, availableWidth, viewportWidth]) => {
        preview.style.width = `${availableWidth}px`;
        selectViewport(viewport);
        expect(preview.clientWidth).to.equal(availableWidth);
        expect(iframe.contentWindow.innerWidth).to.equal(viewportWidth);
        expect(preview.scrollWidth).to.equal(viewportWidth);
        expect(getComputedStyle(preview).overflowX).to.equal('auto');
      });
    });

    it('does not widen the canvas column when a side panel leaves less space', async () => {
      const layout = document.createElement('div');
      layout.style.cssText = 'display: grid; grid-template-columns: 475px 360px; width: 835px; height: 400px;';
      layout.innerHTML = `
        <main style="display: grid; overflow: auto;">
          <section><div class="nx-canvas-editor-mount"></div></section>
        </main>
        <aside></aside>
      `;
      const card = layout.querySelector('main');
      const section = layout.querySelector('section');
      const loaded = new Promise((resolve) => {
        iframe.addEventListener('load', resolve, { once: true });
      });
      preview.style.width = '';
      layout.querySelector('.nx-canvas-editor-mount').append(preview);
      document.body.append(layout);
      preview.shadowRoot.adoptedStyleSheets = [stylesheet];
      try {
        await loaded;
        [['desktop', 475], ['tablet', 768], ['mobile', 390]].forEach(([viewport, width]) => {
          selectViewport(viewport);
          expect(section.clientWidth).to.equal(475);
          expect(preview.clientWidth).to.equal(475);
          expect(card.scrollWidth).to.equal(475);
          expect(iframe.contentWindow.innerWidth).to.equal(width);
        });
      } finally {
        layout.remove();
      }
    });

    it('unsubscribes on removal and receives the latest selection on reconnection', () => {
      selectViewport('tablet');
      const subscribers = canvasBus.viewportState.subscriberCount;
      preview.remove();
      expect(canvasBus.viewportState.subscriberCount).to.equal(subscribers - 1);
      selectViewport('mobile');
      expect(preview.style.getPropertyValue('--ew-viewport-width')).to.equal('768px');
      document.body.append(preview);
      expect(preview.style.getPropertyValue('--ew-viewport-width')).to.equal('390px');
      expect(canvasBus.viewportState.subscriberCount).to.equal(subscribers);
    });
  });

  describe('canvas chat availability', () => {
    it('only registers and restores available chat, and closes it when the org disables it', async () => {
      const registrations = [];
      const listeners = [];
      const wrapper = document.createElement('div');
      const block = document.createElement('div');
      wrapper.append(block);
      setPanelMocks({
        wasOpen: () => true,
        register: (section) => registrations.push(section),
      });
      setChatAvailability(async ({ org }) => org === 'allowed');
      hashChange._set({ org: 'disabled' });
      const waitForChat = (type) => new Promise((resolve) => {
        const listener = (event) => {
          if (event.detail?.section !== 'chat') return;
          document.removeEventListener(type, listener);
          resolve(event);
        };
        listeners.push({ type, listener });
        document.addEventListener(type, listener);
      });
      try {
        const initiallyClosed = waitForChat(PANEL_EVENT.CLOSE);
        await decorate(block);
        await initiallyClosed;
        expect(registrations).not.to.include('chat');

        const restored = waitForChat(PANEL_EVENT.OPEN);
        hashChange._set({ org: 'allowed' });
        await restored;
        expect(registrations.filter((section) => section === 'chat')).to.have.length(1);

        const closed = waitForChat(PANEL_EVENT.CLOSE);
        hashChange._set({ org: 'disabled' });
        await closed;
        expect(registrations.filter((section) => section === 'chat')).to.have.length(1);
      } finally {
        listeners.forEach(({ type, listener }) => document.removeEventListener(type, listener));
        setPanelMocks();
        setChatAvailability(async () => false);
        hashChange._set({});
      }
    });
  });

  describe('canvas Recent files', () => {
    it('records opened documents in Recent', async () => {
      const wrapper = document.createElement('div');
      const block = document.createElement('div');
      wrapper.append(block);
      document.body.append(wrapper);
      const configsLoaded = new Promise((resolve) => {
        const requested = new Set();
        sinon.stub(configApi, 'get').callsFake(async ({ org, site }) => {
          requested.add(`${org}/${site ?? ''}`);
          if (requested.has('org/') && requested.has('org/site')) resolve();
          return { ok: true, permissions: [], json: async () => ({}) };
        });
      });
      // Capture writes without sharing Recent data with concurrently running test pages.
      const setItem = sinon.stub(Storage.prototype, 'setItem');
      const writes = [];
      setItem.callsFake(function record(key, value) {
        if (key === 'da-recent-files') writes.push(JSON.parse(value)['/org/site'][0]);
        else setItem.wrappedMethod.call(this, key, value);
      });
      const subscribe = sinon.spy(hashChange, 'subscribe');
      let observer;
      const notPermitted = new Promise((resolve) => {
        observer = new MutationObserver(() => {
          if (block.querySelector('.nx-not-permitted')) resolve();
        });
        observer.observe(block, { childList: true, subtree: true });
      });
      try {
        await decorate(block);
        hashChange._set({ org: 'org', site: 'site', path: 'docs/other.html' });
        hashChange._set({ org: 'org', site: 'site', path: 'docs/page' });
        expect(writes.map((entry) => entry.path)).to.include.members(['/org/site/docs/other.html', '/org/site/docs/page.html']);
        await Promise.all([notPermitted, configsLoaded]);
      } finally {
        observer.disconnect();
        subscribe.returnValues.forEach((unsubscribe) => unsubscribe());
        hashChange._set({});
        sinon.restore();
        wrapper.remove();
      }
    });
  });

  afterEach(() => {
    doc.remove();
    wysiwyg.remove();
  });

  it('shows only the chosen editors for Layout, Content and Split', () => {
    notifyCanvasEditorActive('layout');
    expect(doc.hidden).to.be.true;
    expect(wysiwyg.hidden).to.be.false;

    notifyCanvasEditorActive('content');
    expect(doc.hidden).to.be.false;
    expect(wysiwyg.hidden).to.be.true;

    notifyCanvasEditorActive('split');
    expect(doc.hidden).to.be.false;
    expect(wysiwyg.hidden).to.be.false;
  });
});
