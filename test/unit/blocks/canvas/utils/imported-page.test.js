import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
const { routeDeps } = await import('../../../../../blocks/edit/imported-page/imported-page.js');
const { mountCanvasInspection, unmountCanvasInspection } = await import('../../../../../blocks/canvas/utils/imported-page.js');
const { canvasBus } = await import('../../../../../blocks/canvas/utils/canvas-bus.js');
const { MESSAGE_TYPES } = await import('../../../../../blocks/canvas/utils/quick-edit-messages.js');
const { setDaRsLayoutPreview } = await import('../../../../../blocks/shared/da-rs-bootstrap.js');
const SHELL_ORIGIN = 'http://localhost:3003';
const PAGE_HEADERS = {
  'content-type': 'text/html',
  'x-da-content-profile': 'aem-import',
  'x-da-source-kind': 'page',
  'x-da-source-collaboration': 'false',
};

const nextMessage = (port) => new Promise((resolve) => {
  port.addEventListener('message', (event) => resolve(event.data), { once: true });
  port.start();
});

const CAPS = {
  apiVersion: 1,
  transport: 'helix6',
  contentProfile: 'aem-import',
  readOnly: true,
  openKinds: ['page', 'sheet', 'image'],
  collaboration: false,
  branching: false,
  generation: 'g1',
};

describe('Canvas imported Page inspection without route navigation', () => {
  let href;
  let saved;
  let mountRoot;
  beforeEach(() => {
    href = window.location.href;
    sessionStorage.removeItem('da-imported-page-view');
    sessionStorage.removeItem('da-imported-page-split-ratio');
    saved = { ...routeDeps };
    window.history.replaceState(null, '', '/canvas?da-source=da-rs&theme=dark#/demo/wknd/a%20space_under');
    mountRoot = document.createElement('div');
    routeDeps.discover = async () => CAPS;
  });
  afterEach(() => {
    unmountCanvasInspection(mountRoot);
    sessionStorage.removeItem('da-imported-page-view');
    sessionStorage.removeItem('da-imported-page-split-ratio');
    mountRoot.remove();
    setDaRsLayoutPreview();
    Object.assign(routeDeps, saved);
    window.history.replaceState(null, '', href);
  });

  it('renders the inspector repeatedly in place without reloading or creating an editor', async () => {
    const url = window.location.href;
    const paths = [];
    routeDeps.source = async () => ({
      get: async (path, extra, options) => {
        paths.push({ path, render: options.render });
        return new Response('<section class="aem-component"><header class="aem-component__header"><code>example/title</code></header><div class="aem-component__content"><h1>Imported</h1></div></section>', { headers: { 'content-type': 'text/html; charset=utf-8', 'x-da-content-profile': 'aem-import', 'x-da-source-kind': 'page', 'x-da-source-collaboration': 'false' } });
      },
    });
    for (let i = 0; i < 2; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect(await mountCanvasInspection({ mountRoot, isCurrent: () => true })).to.equal(true);
      expect(window.location.href).to.equal(url);
      expect(mountRoot.querySelector('iframe').getAttribute('sandbox')).to.equal('allow-top-navigation-by-user-activation');
      expect(mountRoot.querySelector('iframe').getAttribute('title')).to.equal('Author page layout');
      expect(mountRoot.querySelector('button').getAttribute('aria-pressed')).to.equal('true');
      expect(mountRoot.querySelector('da-title').readOnly).to.equal(true);
      expect(mountRoot.querySelector('ew-editor-doc,ew-editor-wysiwyg,da-content')).to.equal(null);
      unmountCanvasInspection(mountRoot);
      expect(mountRoot.querySelector('iframe')).to.equal(null);
    }
    expect(paths).to.deep.equal([
      { path: '/demo/wknd/a space_under.html', render: 'author' },
      { path: '/demo/wknd/a space_under.html', render: 'author' },
    ]);
  });

  it('uses the read-only Layout port with sanitized EDS markup and switches back to Content', async () => {
    routeDeps.discover = async () => ({ ...CAPS, previewOrigin: SHELL_ORIGIN });
    const calls = [];
    let releaseAuthor;
    const authorReady = new Promise((resolve) => { releaseAuthor = resolve; });
    const imagePath = '/content/wknd/a/_jcr_content/root/image.coreimg.png/123/a.png';
    routeDeps.source = async () => ({
      get: async (path, extra, { render, resource }) => {
        calls.push({ path, render, resource });
        if (render === 'author-image') {
          return new Response(new Uint8Array([1, 2, 3]), { headers: { ...PAGE_HEADERS, 'content-type': 'image/png', 'x-da-source-kind': 'image' } });
        }
        if (!render) return new Response('<p>Content inspection</p>', { headers: PAGE_HEADERS });
        await authorReady;
        return new Response(`<!doctype html><html><head><meta name="description" content="head metadata"></head><body>
          <header>Author nav</header><main><div><div class="hero feature" data-variant="feature"
            data-origin="https://author.example" data-aem-crop="https://author.example/image"
            data-prose-index="1" onclick="evil()">
            <picture><source srcset="https://author.example/image"><img src="${imagePath}" alt="Cafe" onerror="evil()"></picture>
            <img src="https://author.example/missing" alt="Unknown">
            <a href="javascript:evil()">Unsafe</a><a href="https://author.example/page">Author</a>
            <a class="button primary" href="/en/blog">Blog</a><a href="#details">Details</a>
            <script>evil()</script><style>body{display:none}</style><iframe src="https://author.example"></iframe>
          </div></div><div><div class="metadata"><div><div>Title</div><div>Cafe</div></div></div></div></main>
          <footer>Author footer</footer></body></html>`, { headers: PAGE_HEADERS });
      },
    });
    document.body.append(mountRoot);
    canvasBus.editorViewState.emit({ view: 'content' });
    const channels = [new MessageChannel(), new MessageChannel()];
    const initialListeners = canvasBus.readonlyLayoutPortReady.subscriberCount;
    const editorListener = sinon.spy();
    const unsubscribeEditor = canvasBus.wysiwygPortReady.subscribe(editorListener);
    editorListener.resetHistory();
    try {
      expect(await mountCanvasInspection({ mountRoot, isCurrent: () => true })).to.equal(true);
      const preview = mountRoot.querySelector('ew-editor-wysiwyg');
      expect(preview.canWrite).to.equal(false);
      expect(preview.hidden).to.equal(false);
      expect(preview.ctx.path).to.equal('demo/wknd/a space_under');
      expect(mountRoot.querySelector('ew-editor-doc,da-content')).to.equal(null);
      await preview.ctx.branchPromise;
      await preview.updateComplete;
      const iframe = preview.shadowRoot.querySelector('iframe');
      expect(new URL(iframe.src).origin).to.equal(SHELL_ORIGIN);
      expect(new URL(iframe.src).searchParams.get('controller')).to.equal('parent');
      expect(iframe.getAttribute('referrerpolicy')).to.equal('no-referrer');
      expect(iframe.hasAttribute('credentialless')).to.equal(true);
      expect(iframe.getAttribute('sandbox')).to.equal('allow-scripts allow-same-origin allow-popups');
      expect(iframe.hasAttribute('allow')).to.equal(false);
      expect(calls).to.deep.equal([{ path: '/demo/wknd/a space_under.html', render: 'author', resource: undefined }]);

      const [{ port1, port2 }, reload] = channels;
      const reply = nextMessage(port2);
      const sent = [];
      port2.addEventListener('message', ({ data }) => sent.push(data));
      canvasBus.readonlyLayoutPortReady.emit({ iframe: document.createElement('iframe'), port: port1 });
      const previousHandler = sinon.spy();
      port1.onmessage = previousHandler;
      preview._dispatchWysiwygPortReady(port1);
      preview._dispatchWysiwygPortReady(port1);
      expect(editorListener.called).to.equal(false);
      expect(port1.onmessage).to.equal(null);
      releaseAuthor();
      const message = await reply;
      expect(message.type).to.equal(MESSAGE_TYPES.SET_BODY);
      expect(Object.keys(message.payload)).to.deep.equal(['body']);
      const { body } = message.payload;
      expect(body).to.match(/^<body><header><\/header><main>.*<\/main><footer><\/footer><\/body>$/s);
      expect(body).to.include('class="hero feature" data-variant="feature"');
      expect(body).to.include('class="metadata"');
      expect(body).to.include('<picture><img alt="Cafe" src="data:image/png;base64,AQID"');
      expect(body).to.include('<img alt="Unknown">');
      expect(body).to.include('<a class="button primary">Blog</a>');
      expect(body).to.include('<a href="#details">Details</a>');
      expect(body).not.to.match(/author\.example|Author nav|Author footer|head metadata|evil\(/);
      expect(body).not.to.match(/<script|<style|<iframe|<source|data-prose-index/);
      expect(calls).to.deep.equal([
        { path: '/demo/wknd/a space_under.html', render: 'author', resource: undefined },
        { path: '/demo/wknd/a space_under.html', render: 'author-image', resource: imagePath },
      ]);

      const barrier = new Promise((resolve) => {
        port1.addEventListener('message', ({ data }) => {
          if (data.type === 'test-barrier') resolve();
        });
        port1.start();
      });
      const { GET_EDITOR, NODE_UPDATE, HISTORY, RELOAD } = MESSAGE_TYPES;
      [GET_EDITOR, NODE_UPDATE, HISTORY, RELOAD].forEach((type) => port2.postMessage({ type }));
      port2.postMessage({ type: 'test-barrier' });
      await barrier;
      const acknowledgement = nextMessage(port2);
      port1.postMessage({ type: 'test-ack' });
      expect(await acknowledgement).to.deep.equal({ type: 'test-ack' });
      expect(sent).to.deep.equal([message, { type: 'test-ack' }]);
      expect(previousHandler.called).to.equal(false);
      expect(port1.onmessage).to.equal(null);

      const reloadReply = nextMessage(reload.port2);
      preview._dispatchWysiwygPortReady(reload.port1);
      expect(await reloadReply).to.deep.equal(message);
      expect(calls).to.have.length(2);
      expect(editorListener.called).to.equal(false);

      const contentLoaded = new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          const frame = mountRoot.querySelector('iframe');
          if (!frame) return;
          observer.disconnect();
          resolve(frame);
        });
        observer.observe(mountRoot, { childList: true, subtree: true });
      });
      const [, content] = mountRoot.querySelectorAll('button');
      content.click();
      const contentFrame = await contentLoaded;
      expect(contentFrame.srcdoc).to.include('Content inspection');
      expect(content.getAttribute('aria-pressed')).to.equal('true');
      expect(preview.isConnected).to.equal(false);
      expect(canvasBus.readonlyLayoutPortReady.subscriberCount).to.equal(initialListeners);
    } finally {
      unsubscribeEditor();
      channels.forEach(({ port1, port2 }) => {
        port1.close();
        port2.close();
      });
      canvasBus.editorViewState.emit({ view: 'layout' });
    }
  });

  it('mounts the live Layout and Content together and closes the Layout port on switch', async () => {
    routeDeps.discover = async () => ({ ...CAPS, previewOrigin: SHELL_ORIGIN });
    const get = sinon.spy(async (path, extra, { render }) => new Response(render === 'author'
      ? '<main>Author layout</main>' : '<main>Content inspection</main>', { headers: PAGE_HEADERS }));
    routeDeps.source = async () => ({ get });
    document.body.append(mountRoot);
    const initialListeners = canvasBus.readonlyLayoutPortReady.subscriberCount;
    const { port1, port2 } = new MessageChannel();
    const close = sinon.spy(port1, 'close');
    try {
      expect(await mountCanvasInspection({ mountRoot, isCurrent: () => true })).to.equal(true);
      const firstPreview = mountRoot.querySelector('ew-editor-wysiwyg');
      const [, content, split] = mountRoot.querySelectorAll('button');
      split.click();
      for (let i = 0; i < 50 && !mountRoot.querySelector('iframe, [role="alert"]'); i += 1) {
        await new Promise((resolve) => { setTimeout(resolve, 10); });
      }

      const [left, right] = mountRoot.querySelectorAll('.da-imported-page-pane');
      const preview = left.querySelector('ew-editor-wysiwyg');
      expect(firstPreview.isConnected).to.equal(false);
      expect(mountRoot.querySelectorAll('ew-editor-wysiwyg')).to.have.length(1);
      expect(preview.canWrite).to.equal(false);
      expect(right.querySelector('iframe').srcdoc).to.contain('Content inspection');
      expect(mountRoot.querySelectorAll('iframe')).to.have.length(1);
      expect(canvasBus.readonlyLayoutPortReady.subscriberCount).to.equal(initialListeners + 1);

      await preview.ctx.branchPromise;
      await preview.updateComplete;
      const reply = nextMessage(port2);
      preview._dispatchWysiwygPortReady(port1);
      expect((await reply).payload.body).to.contain('Author layout');

      const splitSignals = get.getCalls().slice(-2).map(({ args }) => args[2].signal);
      content.click();
      expect(preview.isConnected).to.equal(false);
      expect(close.calledOnce).to.equal(true);
      expect(canvasBus.readonlyLayoutPortReady.subscriberCount).to.equal(initialListeners);
      expect(splitSignals.every((signal) => signal.aborted)).to.equal(true);
      for (let i = 0; i < 50 && !mountRoot.querySelector('iframe'); i += 1) {
        await new Promise((resolve) => { setTimeout(resolve, 10); });
      }
      expect(mountRoot.querySelectorAll('iframe')).to.have.length(1);
      expect(mountRoot.querySelector('iframe').srcdoc).to.contain('Content inspection');
      expect(mountRoot.querySelector('ew-editor-wysiwyg')).to.equal(null);
    } finally {
      port1.close();
      port2.close();
    }
  });

  it('resizes Split, disables iframe input during drag, and removes the gutter listeners', async () => {
    routeDeps.discover = async () => ({ ...CAPS, previewOrigin: SHELL_ORIGIN });
    routeDeps.source = async () => ({ get: async () => new Response('<main>Page</main>', { headers: PAGE_HEADERS }) });
    sessionStorage.setItem('da-imported-page-view', 'split');
    mountRoot.style.width = '1000px';
    document.body.append(mountRoot);
    await mountCanvasInspection({ mountRoot, isCurrent: () => true });

    const row = mountRoot.querySelector('.da-imported-page-split-row');
    const gutter = row.querySelector('[role="separator"]');
    const preview = row.querySelector('ew-editor-wysiwyg');
    await preview.ctx.branchPromise;
    await preview.updateComplete;
    const layoutFrame = preview.shadowRoot.querySelector('iframe');
    const contentFrame = row.querySelector('iframe');
    const capture = sinon.stub(gutter, 'setPointerCapture');
    const release = sinon.stub(gutter, 'releasePointerCapture');
    sinon.stub(gutter, 'hasPointerCapture').returns(true);
    const availableWidth = row.clientWidth - gutter.offsetWidth;
    const dispatch = (type, fraction = 0.5) => {
      gutter.dispatchEvent(new PointerEvent(type, {
        pointerId: 1,
        clientX: row.getBoundingClientRect().left + fraction * availableWidth,
        cancelable: true,
      }));
    };

    dispatch('pointerdown');
    expect(capture.calledOnceWithExactly(1)).to.equal(true);
    expect(getComputedStyle(layoutFrame).pointerEvents).to.equal('none');
    expect(getComputedStyle(contentFrame).pointerEvents).to.equal('none');
    dispatch('pointermove', 0.75);
    expect(row.firstElementChild.getBoundingClientRect().width)
      .to.be.closeTo(0.75 * availableWidth, 1);
    dispatch('pointerup');
    expect(release.calledOnceWithExactly(1)).to.equal(true);
    expect(getComputedStyle(layoutFrame).pointerEvents).to.equal('auto');
    expect(getComputedStyle(contentFrame).pointerEvents).to.equal('auto');

    mountRoot.style.width = '320px';
    expect(contentFrame.getBoundingClientRect().width).to.be.closeTo(120, 1);
    mountRoot.style.width = '1000px';

    const [, content, split] = mountRoot.querySelectorAll('button');
    dispatch('pointerdown', 0.75);
    dispatch('pointermove', 0.6);
    content.click();
    expect(release.callCount).to.equal(2);
    expect(row.classList.contains('is-dragging')).to.equal(false);
    expect(gutter.isConnected).to.equal(false);
    expect(mountRoot.querySelector('[role="separator"]')).to.equal(null);
    dispatch('pointerdown');
    dispatch('pointermove', 0.3);
    dispatch('pointerup');
    expect(capture.callCount).to.equal(2);
    expect(release.callCount).to.equal(2);

    split.click();
    const restoredLayout = mountRoot.querySelector('.da-imported-page-split-row > :first-child');
    expect(restoredLayout.getBoundingClientRect().width).to.be.closeTo(0.75 * availableWidth, 1);
  });

  it('aborts the pending request and shows an error when the preview never becomes ready', async () => {
    const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    routeDeps.discover = async () => ({ ...CAPS, previewOrigin: SHELL_ORIGIN });
    let requestSignal;
    routeDeps.source = async () => ({
      get: (path, extra, { signal }) => new Promise((resolve, reject) => {
        requestSignal = signal;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    });
    document.body.append(mountRoot);
    const initialListeners = canvasBus.readonlyLayoutPortReady.subscriberCount;
    try {
      expect(await mountCanvasInspection({ mountRoot, isCurrent: () => true })).to.equal(true);
      expect(requestSignal.aborted).to.equal(false);
      clock.tick(14999);
      expect(mountRoot.querySelector('[role="alert"]')).to.equal(null);
      clock.tick(1);
      expect(mountRoot.querySelector('[role="alert"]').textContent).to.equal('Layout preview unavailable');
      expect(mountRoot.querySelector('ew-editor-wysiwyg')).to.equal(null);
      expect(canvasBus.readonlyLayoutPortReady.subscriberCount).to.equal(initialListeners);
      expect(requestSignal.aborted).to.equal(true);
    } finally {
      clock.restore();
    }
  });

  it('does not open a same-origin shell for an imported page', async () => {
    routeDeps.discover = async () => ({ ...CAPS, previewOrigin: window.location.origin });
    const get = async () => new Response('<main>Static inspection</main>', { headers: PAGE_HEADERS });
    routeDeps.source = async () => ({ get });
    expect(await mountCanvasInspection({ mountRoot, isCurrent: () => true })).to.equal(true);
    expect(mountRoot.querySelector('ew-editor-wysiwyg')).to.equal(null);
    expect(mountRoot.querySelector('iframe').srcdoc).to.include('Static inspection');
  });

  it('does not mount native, branch, non-Page or stale routes', async () => {
    routeDeps.source = async () => { throw new Error('Source must not be initialized'); };
    expect(await mountCanvasInspection({ mountRoot, isCurrent: () => false })).to.equal(false);
    routeDeps.discover = async () => ({ ...CAPS, contentProfile: 'native-da', previewOrigin: SHELL_ORIGIN });
    expect(await mountCanvasInspection({ mountRoot, isCurrent: () => true })).to.equal(false);
    routeDeps.discover = async () => CAPS;
    for (const hash of ['#/demo/wknd~draft/a', '#/demo/wknd/a.json', '#/demo/wknd']) {
      window.history.replaceState(null, '', `/canvas?da-source=da-rs${hash}`);
      // eslint-disable-next-line no-await-in-loop
      expect(await mountCanvasInspection({ mountRoot, isCurrent: () => true })).to.equal(false);
    }
  });

  it('fills the available Canvas flex width on desktop and narrow layouts', async () => {
    const canvasStyles = document.createElement('style');
    canvasStyles.textContent = await (await fetch('/blocks/canvas/canvas.css')).text();
    document.head.append(canvasStyles);
    mountRoot.className = 'nx-canvas-editor-mount';
    document.body.append(mountRoot);
    routeDeps.source = async () => ({ get: async () => new Response('<section class="aem-component"><header class="aem-component__header"><code>example/title</code></header></section>', { headers: { 'content-type': 'text/html; charset=utf-8', 'x-da-content-profile': 'aem-import', 'x-da-source-kind': 'page', 'x-da-source-collaboration': 'false' } }) });
    try {
      expect(await mountCanvasInspection({ mountRoot, isCurrent: () => true })).to.equal(true);
      const inspector = mountRoot.querySelector('.da-imported-page');
      const frame = inspector.querySelector('iframe');
      for (const width of [1000, 320]) {
        mountRoot.style.width = `${width}px`;
        expect(inspector.getBoundingClientRect().width).to.be.closeTo(width, 1);
        expect(frame.getBoundingClientRect().width).to.be.closeTo(width - 48, 1);
        expect(frame.getBoundingClientRect().right)
          .to.be.at.most(mountRoot.getBoundingClientRect().right);
      }
    } finally {
      canvasStyles.remove();
    }
  });
});
