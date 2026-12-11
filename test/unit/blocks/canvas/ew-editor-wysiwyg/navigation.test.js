import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setNx, getNx, getNx2Api } from '../../../../../scripts/utils.js';
import { canvasBus } from '../../../../../blocks/canvas/utils/canvas-bus.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { setImsResult } = await import(`${getNx()}/utils/ims.js`);
const { hashChange } = await import(`${getNx()}/utils/utils.js`);
const { default: decorate } = await import('../../../../../blocks/canvas/canvas.js');
const { config } = await getNx2Api();

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error('Document preview did not settle.');
}

it('preserves synchronized previews across navigation, view changes, and editor recreation', async () => {
  const wrapper = document.createElement('div');
  const block = document.createElement('div');
  wrapper.append(block);
  document.body.append(wrapper);
  const subscriptions = Object.values(canvasBus).map((channel) => sinon.spy(channel, 'subscribe'));
  const hashSubscribe = sinon.spy(hashChange, 'subscribe');
  const loads = new Map();
  const sent = [];
  const ports = [];
  const docProto = customElements.get('ew-editor-doc').prototype;
  const frameProto = customElements.get('ew-editor-wysiwyg').prototype;
  const source = Object.getOwnPropertyDescriptor(frameProto, '_iframeSrc').get;
  const onLoad = frameProto._onIframeLoad;
  setImsResult({ accessToken: { token: 'test-token' } });
  sinon.stub(window, 'fetch').callsFake(async () => new Response('{}', { status: 200 }));
  sinon.stub(config, 'get').callsFake(async () => new Response('{"data":[]}'));
  sinon.stub(docProto, '_emitHtmlChange').callsFake(function emitHtml() {
    const { dom } = this._proseContext?.view ?? {};
    if (dom) canvasBus.editorHtmlState.emit(dom.innerHTML);
  });
  sinon.stub(docProto, '_loadEditor').callsFake(function loadDocument() {
    const context = this.ctx;
    const dom = document.createElement('div');
    const listeners = new Set();
    const wsProvider = {
      synced: false,
      on: (event, listener) => listeners.add(listener),
      off: (event, listener) => listeners.delete(listener),
      disconnect() {},
    };
    this._proseContext = { context, wsProvider, view: { dom, destroy() {} } };
    this._observePreviewSync(wsProvider);
    loads.set(context.path, (html = `<h1>${context.path}</h1>`, synced = true) => {
      dom.innerHTML = html;
      this._emitHtmlChange();
      if (synced) {
        wsProvider.synced = true;
        listeners.forEach((listener) => listener(true));
      }
      this.requestUpdate();
    });
  });
  sinon.stub(frameProto, '_iframeSrc').get(function iframeSource() {
    return this._cookieReady ? 'about:blank' : null;
  });
  sinon.stub(frameProto, '_onIframeLoad').callsFake(function iframeLoad(event) {
    if (!this.previewActive) return;
    const { path } = this.ctx;
    sinon.stub(event.target.contentWindow, 'postMessage').callsFake((message, origin, [port]) => {
      ports.push(port);
      port.onmessage = ({ data }) => {
        sent.push({ path, body: data.body });
        port.postMessage({ updated: true });
      };
      port.postMessage({ ready: true });
    });
    onLoad.call(this, event);
  });
  try {
    await decorate(block);
    hashChange._set({ org: 'org', site: 'site', path: 'document-a' });
    await waitFor(() => loads.has('org/site/document-a'));
    loads.get('org/site/document-a')();
    const doc = block.querySelector('ew-editor-doc');
    const frame = block.querySelector('ew-editor-wysiwyg');
    const header = wrapper.querySelector('ew-canvas-header');
    header.setEditorView('layout');
    canvasBus.previewRequest.emit();
    await waitFor(() => frame._devicePreviewReady);
    frame.shadowRoot.querySelector('nx-segmented-btn').dispatchEvent(new CustomEvent('change', { detail: { value: 'mobile' } }));
    await frame.updateComplete;
    frame.shadowRoot.querySelector('[aria-label="Rotate device"]').click();
    await frame.updateComplete;
    expect(sent[0].body).to.include('document-a');

    hashChange._set({ org: 'org', site: 'site', path: 'document-b' });
    await waitFor(() => loads.has('org/site/document-b') && frame._cookieReady);
    await frame.updateComplete;
    expect(block.querySelector('ew-editor-doc')).to.equal(doc);
    expect(block.querySelector('ew-editor-wysiwyg')).to.equal(frame);
    expect(frame.previewActive).to.be.true;
    expect(frame.previewBody).to.be.undefined;
    expect(frame._devicePreviewReady).to.be.false;
    expect(frame.shadowRoot.querySelector('iframe')).to.equal(null);
    canvasBus.editorHtmlState.emit('<h1>Stale document notification</h1>');
    await frame.updateComplete;
    expect(frame.previewBody).to.be.undefined;
    expect(sent.some(({ path }) => path.endsWith('document-b'))).to.be.false;

    loads.get('org/site/document-b')();
    await waitFor(() => frame._devicePreviewReady);
    expect(new URL(source.call(frame)).pathname).to.equal('/document-b');
    expect(sent.filter(({ path }) => path.endsWith('document-b'))).to.have.lengthOf(1);
    expect(sent.at(-1).body).to.include('document-b').and.not.to.include('document-a');
    expect(frame.shadowRoot.querySelector('nx-segmented-btn').value).to.equal('mobile');
    expect(frame.shadowRoot.querySelector('.device-preview-dimensions').textContent).to.equal('812px x 375px');

    const firstLoad = loads.get('org/site/document-a');
    hashChange._set({ org: 'org', site: 'site', path: 'document-a' });
    await waitFor(() => loads.get('org/site/document-a') !== firstLoad && frame._cookieReady);
    loads.get('org/site/document-a')('<p></p>', false);
    await frame.updateComplete;
    expect(frame.previewBody).to.be.undefined;
    expect(frame.shadowRoot.querySelector('iframe')).to.equal(null);
    expect(sent).to.have.lengthOf(2);
    loads.get('org/site/document-a')();
    await waitFor(() => frame._devicePreviewReady);
    expect(sent).to.have.lengthOf(3);
    expect(sent.at(-1).path).to.equal('org/site/document-a');
    expect(sent.at(-1).body).to.include('document-a').and.not.to.include('document-b');
    expect(frame.shadowRoot.querySelector('nx-segmented-btn').value).to.equal('mobile');
    expect(frame.shadowRoot.querySelector('.device-preview-dimensions').textContent).to.equal('812px x 375px');

    for (const view of ['content', 'split']) {
      const path = `document-${view}`;
      hashChange._set({ org: 'org', site: 'site', path });
      // eslint-disable-next-line no-await-in-loop
      await waitFor(() => loads.has(`org/site/${path}`) && frame._cookieReady);
      header.setEditorView(view);
      header.setEditorView('layout');
      // eslint-disable-next-line no-await-in-loop
      await waitFor(() => !header.previewBusy);
      expect(frame.previewActive, `restoring preview after ${view}`).to.be.true;
      // eslint-disable-next-line no-await-in-loop
      await frame.updateComplete;
      expect(frame.previewBody).to.be.undefined;
      expect(frame.shadowRoot.querySelector('iframe')).to.equal(null);
      loads.get(`org/site/${path}`)();
      // eslint-disable-next-line no-await-in-loop
      await waitFor(() => frame._devicePreviewReady);
      expect(sent.at(-1).body).to.include(path).and.not.to.include('document-a');
      expect(frame.shadowRoot.querySelector('nx-segmented-btn').value).to.equal('mobile');
      expect(frame.shadowRoot.querySelector('.device-preview-dimensions').textContent).to.equal('812px x 375px');
    }

    const previousLoad = loads.get('org/site/document-a');
    hashChange._set({ org: 'org', site: 'site' });
    await waitFor(() => !block.querySelector('ew-editor-wysiwyg'));
    hashChange._set({ org: 'org', site: 'site', path: 'document-a' });
    await waitFor(() => loads.get('org/site/document-a') !== previousLoad);
    const remountedFrame = block.querySelector('ew-editor-wysiwyg');
    await waitFor(() => remountedFrame._cookieReady);
    await remountedFrame.updateComplete;
    expect(remountedFrame).not.to.equal(frame);
    expect(header.previewActive).to.be.true;
    expect(remountedFrame.previewActive).to.be.true;
    expect(remountedFrame.shadowRoot.querySelector('iframe')).to.equal(null);
    loads.get('org/site/document-a')();
    await waitFor(() => remountedFrame._devicePreviewReady);
    expect(sent.at(-1).body).to.include('document-a').and.not.to.include('document-split');

    canvasBus.previewRequest.emit();
    await remountedFrame.updateComplete;
    expect(header.previewActive).to.be.false;
    expect(remountedFrame.previewActive).to.be.false;
  } finally {
    hashSubscribe.returnValues.forEach((unsubscribe) => unsubscribe());
    subscriptions.forEach((spy) => spy.returnValues.forEach((unsubscribe) => unsubscribe()));
    ports.forEach((port) => port.close());
    wrapper.remove();
    hashChange._set({});
    setImsResult(undefined);
    sinon.restore();
  }
});
