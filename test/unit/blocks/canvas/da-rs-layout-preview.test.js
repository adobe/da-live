import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';

const shellOrigin = `http://127.0.0.1:${window.location.port}`;
const config = {
  apiVersion: 1,
  provider: 'da-rs',
  org: 'demo',
  adminEnv: 'local',
  collabEnv: 'local',
  layoutPreviews: { harbor: shellOrigin, marina: 'http://localhost:3002' },
};

// Set up the deployment-owned config before importing the modules that await it.
const originalFetch = window.fetch;
window.fetch = (url, opts) => (new URL(url, shellOrigin).pathname === '/da-rs-demo.json'
  ? Promise.resolve(Response.json(config)) : originalFetch.call(window, url, opts));
const { getDaRsLayoutPreview, setDaRsLayoutPreview, validateDaRsDemoConfig } = await import('../../../../blocks/shared/da-rs-bootstrap.js');
window.fetch = originalFetch;

const { getNx, getNx2Api, setNx } = await import('../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { getPreviewOrigin, fetchWysiwygBranch, fetchWysiwygCookie, updateDocument } = await import('../../../../blocks/canvas/editor-utils/editor-utils.js');
const { prefetchWysiwygCookiesIfSignedIn, wireQuickEditControllerPort } = await import('../../../../blocks/canvas/ew-editor-doc/utils/quick-edit-host.js');
const { createDaRsImageView } = await import('../../../../blocks/canvas/ew-editor-doc/prose-plugins/daRsMedia.js');
const { MEDIA_PLACEHOLDER } = await import('../../../../blocks/shared/branch-selector/branch-media.js');
const { EditorState, EditorView } = await import('da-y-wrapper');
const { getSchema } = await import('da-parser');
const { MESSAGE_TYPES } = await import('../../../../blocks/canvas/utils/quick-edit-messages.js');
const { default: decorate } = await import('../../../../blocks/canvas/canvas.js');
const { canvasBus } = await import('../../../../blocks/canvas/utils/canvas-bus.js');
const { DA_ORIGIN } = await import('../../../../blocks/shared/constants.js');
const { hashChange } = await import(`${getNx()}/utils/utils.js`);
const { setImsResult } = await import(`${getNx()}/utils/ims.js`);
const { PANEL_EVENT } = await import(`${getNx()}/utils/panel.js`);
const { CHAT_EVENT } = await import(`${getNx()}/utils/chat.js`);

function waitForElement(root, selector) {
  const existing = root.querySelector(selector);
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const element = root.querySelector(selector);
      if (!element) return;
      observer.disconnect();
      resolve(element);
    });
    observer.observe(root, { subtree: true, childList: true });
  });
}

describe('da-rs layout previews', () => {
  const viewKey = 'nx-canvas-editor-view';
  let savedHref;
  let savedView;

  beforeEach(() => {
    savedHref = window.location.href;
    savedView = sessionStorage.getItem(viewKey);
  });

  afterEach(() => {
    setDaRsLayoutPreview();
    window.history.replaceState(null, '', savedHref);
    if (savedView === null) sessionStorage.removeItem(viewKey);
    else sessionStorage.setItem(viewKey, savedView);
    sinon.restore();
  });

  it('uses the active site preview and scopes deployment defaults to the demo org', () => {
    expect(getDaRsLayoutPreview('demo', 'harbor')).to.equal(shellOrigin);
    expect(getDaRsLayoutPreview('demo', 'marina')).to.equal('http://localhost:3002');
    expect(getDaRsLayoutPreview('other', 'harbor')).to.be.undefined;
    expect(getDaRsLayoutPreview('test', 'test-site')).to.be.undefined;
    setDaRsLayoutPreview('test', 'test-site', 'http://localhost:3003');
    expect(getDaRsLayoutPreview('test', 'test-site')).to.equal('http://localhost:3003');
    expect(getDaRsLayoutPreview('demo', 'test-site')).to.be.undefined;
    expect(getDaRsLayoutPreview('test', 'test-site~draft')).to.be.undefined;
    expect(getDaRsLayoutPreview('demo', 'wknd')).to.be.undefined;
    expect(getDaRsLayoutPreview('demo', 'frescopa')).to.be.undefined;
    expect(getDaRsLayoutPreview('demo', 'constructor')).to.be.undefined;
    expect(getDaRsLayoutPreview('demo', 'harbor~draft')).to.be.undefined;
    expect(getPreviewOrigin('demo', 'marina', 'ignored')).to.equal('http://localhost:3002');
    expect(getPreviewOrigin('demo', 'wknd', 'feature')).to.include('feature--wknd--demo.');

    const url = new URL(savedHref);
    url.searchParams.set('da-source', 'hosted');
    window.history.replaceState(null, '', url);
    expect(getDaRsLayoutPreview('demo', 'harbor')).to.be.undefined;
    expect(getDaRsLayoutPreview('test', 'test-site')).to.be.undefined;
    expect(getPreviewOrigin('demo', 'harbor', 'feature')).to.include('feature--harbor--demo.');
  });

  it('rejects same-origin and invalid site previews', () => {
    const sameOriginConfig = { ...config, layoutPreviews: { harbor: window.location.origin } };
    expect(() => validateDaRsDemoConfig(sameOriginConfig)).to.throw('Invalid da-rs demo config');
    setDaRsLayoutPreview('test', 'test-site', window.location.origin);
    expect(getDaRsLayoutPreview('test', 'test-site')).to.be.undefined;
    setDaRsLayoutPreview('test', 'test-site', 'http://public.example');
    expect(getDaRsLayoutPreview('test', 'test-site')).to.be.undefined;
  });

  it('skips cookie and branch-config requests for a layout preview', async () => {
    const fetch = sinon.stub(window, 'fetch').resolves(new Response(''));
    const { config: configApi } = await getNx2Api();
    const getConfig = sinon.stub(configApi, 'get').resolves({ ok: true, json: async () => ({}) });
    setImsResult({ accessToken: { token: 'test-token' } });
    try {
      prefetchWysiwygCookiesIfSignedIn({ org: 'demo', repo: 'harbor' });
      await fetchWysiwygCookie({ org: 'demo', repo: 'harbor', token: 'test-token' });
      await fetchWysiwygCookie({ org: 'demo', repo: 'harbor' });
      expect(await fetchWysiwygBranch({ org: 'demo', site: 'harbor' })).to.equal('main');
      expect(getConfig.called).to.be.false;
      expect(fetch.called).to.be.false;
    } finally {
      setImsResult(undefined);
    }
  });

  it('sends original image sources in both the initial and updated layout-shell body', () => {
    const schema = getSchema();
    const authoredSources = [
      './media_916226.png?width=750#width=2048&height=1368',
      'https://content.da.live/demo/harbor/media_456.png?format=webp',
    ];
    const paragraphs = authoredSources.map((src) => {
      const image = schema.nodes.image.create({ src });
      return schema.nodes.paragraph.create(null, image);
    });
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ schema, doc: schema.nodes.doc.create(null, paragraphs) }),
      nodeViews: { image: createDaRsImageView },
    });
    const blob = URL.createObjectURL(new Blob([], { type: 'image/png' }));
    const contentImages = view.dom.querySelectorAll('img:not(.ProseMirror-separator)');
    contentImages[0].src = blob;
    const port = { postMessage: sinon.spy() };
    const ctx = { view, port, owner: 'demo', repo: 'marina' };
    const parseImages = (html) => {
      const template = document.createElement('template');
      template.innerHTML = html;
      return [...template.content.querySelectorAll('img[data-image-index]')];
    };
    const checkMessage = ({ type, payload }, expectedSources) => {
      expect(type).to.equal(MESSAGE_TYPES.SET_BODY);
      const images = parseImages(payload.body);
      expect(images.map((image) => image.getAttribute('src'))).to.deep.equal(expectedSources);
      images.forEach((image, index) => {
        const sources = [...image.closest('picture').querySelectorAll('source')];
        const src = expectedSources[index];
        expect(sources.map((source) => source.getAttribute('srcset'))).to.deep.equal([src, src]);
        expect(image.dataset.imageVersion).to.equal(payload.documentVersion);
        expect(view.state.doc.nodeAt(Number(image.dataset.imageIndex)).attrs.src).to.equal(src);
      });
    };

    try {
      const frames = [];
      const raf = sinon.stub(window, 'requestAnimationFrame').callsFake((callback) => frames.push(callback));
      wireQuickEditControllerPort(ctx);
      frames.shift()();
      frames.shift()();
      raf.restore();
      checkMessage(port.postMessage.firstCall.args[0], authoredSources);
      expect(contentImages[0].getAttribute('src')).to.equal(blob);

      const imagePos = 1;
      const nextSrc = './media_replacement.png';
      view.dispatch(view.state.tr.setNodeMarkup(imagePos, null, { src: nextSrc }));
      const canvasHtml = updateDocument(ctx);
      checkMessage(port.postMessage.lastCall.args[0], [nextSrc, authoredSources[1]]);
      expect(parseImages(canvasHtml).map((image) => image.getAttribute('src')))
        .to.deep.equal([MEDIA_PLACEHOLDER, MEDIA_PLACEHOLDER]);
      expect(contentImages[0].getAttribute('src')).to.equal(MEDIA_PLACEHOLDER);

      const unlistedBody = updateDocument({ ...ctx, repo: 'wknd' });
      expect(port.postMessage.lastCall.args[0].payload.body).to.equal(unlistedBody);

      const url = new URL(window.location.href);
      url.searchParams.set('da-source', 'hosted');
      window.history.replaceState(null, '', url);
      const hostedBody = updateDocument(ctx);
      expect(port.postMessage.lastCall.args[0].payload.body).to.equal(hostedBody);
    } finally {
      view.destroy();
      URL.revokeObjectURL(blob);
    }
  });

  it('mounts the shell in Split and gates both views by the current route', async () => {
    const { config: configApi } = await getNx2Api();
    const nativeCapabilities = {
      apiVersion: 1,
      transport: 'helix6',
      contentProfile: 'native-da',
      readOnly: false,
      openKinds: ['page'],
      collaboration: true,
      branching: true,
      generation: null,
    };
    sinon.stub(configApi, 'get').resolves({ ok: true, permissions: [], json: async () => ({}) });
    const fetch = sinon.stub(window, 'fetch').callsFake(async (url, opts) => {
      if (url.startsWith(`${DA_ORIGIN}/ping/`)) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (url.endsWith('/source-capabilities')) return Response.json(nativeCapabilities);
      if (opts?.method === 'HEAD') return new Response();
      if (url.startsWith('/') || url.startsWith(window.location.origin)) return originalFetch(url, opts);
      return new Response(null, { status: 404 });
    });
    sinon.stub(customElements.get('ew-editor-doc').prototype, '_loadEditor').resolves();
    const subscriptions = sinon.spy(hashChange, 'subscribe');
    const wrapper = document.createElement('div');
    const block = document.createElement('div');
    wrapper.append(block);
    document.body.append(wrapper);

    const navigate = (site, path) => {
      const url = new URL(window.location.href);
      url.hash = `/demo/${site}${path ? `/${path}` : ''}`;
      window.history.replaceState(null, '', url);
      hashChange._set({ org: 'demo', site, path });
    };
    const path = 'test/fixtures/nx/utils/utils.js';
    sessionStorage.setItem(viewKey, 'split');
    setImsResult({ accessToken: { token: 'test-token' } });
    navigate('harbor', path);
    try {
      await decorate(block);
      const header = wrapper.querySelector('ew-canvas-header');
      const layout = () => header.shadowRoot.querySelector('.segment:first-child');
      const split = () => header.shadowRoot.querySelector('[aria-label="Split view"]');
      const preview = await waitForElement(block, 'ew-editor-wysiwyg');
      await preview.updateComplete;
      const iframe = await waitForElement(preview.shadowRoot, 'iframe');
      expect(iframe.src).to.equal(`${shellOrigin}/${path}?rum=off&consent=disabled&quick-edit=on&controller=parent&da-layout-site=demo%2Fharbor`);
      expect(iframe.getAttribute('allow')).to.equal('local-network-access');
      expect(iframe.hasAttribute('sandbox')).to.be.false;
      expect(fetch.getCalls().some(({ args }) => args[0].includes('gimme_cookie'))).to.be.false;
      expect(header.editorView).to.equal('split');
      expect(layout().disabled).to.be.false;
      expect(split().disabled).to.be.false;
      expect(header.shadowRoot.querySelector('[data-action="open-panel-before"]')).to.be.null;
      expect(header.shadowRoot.querySelector('[data-action="toggle-comments"]')).to.be.null;

      const onOpenPanel = sinon.spy();
      const onChatContext = sinon.spy();
      document.addEventListener(PANEL_EVENT.OPEN, onOpenPanel);
      document.addEventListener(CHAT_EVENT.ADD_TO_CHAT, onChatContext);
      try {
        const isMac = /Mac|iP(hone|[oa]d)/.test(navigator.platform);
        const shortcut = { code: 'KeyM', altKey: true, metaKey: isMac, ctrlKey: !isMac };
        document.dispatchEvent(new KeyboardEvent('keydown', shortcut));
        canvasBus.commentComposeRequest.emit();
        canvasBus.editorSelectState.emit({ source: 'doc', selectionType: 'text', selectedHTML: 'Hello' });
        expect(onOpenPanel.called).to.be.false;
        expect(onChatContext.called).to.be.false;
      } finally {
        document.removeEventListener(PANEL_EVENT.OPEN, onOpenPanel);
        document.removeEventListener(CHAT_EVENT.ADD_TO_CHAT, onChatContext);
      }

      layout().click();
      expect(header.editorView).to.equal('layout');
      expect(sessionStorage.getItem(viewKey)).to.equal('layout');

      navigate('unlisted');
      canvasBus.editorViewRequest.emit({ view: 'split' });
      await header.updateComplete;
      expect(header.editorView).to.equal('content');
      expect(layout().disabled).to.be.true;
      expect(split().disabled).to.be.true;
      expect(preview.isConnected).to.be.false;
      expect(sessionStorage.getItem(viewKey)).to.equal('layout');

      navigate('harbor~draft');
      canvasBus.editorViewRequest.emit({ view: 'layout' });
      expect(header.editorView).to.equal('content');

      canvasBus.mergeConflictsState.emit({ hasMergeConflicts: true });
      navigate('harbor');
      canvasBus.editorViewRequest.emit({ view: 'layout' });
      expect(header.contentBranch).to.be.true;
      expect(header.editorView).to.equal('content');
      await header.updateComplete;
      await header.updateComplete;
      expect(header.contentBranch).to.be.false;
      expect(header.editorView).to.equal('content');
      expect(split().disabled).to.be.true;
      expect(sessionStorage.getItem(viewKey)).to.equal('layout');

      canvasBus.mergeConflictsState.emit({ hasMergeConflicts: false });
      navigate('marina');
      expect(header.contentBranch).to.be.false;
      expect(header.editorView).to.equal('content');
      await header.updateComplete;
      await header.updateComplete;
      expect(header.editorView).to.equal('layout');
      expect(split().disabled).to.be.false;
      split().click();
      expect(header.editorView).to.equal('split');

      sessionStorage.setItem(viewKey, 'layout');
      navigate('harbor');
      navigate('unlisted');
      await header.updateComplete;
      expect(header.contentBranch).to.be.true;
      expect(header.editorView).to.equal('content');
    } finally {
      canvasBus.mergeConflictsState.emit({ hasMergeConflicts: false });
      subscriptions.returnValues.forEach((unsubscribe) => unsubscribe());
      hashChange._set({});
      setImsResult(undefined);
      wrapper.remove();
    }
  });
});
