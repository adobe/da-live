import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setNx, getNx, getNx2Api, getNxEWFlags } from '../../../../scripts/utils.js';
import { canvasBus } from '../../../../blocks/canvas/utils/canvas-bus.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { notifyCanvasEditorActive, installCanvasHeader, default: decorate } = await import('../../../../blocks/canvas/canvas.js');
const { hashChange } = await import(`${getNx()}/utils/utils.js`);
const { PANEL_EVENT, setPanelMocks } = await import(`${getNx()}/utils/panel.js`);
const { setChatAvailability } = await getNxEWFlags();
const { config: configApi } = await getNx2Api();
const { setCommentsController } = await import('../../../../blocks/canvas/editor-utils/comments-bridge.js');

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error('Device preview did not settle.');
}

describe('canvas editor view visibility', () => {
  let doc;
  let wysiwyg;

  beforeEach(async () => {
    doc = document.createElement('ew-editor-doc');
    wysiwyg = document.createElement('ew-editor-wysiwyg');
    document.body.append(doc, wysiwyg);
    await Promise.all([doc.updateComplete, wysiwyg.updateComplete]);
  });

  describe('canvas device preview', () => {
    const stylesheet = new CSSStyleSheet();
    const canvasStylesheet = new CSSStyleSheet();
    let preview;
    let iframe;
    let iframeSource;
    let resizeCallbacks;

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
      // Background test tabs do not render animation frames.
      resizeCallbacks = new Set();
      sinon.stub(window, 'ResizeObserver').callsFake((callback) => ({
        observe: () => resizeCallbacks.add(callback),
        disconnect: () => resizeCallbacks.delete(callback),
      }));
      sinon.stub(window, 'requestAnimationFrame').callsFake((callback) => setTimeout(callback));
      sinon.stub(window, 'cancelAnimationFrame').callsFake((id) => clearTimeout(id));
      notifyCanvasEditorActive('layout');
      preview = wysiwyg;
      iframeSource = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(preview), '_iframeSrc').get;
      sinon.stub(preview, '_iframeSrc').get(() => 'about:blank');
      sinon.stub(preview, '_onIframeLoad');
      preview.ctx = { org: 'org', repo: 'site', path: 'org/site/page' };
      preview.previewBody = '<body><main>Preview content</main></body>';
      preview.previewActive = true;
      preview.style.cssText = 'width: 1000px; height: 400px;';
      await preview.updateComplete;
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
      sinon.restore();
      notifyCanvasEditorActive('layout');
    });

    function deviceFits() {
      const area = preview.shadowRoot.querySelector('.device-preview-area')?.getBoundingClientRect();
      const frame = preview.shadowRoot.querySelector('.device-preview-viewport').getBoundingClientRect();
      return area && frame.width > 0 && frame.height > 0
        && frame.left >= area.left - 1 && frame.right <= area.right + 1
        && frame.top >= area.top - 1 && frame.bottom <= area.bottom + 1;
    }

    async function selectViewport(viewport) {
      preview.shadowRoot.querySelector('nx-segmented-btn').dispatchEvent(new CustomEvent('change', { detail: { value: viewport } }));
      await preview.updateComplete;
      await waitFor(deviceFits);
    }

    it('resizes the actual iframe viewport without replacing or reloading it', async () => {
      const originalDocument = iframe.contentDocument;
      originalDocument.body.textContent = 'Preview content';
      expect(iframe.contentWindow.innerWidth).to.equal(1280);
      for (const [viewport, width, height] of [['mobile', 375, 812], ['tablet', 768, 1024], ['desktop', 1280, 800]]) {
        // eslint-disable-next-line no-await-in-loop
        await selectViewport(viewport);
        expect(iframe.clientWidth).to.equal(width);
        expect(iframe.contentWindow.innerWidth).to.equal(width);
        expect(iframe.contentWindow.innerHeight).to.equal(height);
        expect(deviceFits()).to.be.true;
      }
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      expect(preview.shadowRoot.querySelector('iframe')).to.equal(iframe);
      expect(iframe.contentDocument).to.equal(originalDocument);
      expect(iframe.contentDocument.body.textContent).to.equal('Preview content');
      expect(iframe.getAttribute('src')).to.equal('about:blank');
      expect(preview._onIframeLoad.callCount).to.equal(1);
    });

    it('rotates mobile and tablet without replacing the iframe, but not Desktop', async () => {
      for (const [viewport, width, height] of [['mobile', 812, 375], ['tablet', 1024, 768]]) {
        // eslint-disable-next-line no-await-in-loop
        await selectViewport(viewport);
        const rotate = preview.shadowRoot.querySelector('[aria-label="Rotate device"]');
        expect(rotate.disabled).to.be.false;
        rotate.click();
        // eslint-disable-next-line no-await-in-loop
        await preview.updateComplete;
        expect(iframe.contentWindow.innerWidth).to.equal(width);
        expect(iframe.contentWindow.innerHeight).to.equal(height);
        expect(preview.shadowRoot.querySelector('iframe')).to.equal(iframe);
        expect(deviceFits()).to.be.true;
      }
      await selectViewport('desktop');
      expect(preview.shadowRoot.querySelector('[aria-label="Rotate device"]').disabled).to.be.true;
    });

    it('fits the whole device on narrow canvases while preserving internal page scrolling', async () => {
      iframe.contentDocument.body.style.height = '3000px';
      for (const [viewport, availableWidth, viewportWidth, viewportHeight] of [
        ['mobile', 320, 375, 812],
        ['tablet', 600, 768, 1024],
      ]) {
        preview.style.width = `${availableWidth}px`;
        // eslint-disable-next-line no-await-in-loop
        await selectViewport(viewport);
        const area = preview.shadowRoot.querySelector('.device-preview-area');
        expect(preview.clientWidth).to.equal(availableWidth);
        expect(iframe.contentWindow.innerWidth).to.equal(viewportWidth);
        expect(iframe.contentWindow.innerHeight).to.equal(viewportHeight);
        expect(deviceFits()).to.be.true;
        expect(area.scrollWidth).to.equal(area.clientWidth);
        expect(area.scrollHeight).to.equal(area.clientHeight);
        const bounds = iframe.getBoundingClientRect();
        expect(bounds.width / viewportWidth).to.be.closeTo(bounds.height / viewportHeight, 0.001);
        iframe.contentWindow.scrollTo(0, 500);
        expect(iframe.contentWindow.scrollY).to.be.greaterThan(0);
      }
    });

    it('refits when available space changes and never enlarges above actual size', async () => {
      const initialWidth = iframe.getBoundingClientRect().width;
      preview.style.cssText = 'width: 640px; height: 300px;';
      resizeCallbacks.forEach((callback) => callback());
      await waitFor(deviceFits);
      expect(iframe.getBoundingClientRect().width).to.be.lessThan(initialWidth);
      preview.style.cssText = 'width: 1800px; height: 1200px;';
      resizeCallbacks.forEach((callback) => callback());
      await waitFor(() => Math.abs(iframe.getBoundingClientRect().width - 1280) < 1);
      expect(deviceFits()).to.be.true;
      expect(iframe.getBoundingClientRect().height).to.be.closeTo(800, 1);
      expect(preview.shadowRoot.querySelector('iframe')).to.equal(iframe);
      expect(preview._onIframeLoad.callCount).to.equal(1);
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
        for (const [viewport, width] of [['desktop', 1280], ['tablet', 768], ['mobile', 375]]) {
          // eslint-disable-next-line no-await-in-loop
          await selectViewport(viewport);
          expect(section.clientWidth).to.equal(475);
          expect(preview.clientWidth).to.equal(475);
          expect(card.scrollWidth).to.equal(475);
          expect(iframe.contentWindow.innerWidth).to.equal(width);
          expect(deviceFits()).to.be.true;
        }
      } finally {
        layout.remove();
      }
    });

    it('omits authoring parameters and skips the editing bridge in preview, restoring it on exit', async () => {
      const source = new URL(iframeSource.call(preview));
      expect(source.searchParams.has('quick-edit')).to.be.false;
      expect(source.searchParams.has('controller')).to.be.false;
      expect(source.searchParams.get('dapreview')).to.equal('on');
      const init = sinon.stub(preview, '_postQuickEditInitToIframe');
      const readOnly = sinon.stub(preview, '_loadDevicePreview');
      const load = preview._onIframeLoad.wrappedMethod;
      load.call(preview, { target: iframe });
      expect(init.called).to.be.false;
      expect(readOnly.calledOnceWithExactly(iframe)).to.be.true;
      expect(iframe.hasAttribute('aria-keyshortcuts')).to.be.false;
      const disconnect = sinon.spy(preview._previewResizeObserver, 'disconnect');
      preview.previewActive = false;
      await preview.updateComplete;
      expect(disconnect.calledOnce).to.be.true;
      const editorSource = new URL(iframeSource.call(preview));
      expect(editorSource.searchParams.get('quick-edit')).to.equal('on');
      expect(editorSource.searchParams.get('controller')).to.equal('parent');
      load.call(preview, { target: preview.shadowRoot.querySelector('iframe') });
      expect(init.calledOnce).to.be.true;
      expect(preview.shadowRoot.querySelector('.device-preview')).to.be.null;
    });

    it('restores preview after Content and Split with fresh HTML and respects explicit exit and cancellation', async () => {
      const wrapper = document.createElement('div');
      const block = document.createElement('div');
      wrapper.append(block);
      document.body.append(wrapper);
      const subscriptions = Object.values(canvasBus)
        .filter((channel) => typeof channel?.subscribe === 'function')
        .map((channel) => sinon.spy(channel, 'subscribe'));
      const body = '<body><main><div><h1>Current document</h1></div></main></body>';
      const snapshot = sinon.stub(doc, 'getPreviewHTML').returns(body);
      const save = sinon.spy(doc, 'forceSave');
      try {
        const header = await installCanvasHeader(block, { org: 'org', site: 'site' });
        header.editorView = 'layout';
        header.canWrite = true;
        header.authorized = true;
        header.undoAvailable = true;
        preview.previewActive = false;
        block.append(doc, preview);
        preview.shadowRoot.adoptedStyleSheets = [stylesheet];
        await Promise.all([header.updateComplete, preview.updateComplete]);
        const port = { onmessage: () => {}, close: sinon.spy() };
        doc.quickEditPort = port;
        await doc.updateComplete;
        doc._controllerCtx = { port };

        canvasBus.previewRequest.emit();
        await waitFor(() => preview.previewActive === true);
        await preview.updateComplete;
        expect(header.previewActive).to.be.true;
        expect(header.previewBusy).to.be.false;
        expect(doc.quickEditPort).to.be.undefined;
        expect(port.close.calledOnce).to.be.true;
        expect(snapshot.calledOnce).to.be.true;
        expect(save.called).to.be.false;
        expect(preview.previewBody).to.equal(body);
        await selectViewport('mobile');
        preview.shadowRoot.querySelector('[aria-label="Rotate device"]').click();
        await preview.updateComplete;

        header.setEditorView('content');
        await Promise.all([header.updateComplete, preview.updateComplete]);
        expect(header.shadowRoot.querySelector('[data-action="preview"]')).to.be.null;
        expect(preview.hidden).to.be.true;
        expect(preview.previewActive).to.be.false;
        expect(header.shadowRoot.querySelector('[data-action="undo"]').disabled).to.be.false;
        expect(block.querySelector('ew-editor-doc')).to.equal(doc);

        const updatedBody = body.replace('Current document', 'Edited in Content');
        snapshot.returns(updatedBody);
        header.setEditorView('layout');
        await waitFor(() => preview.previewActive === true);
        await preview.updateComplete;
        expect(header.previewActive).to.be.true;
        expect(preview.hidden).to.be.false;
        expect(preview.previewBody).to.equal(updatedBody);
        expect(snapshot.callCount).to.equal(2);
        expect(preview.shadowRoot.querySelector('nx-segmented-btn').value).to.equal('mobile');
        expect(preview.shadowRoot.querySelector('.device-preview-dimensions').textContent).to.equal('812px x 375px');

        canvasBus.previewRequest.emit();
        await Promise.all([header.updateComplete, preview.updateComplete]);
        header.setEditorView('content');
        header.setEditorView('layout');
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        expect(preview.previewActive).to.be.false;
        expect(snapshot.callCount).to.equal(2);

        canvasBus.previewRequest.emit();
        expect(header.previewBusy).to.be.true;
        header.setEditorView('content');
        header.setEditorView('layout');
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        expect(preview.previewActive).to.be.false;
        expect(header.previewBusy).to.be.false;
        expect(snapshot.callCount).to.equal(2);

        canvasBus.previewRequest.emit();
        await waitFor(() => preview.previewActive === true);
        await preview.updateComplete;
        expect(preview.shadowRoot.querySelector('nx-segmented-btn').value).to.equal('mobile');
        expect(preview.shadowRoot.querySelector('.device-preview-dimensions').textContent).to.equal('812px x 375px');
        header.setEditorView('split');
        await Promise.all([header.updateComplete, preview.updateComplete]);
        expect(preview.hidden).to.be.false;
        expect(preview.previewActive).to.be.false;
        expect(preview.shadowRoot.querySelector('.device-preview')).to.be.null;
        const splitBody = body.replace('Current document', 'Edited in Split');
        snapshot.returns(splitBody);
        header.setEditorView('layout');
        await waitFor(() => preview.previewActive === true);
        await preview.updateComplete;
        expect(header.previewActive).to.be.true;
        expect(preview.previewBody).to.equal(splitBody);
        expect(preview.shadowRoot.querySelector('nx-segmented-btn').value).to.equal('mobile');
        expect(preview.shadowRoot.querySelector('.device-preview-dimensions').textContent).to.equal('812px x 375px');

        canvasBus.previewRequest.emit();
        await Promise.all([header.updateComplete, preview.updateComplete]);
        header.setEditorView('split');
        header.setEditorView('layout');
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        expect(preview.previewActive).to.be.false;
      } finally {
        subscriptions.forEach((spy) => spy.returnValues.forEach((unsubscribe) => unsubscribe?.()));
        hashChange._set({});
        wrapper.remove();
      }
    });

    it('retries the read-only bridge and reveals the frame only after site rendering', async () => {
      const clock = sinon.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const received = [];
      const childPorts = [];
      let receiveBody;
      const bodyReceived = new Promise((resolve) => { receiveBody = resolve; });
      preview.previewBody = '<body><main><h1>Unsaved heading</h1></main></body>';
      const target = {
        src: iframeSource.call(preview),
        contentWindow: {
          postMessage: (message, origin, [port]) => {
            expect(message).to.deep.equal({ ready: true });
            expect(origin).to.equal(new URL(target.src).origin);
            childPorts.push(port);
            port.onmessage = ({ data }) => {
              received.push(data);
              receiveBody();
            };
          },
        },
      };
      try {
        preview._loadDevicePreview(target);
        clock.tick(400);
        expect(childPorts).to.have.lengthOf(2);
        childPorts[1].postMessage({ ready: true });
        await bodyReceived;
        expect(received).to.deep.equal([{ set: 'body', body: preview.previewBody }]);
        expect(preview._devicePreviewReady).not.to.be.true;
        expect(iframe.style.visibility).to.equal('hidden');
        clock.tick(400);
        expect(childPorts).to.have.lengthOf(2);
        const revealed = new Promise((resolve) => {
          const observer = new MutationObserver(() => {
            if (iframe.style.visibility === 'hidden') return;
            observer.disconnect();
            resolve();
          });
          observer.observe(iframe, { attributes: true, attributeFilter: ['style'] });
        });
        childPorts[1].postMessage({ updated: true });
        await revealed;
        expect(preview._devicePreviewReady).to.be.true;
        expect(preview._quickEditInitRetryId).to.be.null;
        expect(preview._quickEditLocalPort).to.be.null;
        expect(preview.shadowRoot.querySelector('.device-preview-loading')).to.be.null;
        expect(preview.hasAttribute('data-nx-wysiwyg-port-ready')).to.be.false;
      } finally {
        childPorts.forEach((port) => port.close());
      }
    });

    [
      ['initialization', 29000, 59000],
      ['rendering', 0, 59000],
    ].forEach(([phase, connectionDelay, renderingDelay]) => {
      it(`loads successfully after slow preview ${phase}`, async () => {
        const clock = sinon.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
        const ports = [];
        let bodyReceived;
        const received = new Promise((resolve) => { bodyReceived = resolve; });
        const target = {
          src: iframeSource.call(preview),
          contentWindow: {
            postMessage: (message, origin, [port]) => {
              ports.push(port);
              port.onmessage = ({ data }) => bodyReceived(data);
            },
          },
        };
        try {
          preview._loadDevicePreview(target);
          clock.tick(connectionDelay);
          expect(preview._previewError).to.be.false;
          const port = ports.at(-1);
          port.postMessage({ ready: true });
          expect(await received).to.deep.equal({ set: 'body', body: preview.previewBody });
          clock.tick(renderingDelay);
          expect(preview._previewError).to.be.false;
          expect(preview._devicePreviewReady).to.be.false;
          const revealed = new Promise((resolve) => {
            const observer = new MutationObserver(() => {
              if (iframe.style.visibility === 'hidden') return;
              observer.disconnect();
              resolve();
            });
            observer.observe(iframe, { attributes: true, attributeFilter: ['style'] });
          });
          port.postMessage({ updated: true });
          await revealed;
          expect(preview._devicePreviewReady).to.be.true;
          expect(preview._quickEditInitRetryId).to.be.null;
          expect(preview._quickEditLocalPort).to.be.null;
          expect(preview._devicePreviewTimeoutId).to.be.null;
        } finally {
          ports.forEach((port) => port.close());
        }
      });
    });

    [
      ['connection', 30000],
      ['rendering', 60000],
    ].forEach(([phase, timeout]) => {
      it(`closes the port and shows guidance when preview ${phase} times out`, async () => {
        const clock = sinon.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
        const target = {
          src: iframeSource.call(preview),
          contentWindow: { postMessage: sinon.spy() },
        };
        try {
          preview._loadDevicePreview(target);
          if (phase === 'rendering') {
            await new Promise((resolve) => {
              const port = target.contentWindow.postMessage.firstCall.args[2][0];
              port.onmessage = resolve;
              port.postMessage({ ready: true });
            });
          }
          clock.tick(timeout - 1);
          expect(preview._previewError).to.be.false;
          clock.tick(1);
          await preview.updateComplete;
          expect(preview._quickEditInitRetryId).to.be.null;
          expect(preview._quickEditLocalPort).to.be.null;
          expect(preview._devicePreviewTimeoutId).to.be.null;
          expect(preview.shadowRoot.querySelector('iframe')).to.be.null;
          const link = preview.shadowRoot.querySelector('a');
          if (phase === 'connection') {
            expect(preview.shadowRoot.textContent).to.include('Could not connect to live preview.');
            expect(link.href).to.equal('https://docs.da.live/authors/reference/live-preview');
          } else {
            expect(preview.shadowRoot.textContent).to.include('Unable to load preview.');
            expect(link).to.be.null;
          }
        } finally {
          target.contentWindow.postMessage.getCalls().forEach(({ args }) => args[2][0].close());
        }
      });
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

  describe('canvas chat selection context', () => {
    it('adds the selected block item to the block chat context', async () => {
      const wrapper = document.createElement('div');
      const block = document.createElement('div');
      wrapper.append(block);
      document.body.append(wrapper);
      const subscribe = sinon.spy(hashChange, 'subscribe');
      const selectSubscribe = sinon.spy(canvasBus.editorSelectState, 'subscribe');
      const { CHAT_EVENT } = await import(`${getNx()}/utils/chat.js`);
      const details = [];
      const onAdd = (e) => details.push(e.detail);
      document.addEventListener(CHAT_EVENT.ADD_TO_CHAT, onAdd);
      try {
        await decorate(block);
        const selection = {
          source: 'doc', blockIndex: 0, blockName: 'cards', selectionType: 'block', selFrom: 0, selTo: 9,
        };
        const handlers = selectSubscribe.args.map(([fn]) => fn);
        handlers.forEach((fn) => fn({ ...selection, blockSelectedData: 'item-1' }));
        handlers.forEach((fn) => fn({ ...selection, blockSelectedData: 'item-2' }));
        handlers.forEach((fn) => fn({ ...selection, blockSelectedData: null }));
        const pairs = details.map(({ label, blockSelectedData }) => [label, blockSelectedData]);
        expect(pairs).to.deep.equal([
          ['item-1', 'item-1'],
          ['item-2', 'item-2'],
          ['cards', null],
        ]);
        expect(details[0]).to.include({ type: 'block', blockName: 'cards', key: 'canvas-selection' });
      } finally {
        document.removeEventListener(CHAT_EVENT.ADD_TO_CHAT, onAdd);
        subscribe.returnValues.forEach((unsubscribe) => unsubscribe());
        selectSubscribe.returnValues.forEach((unsubscribe) => unsubscribe());
        hashChange._set({});
        sinon.restore();
        wrapper.remove();
      }
    });
  });

  describe('canvas Recent files', () => {
    it('does not mount editors or record a document with invalid context', async () => {
      const wrapper = document.createElement('div');
      const block = document.createElement('div');
      wrapper.append(block);
      document.body.append(wrapper);
      const subscribe = sinon.spy(hashChange, 'subscribe');
      const setItem = sinon.spy(Storage.prototype, 'setItem');
      try {
        await decorate(block);
        hashChange._set({ org: 'invalid\\org', site: 'site', path: 'page' });
        expect(block.querySelector('.nx-not-permitted').textContent).to.include('Invalid document path');
        expect(block.querySelector('ew-editor-doc')).to.equal(null);
        expect(block.querySelector('ew-editor-wysiwyg')).to.equal(null);
        expect(wrapper.querySelector('ew-canvas-header').authorized).to.be.false;
        expect(setItem.args.some(([key]) => key === 'da-recent-files')).to.be.false;
      } finally {
        subscribe.returnValues.forEach((unsubscribe) => unsubscribe());
        hashChange._set({});
        sinon.restore();
        wrapper.remove();
      }
    });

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

describe('canvas comment shortcut', () => {
  afterEach(() => setCommentsController(null));

  it('does not start a comment or open the panel when comments are disabled', async () => {
    const requestCompose = sinon.spy();
    const onOpen = sinon.spy();
    document.addEventListener(PANEL_EVENT.OPEN, onOpen);
    setCommentsController({ available: false, requestCompose });
    canvasBus.commentComposeRequest.emit();
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    document.removeEventListener(PANEL_EVENT.OPEN, onOpen);
    expect(requestCompose.called).to.equal(false);
    expect(onOpen.called).to.equal(false);
  });
});
